-- Link quoted event packages to the existing order workflow. No historical records are converted.
alter table public.customer_orders add column event_preorder_id uuid unique
 references public.event_preorders(id) on delete restrict;
alter table public.event_preorders add column customer_order_id uuid unique
 references public.customer_orders(id) on delete restrict;

-- Services have no physical donuts. Every other item retains the positive-piece rule.
alter table public.customer_order_items drop constraint customer_order_items_pieces_per_unit_check;
alter table public.customer_order_items add constraint customer_order_items_pieces_per_unit_check check (
 (product_id in ('event-service-design','event-service-addons') and pieces_per_unit=0 and quantity=1 and unit_label='service')
 or (product_id not in ('event-service-design','event-service-addons') and pieces_per_unit>0)
);
create table public.event_preorder_status_events (
 id uuid primary key default gen_random_uuid(),
 preorder_id uuid not null references public.event_preorders(id) on delete restrict,
 actor_admin_user_id uuid not null references public.admin_users(id) on delete restrict,
 action text not null check(action in ('order_created','cancelled','declined')),
 note text not null default '',
 created_at timestamptz not null default now()
);
alter table public.event_preorder_status_events enable row level security;
revoke all on public.event_preorder_status_events from public,anon,authenticated;
grant select,insert on public.event_preorder_status_events to service_role;

create function public.event_create_customer_order(
 p_preorder_id uuid, p_actor_admin_user_id uuid, p_expected_quote_cents integer,
 p_pickup_location text, p_event_time time, p_latitude numeric, p_longitude numeric, p_landmark text,
 p_items jsonb
) returns uuid language plpgsql security invoker set search_path='' as $$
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
   or p_latitude is null or p_longitude is null or p_latitude not between 15.7 and 16.3
   or p_longitude not between 120.0 and 120.7 or length(btrim(coalesce(p_landmark,'')))<3 then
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
 case when e.fulfillment='delivery' then now() end,'Owner-reviewed event quote'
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
$$;
revoke all on function public.event_create_customer_order(uuid,uuid,integer,text,time,numeric,numeric,text,jsonb) from public,anon,authenticated;
grant execute on function public.event_create_customer_order(uuid,uuid,integer,text,time,numeric,numeric,text,jsonb) to service_role;

create function public.event_close_request(p_preorder_id uuid,p_actor_admin_user_id uuid,p_expected_status text,p_action text,p_note text)
 returns boolean language plpgsql security invoker set search_path='' as $$
declare e public.event_preorders%rowtype;
begin
 if p_action not in ('cancelled','declined') or length(btrim(coalesce(p_note,'')))<3 then
  raise exception 'Enter the cancellation or decline reason';
 end if;
 if not exists(select 1 from public.admin_users a where a.id=p_actor_admin_user_id and a.is_active
 and ('owner'=any(regexp_split_to_array(lower(concat_ws(',',a.role,a.extra_roles)), '\s*,\s*')))) then
  raise exception 'Owner access required';
 end if;
 select * into e from public.event_preorders where id=p_preorder_id for update;
 if not found or e.customer_order_id is not null or e.status is distinct from p_expected_status or e.status not in ('requested','quoted') then return false; end if;
 update public.event_preorders set status='closed',reviewed_at=coalesce(reviewed_at,now()),reviewed_by=p_actor_admin_user_id where id=e.id;
 insert into public.event_preorder_status_events(preorder_id,actor_admin_user_id,action,note)
 values(e.id,p_actor_admin_user_id,p_action,left(btrim(p_note),500));
 return true;
end;
$$;
revoke all on function public.event_close_request(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.event_close_request(uuid,uuid,text,text,text) to service_role;

-- Serialize customer chat with conversion so no reply can land in the old thread after it is copied.
create function public.event_send_message(p_preorder_id uuid,p_sender text,p_actor_admin_user_id uuid,p_body text)
 returns boolean language plpgsql security invoker set search_path='' as $$
declare e public.event_preorders%rowtype; v_status text;
begin
 if p_sender not in ('customer','staff') or length(btrim(coalesce(p_body,''))) not between 1 and 500 then return false; end if;
 if (p_sender='staff')<>(p_actor_admin_user_id is not null) then return false; end if;
 select * into e from public.event_preorders where id=p_preorder_id for update;
 if not found or e.status='closed' then return false; end if;
 if e.customer_order_id is not null then
  select status into v_status from public.customer_orders where id=e.customer_order_id;
  if v_status in ('completed','cancelled','declined') then return false; end if;
  insert into public.customer_order_messages(order_id,sender,sender_admin_user_id,body)
  values(e.customer_order_id,p_sender,p_actor_admin_user_id,btrim(p_body));
 else
  insert into public.event_preorder_messages(preorder_id,sender,sender_admin_user_id,body)
  values(e.id,p_sender,p_actor_admin_user_id,btrim(p_body));
 end if;
 return true;
end;
$$;
revoke all on function public.event_send_message(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.event_send_message(uuid,text,uuid,text) to service_role;
notify pgrst,'reload schema';

