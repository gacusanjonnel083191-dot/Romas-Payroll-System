-- DRAFT FOR SEPARATE PRODUCTION REVIEW. Do not apply until the full workflow and
-- competing invoice payment paths pass local transaction and regression tests.
create table public.equipment_buyback_templates (
  id uuid primary key default gen_random_uuid(),
  equipment_type text not null check (equipment_type in ('rolling_cart','kiosk')),
  version text not null unique,
  components jsonb not null default '[]'::jsonb,
  source_reference text,
  status text not null default 'draft' check (status in ('draft','approved','retired')),
  prepared_by uuid not null,
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status='approved' and approved_by is not null and approved_at is not null)
    or status<>'approved')
);

create table public.equipment_buybacks (
  id uuid primary key default gen_random_uuid(),
  reseller_id uuid not null references public.resellers(id) on delete restrict,
  template_id uuid references public.equipment_buyback_templates(id) on delete restrict,
  equipment_type text not null check (equipment_type in ('rolling_cart','kiosk')),
  equipment_identifier text not null,
  status text not null default 'draft' check (status in ('draft','for_approval','approved','settled','reversed')),
  form_data jsonb not null default '{}'::jsonb,
  approved_snapshot jsonb,
  approved_amount numeric(12,2),
  approval_reason text,
  approval_expires_on date,
  reseller_acceptance_reference text,
  accepted_at timestamptz,
  turnover_reference text,
  turnover_at timestamptz,
  payout_reference text,
  payout_method text,
  payout_amount numeric(12,2),
  settlement_request_id uuid unique,
  settlement_payload jsonb,
  settled_at timestamptz,
  prepared_by uuid not null,
  submitted_by uuid,
  approved_by uuid,
  approved_at timestamptz,
  settled_by uuid,
  reversed_at timestamptz,
  reversed_by uuid,
  reversal_reason text,
  reversal_request_id uuid unique,
  recovery_method text,
  recovery_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (approved_amount is null or approved_amount>=0),
  check (payout_amount is null or payout_amount>=0),
  check (status not in ('approved','settled') or (approved_snapshot is not null and approved_by is not null and approved_amount is not null)),
  check (status<>'settled' or (reseller_acceptance_reference is not null and turnover_reference is not null and settled_at is not null))
);
create index equipment_buybacks_reseller_idx on public.equipment_buybacks(reseller_id,created_at desc);

create table public.equipment_buyback_events (
  id uuid primary key default gen_random_uuid(),
  buyback_id uuid not null references public.equipment_buybacks(id) on delete restrict,
  event_type text not null,
  actor_id uuid not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index equipment_buyback_events_case_idx on public.equipment_buyback_events(buyback_id,created_at);

create table public.equipment_buyback_allocations (
  id uuid primary key default gen_random_uuid(),
  buyback_id uuid not null references public.equipment_buybacks(id) on delete restrict,
  obligation_kind text not null check (obligation_kind in ('invoice','cart_loan','reseller_obligation')),
  obligation_id uuid not null,
  amount numeric(12,2) not null check (amount>0),
  priority integer not null check (priority>0),
  posted_at timestamptz not null default now(),
  unique (buyback_id,obligation_kind,obligation_id),
  unique (buyback_id,priority)
);

-- Existing schema has no refundable-credit ledger. Credits must be separately
-- evidenced and owner-verified before an approved offer can use them.
create table public.equipment_buyback_credits (
  id uuid primary key default gen_random_uuid(),
  reseller_id uuid not null references public.resellers(id) on delete restrict,
  source_reference text not null unique,
  amount numeric(12,2) not null check (amount>0),
  reason text not null,
  status text not null default 'pending' check (status in ('pending','verified','applied','void')),
  verified_by uuid,
  verified_at timestamptz,
  applied_buyback_id uuid references public.equipment_buybacks(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (status<>'verified' or (verified_by is not null and verified_at is not null)),
  check (status<>'applied' or applied_buyback_id is not null)
);

create table public.equipment_buyback_expenses (
  id uuid primary key default gen_random_uuid(),
  buyback_id uuid not null references public.equipment_buybacks(id) on delete restrict,
  kind text not null check (kind in ('refurbishment','transportation')),
  expense_date date not null,
  description text not null,
  amount numeric(12,2) not null check (amount>0),
  payment_method text not null,
  supplier text not null,
  receipt_reference text not null,
  approval_status text not null default 'pending' check (approval_status in ('pending','approved','rejected','void')),
  entered_by uuid not null,
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (buyback_id,kind,receipt_reference)
);

create table public.equipment_buyback_resales (
  buyback_id uuid primary key references public.equipment_buybacks(id) on delete restrict,
  status text not null default 'acquired' check (status in ('acquired','under_refurbishment','ready_for_resale','sold','reversed')),
  comparable_market_value numeric(12,2),
  asking_price numeric(12,2),
  below_target_reason text,
  below_target_approved_by uuid,
  buyer_name text,
  sold_on date,
  sold_price numeric(12,2),
  payment_method text,
  payment_reference text,
  updated_at timestamptz not null default now(),
  check (status<>'sold' or (buyer_name is not null and sold_on is not null and sold_price is not null and payment_method is not null))
);

-- Existing payment constraints do not recognize this dedicated noncash method.
alter table public.reseller_obligation_payments drop constraint reseller_obligation_payments_method_check;
alter table public.reseller_obligation_payments add constraint reseller_obligation_payments_method_check
  check (payment_method in ('Cash','GCash','Bank Transfer','Check','Other','Equipment Buyback Offset'));
alter table public.rolling_cart_payments drop constraint rolling_cart_payments_method_check;
alter table public.rolling_cart_payments add constraint rolling_cart_payments_method_check
  check (method in ('Cash','GCash','Bank Transfer','Other','Equipment Buyback Offset'));

alter table public.equipment_buyback_templates enable row level security;
alter table public.equipment_buybacks enable row level security;
alter table public.equipment_buyback_events enable row level security;
alter table public.equipment_buyback_allocations enable row level security;
alter table public.equipment_buyback_credits enable row level security;
alter table public.equipment_buyback_expenses enable row level security;
alter table public.equipment_buyback_resales enable row level security;
revoke all on public.equipment_buyback_templates, public.equipment_buybacks,
  public.equipment_buyback_events, public.equipment_buyback_allocations,
  public.equipment_buyback_credits,
  public.equipment_buyback_expenses, public.equipment_buyback_resales
  from public,anon,authenticated;

-- Names and roles are never accepted from the client. These immutable Auth IDs
-- must still match active admin_users records at the time of every RPC.
create function public.equipment_buyback_access() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_id uuid := auth.uid(); v_owner boolean; v_staff boolean;
begin
  select coalesce(bool_or(a.auth_user_id='59d5c160-a49c-4fa4-8661-acc05435241e'::uuid and a.role='owner'),false),
         coalesce(bool_or(a.auth_user_id in ('cdafea6e-87c2-49b1-bb62-8480d2cbd27f'::uuid,'acb09671-248b-40df-8e20-346a1f46f702'::uuid)),false)
    into v_owner,v_staff
  from public.admin_users a where a.auth_user_id=v_id and a.is_active=true;
  return jsonb_build_object('can_read',v_owner or v_staff,'can_prepare',v_owner or v_staff,'can_approve',v_owner);
end; $$;
revoke all on function public.equipment_buyback_access() from public,anon;
grant execute on function public.equipment_buyback_access() to authenticated;

-- This read returns only the buyback's own tables, never general reseller rows.
create function public.equipment_buyback_workspace() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not (public.equipment_buyback_access()->>'can_read')::boolean then
    raise exception 'Equipment buyback access denied';
  end if;
  return jsonb_build_object(
    'templates',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'type',t.equipment_type,
      'version',t.version,'components',t.components,'approved',t.status='approved',
      'status',t.status,'source_reference',t.source_reference) order by t.created_at desc)
      from public.equipment_buyback_templates t where t.status<>'retired'),'[]'::jsonb),
    'records',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'reseller_id',b.reseller_id,
      'template_id',b.template_id,
      'equipment_type',b.equipment_type,'equipment_identifier',b.equipment_identifier,
      'status',b.status,'form_data',b.form_data,'approved_snapshot',b.approved_snapshot,
      'approved_amount',b.approved_amount,'approval_expires_on',b.approval_expires_on,
      'created_at',b.created_at,'prepared_by',b.prepared_by) order by b.created_at desc)
      from public.equipment_buybacks b),'[]'::jsonb),
    'resellers',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name)
      order by r.name) from public.resellers r where coalesce(r.is_active,true)),'[]'::jsonb));
end; $$;
revoke all on function public.equipment_buyback_workspace() from public,anon;
grant execute on function public.equipment_buyback_workspace() to authenticated;

-- Read a selected reseller's mother-account scope and the latest balances.
-- A legacy obligation is eligible only when its own status and payment ledger
-- reconcile; invoices with known void/deletion markers are excluded.
create function public.equipment_buyback_obligations(p_reseller_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_account uuid; v_ids uuid[]; v_rows jsonb; v_credits jsonb;
begin
  if not (public.equipment_buyback_access()->>'can_read')::boolean then
    raise exception 'Equipment buyback access denied';
  end if;
  select reseller_account_id into v_account from public.resellers where id=p_reseller_id and coalesce(is_active,true);
  if not found then raise exception 'Reseller not found'; end if;
  select array_agg(id) into v_ids from public.resellers
    where id=p_reseller_id or (v_account is not null and reseller_account_id=v_account);
  select coalesce(jsonb_agg(x order by x->>'due_date',x->>'id'),'[]'::jsonb) into v_rows from (
    select jsonb_build_object('id',i.id,'kind','invoice','reseller_id',i.reseller_id,
      'label',coalesce(i.invoice_number,i.id::text),'balance',round(i.total_amount-coalesce(i.paid_amount,0),2),
      'due_date',i.due_date,
      'verified',round(coalesce(p.paid,0),2)=round(coalesce(i.paid_amount,0),2),
      'disputed',coalesce(d.disputed,false)) x
    from public.delivery_invoices i
    left join lateral (select sum(amount) paid from public.reseller_payments
      where invoice_id=i.id) p on true
    left join lateral (select true disputed from public.reseller_disputes
      where invoice_id=i.id and status='pending' limit 1) d on true
    where i.reseller_id=any(v_ids)
      and i.status not in ('void','voided','cancelled','deleted')
      and i.invoice_deletion_request_id is null
      and round(coalesce(i.total_amount,0)-coalesce(i.paid_amount,0),2)>0
    union all
    select jsonb_build_object('id',l.id,'kind','cart_loan','reseller_id',l.reseller_id,
      'label',l.cart_identifier,'balance',l.balance,'due_date',l.first_due_date,
      'verified',true,'disputed',false) x
    from public.rolling_cart_loans l where l.borrower_type='reseller' and l.reseller_id=any(v_ids) and l.balance>0
    union all
    select jsonb_build_object('id',o.id,'kind','reseller_obligation','reseller_id',o.reseller_id,
      'label',o.description,'balance',round(o.original_amount-coalesce(p.paid,0),2),
      'due_date',o.due_date,'verified',
        (o.status=case when coalesce(p.paid,0)=0 then 'open' else 'partial' end
         and coalesce(p.paid,0)<o.original_amount),
      'disputed',false) x
    from public.reseller_obligations o
    left join lateral (select sum(amount) paid from public.reseller_obligation_payments
      where obligation_id=o.id and status='active') p on true
    where (o.reseller_id=any(v_ids) or (v_account is not null and o.reseller_account_id=v_account))
      and o.status in ('open','partial')
      and round(o.original_amount-coalesce(p.paid,0),2)>0
  ) q;
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'reseller_id',c.reseller_id,
    'source_reference',c.source_reference,'amount',c.amount) order by c.created_at),'[]'::jsonb)
    into v_credits from public.equipment_buyback_credits c
    where c.reseller_id=any(v_ids) and c.status='verified';
  return jsonb_build_object('obligations',v_rows,'credits',v_credits,'outlet_ids',to_jsonb(v_ids),
    'pending_credits',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,
      'reseller_id',c.reseller_id,'source_reference',c.source_reference,'amount',c.amount,
      'reason',c.reason) order by c.created_at)
      from public.equipment_buyback_credits c where c.reseller_id=any(v_ids)
        and c.status='pending'),'[]'::jsonb));
