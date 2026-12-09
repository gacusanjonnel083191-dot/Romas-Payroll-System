-- Shared staff acknowledgement; no existing message, invoice, or sale is rewritten.
alter table public.customer_order_messages add column if not exists read_by_staff_at timestamptz;

create index if not exists customer_order_chat_unread_idx
  on public.customer_order_messages (order_id, created_at, id)
  where sender = 'customer' and read_by_staff_at is null;

create or replace function public.customer_order_chat_alerts()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with attention as (
    select m.order_id, count(*)::int as "unreadCount", max(m.created_at) as last_at
    from public.customer_order_messages m
    where m.sender='customer' and m.read_by_staff_at is null
      and not exists (
        select 1 from public.customer_order_messages reply
        where reply.order_id=m.order_id and reply.sender='staff'
          and (reply.created_at,reply.id)>(m.created_at,m.id)
      )
      and not exists (
        select 1 from public.customer_orders linked
        join public.event_preorder_messages old
          on old.preorder_id=linked.event_preorder_id and old.sender='customer'
          and old.created_at=m.created_at and old.body=m.body
        where linked.id=m.order_id and old.read_by_staff_at is not null
      )
    group by m.order_id
  ), newest as (
    select a."unreadCount", o.id as "orderId", o.event_preorder_id as "eventId",
      o.customer_name as "customerName", o.scheduled_at as "scheduledAt", o.order_code as "orderCode",
      (select i.invoice_number from public.customer_order_retail_invoices i
        where i.order_id=o.id and i.status='active' limit 1) as "invoiceNumber"
    from attention a join public.customer_orders o on o.id=a.order_id
    order by a.last_at desc, a.order_id limit 200
  )
  select jsonb_build_object('chats',coalesce((select jsonb_agg(to_jsonb(newest)) from newest),'[]'::jsonb),
    'unreadCount',coalesce((select sum("unreadCount") from attention),0))
$$;

revoke all on function public.customer_order_chat_alerts() from public, anon, authenticated;
grant execute on function public.customer_order_chat_alerts() to service_role;
grant update (read_by_staff_at) on public.customer_order_messages to service_role;
notify pgrst, 'reload schema';
