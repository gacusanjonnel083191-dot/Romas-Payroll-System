-- Isolated event quote inbox. No POS, regular order, invoice or inventory triggers.
create table if not exists public.event_preorders (
  id uuid primary key default gen_random_uuid(),
  request_key uuid not null unique,
  token_hash text not null check (token_hash ~ '^[a-f0-9]{64}$'),
  customer_name text not null check (char_length(customer_name) between 2 and 120),
  customer_phone text not null check (char_length(customer_phone) between 10 and 20),
  occasion text not null,
  package_id text not null,
  guest_count integer not null check (guest_count between 20 and 120),
  event_date date not null,
  event_time time,
  design text not null check (design in ('regular','customized')),
  fulfillment text not null check (fulfillment in ('pickup','delivery')),
  venue text not null default '',
  municipality text not null default '',
  latitude numeric(9,6), longitude numeric(9,6),
  customer_note text not null default '' check (char_length(customer_note)<=700),
  staff_note text not null default '' check (char_length(staff_note)<=700),
  add_ons jsonb not null default '[]'::jsonb,
  recipe_snapshot jsonb not null default '[]'::jsonb,
  reference_cents integer check (reference_cents>=0),
  road_km numeric(7,3) check (road_km between 0 and 100),
  delivery_fee_cents integer check (delivery_fee_cents>=0),
  dispatch_location text,
  quote_base_cents integer check (quote_base_cents>0),
  quote_design_cents integer check (quote_design_cents>=0),
  quote_addon_cents integer check (quote_addon_cents>=0),
  quote_total_cents integer check (quote_total_cents>0),
  quote_details text not null default '' check (char_length(quote_details)<=700),
  status text not null default 'requested' check (status in ('requested','quoted','closed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid,
  quoted_at timestamptz,
  quoted_by uuid,
  check ((latitude is null)=(longitude is null)),
  check (status<>'quoted' or (
    quote_base_cents is not null and quote_design_cents is not null and quote_addon_cents is not null
    and delivery_fee_cents is not null and quote_total_cents is not null
    and quote_total_cents=quote_base_cents+quote_design_cents+quote_addon_cents+delivery_fee_cents
    and quoted_at is not null
  ))
);
create table if not exists public.event_preorder_messages (
  id uuid primary key default gen_random_uuid(),
  preorder_id uuid not null references public.event_preorders(id) on delete cascade,
  sender text not null check (sender in ('customer','staff')),
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now(),
  read_by_staff_at timestamptz,
  sender_admin_user_id uuid
);
create index if not exists event_preorders_new_idx on public.event_preorders(created_at desc) where reviewed_at is null and status='requested';
create index if not exists event_preorders_created_idx on public.event_preorders(created_at desc);
create index if not exists event_preorder_messages_thread_idx on public.event_preorder_messages(preorder_id,created_at);
create index if not exists event_preorder_messages_unread_idx on public.event_preorder_messages(preorder_id) where sender='customer' and read_by_staff_at is null;
alter table public.event_preorders enable row level security;
alter table public.event_preorder_messages enable row level security;
revoke all on public.event_preorders, public.event_preorder_messages from public, anon, authenticated;
grant select,insert,update on public.event_preorders, public.event_preorder_messages to service_role;
notify pgrst, 'reload schema';