end; $$;
revoke all on function public.equipment_buyback_obligations(uuid) from public,anon;
grant execute on function public.equipment_buyback_obligations(uuid) to authenticated;

create function public.equipment_buyback_submit_credit(
  p_reseller_id uuid,p_source_reference text,p_amount numeric,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  if not (public.equipment_buyback_access()->>'can_prepare')::boolean then
    raise exception 'Equipment buyback access denied'; end if;
  if not exists(select 1 from public.resellers where id=p_reseller_id and coalesce(is_active,true)) or
    length(trim(coalesce(p_source_reference,'')))<5 or
    p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) or
    length(trim(coalesce(p_reason,'')))<10 then
    raise exception 'Document a valid refundable credit and source'; end if;
  insert into public.equipment_buyback_credits(reseller_id,source_reference,amount,reason)
    values(p_reseller_id,trim(p_source_reference),p_amount,trim(p_reason)) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.equipment_buyback_submit_credit(uuid,text,numeric,text) from public,anon;
grant execute on function public.equipment_buyback_submit_credit(uuid,text,numeric,text) to authenticated;

create function public.equipment_buyback_review_credit(p_id uuid,p_approve boolean,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_credit public.equipment_buyback_credits%rowtype;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner approval required'; end if;
  select * into v_credit from public.equipment_buyback_credits where id=p_id for update;
  if not found or v_credit.status<>'pending' then raise exception 'Pending credit not found'; end if;
  if p_approve is null or (not p_approve and length(trim(coalesce(p_reason,'')))<10) then
    raise exception 'Credit decision or rejection reason required'; end if;
  update public.equipment_buyback_credits set status=case when p_approve then 'verified' else 'void' end,
    verified_by=auth.uid(),verified_at=now() where id=p_id;
  return jsonb_build_object('credit_id',p_id,'status',case when p_approve then 'verified' else 'void' end);
end; $$;
revoke all on function public.equipment_buyback_review_credit(uuid,boolean,text) from public,anon;
grant execute on function public.equipment_buyback_review_credit(uuid,boolean,text) to authenticated;

create schema if not exists private;
create function private.equipment_buyback_validate_template(p_type text,p_components jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare required text[]; item jsonb; child jsonb; seen_ids text[] := '{}';
  seen_names text[] := '{}'; seen_child_names text[] := '{}'; item_name text; item_id text; item_cost numeric;
  child_id text; child_cost numeric; expected_life integer; expected_child_life integer;
begin
  required := case p_type
    when 'rolling_cart' then array['Main structure','Glass display cabinet','Roof','Flooring','Tarpaulin','Paint','Tires','Solar light','Storage locks, handles and hinges','Sliding door rollers','Wheel bearings','Wheel rims','Storage shelves']
    when 'kiosk' then array['Main structure','Glass panels','Shelves and internal supports','Storage compartments','Countertop','Sliding doors','Locks, handles and hinges','Paint and exterior finish','Tarpaulins and branding stickers','Lighting','Electrical wiring and switches','Wheels and casters']
    else null end;
  if required is null or jsonb_typeof(p_components)<>'array' or jsonb_array_length(p_components)<>array_length(required,1)
    then raise exception 'Complete approved component list required'; end if;
  for item in select value from jsonb_array_elements(p_components) loop
    item_name:=item->>'name'; item_id:=item->>'id';
    if item_name is null or not item_name=any(required) or item_name=any(seen_names)
      or nullif(trim(item_id),'') is null or item_id=any(seen_ids)
      then raise exception 'Invalid or duplicate component'; end if;
    seen_names:=array_append(seen_names,item_name); seen_ids:=array_append(seen_ids,item_id);
    expected_life:=case
      when item_name in ('Main structure','Glass display cabinet','Glass panels','Shelves and internal supports','Storage compartments','Wheel rims','Storage shelves','Wheels and casters') then 36
      when item_name='Roof' then 16
      when item_name in ('Countertop','Sliding doors','Paint and exterior finish','Tarpaulins and branding stickers') then 24
      else 12 end;
    if (item->>'life')::integer is distinct from expected_life then
      raise exception 'Unapproved useful life'; end if;
    if (item->>'cost') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' then
      raise exception 'Invalid fabrication cost'; end if;
    item_cost:=(item->>'cost')::numeric;
    if item_cost<=0 or item->>'cost_basis' not in ('actual','reference')
      or nullif(trim(item->>'evidence'),'') is null then
      raise exception 'Documented positive fabrication cost required'; end if;
    if item ? 'children' then
      if jsonb_typeof(item->'children')<>'array' or jsonb_array_length(item->'children')=0 then
        raise exception 'Invalid subcomponent list'; end if;
      for child in select value from jsonb_array_elements(item->'children') loop
        child_id:=child->>'id';
        if nullif(trim(child_id),'') is null or child_id=any(seen_ids)
          or nullif(trim(child->>'name'),'') is null or child->>'name'=any(seen_child_names)
          then raise exception 'Invalid or duplicate subcomponent'; end if;
        seen_ids:=array_append(seen_ids,child_id);
        seen_child_names:=array_append(seen_child_names,child->>'name');
        expected_child_life:=case when child->>'name'=any(required) then
          case when child->>'name' in ('Main structure','Glass display cabinet','Glass panels','Shelves and internal supports','Storage compartments','Wheel rims','Storage shelves','Wheels and casters') then 36
            when child->>'name'='Roof' then 16
            when child->>'name' in ('Countertop','Sliding doors','Paint and exterior finish','Tarpaulins and branding stickers') then 24
            else 12 end
          else expected_life end;
        if child ? 'life' and (child->>'life')::integer is distinct from expected_child_life then
          raise exception 'Unapproved subcomponent useful life'; end if;
        if (child->>'cost') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' then raise exception 'Invalid subcomponent cost'; end if;
        child_cost:=(child->>'cost')::numeric;
        if child_cost<=0 or child->>'cost_basis' not in ('actual','reference')
          or nullif(trim(child->>'evidence'),'') is null then
          raise exception 'Documented positive subcomponent cost required'; end if;
      end loop;
    end if;
  end loop;
end; $$;
revoke all on function private.equipment_buyback_validate_template(text,jsonb) from public,anon,authenticated;

create function public.equipment_buyback_save_template_draft(
  p_id uuid,p_type text,p_version text,p_components jsonb,p_source_reference text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_template public.equipment_buyback_templates%rowtype;
begin
  if not (public.equipment_buyback_access()->>'can_prepare')::boolean then
    raise exception 'Equipment buyback access denied'; end if;
  if p_type not in ('rolling_cart','kiosk') or nullif(trim(p_version),'') is null
    or length(p_version)>80 or jsonb_typeof(p_components)<>'array' then
    raise exception 'Invalid template draft'; end if;
  if p_id is null then
    insert into public.equipment_buyback_templates(equipment_type,version,components,source_reference,prepared_by)
    values(p_type,trim(p_version),p_components,nullif(trim(p_source_reference),''),auth.uid())
    returning id into v_id;
  else
    select * into v_template from public.equipment_buyback_templates where id=p_id for update;
    if not found or v_template.status<>'draft' or
      (v_template.prepared_by<>auth.uid() and not (public.equipment_buyback_access()->>'can_approve')::boolean)
      then raise exception 'Template draft cannot be edited'; end if;
    update public.equipment_buyback_templates set equipment_type=p_type,version=trim(p_version),
      components=p_components,source_reference=nullif(trim(p_source_reference),'') where id=p_id;
    v_id:=p_id;
  end if;
  return v_id;
end; $$;
revoke all on function public.equipment_buyback_save_template_draft(uuid,text,text,jsonb,text) from public,anon;
grant execute on function public.equipment_buyback_save_template_draft(uuid,text,text,jsonb,text) to authenticated;

create function public.equipment_buyback_approve_template(p_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_template public.equipment_buyback_templates%rowtype;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner approval required'; end if;
  select * into v_template from public.equipment_buyback_templates where id=p_id for update;
  if not found or v_template.status<>'draft' then raise exception 'Template draft not found'; end if;
  perform private.equipment_buyback_validate_template(v_template.equipment_type,v_template.components);
  update public.equipment_buyback_templates set status='approved',approved_by=auth.uid(),approved_at=now()
    where id=p_id;
  return p_id;
end; $$;
revoke all on function public.equipment_buyback_approve_template(uuid) from public,anon;
grant execute on function public.equipment_buyback_approve_template(uuid) to authenticated;

create function public.equipment_buyback_save_draft(
  p_id uuid,p_reseller_id uuid,p_template_id uuid,p_equipment_type text,
  p_identifier text,p_form_data jsonb,p_submit boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype; v_id uuid;
  v_template public.equipment_buyback_templates%rowtype;
begin
  if not (public.equipment_buyback_access()->>'can_prepare')::boolean then
    raise exception 'Equipment buyback access denied'; end if;
  if p_equipment_type not in ('rolling_cart','kiosk') or nullif(trim(p_identifier),'') is null
    or length(p_identifier)>120 or jsonb_typeof(p_form_data)<>'object'
    or not exists(select 1 from public.resellers where id=p_reseller_id and coalesce(is_active,true))
    then raise exception 'Invalid equipment buyback draft'; end if;
  if p_template_id is not null then
    select * into v_template from public.equipment_buyback_templates where id=p_template_id;
    if not found or v_template.equipment_type<>p_equipment_type or v_template.status<>'approved'
      then raise exception 'Approved matching template required'; end if;
  end if;
  if p_submit and p_template_id is null then raise exception 'Approved template required to submit'; end if;
  if p_submit and (
      nullif(trim(p_form_data->>'ownershipEvidence'),'') is null or
      nullif(trim(p_form_data->>'financingEvidence'),'') is null or
      (p_form_data->>'price') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' or
      (p_form_data->>'market') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' or
      (p_form_data->>'handover') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or
      (p_form_data->>'inspectionDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or
      jsonb_typeof(p_form_data->'inspection')<>'object'
    ) then raise exception 'Complete verified inspection evidence before submission'; end if;
  if p_id is null then
    insert into public.equipment_buybacks(reseller_id,template_id,equipment_type,equipment_identifier,
      form_data,status,prepared_by,submitted_by)
    values(p_reseller_id,p_template_id,p_equipment_type,trim(p_identifier),p_form_data,
      case when p_submit then 'for_approval' else 'draft' end,
      auth.uid(),case when p_submit then auth.uid() else null end)
    returning id into v_id;
  else
    select * into v_record from public.equipment_buybacks where id=p_id for update;
    if not found or v_record.status not in ('draft','for_approval') or
      (v_record.prepared_by<>auth.uid() and not (public.equipment_buyback_access()->>'can_approve')::boolean)
      then raise exception 'Draft cannot be changed'; end if;
    update public.equipment_buybacks set reseller_id=p_reseller_id,template_id=p_template_id,
      equipment_type=p_equipment_type,equipment_identifier=trim(p_identifier),
      form_data=p_form_data,status=case when p_submit then 'for_approval' else 'draft' end,
      submitted_by=case when p_submit then auth.uid() else null end,updated_at=now()
      where id=p_id;
    v_id:=p_id;
  end if;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(v_id,case when p_submit then 'submitted' else 'draft_saved' end,auth.uid(),
      jsonb_build_object('template_id',p_template_id,'equipment_identifier',trim(p_identifier)));
  return v_id;
end; $$;
revoke all on function public.equipment_buyback_save_draft(uuid,uuid,uuid,text,text,jsonb,boolean) from public,anon;
grant execute on function public.equipment_buyback_save_draft(uuid,uuid,uuid,text,text,jsonb,boolean) to authenticated;

create function private.equipment_buyback_allocate(p_total bigint,p_parts jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_result jsonb;
begin
  if p_total<0 or jsonb_typeof(p_parts)<>'array' or jsonb_array_length(p_parts)=0 then
    raise exception 'Invalid component allocation'; end if;
  with parts as (
    select value part,value->>'id' id,(value->>'cost')::numeric weight
    from jsonb_array_elements(p_parts)
  ), weights as (
    select *,sum(weight) over() total_weight from parts
  ), portions as (
    select *,floor(p_total*weight/total_weight)::bigint base,
      p_total*weight/total_weight-floor(p_total*weight/total_weight) fraction
    from weights
  ), ranked as (
    select *,row_number() over(order by fraction desc,id) rank,
      sum(base) over() base_sum from portions
  )
  select jsonb_agg(part||jsonb_build_object('basis_cents',base+
    case when rank<=p_total-base_sum then 1 else 0 end) order by id)
    into v_result from ranked;
  return v_result;
end; $$;
revoke all on function private.equipment_buyback_allocate(bigint,jsonb) from public,anon,authenticated;

create function private.equipment_buyback_anniversary(p_start date,p_months integer)
returns date language plpgsql immutable security invoker set search_path='' as $$
declare v_month date; v_last date; v_eom boolean;
begin
  if p_start is null or p_months<0 then raise exception 'Invalid anniversary'; end if;
  v_month:=(date_trunc('month',p_start::timestamp)+make_interval(months=>p_months))::date;
  v_last:=(v_month+interval '1 month - 1 day')::date;
  v_eom:=p_start=(date_trunc('month',p_start::timestamp)+interval '1 month - 1 day')::date;
  return make_date(extract(year from v_month)::integer,extract(month from v_month)::integer,
    case when v_eom then extract(day from v_last)::integer
      else least(extract(day from p_start)::integer,extract(day from v_last)::integer) end);
end; $$;
revoke all on function private.equipment_buyback_anniversary(date,integer) from public,anon,authenticated;

create function private.equipment_buyback_remaining(p_basis bigint,p_start date,p_asof date,p_life integer)
returns bigint language plpgsql immutable security invoker set search_path='' as $$
declare v_month integer:=0; v_from date; v_to date; v_span bigint; v_elapsed bigint; v_den bigint; v_num numeric;
begin
  if p_basis<0 or p_start is null or p_asof<p_start or p_life not between 1 and 120
    then raise exception 'Invalid depreciation inputs'; end if;
  if p_asof>=private.equipment_buyback_anniversary(p_start,p_life) then return 0; end if;
  while v_month<p_life and private.equipment_buyback_anniversary(p_start,v_month+1)<=p_asof loop
    v_month:=v_month+1;
  end loop;
  v_from:=private.equipment_buyback_anniversary(p_start,v_month);
  v_to:=private.equipment_buyback_anniversary(p_start,v_month+1);
  v_span:=v_to-v_from;v_elapsed:=p_asof-v_from;v_den:=p_life*v_span;
  v_num:=p_basis*((p_life-v_month)*v_span-v_elapsed);
  return greatest(0,floor((v_num+floor(v_den::numeric/2))/v_den)::bigint);
end; $$;
revoke all on function private.equipment_buyback_remaining(bigint,date,date,integer) from public,anon,authenticated;

create function private.equipment_buyback_valuation(p_form jsonb,p_template jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_price bigint; v_market bigint; v_prep bigint; v_new bigint;
  v_handover date; v_inspection date; v_parents jsonb; v_parent jsonb;
  v_leaves jsonb:='[]'::jsonb; v_leaf jsonb; v_entry jsonb; v_replacement jsonb;
  v_basis bigint; v_life integer; v_start date; v_remaining bigint;
  v_assessed bigint:=0; v_cap bigint; v_recommended bigint; v_rows jsonb:='[]'::jsonb;
  v_original_remaining bigint:=0; v_total_leaves integer:=0;
begin
  if (p_form->>'price') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' or
     (p_form->>'market') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' or
     (coalesce(p_form->>'preparationCost','0')) !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' or
     nullif(trim(p_form->>'marketEvidence'),'') is null then
    raise exception 'Valid market and cost evidence required'; end if;
  v_price:=((p_form->>'price')::numeric*100)::bigint;
  if v_price<=0 then raise exception 'Original purchase price must be positive'; end if;
  v_market:=((p_form->>'market')::numeric*100)::bigint;
  v_prep:=((coalesce(p_form->>'preparationCost','0'))::numeric*100)::bigint;
  v_handover:=(p_form->>'handover')::date;
  v_inspection:=(p_form->>'inspectionDate')::date;
  if v_handover is null or v_inspection<v_handover or v_inspection is null then
    raise exception 'Invalid handover or inspection date'; end if;
  if nullif(p_form->>'newEquivalentCost','') is not null then
    if (p_form->>'newEquivalentCost') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' then
      raise exception 'Invalid equivalent new equipment cost'; end if;
    v_new:=((p_form->>'newEquivalentCost')::numeric*100)::bigint;
    if v_new<=0 then raise exception 'Equivalent new equipment cost must be positive'; end if;
  end if;
  v_parents:=private.equipment_buyback_allocate(v_price,p_template->'components');
  for v_parent in select value from jsonb_array_elements(v_parents) loop
    if jsonb_typeof(v_parent->'children')='array' and jsonb_array_length(v_parent->'children')>0 then
      for v_leaf in select value from jsonb_array_elements(
        private.equipment_buyback_allocate((v_parent->>'basis_cents')::bigint,v_parent->'children')) loop
        v_leaves:=v_leaves||jsonb_build_array(v_leaf||jsonb_build_object('life',
          coalesce((v_leaf->>'life')::integer,(v_parent->>'life')::integer)));
      end loop;
    else v_leaves:=v_leaves||jsonb_build_array(v_parent); end if;
  end loop;
  for v_leaf in select value from jsonb_array_elements(v_leaves) loop
    v_total_leaves:=v_total_leaves+1;
    v_entry:=p_form->'inspection'->(v_leaf->>'id');
    if v_entry is null or v_entry->>'condition' not in ('serviceable','normal_wear','damaged','missing') then
      raise exception 'Complete every component inspection'; end if;
    if v_entry->>'condition' in ('damaged','missing') and nullif(trim(v_entry->>'remarks'),'') is null then
      raise exception 'Document damage or missing component'; end if;
    v_life:=coalesce((v_leaf->>'life')::integer,36);
    v_basis:=(v_leaf->>'basis_cents')::bigint;
    v_original_remaining:=v_original_remaining+private.equipment_buyback_remaining(v_basis,v_handover,v_inspection,v_life);
    v_start:=v_handover;
    v_replacement:=v_entry->'replacement';
    if v_replacement is not null and v_replacement<>'null'::jsonb then
      if (v_replacement->>'approved')::boolean is not true or
         (v_replacement->>'cost') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' or
         (coalesce(v_replacement->>'companyFunded','0')) !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' or
         nullif(trim(v_replacement->>'evidence'),'') is null or
         nullif(trim(v_replacement->>'approvalReference'),'') is null then
        raise exception 'Replacement needs cost, evidence and owner approval reference'; end if;
      v_basis:=((v_replacement->>'cost')::numeric*100)::bigint-
        ((coalesce(v_replacement->>'companyFunded','0'))::numeric*100)::bigint;
      if v_basis<0 then raise exception 'Company funding exceeds replacement cost'; end if;
      if (v_replacement->>'fundingSource'='company' and v_basis<>0)
        or (v_replacement->>'fundingSource'='reseller' and
          (coalesce(v_replacement->>'companyFunded','0'))::numeric<>0)
        then raise exception 'Replacement funding does not reconcile'; end if;
      v_start:=(v_replacement->>'installed')::date;
      if v_start<v_handover or v_start>v_inspection then raise exception 'Invalid replacement date'; end if;
    end if;
    v_remaining:=private.equipment_buyback_remaining(v_basis,v_start,v_inspection,v_life);
    if v_entry->>'condition' in ('serviceable','normal_wear') then v_assessed:=v_assessed+v_remaining; end if;
    v_rows:=v_rows||jsonb_build_array(jsonb_build_object('id',v_leaf->>'id','basis_cents',v_basis,
      'remaining_cents',v_remaining,'eligible_cents',case when v_entry->>'condition' in ('serviceable','normal_wear') then v_remaining else 0 end));
  end loop;
  if (select count(*) from jsonb_object_keys(p_form->'inspection'))<>v_total_leaves then
    raise exception 'Unexpected inspection component'; end if;
  v_cap:=greatest(0,v_market-v_prep)*9/10;
  v_recommended:=least(v_assessed,v_cap);
  return jsonb_build_object('assessed_cents',v_assessed,'economic_cap_cents',v_cap,
    'recommended_cents',v_recommended,'original_remaining_cents',v_original_remaining,
    'new_equipment_warning',v_new is not null and (v_recommended+v_prep)*4>=v_new*3,
    'rows',v_rows);
end; $$;
revoke all on function private.equipment_buyback_valuation(jsonb,jsonb) from public,anon,authenticated;

create function public.equipment_buyback_approve_replacement(
  p_id uuid,p_component_id text,p_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype; v_replacement jsonb;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner approval required'; end if;
  select * into v_record from public.equipment_buybacks where id=p_id for update;
  if not found or v_record.status<>'for_approval' then
    raise exception 'Submitted inspection required'; end if;
  if nullif(trim(p_component_id),'') is null or length(trim(coalesce(p_reference,'')))<5 then
    raise exception 'Component and owner evidence reference required'; end if;
  v_replacement:=v_record.form_data->'inspection'->p_component_id->'replacement';
  if v_replacement is null or v_replacement='null'::jsonb or
    nullif(trim(v_replacement->>'evidence'),'') is null or
    nullif(trim(v_replacement->>'installed'),'') is null then
    raise exception 'Complete replacement evidence required'; end if;
  update public.equipment_buybacks set form_data=jsonb_set(form_data,
    array['inspection',p_component_id,'replacement'],
    v_replacement||jsonb_build_object('approved',true,'approvalReference',trim(p_reference)),
    false),updated_at=now() where id=p_id;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(p_id,'replacement_approved',auth.uid(),jsonb_build_object('component_id',p_component_id,
      'reference',trim(p_reference),'evidence',v_replacement->>'evidence'));
  return jsonb_build_object('buyback_id',p_id,'component_id',p_component_id,'reference',trim(p_reference));
end; $$;
revoke all on function public.equipment_buyback_approve_replacement(uuid,text,text) from public,anon;
grant execute on function public.equipment_buyback_approve_replacement(uuid,text,text) to authenticated;

create function public.equipment_buyback_verify_market(
  p_id uuid,p_market numeric,p_evidence text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner market review required'; end if;
  select * into v_record from public.equipment_buybacks where id=p_id for update;
  if not found or v_record.status<>'for_approval' then
    raise exception 'Submitted inspection required'; end if;
  if p_market is null or p_market<=0 or p_market<>round(p_market,2) or
    length(trim(coalesce(p_evidence,'')))<10 then
    raise exception 'Document a reliable comparable market source'; end if;
  update public.equipment_buybacks set form_data=form_data||jsonb_build_object(
    'market',p_market::text,'marketEvidence',trim(p_evidence)),updated_at=now() where id=p_id;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(p_id,'market_verified',auth.uid(),jsonb_build_object('market',p_market,
      'evidence',trim(p_evidence)));
  return jsonb_build_object('buyback_id',p_id,'market',p_market,'evidence',trim(p_evidence));
end; $$;
revoke all on function public.equipment_buyback_verify_market(uuid,numeric,text) from public,anon;
grant execute on function public.equipment_buyback_verify_market(uuid,numeric,text) to authenticated;

create function public.equipment_buyback_preview_offer(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype; v_template public.equipment_buyback_templates%rowtype;
begin
  if not (public.equipment_buyback_access()->>'can_read')::boolean then
    raise exception 'Equipment buyback access denied'; end if;
  select * into v_record from public.equipment_buybacks where id=p_id;
  if not found or v_record.template_id is null then raise exception 'Inspection or template not found'; end if;
  select * into v_template from public.equipment_buyback_templates where id=v_record.template_id and status='approved';
  if not found then raise exception 'Approved costing template required'; end if;
  return private.equipment_buyback_valuation(v_record.form_data,jsonb_build_object('components',v_template.components));
end; $$;
revoke all on function public.equipment_buyback_preview_offer(uuid) from public,anon;
grant execute on function public.equipment_buyback_preview_offer(uuid) to authenticated;

create function public.equipment_buyback_approve_offer(
  p_id uuid,p_agreed_amount numeric,p_reason text,p_allocations jsonb,p_credit_ids uuid[] default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype; v_template public.equipment_buyback_templates%rowtype;
  v_valuation jsonb; v_balances jsonb; v_row jsonb; v_selection jsonb;
  v_agreement_rows jsonb:='[]'::jsonb;
  v_credits numeric:=0; v_offsets numeric:=0; v_amount numeric;
  v_total_debt numeric:=0;
  v_seen text[]:='{}'; v_priorities integer[]:='{}'; v_key text; v_priority integer;
  v_credit uuid; v_due date;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner approval required'; end if;
  select * into v_record from public.equipment_buybacks where id=p_id for update;
  if not found or v_record.status<>'for_approval' then raise exception 'Submitted inspection not found'; end if;
  select * into v_template from public.equipment_buyback_templates where id=v_record.template_id;
  if not found or v_template.status<>'approved' then raise exception 'Approved costing template required'; end if;
  if nullif(trim(v_record.form_data->>'ownershipEvidence'),'') is null or
    nullif(trim(v_record.form_data->>'financingEvidence'),'') is null then
    raise exception 'Verify ownership and outstanding financing'; end if;
  v_valuation:=private.equipment_buyback_valuation(v_record.form_data,
    jsonb_build_object('components',v_template.components));
  if p_agreed_amount is null or p_agreed_amount<0 or p_agreed_amount<>round(p_agreed_amount,2)
    then raise exception 'Invalid agreed buyback amount'; end if;
  if p_agreed_amount*100<>(v_valuation->>'recommended_cents')::bigint and
    length(trim(coalesce(p_reason,'')))<10 then
    raise exception 'Document the owner-approved valuation override'; end if;
  v_balances:=public.equipment_buyback_obligations(v_record.reseller_id);
  select coalesce(sum((value->>'balance')::numeric),0) into v_total_debt
    from jsonb_array_elements(v_balances->'obligations');
  foreach v_credit in array coalesce(p_credit_ids,'{}'::uuid[]) loop
    if v_credit::text=any(v_seen) then raise exception 'Duplicate refundable credit'; end if;
    v_seen:=array_append(v_seen,v_credit::text);
    select amount into v_amount from public.equipment_buyback_credits
      where id=v_credit and status='verified' and reseller_id in
        (select value::uuid from jsonb_array_elements_text(v_balances->'outlet_ids')) for update;
    if not found then raise exception 'Unverified or unrelated refundable credit'; end if;
    v_credits:=v_credits+v_amount;
  end loop;
  v_seen:='{}';
  if jsonb_typeof(p_allocations)<>'array' then raise exception 'Allocation list required'; end if;
  for v_selection in select value from jsonb_array_elements(p_allocations) loop
    v_key:=(v_selection->>'kind')||':'||(v_selection->>'id');
    if v_key=any(v_seen) then raise exception 'Duplicate debt selection'; end if;
    v_seen:=array_append(v_seen,v_key);
    if (v_selection->>'amount') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' or
      (v_selection->>'expectedBalance') !~ '^[0-9]{1,10}([.][0-9]{1,2})?$' or
      (v_selection->>'priority') !~ '^[1-9][0-9]*$' then
      raise exception 'Invalid debt allocation'; end if;
    v_amount:=(v_selection->>'amount')::numeric;
    v_priority:=(v_selection->>'priority')::integer;
    if v_amount<=0 or v_priority=any(v_priorities) then raise exception 'Invalid allocation amount or priority'; end if;
    v_priorities:=array_append(v_priorities,v_priority);
    select value into v_row from jsonb_array_elements(v_balances->'obligations')
      where value->>'id'=v_selection->>'id' and value->>'kind'=v_selection->>'kind';
    if v_row is null or (v_row->>'verified')::boolean is not true or
      (v_row->>'disputed')::boolean is true or
      (v_row->>'balance')::numeric<>(v_selection->>'expectedBalance')::numeric or
      v_amount>(v_row->>'balance')::numeric then
      raise exception 'Debt selection needs a fresh verified balance'; end if;
    v_agreement_rows:=v_agreement_rows||jsonb_build_array(
      v_selection||jsonb_build_object('label',v_row->>'label'));
    v_offsets:=v_offsets+v_amount;
  end loop;
  if v_offsets>p_agreed_amount+v_credits then raise exception 'Deductions exceed available buyback value'; end if;
  v_due:=(now() at time zone 'Asia/Manila')::date+15;
  update public.equipment_buybacks set status='approved',approved_snapshot=jsonb_build_object(
    'form_data',v_record.form_data,'template_id',v_template.id,'template_version',v_template.version,
    'valuation',v_valuation,'gross',p_agreed_amount,'credits',v_credits,'offset',v_offsets,
    'netPayable',p_agreed_amount+v_credits-v_offsets,
    'remainingDebt',greatest(0,v_total_debt-v_offsets),'allocations',v_agreement_rows,
    'credit_ids',to_jsonb(coalesce(p_credit_ids,'{}'::uuid[]))),
    approved_amount=p_agreed_amount,approval_reason=nullif(trim(p_reason),''),
    approval_expires_on=v_due,approved_by=auth.uid(),approved_at=now(),updated_at=now()
    where id=p_id;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(p_id,'offer_approved',auth.uid(),jsonb_build_object('gross',p_agreed_amount,
      'offset',v_offsets,'credits',v_credits,'expires_on',v_due));
  return jsonb_build_object('buyback_id',p_id,'expires_on',v_due,'gross',p_agreed_amount,
    'offset',v_offsets,'credits',v_credits,'net_payable',p_agreed_amount+v_credits-v_offsets);
end; $$;
revoke all on function public.equipment_buyback_approve_offer(uuid,numeric,text,jsonb,uuid[]) from public,anon;
grant execute on function public.equipment_buyback_approve_offer(uuid,numeric,text,jsonb,uuid[]) to authenticated;

create function public.equipment_buyback_reopen_offer(p_id uuid,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner approval required'; end if;
  if length(trim(coalesce(p_reason,'')))<10 then
    raise exception 'Document why the approved offer is reopened'; end if;
  select * into v_record from public.equipment_buybacks where id=p_id for update;
  if not found or v_record.status<>'approved' then
    raise exception 'Only an unposted approved offer can be reopened'; end if;
  update public.equipment_buybacks set status='for_approval',approved_snapshot=null,
    approved_amount=null,approval_reason=null,approval_expires_on=null,approved_by=null,
    approved_at=null,updated_at=now() where id=p_id;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(p_id,'offer_reopened',auth.uid(),jsonb_build_object('reason',trim(p_reason),
      'prior_gross',v_record.approved_amount,'prior_expires_on',v_record.approval_expires_on));
  return p_id;
end; $$;
revoke all on function public.equipment_buyback_reopen_offer(uuid,text) from public,anon;
grant execute on function public.equipment_buyback_reopen_offer(uuid,text) to authenticated;

-- Replaces the three browser-side invoice payment sequences with one atomic
-- payment operation. The caller's displayed balance is an optimistic check;
-- the database row lock and fresh balance remain authoritative.
create function public.record_reseller_invoice_payment_v2(
  p_request_id uuid,p_invoice_id uuid,p_expected_total numeric,p_expected_paid numeric,
  p_amount numeric,p_payment_date date,p_method text,p_notes text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_invoice public.delivery_invoices%rowtype; v_existing public.reseller_payments%rowtype;
  v_paid numeric; v_status text;
begin
  if auth.uid() is null or not exists(select 1 from public.admin_users
      where auth_user_id=auth.uid() and is_active=true) then
    raise exception 'Admin authentication required'; end if;
  if p_request_id is null or p_invoice_id is null or p_amount is null or p_amount<=0 or
    p_amount<>round(p_amount,2) or p_payment_date is null or
    nullif(trim(p_method),'') is null or lower(trim(p_method)) in
      ('equipment buyback offset','equipment buyback reversal')
    then raise exception 'Invalid invoice payment'; end if;
  select * into v_invoice from public.delivery_invoices where id=p_invoice_id for update;
  if not found or v_invoice.status in ('void','voided','cancelled','deleted')
    then raise exception 'Invoice unavailable for payment'; end if;
  select * into v_existing from public.reseller_payments where id=p_request_id;
  if found then
    if v_existing.invoice_id=p_invoice_id and v_existing.amount=p_amount and
      v_existing.payment_date=p_payment_date and v_existing.payment_method=p_method
      then return jsonb_build_object('payment_id',p_request_id,'invoice_id',p_invoice_id,
        'paid_amount',v_invoice.paid_amount,'status',v_invoice.status,'duplicate',true); end if;
    raise exception 'Payment request ID already used';
  end if;
  if v_invoice.total_amount is distinct from p_expected_total or
    coalesce(v_invoice.paid_amount,0) is distinct from p_expected_paid then
    raise exception 'Invoice changed; refresh before recording payment'; end if;
  if p_amount>round(v_invoice.total_amount-coalesce(v_invoice.paid_amount,0),2) then
    raise exception 'Payment exceeds current invoice balance'; end if;
  insert into public.reseller_payments(id,reseller_id,reseller_name,invoice_id,amount,
    payment_date,payment_method,notes,recorded_by)
    values(p_request_id,v_invoice.reseller_id,v_invoice.reseller_name,v_invoice.id,p_amount,
      p_payment_date,p_method,nullif(trim(p_notes),''),'Admin Auth '||auth.uid()::text);
  v_paid:=round(coalesce(v_invoice.paid_amount,0)+p_amount,2);
  v_status:=case when v_paid>=v_invoice.total_amount then 'paid' else 'partial' end;
  update public.delivery_invoices set paid_amount=v_paid,status=v_status,
    paid_date=case when v_status='paid' then p_payment_date else null end
    where id=v_invoice.id;
  return jsonb_build_object('payment_id',p_request_id,'invoice_id',p_invoice_id,
    'paid_amount',v_paid,'status',v_status,'duplicate',false);
end; $$;
revoke all on function public.record_reseller_invoice_payment_v2(uuid,uuid,numeric,numeric,numeric,date,text,text) from public,anon;
grant execute on function public.record_reseller_invoice_payment_v2(uuid,uuid,numeric,numeric,numeric,date,text,text) to authenticated;

create function public.equipment_buyback_settle(
  p_id uuid,p_request_id uuid,p_acceptance_reference text,p_turnover_reference text,
  p_payout_method text,p_payout_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype; v_template public.equipment_buyback_templates%rowtype;
  v_snapshot jsonb; v_payload jsonb; v_valuation jsonb; v_balances jsonb;
  v_allocation jsonb; v_balance_row jsonb; v_credit_id uuid; v_credit_amount numeric;
  v_credits numeric:=0; v_offsets numeric:=0; v_amount numeric; v_balance numeric;
  v_invoice public.delivery_invoices%rowtype; v_loan public.rolling_cart_loans%rowtype;
  v_obligation public.reseller_obligations%rowtype; v_paid numeric; v_alloc_id uuid;
  v_rows jsonb:='[]'::jsonb; v_day date:=(now() at time zone 'Asia/Manila')::date;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner settlement required'; end if;
  if p_request_id is null or nullif(trim(p_acceptance_reference),'') is null or
     nullif(trim(p_turnover_reference),'') is null then
    raise exception 'Document reseller acceptance and physical turnover'; end if;
  select * into v_record from public.equipment_buybacks where id=p_id for update;
  if not found then raise exception 'Buyback record not found'; end if;
  v_payload:=jsonb_build_object('acceptance',trim(p_acceptance_reference),
    'turnover',trim(p_turnover_reference),'payout_method',nullif(trim(p_payout_method),''),
    'payout_reference',nullif(trim(p_payout_reference),''));
  if v_record.status='settled' then
    if v_record.settlement_request_id=p_request_id and v_record.settlement_payload=v_payload then
      return jsonb_build_object('buyback_id',p_id,'gross',v_record.approved_amount,
        'offset',v_record.approved_snapshot->'offset','net_payable',v_record.payout_amount,
        'duplicate',true);
    end if;
    raise exception 'Buyback already settled';
  end if;
  if v_record.status<>'approved' or v_record.approval_expires_on<v_day then
    raise exception 'Approved offer is unavailable or expired'; end if;
  perform set_config('equipment_buyback.posting','yes',true);
  v_snapshot:=v_record.approved_snapshot;
  if v_snapshot->'form_data' is distinct from v_record.form_data or
     (v_snapshot->>'template_id')::uuid is distinct from v_record.template_id then
    raise exception 'Approved financial terms changed'; end if;
  select * into v_template from public.equipment_buyback_templates where id=v_record.template_id;
  if not found or v_template.status<>'approved' or v_template.version<>v_snapshot->>'template_version'
    then raise exception 'Approved costing template changed'; end if;
  v_valuation:=private.equipment_buyback_valuation(v_record.form_data,
    jsonb_build_object('components',v_template.components));
  if v_valuation is distinct from v_snapshot->'valuation' then
    raise exception 'Valuation changed; renew owner approval'; end if;
  if (v_snapshot->>'netPayable')::numeric>0 and
     (nullif(trim(p_payout_method),'') is null or nullif(trim(p_payout_reference),'') is null)
    then raise exception 'Confirm actual payout method and reference'; end if;
  -- Lock all selected ledger rows in deterministic order before re-reading balances.
  for v_allocation in select value from jsonb_array_elements(v_snapshot->'allocations')
    order by value->>'kind',value->>'id' loop
    if v_allocation->>'kind'='invoice' then
      perform 1 from public.delivery_invoices where id=(v_allocation->>'id')::uuid for update;
    elsif v_allocation->>'kind'='cart_loan' then
      perform 1 from public.rolling_cart_loans where id=(v_allocation->>'id')::uuid for update;
    elsif v_allocation->>'kind'='reseller_obligation' then
      perform 1 from public.reseller_obligations where id=(v_allocation->>'id')::uuid for update;
    else raise exception 'Unknown obligation kind'; end if;
    if not found then raise exception 'Selected obligation no longer exists'; end if;
  end loop;
  for v_credit_id in select value::uuid from jsonb_array_elements_text(v_snapshot->'credit_ids')
    order by value loop
    select amount into v_credit_amount from public.equipment_buyback_credits
      where id=v_credit_id and status='verified' for update;
    if not found then raise exception 'Refundable credit changed'; end if;
    v_credits:=v_credits+v_credit_amount;
  end loop;
  v_balances:=public.equipment_buyback_obligations(v_record.reseller_id);
  if v_credits<>(v_snapshot->>'credits')::numeric then raise exception 'Refundable credit changed'; end if;
  for v_credit_id in select value::uuid from jsonb_array_elements_text(v_snapshot->'credit_ids') loop
    if not exists(select 1 from public.equipment_buyback_credits where id=v_credit_id
      and reseller_id in (select value::uuid from jsonb_array_elements_text(v_balances->'outlet_ids')))
      then raise exception 'Refundable credit no longer belongs to this reseller account'; end if;
  end loop;
  for v_allocation in select value from jsonb_array_elements(v_snapshot->'allocations')
    order by (value->>'priority')::integer loop
    select value into v_balance_row from jsonb_array_elements(v_balances->'obligations')
      where value->>'id'=v_allocation->>'id' and value->>'kind'=v_allocation->>'kind';
    v_amount:=(v_allocation->>'amount')::numeric;
    if v_balance_row is null or (v_balance_row->>'verified')::boolean is not true or
      (v_balance_row->>'disputed')::boolean is true or
      (v_balance_row->>'balance')::numeric<>(v_allocation->>'expectedBalance')::numeric or
      v_amount>(v_balance_row->>'balance')::numeric then
      raise exception 'Selected balance changed; renew owner approval'; end if;
    v_balance:=(v_balance_row->>'balance')::numeric-v_amount;
    insert into public.equipment_buyback_allocations(buyback_id,obligation_kind,obligation_id,amount,priority)
      values(p_id,v_allocation->>'kind',(v_allocation->>'id')::uuid,v_amount,
        (v_allocation->>'priority')::integer) returning id into v_alloc_id;
    if v_allocation->>'kind'='invoice' then
      select * into v_invoice from public.delivery_invoices where id=(v_allocation->>'id')::uuid;
      insert into public.reseller_payments(id,reseller_id,reseller_name,invoice_id,amount,
        payment_date,payment_method,notes,recorded_by)
        values(v_alloc_id,v_invoice.reseller_id,v_invoice.reseller_name,v_invoice.id,v_amount,
          v_day,'Equipment Buyback Offset','Buyback '||p_id::text,'Equipment Buyback');
      update public.delivery_invoices set paid_amount=round(coalesce(paid_amount,0)+v_amount,2),
        status=case when round(coalesce(paid_amount,0)+v_amount,2)>=total_amount then 'paid' else 'partial' end,
        paid_date=case when round(coalesce(paid_amount,0)+v_amount,2)>=total_amount then v_day else null end
        where id=v_invoice.id;
    elsif v_allocation->>'kind'='cart_loan' then
      insert into public.rolling_cart_payments(id,loan_id,event_type,amount,payment_date,method,
        reference_number,notes,recorded_by)
        values(v_alloc_id,(v_allocation->>'id')::uuid,'payment',v_amount,v_day,
          'Equipment Buyback Offset',p_id::text,'Noncash buyback settlement',auth.uid());
      update public.rolling_cart_loans set balance=balance-v_amount where id=(v_allocation->>'id')::uuid;
    else
      select * into v_obligation from public.reseller_obligations where id=(v_allocation->>'id')::uuid;
      insert into public.reseller_obligation_payments(id,obligation_id,reseller_id,
        reseller_name_snapshot,amount,payment_date,payment_method,reference_number,notes,
        status,recorded_by,recorded_by_user_id)
        values(v_alloc_id,v_obligation.id,v_obligation.reseller_id,v_obligation.reseller_name_snapshot,
          v_amount,v_day,'Equipment Buyback Offset',p_id::text,'Noncash buyback settlement',
          'active','Equipment Buyback',auth.uid());
      update public.reseller_obligations set status=case when v_balance=0 then 'paid' else 'partial' end
        where id=v_obligation.id;
    end if;
    v_offsets:=v_offsets+v_amount;
    v_rows:=v_rows||jsonb_build_array(jsonb_build_object('id',v_allocation->>'id',
      'kind',v_allocation->>'kind','label',v_balance_row->>'label',
      'amount',v_amount,'remaining',v_balance));
  end loop;
  if v_offsets<>(v_snapshot->>'offset')::numeric then raise exception 'Approved allocation total changed'; end if;
  for v_credit_id in select value::uuid from jsonb_array_elements_text(v_snapshot->'credit_ids') loop
    update public.equipment_buyback_credits set status='applied',applied_buyback_id=p_id where id=v_credit_id;
  end loop;
  insert into public.equipment_buyback_resales(buyback_id,status) values(p_id,'acquired');
  update public.equipment_buybacks set status='settled',settlement_request_id=p_request_id,
    settlement_payload=v_payload,reseller_acceptance_reference=trim(p_acceptance_reference),
    accepted_at=now(),turnover_reference=trim(p_turnover_reference),turnover_at=now(),
    payout_method=nullif(trim(p_payout_method),''),payout_reference=nullif(trim(p_payout_reference),''),
    payout_amount=(v_snapshot->>'netPayable')::numeric,settled_at=now(),settled_by=auth.uid(),updated_at=now()
    where id=p_id;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(p_id,'settled',auth.uid(),jsonb_build_object('request_id',p_request_id,
      'gross',v_record.approved_amount,'offset',v_offsets,'credits',v_credits,
      'payout',(v_snapshot->>'netPayable')::numeric,'allocations',v_rows));
  return jsonb_build_object('buyback_id',p_id,'gross',v_record.approved_amount,
    'offset',v_offsets,'net_payable',(v_snapshot->>'netPayable')::numeric,
    'allocations',v_rows,'duplicate',false);
end; $$;
revoke all on function public.equipment_buyback_settle(uuid,uuid,text,text,text,text) from public,anon;
grant execute on function public.equipment_buyback_settle(uuid,uuid,text,text,text,text) to authenticated;

create function public.equipment_buyback_receipt(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype; v_rows jsonb;
begin
  if not (public.equipment_buyback_access()->>'can_read')::boolean then
    raise exception 'Equipment buyback access denied'; end if;
  select * into v_record from public.equipment_buybacks where id=p_id;
  if not found or v_record.status not in ('settled','reversed') then
    raise exception 'Committed settlement not found'; end if;
  select payload->'allocations' into v_rows from public.equipment_buyback_events
    where buyback_id=p_id and event_type='settled' order by created_at desc limit 1;
  return jsonb_build_object('id',v_record.id,'status',v_record.status,
    'settledAt',v_record.settled_at,'approvedSnapshot',jsonb_build_object(
      'gross',v_record.approved_amount,'offset',v_record.approved_snapshot->'offset',
      'netPayable',v_record.payout_amount),'allocations',coalesce(v_rows,'[]'::jsonb),
    'acceptanceReference',v_record.reseller_acceptance_reference,
    'turnoverReference',v_record.turnover_reference,'payoutReference',v_record.payout_reference,
    'reversedAt',v_record.reversed_at,'reversalReason',v_record.reversal_reason);
end; $$;
revoke all on function public.equipment_buyback_receipt(uuid) from public,anon;
grant execute on function public.equipment_buyback_receipt(uuid) to authenticated;

create function public.equipment_buyback_agreement(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype;
begin
  if not (public.equipment_buyback_access()->>'can_read')::boolean then
    raise exception 'Equipment buyback access denied'; end if;
  select * into v_record from public.equipment_buybacks where id=p_id;
  if not found or v_record.status not in ('approved','settled') or
    v_record.approved_snapshot is null then
    raise exception 'Owner-approved agreement not found'; end if;
  return jsonb_build_object('id',v_record.id,'status',v_record.status,
    'equipmentIdentifier',v_record.equipment_identifier,
    'resellerId',v_record.reseller_id,'approvedAt',v_record.approved_at,
    'expiresOn',v_record.approval_expires_on,
    'gross',v_record.approved_snapshot->'gross',
    'offset',v_record.approved_snapshot->'offset',
    'credits',v_record.approved_snapshot->'credits',
    'netPayable',v_record.approved_snapshot->'netPayable',
    'remainingDebt',v_record.approved_snapshot->'remainingDebt',
    'allocations',v_record.approved_snapshot->'allocations');
end; $$;
revoke all on function public.equipment_buyback_agreement(uuid) from public,anon;
grant execute on function public.equipment_buyback_agreement(uuid) to authenticated;

create function public.equipment_buyback_add_expense(
  p_buyback_id uuid,p_kind text,p_expense_date date,p_description text,p_amount numeric,
  p_payment_method text,p_supplier text,p_receipt_reference text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype; v_id uuid;
begin
  if not (public.equipment_buyback_access()->>'can_prepare')::boolean then
    raise exception 'Equipment buyback access denied'; end if;
  select * into v_record from public.equipment_buybacks where id=p_buyback_id for update;
  if not found or v_record.status<>'settled' then raise exception 'Settled buyback required'; end if;
  if exists(select 1 from public.equipment_buyback_resales where buyback_id=p_buyback_id and status='sold')
    then raise exception 'Sold equipment expenses are closed'; end if;
  if p_kind not in ('refurbishment','transportation') or p_expense_date is null or
    p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) or
    nullif(trim(p_description),'') is null or nullif(trim(p_payment_method),'') is null or
    nullif(trim(p_supplier),'') is null or nullif(trim(p_receipt_reference),'') is null
    then raise exception 'Complete actual expense evidence required'; end if;
  insert into public.equipment_buyback_expenses(buyback_id,kind,expense_date,description,amount,
    payment_method,supplier,receipt_reference,entered_by)
    values(p_buyback_id,p_kind,p_expense_date,trim(p_description),p_amount,trim(p_payment_method),
      trim(p_supplier),trim(p_receipt_reference),auth.uid()) returning id into v_id;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(p_buyback_id,'expense_submitted',auth.uid(),jsonb_build_object('expense_id',v_id,
      'kind',p_kind,'amount',p_amount,'receipt_reference',trim(p_receipt_reference)));
  return v_id;
end; $$;
revoke all on function public.equipment_buyback_add_expense(uuid,text,date,text,numeric,text,text,text) from public,anon;
grant execute on function public.equipment_buyback_add_expense(uuid,text,date,text,numeric,text,text,text) to authenticated;

create function public.equipment_buyback_review_expense(p_expense_id uuid,p_approve boolean,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_expense public.equipment_buyback_expenses%rowtype;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner approval required'; end if;
  select * into v_expense from public.equipment_buyback_expenses where id=p_expense_id for update;
  if not found or v_expense.approval_status<>'pending' then raise exception 'Pending expense not found'; end if;
  if p_approve is false and nullif(trim(p_reason),'') is null then raise exception 'Rejection reason required'; end if;
  update public.equipment_buyback_expenses set approval_status=case when p_approve then 'approved' else 'rejected' end,
    approved_by=auth.uid(),approved_at=now() where id=p_expense_id;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(v_expense.buyback_id,case when p_approve then 'expense_approved' else 'expense_rejected' end,
      auth.uid(),jsonb_build_object('expense_id',p_expense_id,'amount',v_expense.amount,
      'reason',nullif(trim(p_reason),'')));
  return jsonb_build_object('expense_id',p_expense_id,'status',case when p_approve then 'approved' else 'rejected' end);
end; $$;
revoke all on function public.equipment_buyback_review_expense(uuid,boolean,text) from public,anon;
grant execute on function public.equipment_buyback_review_expense(uuid,boolean,text) to authenticated;

create function public.equipment_buyback_resale_summary(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype; v_resale public.equipment_buyback_resales%rowtype;
  v_expenses jsonb; v_cost numeric; v_invest_cents bigint; v_target_cents bigint;
begin
  if not (public.equipment_buyback_access()->>'can_read')::boolean then
    raise exception 'Equipment buyback access denied'; end if;
  select * into v_record from public.equipment_buybacks where id=p_id and status='settled';
  if not found then raise exception 'Settled buyback not found'; end if;
  select * into v_resale from public.equipment_buyback_resales where buyback_id=p_id;
  select coalesce(sum(amount) filter (where approval_status='approved'),0),coalesce(jsonb_agg(jsonb_build_object('id',id,'kind',kind,
    'amount',amount,'status',approval_status,'receipt_reference',receipt_reference,'description',description,
    'expense_date',expense_date,'payment_method',payment_method,'supplier',supplier)
    order by created_at),'[]'::jsonb)
    into v_cost,v_expenses from public.equipment_buyback_expenses
    where buyback_id=p_id;
  v_invest_cents:=((v_record.approved_amount+v_cost)*100)::bigint;
  v_target_cents:=(v_invest_cents*5+3)/4;
  return jsonb_build_object('buyback_id',p_id,'status',v_resale.status,
    'gross_acquisition',v_record.approved_amount,'approved_actual_expenses',v_cost,
    'total_investment',v_invest_cents::numeric/100,'target_price',v_target_cents::numeric/100,
    'asking_price',v_resale.asking_price,'comparable_market_value',v_resale.comparable_market_value,
    'sold_price',v_resale.sold_price,
    'actual_gross_profit',case when v_resale.sold_price is null then null
      else v_resale.sold_price-v_invest_cents::numeric/100 end,
    'actual_margin',case when v_resale.sold_price is null or v_resale.sold_price=0 then null
      else (v_resale.sold_price-v_invest_cents::numeric/100)/v_resale.sold_price end,
    'market_warning',v_resale.asking_price is not null and v_resale.comparable_market_value is not null
      and v_resale.asking_price>v_resale.comparable_market_value,
    'expenses',v_expenses);
end; $$;
revoke all on function public.equipment_buyback_resale_summary(uuid) from public,anon;
grant execute on function public.equipment_buyback_resale_summary(uuid) to authenticated;

create function public.equipment_buyback_set_resale(
  p_id uuid,p_status text,p_market numeric,p_asking numeric,p_below_target_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row public.equipment_buyback_resales%rowtype; v_summary jsonb;
  v_target numeric;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner approval required'; end if;
  select * into v_row from public.equipment_buyback_resales where buyback_id=p_id for update;
  if not found or v_row.status='sold' then raise exception 'Active resale record required'; end if;
  if p_status not in ('acquired','under_refurbishment','ready_for_resale') or
    p_market is null or p_market<=0 or p_market<>round(p_market,2) or
    p_asking is null or p_asking<=0 or p_asking<>round(p_asking,2) then
    raise exception 'Valid resale status, market value and asking price required'; end if;
  if exists(select 1 from public.equipment_buyback_expenses
      where buyback_id=p_id and approval_status='pending') then
    raise exception 'Review pending actual expenses before pricing'; end if;
  v_summary:=public.equipment_buyback_resale_summary(p_id);
  v_target:=(v_summary->>'target_price')::numeric;
  if p_asking<v_target and length(trim(coalesce(p_below_target_reason,'')))<10 then
    raise exception 'Document owner-approved price below 20 percent margin target'; end if;
  update public.equipment_buyback_resales set status=p_status,comparable_market_value=p_market,
    asking_price=p_asking,below_target_reason=case when p_asking<v_target then trim(p_below_target_reason) else null end,
    below_target_approved_by=case when p_asking<v_target then auth.uid() else null end,
    updated_at=now() where buyback_id=p_id;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(p_id,'resale_priced',auth.uid(),jsonb_build_object('status',p_status,
      'market',p_market,'asking',p_asking,'target',v_target,'reason',p_below_target_reason));
  return public.equipment_buyback_resale_summary(p_id);
end; $$;
revoke all on function public.equipment_buyback_set_resale(uuid,text,numeric,numeric,text) from public,anon;
grant execute on function public.equipment_buyback_set_resale(uuid,text,numeric,numeric,text) to authenticated;

create function public.equipment_buyback_record_resale(
  p_id uuid,p_buyer text,p_sold_on date,p_price numeric,p_payment_method text,p_payment_reference text,
  p_below_target_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row public.equipment_buyback_resales%rowtype; v_summary jsonb; v_target numeric;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner approval required'; end if;
  select * into v_row from public.equipment_buyback_resales where buyback_id=p_id for update;
  if not found or v_row.status<>'ready_for_resale' then raise exception 'Ready resale record required'; end if;
  if nullif(trim(p_buyer),'') is null or p_sold_on is null or
    p_sold_on>(now() at time zone 'Asia/Manila')::date or
    p_price is null or p_price<=0 or p_price<>round(p_price,2) or
    nullif(trim(p_payment_method),'') is null or nullif(trim(p_payment_reference),'') is null then
    raise exception 'Complete actual resale evidence required'; end if;
  if exists(select 1 from public.equipment_buyback_expenses
      where buyback_id=p_id and approval_status='pending') then
    raise exception 'Review pending actual expenses before sale'; end if;
  v_summary:=public.equipment_buyback_resale_summary(p_id);
  v_target:=(v_summary->>'target_price')::numeric;
  if p_price<v_target and length(trim(coalesce(p_below_target_reason,'')))<10 then
    raise exception 'Document owner-approved sale below 20 percent margin target'; end if;
  update public.equipment_buyback_resales set status='sold',buyer_name=trim(p_buyer),
    sold_on=p_sold_on,sold_price=p_price,payment_method=trim(p_payment_method),
    payment_reference=trim(p_payment_reference),
    below_target_reason=case when p_price<v_target then trim(p_below_target_reason) else below_target_reason end,
    below_target_approved_by=case when p_price<v_target then auth.uid() else below_target_approved_by end,
    updated_at=now() where buyback_id=p_id;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(p_id,'resale_sold',auth.uid(),jsonb_build_object('buyer',trim(p_buyer),
      'sold_on',p_sold_on,'price',p_price,'payment_method',trim(p_payment_method),
      'payment_reference',trim(p_payment_reference),'target',v_target,
      'reason',p_below_target_reason));
  return public.equipment_buyback_resale_summary(p_id);
end; $$;
revoke all on function public.equipment_buyback_record_resale(uuid,text,date,numeric,text,text,text) from public,anon;
grant execute on function public.equipment_buyback_record_resale(uuid,text,date,numeric,text,text,text) to authenticated;

create function public.equipment_buyback_reverse(
  p_id uuid,p_request_id uuid,p_reason text,p_recovery_amount numeric,
  p_recovery_method text,p_recovery_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_record public.equipment_buybacks%rowtype; v_allocation public.equipment_buyback_allocations%rowtype;
  v_invoice public.delivery_invoices%rowtype; v_loan public.rolling_cart_loans%rowtype;
  v_obligation public.reseller_obligations%rowtype; v_paid numeric; v_remaining numeric;
  v_day date:=(now() at time zone 'Asia/Manila')::date;
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner reversal required'; end if;
  if p_request_id is null or length(trim(coalesce(p_reason,'')))<15 then
    raise exception 'Unique request and detailed reversal reason required'; end if;
  select * into v_record from public.equipment_buybacks where id=p_id for update;
  if not found then raise exception 'Buyback not found'; end if;
  if v_record.status='reversed' and v_record.reversal_request_id=p_request_id then
    return jsonb_build_object('buyback_id',p_id,'duplicate',true); end if;
  if v_record.status<>'settled' then raise exception 'Only a settled buyback can be reversed'; end if;
  if exists(select 1 from public.equipment_buyback_expenses where buyback_id=p_id) or
    not exists(select 1 from public.equipment_buyback_resales
      where buyback_id=p_id and status='acquired') then
    raise exception 'Reversal needs a separate correction after expenses or resale activity'; end if;
  if v_record.payout_amount>0 and (p_recovery_amount is distinct from v_record.payout_amount or
      nullif(trim(p_recovery_method),'') is null or nullif(trim(p_recovery_reference),'') is null) then
    raise exception 'Confirm recovery of the full actual payout'; end if;
  perform set_config('equipment_buyback.posting','yes',true);
  for v_allocation in select * from public.equipment_buyback_allocations
    where buyback_id=p_id order by obligation_kind,obligation_id loop
    if v_allocation.obligation_kind='invoice' then
      select * into v_invoice from public.delivery_invoices where id=v_allocation.obligation_id for update;
      if not found then raise exception 'Invoice missing during reversal'; end if;
      if not exists(select 1 from public.reseller_payments where id=v_allocation.id
        and invoice_id=v_invoice.id and amount=v_allocation.amount
        and payment_method='Equipment Buyback Offset') then
        raise exception 'Original invoice offset changed'; end if;
      select coalesce(sum(amount),0) into v_paid from public.reseller_payments
        where invoice_id=v_invoice.id;
      if round(v_paid,2)<>round(coalesce(v_invoice.paid_amount,0),2) or
        v_invoice.paid_amount<v_allocation.amount then
        raise exception 'Invoice ledger changed; reversal blocked'; end if;
      insert into public.reseller_payments(reseller_id,reseller_name,invoice_id,amount,
        payment_date,payment_method,notes,recorded_by)
        values(v_invoice.reseller_id,v_invoice.reseller_name,v_invoice.id,-v_allocation.amount,
          v_day,'Equipment Buyback Reversal','Reverses buyback '||p_id::text||': '||trim(p_reason),
          'Equipment Buyback');
      v_remaining:=round(v_invoice.paid_amount-v_allocation.amount,2);
      update public.delivery_invoices set paid_amount=v_remaining,
        status=case when v_remaining>=total_amount then 'paid'
          when v_remaining>0 then 'partial' else 'unpaid' end,
        paid_date=case when v_remaining>=total_amount then paid_date else null end
        where id=v_invoice.id;
    elsif v_allocation.obligation_kind='cart_loan' then
      select * into v_loan from public.rolling_cart_loans where id=v_allocation.obligation_id for update;
      if not found or not exists(select 1 from public.rolling_cart_payments
        where id=v_allocation.id and loan_id=v_loan.id and event_type='payment'
          and amount=v_allocation.amount and method='Equipment Buyback Offset') or
        exists(select 1 from public.rolling_cart_payments where reverses_payment_id=v_allocation.id) then
        raise exception 'Original cart offset changed'; end if;
      insert into public.rolling_cart_payments(loan_id,event_type,amount,payment_date,method,
        reference_number,notes,reverses_payment_id,recorded_by)
        values(v_loan.id,'reversal',v_allocation.amount,v_day,'Equipment Buyback Offset',
          p_id::text,trim(p_reason),v_allocation.id,auth.uid());
      update public.rolling_cart_loans set balance=balance+v_allocation.amount where id=v_loan.id;
    else
      select * into v_obligation from public.reseller_obligations where id=v_allocation.obligation_id for update;
      if not found then raise exception 'Original obligation missing'; end if;
      update public.reseller_obligation_payments set status='void',
        notes=coalesce(notes,'')||' | Reversed by buyback '||p_id::text||': '||trim(p_reason)
        where id=v_allocation.id and obligation_id=v_obligation.id and status='active'
          and amount=v_allocation.amount and payment_method='Equipment Buyback Offset';
      if not found then raise exception 'Original obligation offset changed'; end if;
      select coalesce(sum(amount),0) into v_paid from public.reseller_obligation_payments
        where obligation_id=v_obligation.id and status='active';
      update public.reseller_obligations set status=case when v_paid=0 then 'open'
        when v_paid>=original_amount then 'paid' else 'partial' end where id=v_obligation.id;
    end if;
  end loop;
  update public.equipment_buyback_credits set status='verified',applied_buyback_id=null
    where applied_buyback_id=p_id and status='applied';
  update public.equipment_buyback_resales set status='reversed',updated_at=now() where buyback_id=p_id;
  update public.equipment_buybacks set status='reversed',reversed_at=now(),reversed_by=auth.uid(),
    reversal_reason=trim(p_reason),reversal_request_id=p_request_id,
    recovery_method=nullif(trim(p_recovery_method),''),
    recovery_reference=nullif(trim(p_recovery_reference),''),updated_at=now() where id=p_id;
  insert into public.equipment_buyback_events(buyback_id,event_type,actor_id,payload)
    values(p_id,'reversed',auth.uid(),jsonb_build_object('request_id',p_request_id,
      'reason',trim(p_reason),'recovered',p_recovery_amount,
      'method',p_recovery_method,'reference',p_recovery_reference));
  return jsonb_build_object('buyback_id',p_id,'duplicate',false);
end; $$;
revoke all on function public.equipment_buyback_reverse(uuid,uuid,text,numeric,text,text) from public,anon;
grant execute on function public.equipment_buyback_reverse(uuid,uuid,text,numeric,text,text) to authenticated;

create function public.equipment_buyback_cash_movements(p_day date) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not (public.equipment_buyback_access()->>'can_approve')::boolean then
    raise exception 'Owner access required'; end if;
  if p_day is null then raise exception 'Report date required'; end if;
  return jsonb_build_object(
    'payouts',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'amount',b.payout_amount,
      'method',b.payout_method,'reference',b.payout_reference,'at',b.settled_at))
      from public.equipment_buybacks b where b.status in ('settled','reversed') and
      (b.settled_at at time zone 'Asia/Manila')::date=p_day and b.payout_amount>0),'[]'::jsonb),
    'recoveries',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'amount',b.payout_amount,
      'method',b.recovery_method,'reference',b.recovery_reference,'at',b.reversed_at))
      from public.equipment_buybacks b where b.status='reversed' and
      (b.reversed_at at time zone 'Asia/Manila')::date=p_day and b.payout_amount>0),'[]'::jsonb),
    'expenses',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'amount',e.amount,
      'kind',e.kind,'method',e.payment_method,'reference',e.receipt_reference,'at',e.expense_date))
      from public.equipment_buyback_expenses e join public.equipment_buybacks b on b.id=e.buyback_id
      where b.status='settled' and e.approval_status='approved' and e.expense_date=p_day),'[]'::jsonb),
    'pending_cash_expenses',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,
      'amount',e.amount,'reference',e.receipt_reference))
      from public.equipment_buyback_expenses e join public.equipment_buybacks b on b.id=e.buyback_id
      where b.status='settled' and e.approval_status='pending' and e.expense_date=p_day
        and lower(trim(e.payment_method))='cash'),'[]'::jsonb),
    'resales',coalesce((select jsonb_agg(jsonb_build_object('id',r.buyback_id,'amount',r.sold_price,
      'method',r.payment_method,'reference',r.payment_reference,'at',r.sold_on))
      from public.equipment_buyback_resales r where r.status='sold' and r.sold_on=p_day),'[]'::jsonb));
end; $$;
revoke all on function public.equipment_buyback_cash_movements(date) from public,anon;
grant execute on function public.equipment_buyback_cash_movements(date) to authenticated;

create function private.equipment_buyback_invoice_reserved(p_invoice_id uuid) returns boolean
language sql security definer set search_path='' as $$
  select exists(select 1 from public.equipment_buybacks b
    cross join lateral jsonb_array_elements(b.approved_snapshot->'allocations') a
    where b.status='approved' and a->>'kind'='invoice'
      and a->>'id'=p_invoice_id::text);
$$;
revoke all on function private.equipment_buyback_invoice_reserved(uuid) from public,anon,authenticated;

create function public.equipment_buyback_invoice_reserved(p_invoice_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not exists(select 1 from public.admin_users
      where auth_user_id=auth.uid() and is_active=true) then
    raise exception 'Admin authentication required'; end if;
  return private.equipment_buyback_invoice_reserved(p_invoice_id);
end; $$;
revoke all on function public.equipment_buyback_invoice_reserved(uuid) from public,anon;
grant execute on function public.equipment_buyback_invoice_reserved(uuid) to authenticated;

create function private.equipment_buyback_guard_offset() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_method text;
begin
  if tg_table_name='reseller_payments' then
    v_method:=case when tg_op='DELETE' then old.payment_method else new.payment_method end;
    if tg_op='UPDATE' and lower(trim(coalesce(old.payment_method,''))) in ('equipment buyback offset','equipment buyback reversal') then
      v_method:=old.payment_method; end if;
  elsif tg_table_name='rolling_cart_payments' then
    v_method:=case when tg_op='DELETE' then old.method else new.method end;
    if tg_op='UPDATE' and lower(trim(coalesce(old.method,'')))='equipment buyback offset' then
      v_method:='Equipment Buyback Offset'; end if;
  else
    v_method:=case when tg_op='DELETE' then old.payment_method else new.payment_method end;
    if tg_op='UPDATE' and lower(trim(coalesce(old.payment_method,'')))='equipment buyback offset' then
      v_method:='Equipment Buyback Offset'; end if;
  end if;
  if lower(trim(coalesce(v_method,''))) in ('equipment buyback offset','equipment buyback reversal') and
    current_setting('equipment_buyback.posting',true) is distinct from 'yes' then
    raise exception 'Buyback offsets can only be posted by the atomic settlement'; end if;
  if tg_table_name='reseller_payments' then
    if tg_op='INSERT' then
      if new.invoice_id is not null and
        current_setting('equipment_buyback.posting',true) is distinct from 'yes' and
        private.equipment_buyback_invoice_reserved(new.invoice_id) then
        raise exception 'Invoice reserved by approved buyback; reopen offer before payment';
      end if;
    end if;
  end if;
  return case when tg_op='DELETE' then old else new end;
end; $$;
create trigger equipment_buyback_reseller_payment_guard
  before insert or update or delete on public.reseller_payments
  for each row execute function private.equipment_buyback_guard_offset();
create trigger equipment_buyback_cart_payment_guard
  before insert or update or delete on public.rolling_cart_payments
  for each row execute function private.equipment_buyback_guard_offset();
create trigger equipment_buyback_obligation_payment_guard
  before insert or update or delete on public.reseller_obligation_payments
  for each row execute function private.equipment_buyback_guard_offset();
revoke all on function private.equipment_buyback_guard_offset() from public,anon,authenticated;

create function private.equipment_buyback_guard_invoice() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_ledger numeric;
begin
  if exists(select 1 from public.equipment_buyback_allocations a
    join public.equipment_buybacks b on b.id=a.buyback_id
    where a.obligation_kind='invoice' and a.obligation_id=new.id and b.status in ('settled','reversed')) then
    select coalesce(sum(amount),0) into v_ledger from public.reseller_payments where invoice_id=new.id;
    if round(coalesce(new.paid_amount,0),2)<>round(v_ledger,2) or
      (new.status='paid') is distinct from (round(coalesce(new.paid_amount,0),2)>=round(new.total_amount,2)) or
      round(coalesce(new.paid_amount,0),2)>round(new.total_amount,2) then
      raise exception 'Buyback invoice ledger or status mismatch; refresh and retry'; end if;
  end if;
  return new;
end; $$;
create trigger equipment_buyback_invoice_guard
  before update of paid_amount,total_amount,status on public.delivery_invoices
  for each row execute function private.equipment_buyback_guard_invoice();
revoke all on function private.equipment_buyback_guard_invoice() from public,anon,authenticated;

-- New buyback tables remain RPC-only. Legacy settlement paths require a
-- compatible write guard before this migration can be approved for production.

-- Keep the existing owner cash handover arithmetic, but classify buyback offsets
-- as noncash instead of rejecting them as an unknown receipt method.
create or replace function private.cash_handover_expected(p_day date, p_raw jsonb, p_expenses jsonb)
returns numeric language plpgsql set search_path='' as $$
declare r jsonb; marker text[]; total numeric := 0; method text;
begin
  for r in select value from jsonb_array_elements(p_raw->'daily_sales') loop
    if ((r->>'created_at')::timestamptz at time zone 'Asia/Manila')::date is distinct from p_day or coalesce((r->>'total_walkin')::numeric,0)+coalesce((r->>'total_messenger')::numeric,0)<=0 then continue; end if;
    marker := regexp_match(coalesce(r->>'notes',''), 'SAGS-POS-SHIFT-CLOSING\|([^|\s;]+)\|(\d{4}-\d{2}-\d{2})');
    if marker is not null then continue; end if;
    if r->>'cash_received' is null or r->>'gcash_received' is null or r->>'other_online_received' is null or r->>'unpaid_amount' is null then
      raise exception 'Review Daily Sales payment splits before handover'; end if;
    total := total + greatest(0,round((r->>'cash_received')::numeric,2));
  end loop;
  for r in select value from jsonb_array_elements(coalesce(p_raw->'pos_cash_receipts','[]')) loop
    if ((r->>'received_at')::timestamptz at time zone 'Asia/Manila')::date=p_day then total:=total+greatest(0,round(coalesce((r->>'actual_received')::numeric,0),2)); end if;
  end loop;
  for r in select value from jsonb_array_elements(p_raw->'daily_online') loop
    if ((r->>'created_at')::timestamptz at time zone 'Asia/Manila')::date is distinct from p_day or lower(coalesce(r->>'status','active'))='void' or coalesce((r->>'amount')::numeric,0)<=0 then continue; end if;
    if r->>'count_as_revenue'='false' then
      if r->>'receipt_already_counted'='true' then continue; end if;
      if r->>'receipt_already_counted' is null then raise exception 'Review ambiguous online receipts before handover'; end if;
    end if;
    method:=lower(trim(coalesce(r->>'payment_method','')));
    if method='cash' then total:=total+round((r->>'amount')::numeric,2);
    elsif method !~ '(gcash|maya|bank|online|card|qr|check)' then raise exception 'Review unknown payment method before handover'; end if;
  end loop;
  for r in select value from jsonb_array_elements(p_raw->'reseller_payments') loop
    if ((r->>'created_at')::timestamptz at time zone 'Asia/Manila')::date is distinct from p_day or coalesce((r->>'amount')::numeric,0)<=0 then continue; end if;
    method:=lower(trim(coalesce(r->>'payment_method','')));
    if method='equipment buyback offset' then continue;
    elsif method='cash' then total:=total+round((r->>'amount')::numeric,2);
    elsif method !~ '(gcash|maya|bank|online|card|qr|check)' then raise exception 'Review unknown payment method before handover'; end if;
  end loop;
  for r in select value from jsonb_array_elements(p_raw->'outlet_remittances') loop
    if lower(coalesce(r->>'status',''))<>'approved' or ((r->>'created_at')::timestamptz at time zone 'Asia/Manila')::date<>p_day or coalesce((r->>'actual_remitted_amount')::numeric,0)<=0 then continue; end if;
    method:=lower(trim(coalesce(r->>'payment_method','')));
    if method='cash' then total:=total+round((r->>'actual_remitted_amount')::numeric,2);
    elsif method !~ '(gcash|maya|bank|online|card|qr|check)' then raise exception 'Review unknown payment method before handover'; end if;
  end loop;
  for r in select value from jsonb_array_elements(p_expenses) loop
    if r->>'status'='approved' and r->>'expense_date'=p_day::text and nullif(r->>'payment_method','') is null then raise exception 'Review expense payment methods before handover'; end if;
    if r->>'payment_method'='cash' and r->>'paid_date'=p_day::text then total:=total-round(coalesce((r->>'classified_amount')::numeric,0),2); end if;
  end loop;
  for r in select value from jsonb_array_elements(p_raw->'bank_deposits') loop
    if r->>'deposit_date'=p_day::text and lower(coalesce(r->>'status',''))='deposited' then total:=total-round(coalesce((r->>'amount')::numeric,0),2); end if;
  end loop;
  if exists(select 1 from public.equipment_buyback_expenses e
      join public.equipment_buybacks b on b.id=e.buyback_id
      where b.status='settled' and e.approval_status='pending' and e.expense_date=p_day
        and lower(trim(e.payment_method))='cash') then
    raise exception 'Review pending buyback cash expenses before handover'; end if;
  -- Equipment acquisition and resale remain separate from donut sales.
  select total
    - coalesce((select sum(payout_amount) from public.equipment_buybacks
      where status in ('settled','reversed') and lower(trim(coalesce(payout_method,'')))='cash'
        and (settled_at at time zone 'Asia/Manila')::date=p_day),0)
    - coalesce((select sum(e.amount) from public.equipment_buyback_expenses e
      join public.equipment_buybacks b on b.id=e.buyback_id
      where b.status='settled' and e.approval_status='approved'
        and lower(trim(e.payment_method))='cash' and e.expense_date=p_day),0)
    + coalesce((select sum(sold_price) from public.equipment_buyback_resales
      where status='sold' and lower(trim(coalesce(payment_method,'')))='cash'
        and sold_on=p_day),0) into total;
  select total+coalesce((select sum(payout_amount) from public.equipment_buybacks
    where status='reversed' and lower(trim(coalesce(recovery_method,'')))='cash'
      and (reversed_at at time zone 'Asia/Manila')::date=p_day),0) into total;
  return total;
end;
$$;
revoke all on function private.cash_handover_expected(date,jsonb,jsonb) from public,anon,authenticated;
