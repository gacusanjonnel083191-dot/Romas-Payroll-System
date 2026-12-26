-- Staging draft. No records are rewritten by migration.
create table public.customer_cart_revisions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.customer_orders(id),
  base_updated_at timestamptz not null,
  items jsonb not null check (jsonb_typeof(items)='array'),
  subtotal numeric(12,2) not null check (subtotal>=0),
  state text not null check (state in ('pending','applied','declined')),
  created_at timestamptz not null default clock_timestamp(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.admin_users(id),
  previous_invoice jsonb
);
alter table public.customer_cart_revisions enable row level security;
revoke all on public.customer_cart_revisions from public, anon, authenticated;
grant select,insert,update on public.customer_cart_revisions to service_role;
create index customer_cart_revisions_order_time_idx on public.customer_cart_revisions(order_id,created_at desc);
create unique index customer_cart_revisions_one_pending on public.customer_cart_revisions(order_id) where state='pending';

create function public.customer_change_cart(
  p_order_id uuid, p_operation text, p_access_hash text,
  p_version timestamptz, p_items jsonb, p_revision_id uuid, p_staff_id uuid, p_expected_mode text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  o public.customer_orders%rowtype;
  r public.customer_cart_revisions%rowtype;
  inv public.customer_order_retail_invoices%rowtype;
  local_now timestamp;
  day date;
  cutoff timestamp;
  count_items int;
  unique_items int;
  sum_items numeric;
  valid_items boolean;
  invoice_items jsonb;
begin
  if p_operation is null or p_operation not in ('submit','approve','decline') then
    raise exception 'Invalid cart operation';
  end if;
  select * into o from public.customer_orders where id=p_order_id for update;
  if not found or o.event_preorder_id is not null then raise exception 'Order not found'; end if;

  if p_operation='submit' then
    if p_access_hash is null or o.access_token_hash is distinct from p_access_hash then raise exception 'Order not found'; end if;
    if o.updated_at is distinct from p_version then raise exception 'Order changed. Refresh and review again.'; end if;
    if exists(select 1 from public.customer_cart_revisions where order_id=o.id and state='pending') then
      raise exception 'A revised cart already awaits staff review.';
    end if;
  else
    if p_staff_id is null or not exists (
      select 1 from public.customer_order_staff_permissions p join public.admin_users a on a.id=p.admin_user_id
      where a.id=p_staff_id and a.is_active and p.access_level='full'
    ) then raise exception 'Full staff permission is required'; end if;
    select * into r from public.customer_cart_revisions where id=p_revision_id and order_id=o.id and state='pending' for update;
    if not found then raise exception 'This revision is no longer pending'; end if;
    if p_operation='decline' then
      update public.customer_cart_revisions set state='declined', reviewed_by=p_staff_id, reviewed_at=clock_timestamp() where id=r.id;
      return jsonb_build_object('state','declined');
    end if;
    if o.updated_at is distinct from r.base_updated_at then raise exception 'Order changed since the customer requested this revision'; end if;
    p_items := r.items;
  end if;

  if o.status not in ('pending_confirmation','accepted') then raise exception 'This order can no longer be edited'; end if;
  local_now := clock_timestamp() at time zone 'Asia/Manila';
  day := (o.scheduled_at at time zone 'Asia/Manila')::date;
  cutoff := (day-1) + time '17:00';
  if extract(isodow from day)=7 then cutoff := (day-2) + time '16:00'; end if;
  if local_now >= cutoff then raise exception 'The order edit cutoff has passed'; end if;

  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Invalid cart'; end if;
  select count(*),count(distinct i.id),sum(i.quantity*i.price),
    bool_and(coalesce(nullif(btrim(i.id),'') is not null and nullif(btrim(i.name),'') is not null
      and nullif(btrim(i."unitLabel"),'') is not null and i.quantity between 1 and 999
      and i.price between 0 and 1000000 and i.price=round(i.price,2) and i."piecesPerUnit">0,false))
  into count_items,unique_items,sum_items,valid_items
  from jsonb_to_recordset(p_items) as i(id text,name text,quantity int,price numeric,"unitLabel" text,"piecesPerUnit" int);
  if count_items not between 1 and 30 or count_items<>unique_items or not coalesce(valid_items,false)
    or sum_items is null or sum_items>1000000 then raise exception 'Invalid cart'; end if;

  if p_operation='submit' and p_expected_mode is distinct from
    (case when o.status='accepted' or o.payment_status<>'unpaid' or coalesce(o.advance_payment_amount,0)<>0
      or o.paid_at is not null or o.refunded_at is not null then 'staff_review' else 'direct' end)
  then raise exception 'Order status changed. Refresh and review again.'; end if;

  if p_operation='submit' and (o.status='accepted' or o.payment_status<>'unpaid' or coalesce(o.advance_payment_amount,0)<>0 or o.paid_at is not null or o.refunded_at is not null) then
    insert into public.customer_cart_revisions(order_id,base_updated_at,items,subtotal,state)
      values(o.id,o.updated_at,p_items,sum_items,'pending') returning * into r;
    insert into public.customer_order_messages(order_id,sender,body)
      values(o.id,'customer','A revised cart is waiting for your review. The confirmed order has not changed.');
    return jsonb_build_object('state','pending','id',r.id,'total',sum_items+o.delivery_fee);
  end if;

  if o.payment_status<>'unpaid' or coalesce(o.advance_payment_amount,0)<>0 or o.paid_at is not null or o.refunded_at is not null then
    raise exception 'Payment is recorded. This revision requires separate payment handling.';
  end if;
  select * into inv from public.customer_order_retail_invoices where order_id=o.id for update;
  if o.status='accepted' and (p_operation<>'approve' or inv.id is null or inv.status<>'active' or inv.total<>o.total) then
    raise exception 'The confirmed invoice requires review before applying this cart';
  end if;
  if o.status='pending_confirmation' and inv.id is not null then raise exception 'An invoice already exists for this order'; end if;
  if inv.id is not null then
    invoice_items := jsonb_build_object('invoice_number',inv.invoice_number,'items',inv.items,'subtotal',inv.subtotal,'delivery_fee',inv.delivery_fee,'total',inv.total);
  end if;

  delete from public.customer_order_items where order_id=o.id;
  insert into public.customer_order_items(order_id,product_id,product_name,quantity,unit_label,pieces_per_unit,unit_price)
  select o.id,i.id,i.name,i.quantity,i."unitLabel",i."piecesPerUnit",i.price
  from jsonb_to_recordset(p_items) as i(id text,name text,quantity int,price numeric,"unitLabel" text,"piecesPerUnit" int);
  update public.customer_orders set subtotal=sum_items,updated_at=clock_timestamp() where id=o.id;
  if inv.id is not null then
    update public.customer_order_retail_invoices set items=(
      select jsonb_agg(to_jsonb(i) - 'id' - 'order_id' order by i.id)
      from public.customer_order_items i where i.order_id=o.id
    ),subtotal=sum_items,total=sum_items+o.delivery_fee where id=inv.id;
  end if;
  if p_operation='approve' then
    update public.customer_cart_revisions set state='applied',reviewed_by=p_staff_id,reviewed_at=clock_timestamp(),previous_invoice=invoice_items where id=r.id;
  else
    insert into public.customer_cart_revisions(order_id,base_updated_at,items,subtotal,state) values(o.id,o.updated_at,p_items,sum_items,'applied');
  end if;
  insert into public.customer_order_events(order_id,actor,actor_admin_user_id,old_status,new_status,note)
    values(o.id,case when p_operation='approve' then 'staff' else 'customer' end,p_staff_id,o.status,o.status,'Order cart updated');
  return jsonb_build_object('state','applied','total',sum_items+o.delivery_fee);
end
$$;
revoke all on function public.customer_change_cart(uuid,text,text,timestamptz,jsonb,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.customer_change_cart(uuid,text,text,timestamptz,jsonb,uuid,uuid,text) to service_role;
