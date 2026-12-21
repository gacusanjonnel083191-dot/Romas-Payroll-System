begin;

create or replace function public.customer_submit_quoted_delivery_order(
  p_request_id uuid, p_access_token_hash text, p_order_code text,
  p_customer_name text, p_customer_phone text, p_municipality text,
  p_address text, p_landmark text, p_latitude numeric, p_longitude numeric,
  p_scheduled_at timestamptz, p_packaging text, p_notes text,
  p_subtotal numeric, p_items jsonb,
  p_origin_location text, p_road_km numeric, p_expected_fee numeric
)
returns table(id uuid, order_code text, reused boolean)
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_id uuid;
  v_code text;
  v_reused boolean;
  v_fee numeric(12,2);
begin
  select s.id, s.order_code, s.reused into strict v_id, v_code, v_reused
  from public.customer_submit_delivery_order(
    p_request_id, p_access_token_hash, p_order_code,
    p_customer_name, p_customer_phone, p_municipality,
    p_address, p_landmark, p_latitude, p_longitude,
    p_scheduled_at, p_packaging, p_notes, p_subtotal, p_items
  ) as s;

  -- A retry may see a later staff quote, accepted order, or a changed origin.
  -- Preserve it exactly as saved; validation below is only for new inserts.
  if v_reused then
    return query select v_id, v_code, true;
    return;
  end if;

  if p_road_km is null or p_road_km <= 0 or p_road_km > 100
      or p_road_km <> round(p_road_km, 3) then
    raise exception 'Invalid checkout road distance';
  end if;

  perform 1 from public.customer_pickup_locations
  where name = p_origin_location and is_active = true and address is not null
    and latitude is not null and longitude is not null
  for share;
  if not found then raise exception 'Checkout dispatch location is unavailable'; end if;

  -- Same tariff as customer_set_delivery_quote; no client-supplied fee is trusted.
  v_fee := 80 + 10 * ceil(greatest(0, p_road_km - 3));
  if p_expected_fee is distinct from v_fee then
    raise exception 'Checkout delivery fee changed';
  end if;

  update public.customer_orders as o
  set delivery_origin_location = p_origin_location,
      distance_km = p_road_km, delivery_fee = v_fee,
      quote_basis = 'Checkout road distance: PHP 80 for first 3 km, PHP 10 per additional started km',
      delivery_quoted_at = clock_timestamp(),
      updated_at = now()
  where o.id = v_id and o.fulfillment_type = 'delivery'
    and o.status = 'pending_confirmation' and o.payment_status = 'unpaid';
  if not found then raise exception 'New delivery request could not be quoted'; end if;

  -- The legacy routine created a newly inserted event in this same transaction;
  -- write the accurate receipt text before either record becomes visible.
  update public.customer_order_events as e
  set note = 'Delivery request received with checkout quote: ' || p_road_km
    || ' road km from ' || p_origin_location || '; fee PHP ' || v_fee
    || '. Staff confirmation required.'
  where e.order_id = v_id and e.actor = 'system' and e.old_status is null
    and e.new_status = 'pending_confirmation'
    and e.note = 'Delivery request received; road distance and fee pending';
  if not found then raise exception 'New delivery quote event could not be recorded'; end if;

  return query select v_id, v_code, false;
end;
$function$;

revoke all on function public.customer_submit_quoted_delivery_order(
  uuid, text, text, text, text, text, text, text, numeric, numeric,
  timestamptz, text, text, numeric, jsonb, text, numeric, numeric
) from public, anon, authenticated;
grant execute on function public.customer_submit_quoted_delivery_order(
  uuid, text, text, text, text, text, text, text, numeric, numeric,
  timestamptz, text, text, numeric, jsonb, text, numeric, numeric
) to service_role;

notify pgrst, 'reload schema';
commit;
