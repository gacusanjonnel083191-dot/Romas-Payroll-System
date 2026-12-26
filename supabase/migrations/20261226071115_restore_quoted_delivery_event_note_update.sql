-- The trusted checkout RPC updates only its just-inserted event note before commit.
-- Keep audit event status/actor and all customer-facing roles unchanged.
grant update (note) on table public.customer_order_events to service_role;
