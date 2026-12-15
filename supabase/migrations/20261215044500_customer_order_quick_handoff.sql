-- Physical fulfillment is a separate action from recording a sale.
create function public.customer_finish_staff_handoff(
  p_order_id uuid, p_expected_status text, p_expected_fulfillment text, p_actor_admin_user_id uuid
) returns boolean language plpgsql security invoker set search_path=''
as $$
declare
  v_order public.customer_orders%rowtype;
begin
  if p_actor_admin_user_id is null or p_expected_fulfillment is null
    or p_expected_fulfillment not in ('pickup','delivery') then return false; end if;

  select * into v_order from public.customer_orders where id=p_order_id for update;
  if not found or v_order.status is distinct from p_expected_status
    or v_order.fulfillment_type is distinct from p_expected_fulfillment
    or v_order.status not in ('accepted','preparing','ready','out_for_delivery')
    or (v_order.fulfillment_type='pickup' and v_order.status='out_for_delivery')
    or coalesce(v_order.payment_status,'') not in ('unpaid','paid')
    or v_order.scheduled_at is null
    or (v_order.scheduled_at at time zone 'Asia/Manila')::date > (now() at time zone 'Asia/Manila')::date
    or not exists (select 1 from public.customer_order_retail_invoices i where i.order_id=p_order_id and i.status='active')
    then return false;
  end if;

  update public.customer_orders set status='completed',updated_at=now() where id=v_order.id;
  insert into public.customer_order_events(order_id,actor,actor_admin_user_id,old_status,new_status,note)
  values(v_order.id,'staff',p_actor_admin_user_id,v_order.status,'completed',
    case when v_order.fulfillment_type='pickup' then 'Staff confirmed pickup handoff.' else 'Staff confirmed delivery handoff.' end);
  return true;
end;
$$;
revoke all on function public.customer_finish_staff_handoff(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.customer_finish_staff_handoff(uuid,text,text,uuid) to service_role;
notify pgrst,'reload schema';
