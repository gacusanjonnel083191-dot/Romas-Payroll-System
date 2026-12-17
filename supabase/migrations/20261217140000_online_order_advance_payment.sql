-- An advance is money received against a regular online order, not a second sale.
alter table public.customer_orders
  add column advance_payment_amount numeric(12,2) not null default 0,
  add column advance_payment_method text,
  add column advance_payment_reference text,
  add column advance_payment_version integer not null default 0,
  add constraint online_advance_consistent check (
    (advance_payment_amount = 0 and advance_payment_method is null and advance_payment_reference is null)
    or (advance_payment_amount > 0 and advance_payment_amount < total
        and event_preorder_id is null
        and (status not in ('cancelled','declined') or payment_status = 'refunded')
        and advance_payment_method is not null)
  );

create unique index customer_orders_unique_advance_reference
  on public.customer_orders(advance_payment_method, lower(advance_payment_reference))
  where advance_payment_reference is not null;

create function public.customer_record_order_advance(
  p_order_id uuid, p_amount numeric, p_method text, p_reference text,
  p_actor uuid, p_expected_version integer, p_return boolean
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  o public.customer_orders%rowtype;
  ref text := nullif(btrim(p_reference), '');
  audit_note text;
begin
  if not exists (select 1 from public.admin_users a join public.customer_order_staff_permissions s
      on s.admin_user_id=a.id and s.access_level='full' where a.id=p_actor and a.is_active=true) then
    raise exception 'Authorized ordering staff only';
  end if;
  if p_method is null or p_method not in ('Cash','GCash','Maya','Bank Transfer','QR PH')
    or (p_method='Cash' and ref is not null)
    or (p_method<>'Cash' and (ref is null or length(ref)>120)) then
    raise exception 'Valid payment method and reference required';
  end if;
  if p_amount is null or not (p_amount > 0 and p_amount <= 9999999999.99)
    or p_amount is distinct from round(p_amount,2) or p_return is null then
    raise exception 'Invalid advance amount';
  end if;
  select * into o from public.customer_orders where id=p_order_id for update;
  if not found or o.event_preorder_id is not null or o.advance_payment_version is distinct from p_expected_version
     or o.payment_status is distinct from 'unpaid'
     or o.status not in ('accepted','preparing','ready','out_for_delivery','completed')
     or not exists (select 1 from public.customer_order_retail_invoices i
          where i.order_id=o.id and i.status='active' and i.total=o.total) then
    raise exception 'Refresh order before recording an advance';
  end if;
  if p_return then
    if o.advance_payment_amount is distinct from p_amount then raise exception 'Advance return must match amount received'; end if;
    update public.customer_orders set advance_payment_amount=0, advance_payment_method=null,
      advance_payment_reference=null, advance_payment_version=o.advance_payment_version+1, updated_at=now() where id=o.id;
    audit_note := 'Advance returned: PHP ';
  else
    if o.advance_payment_amount <> 0 or p_amount >= o.total then raise exception 'Advance must be below total and not already recorded'; end if;
    update public.customer_orders set advance_payment_amount=p_amount, advance_payment_method=p_method,
      advance_payment_reference=ref, advance_payment_version=o.advance_payment_version+1, updated_at=now() where id=o.id;
    audit_note := 'Advance received: PHP ';
  end if;
  insert into public.customer_order_events(order_id,actor,actor_admin_user_id,old_status,new_status,note)
    values(o.id,'staff',p_actor,o.status,o.status,audit_note||p_amount::text||' ('||p_method||coalesce(', ref. '||ref,'')||')');
  return o.advance_payment_version+1;
end;
$$;

-- Require the amount staff actually verified and use the existing once-per-order sale.
create function public.customer_settle_order_balance(
  p_order_id uuid, p_method text, p_reference text, p_actor uuid,
  p_expected_amount numeric, p_expected_advance_version integer
) returns table (sale_id uuid,reused boolean) language plpgsql security invoker set search_path = '' as $$
declare
  o public.customer_orders%rowtype;
  r record;
  balance numeric;
begin
  select * into o from public.customer_orders where id=p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  balance := o.total - o.advance_payment_amount;
  if (p_expected_amount is not null and p_expected_amount is distinct from balance)
    or (p_expected_advance_version is not null and p_expected_advance_version is distinct from o.advance_payment_version)
    or (o.advance_payment_version > 0 and (p_expected_amount is null or p_expected_advance_version is null)) then
    raise exception 'Balance changed; refresh the order';
  end if;
  if o.advance_payment_reference is not null and p_method=o.advance_payment_method
    and lower(btrim(p_reference))=lower(o.advance_payment_reference) then
    raise exception 'Advance reference cannot be used for the remaining payment';
  end if;
  select * into r from public.customer_record_paid_sale(p_order_id,p_method,p_reference,p_actor);
  if not r.reused and o.advance_payment_amount > 0 then
    insert into public.customer_order_events(order_id,actor,actor_admin_user_id,old_status,new_status,note)
      values(o.id,'staff',p_actor,o.status,o.status,concat('Balance received: PHP ',balance,
        ' (',p_method,'); prior advance PHP ',o.advance_payment_amount,' (',o.advance_payment_method,')'));
  end if;
  return query select r.sale_id,r.reused;
end;
$$;

revoke all on function public.customer_record_order_advance(uuid,numeric,text,text,uuid,integer,boolean),
  public.customer_settle_order_balance(uuid,text,text,uuid,numeric,integer) from public, anon, authenticated;
grant execute on function public.customer_record_order_advance(uuid,numeric,text,text,uuid,integer,boolean),
  public.customer_settle_order_balance(uuid,text,text,uuid,numeric,integer) to service_role;
notify pgrst, 'reload schema';
