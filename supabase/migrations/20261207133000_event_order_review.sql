-- Existing orders retain their coordinates. Only owner-verified event deliveries may omit both.
alter table public.event_preorders add column review_data jsonb, add column review_history jsonb not null default '[]';
alter table public.customer_orders drop constraint customer_order_fulfillment_details,
 add constraint customer_order_fulfillment_details check (
 (fulfillment_type='pickup' and pickup_location is not null and pickup_address_snapshot is not null
 and delivery_municipality is null and delivery_address is null and delivery_fee=0)
 or (fulfillment_type='delivery' and pickup_location is null and delivery_municipality is not null
 and delivery_address is not null and delivery_landmark is not null and (
 (delivery_latitude is not null and delivery_longitude is not null)
 or (event_preorder_id is not null and delivery_latitude is null and delivery_longitude is null
 and quote_basis is not distinct from 'Verified event address' and distance_km is not null
 and delivery_origin_location is not null and length(trim(delivery_address))>=3 and length(trim(delivery_landmark))>=3)))
 ) not valid;
alter table public.customer_orders validate constraint customer_order_fulfillment_details;

CREATE OR REPLACE FUNCTION public.event_create_customer_order(p_preorder_id uuid, p_actor_admin_user_id uuid, p_expected_quote_cents integer, p_pickup_location text, p_event_time time without time zone, p_latitude numeric, p_longitude numeric, p_landmark text, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 e public.event_preorders%rowtype;
 v_id uuid;
 v_address text;
 v_time time;
 v_total numeric;
begin
 if not exists(select 1 from public.admin_users a where a.id=p_actor_admin_user_id and a.is_active
   and ('owner'=any(regexp_split_to_array(lower(concat_ws(',',a.role,a.extra_roles)), '\s*,\s*')))) then
  raise exception 'Owner access required';
 end if;
 select * into e from public.event_preorders where id=p_preorder_id for update;
 if not found then raise exception 'Event request not found'; end if;
 -- A retry returns the same order; it never creates another invoice or forecast entry.
 if e.customer_order_id is not null then return e.customer_order_id; end if;
 if e.status<>'quoted' or e.quote_total_cents is distinct from p_expected_quote_cents then
  raise exception 'Refresh and review the saved quote';
 end if;
 v_time=coalesce(e.event_time,p_event_time);
 if v_time is null or e.event_date < (now() at time zone 'Asia/Manila')::date then
  raise exception 'Confirm the event date and time';
 end if;
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 60 then
  raise exception 'Confirm the package items';
 end if;
 select sum((i->>'quantity')::integer*(i->>'price')::numeric) into v_total
 from jsonb_array_elements(p_items) i;
 if v_total is distinct from (e.quote_total_cents-e.delivery_fee_cents)/100.0 then
  raise exception 'The item snapshots do not reconcile with the quote';
 end if;
 if e.fulfillment='pickup' then
  select address into v_address from public.customer_pickup_locations
   where name=p_pickup_location and is_active;
  if v_address is null then raise exception 'Select an active pickup branch'; end if;
 else
  if e.dispatch_location is null or e.road_km is null or e.delivery_fee_cents is null
   or not exists(select 1 from public.customer_pickup_locations where name=e.dispatch_location and is_active)
   or (p_latitude is null) <> (p_longitude is null)
   or (p_latitude is null and (e.review_data->>'addressVerified' is distinct from 'true'
       or length(btrim(e.venue))<3 or length(btrim(e.municipality))<2))
   or (p_latitude is not null and p_latitude not between 15.7 and 16.3)
   or (p_longitude is not null and p_longitude not between 120.0 and 120.7) or length(btrim(coalesce(p_landmark,'')))<3 then
   raise exception 'Confirm delivery, dispatch branch, landmark and venue pin';
  end if;
 end if;
 insert into public.customer_orders(
 event_preorder_id,request_id,access_token_hash,order_code,customer_name,customer_phone,
 fulfillment_type,pickup_location,pickup_address_snapshot,delivery_municipality,delivery_address,
 delivery_landmark,delivery_latitude,delivery_longitude,scheduled_at,packaging,notes,subtotal,
 delivery_fee,distance_km,delivery_origin_location,delivery_quoted_at,quote_basis
 ) values(
 e.id,e.request_key,e.token_hash,'RD-EV-'||upper(replace(e.id::text,'-','')),e.customer_name,e.customer_phone,
 e.fulfillment,case when e.fulfillment='pickup' then p_pickup_location end,v_address,
 case when e.fulfillment='delivery' then e.municipality end,
 case when e.fulfillment='delivery' then e.venue end,
 case when e.fulfillment='delivery' then btrim(p_landmark) end,
 case when e.fulfillment='delivery' then p_latitude end,case when e.fulfillment='delivery' then p_longitude end,
 (e.event_date+v_time) at time zone 'Asia/Manila','box',
 concat_ws(E'\n',e.occasion||' / '||e.package_id||' / '||e.guest_count||' guests / '||e.design,
 e.customer_note,e.quote_details),v_total,e.delivery_fee_cents/100.0,
 case when e.fulfillment='delivery' then e.road_km end,
 case when e.fulfillment='delivery' then e.dispatch_location end,
 case when e.fulfillment='delivery' then now() end,case when e.fulfillment='delivery' and p_latitude is null then 'Verified event address' else 'Owner-reviewed event quote' end
 ) returning id into v_id;
 insert into public.customer_order_items(order_id,product_id,product_name,quantity,unit_label,pieces_per_unit,unit_price)
 select v_id,i->>'id',i->>'name',(i->>'quantity')::integer,i->>'unitLabel',(i->>'piecesPerUnit')::integer,(i->>'price')::numeric
 from jsonb_array_elements(p_items) i;
 insert into public.customer_order_messages(order_id,sender,sender_admin_user_id,body,created_at)
 select v_id,sender,sender_admin_user_id,body,created_at from public.event_preorder_messages
 where preorder_id=e.id order by created_at,id;
 insert into public.customer_order_events(order_id,actor,actor_admin_user_id,new_status,note)
 values(v_id,'staff',p_actor_admin_user_id,'pending_confirmation','Event quote transferred for phone confirmation and acceptance');
 update public.event_preorders set customer_order_id=v_id,event_time=v_time,
 reviewed_at=coalesce(reviewed_at,now()),reviewed_by=p_actor_admin_user_id where id=e.id;
 update public.event_preorder_messages set read_by_staff_at=coalesce(read_by_staff_at,now())
 where preorder_id=e.id and sender='customer';
 insert into public.event_preorder_status_events(preorder_id,actor_admin_user_id,action,note)
 values(e.id,p_actor_admin_user_id,'order_created','Created linked customer order; not yet accepted or paid');
 return v_id;
end;
$function$
;
create function public.event_review_order(p_id uuid,p_actor uuid,p_review jsonb,p_items jsonb,p_accept boolean)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
 e public.event_preorders%rowtype;
 linked uuid;
 q jsonb:=p_review->'price';
begin
 if not exists(select 1 from public.admin_users a where a.id=p_actor and a.is_active
 and 'owner'=any(regexp_split_to_array(lower(concat_ws(',',a.role,a.extra_roles)), '\s*,\s*'))) then
 raise exception 'Owner access required'; end if;
 select * into e from public.event_preorders where id=p_id for update;
 if not found or e.status not in ('requested','quoted') then raise exception 'Request unavailable'; end if;
 if e.customer_order_id is not null then
  if p_accept and e.review_data=p_review then return e.customer_order_id; end if;
  raise exception 'Already processed';
 end if;
 if e.status is distinct from p_review->>'status' or e.quoted_at is distinct from (p_review->>'version')::timestamptz
 or e.delivery_fee_cents is distinct from (p_review->>'previousFee')::integer
 or e.road_km is distinct from (p_review->>'previousKm')::numeric
 or e.dispatch_location is distinct from p_review->>'previousBranch' then raise exception 'Stale review'; end if;
 if p_accept and p_review->>'called' is distinct from 'true' then raise exception 'Phone call required'; end if;
 if e.fulfillment='delivery' and (p_review->>'addressVerified' is distinct from 'true'
 or length(trim(coalesce(p_review->>'landmark','')))<3 or (q->>'delivery')::int<8000
 or p_review->>'km' is null) then raise exception 'Verify delivery'; end if;
 if not exists(select 1 from public.customer_pickup_locations where is_active and name=p_review->>'branch')
 then raise exception 'Inactive branch'; end if;
 update public.event_preorders set
 review_history=review_history||jsonb_build_array(jsonb_build_object('at',now(),'by',p_actor,'previous',e.review_data,
 'previousQuote',e.quote_total_cents,'previousDetails',e.quote_details,'previousTime',e.event_time,'previousVenue',e.venue)),
 review_data=p_review, status='quoted',quoted_at=now(),quoted_by=p_actor,reviewed_at=now(),reviewed_by=p_actor,
 latitude=case when e.fulfillment='delivery' and e.venue<>p_review->>'venue' then null else e.latitude end,
 longitude=case when e.fulfillment='delivery' and e.venue<>p_review->>'venue' then null else e.longitude end,
 event_time=(p_review->>'time')::time,venue=case when e.fulfillment='delivery' then p_review->>'venue' else e.venue end,
 dispatch_location=case when e.fulfillment='delivery' then p_review->>'branch' end,
 road_km=(p_review->>'km')::numeric,delivery_fee_cents=(q->>'delivery')::int,
 quote_base_cents=(q->>'base')::int,quote_design_cents=(q->>'surcharge')::int,
 quote_addon_cents=(q->>'addons')::int,quote_total_cents=(q->>'total')::int,quote_details=p_review->>'details'
 where id=p_id;
 if not p_accept then return p_id; end if;
 linked:=public.event_create_customer_order(p_id,p_actor,(q->>'total')::int,p_review->>'branch',
 (p_review->>'time')::time,case when e.venue=p_review->>'venue' and (p_review->>'usePin')::boolean then e.latitude end,case when e.venue=p_review->>'venue' and (p_review->>'usePin')::boolean then e.longitude end,p_review->>'landmark',p_items);
 if public.customer_confirm_order_phone(linked,p_actor) is not true then raise exception 'Confirmation failed'; end if;
 if public.customer_set_order_status(linked,'pending_confirmation','accepted',p_actor,'Event details and full amount confirmed by phone') is not true
 then raise exception 'Acceptance failed'; end if;
 return linked;
end;
$$;
revoke all on function public.event_review_order(uuid,uuid,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.event_review_order(uuid,uuid,jsonb,jsonb,boolean) to service_role;
