-- Production approval required before applying. Arlyn-only pilot; no historical rows change.
create table public.supervisor_ai_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('attendance_time_in','purchase_order','schedule','production_document')),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  payload jsonb not null,
  source_snapshot jsonb not null,
  applied_payload jsonb,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text,
  applied_record_id uuid,
  check ((status='pending' and reviewed_by is null and reviewed_at is null)
      or (status<>'pending' and reviewed_by is not null and reviewed_at is not null))
);
create index supervisor_ai_requests_pending_idx on public.supervisor_ai_requests(status,requested_at desc);
alter table public.supervisor_ai_requests enable row level security;
revoke all on public.supervisor_ai_requests from anon, authenticated;

create or replace function private.supervisor_ai_role()
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_role text;
begin
  select a.role into v_role from public.admin_users a
  where a.auth_user_id = (select auth.uid()) and a.is_active = true
    and ((a.auth_user_id = 'a03bec87-2fc0-42e2-bd8c-63fb01cbe8a8'::uuid and a.role = 'supervisor')
      or (a.auth_user_id = '59d5c160-a49c-4fa4-8661-acc05435241e'::uuid and a.role = 'owner'));
  return v_role;
end $$;
revoke all on function private.supervisor_ai_role() from public;

create table public.supervisor_ai_model_usage (
  actor_id uuid not null,
  usage_date date not null,
  request_count integer not null check (request_count between 1 and 5),
  primary key(actor_id,usage_date)
);
alter table public.supervisor_ai_model_usage enable row level security;
revoke all on public.supervisor_ai_model_usage from anon,authenticated;

create or replace function public.supervisor_ai_pilot_authorized()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.supervisor_ai_role() is not null
$$;
revoke all on function public.supervisor_ai_pilot_authorized() from public,anon;
grant execute on function public.supervisor_ai_pilot_authorized() to authenticated;

create or replace function public.supervisor_ai_pilot_claim_model_call()
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if private.supervisor_ai_role() is null then raise exception 'Pilot access denied' using errcode='42501'; end if;
  insert into public.supervisor_ai_model_usage(actor_id,usage_date,request_count)
    values(auth.uid(),(now() at time zone 'Asia/Manila')::date,1)
    on conflict(actor_id,usage_date) do update
      set request_count=public.supervisor_ai_model_usage.request_count+1
      where public.supervisor_ai_model_usage.request_count<5
    returning request_count into v_count;
  return v_count is not null;
end $$;
revoke all on function public.supervisor_ai_pilot_claim_model_call() from public,anon;
grant execute on function public.supervisor_ai_pilot_claim_model_call() to authenticated;

create or replace function public.supervisor_ai_pilot_context()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_role text := private.supervisor_ai_role();
begin
  if v_role is null then raise exception 'Pilot access denied' using errcode='42501'; end if;
  return jsonb_build_object(
    'role',v_role,
    'today',(now() at time zone 'Asia/Manila')::date,
    'suppliers',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) order by s.name),'[]'::jsonb)
      from public.inventory_suppliers s),
    'low_stock',(select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'supplier_id',i.supplier_id,'name',i.name,'unit',i.unit,
      'current_stock',i.current_stock,'min_stock',i.min_stock,'cost_per_unit',i.cost_per_unit) order by i.name),'[]'::jsonb)
      from public.inventory_items i where i.is_active = true and i.supplier_id is not null
        and i.min_stock > 0 and i.current_stock <= i.min_stock),
    'employees',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.full_name,'employee_code',e.employee_code) order by e.full_name),'[]'::jsonb)
      from public.employees e where e.is_active = true),
    'today_logs',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'employee_id',l.employee_id,'time_in',l.time_in,
      'time_out',l.time_out,'shift_start',l.shift_start,'status',l.status,'updated_at',l.updated_at) order by l.employee_name),'[]'::jsonb)
      from public.attendance_logs l where l.attendance_date = (now() at time zone 'Asia/Manila')::date),
    'schedules',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'employee_id',s.employee_id,'schedule_date',s.schedule_date,
      'shift_start',s.shift_start,'shift_end',s.shift_end,'notes',s.notes) order by s.schedule_date),'[]'::jsonb)
      from public.daily_schedules s where s.schedule_date between (now() at time zone 'Asia/Manila')::date
        and (now() at time zone 'Asia/Manila')::date + 30),
    'requests',(select coalesce(jsonb_agg(to_jsonb(r) order by r.requested_at desc),'[]'::jsonb)
      from (select * from public.supervisor_ai_requests where v_role='owner' or requested_by=(select auth.uid())
        order by requested_at desc limit 50) r)
  );
end $$;
revoke all on function public.supervisor_ai_pilot_context() from public, anon;
grant execute on function public.supervisor_ai_pilot_context() to authenticated;

create or replace function public.supervisor_ai_pilot_stock(p_supplier_id uuid default null,p_search text default '')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if private.supervisor_ai_role() is null then raise exception 'Pilot access denied' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.name),'[]'::jsonb) from
    (select i.id,i.name,i.unit,i.current_stock,i.min_stock,i.cost_per_unit,i.supplier_id
      from public.inventory_items i where i.is_active=true
        and (p_supplier_id is null or i.supplier_id=p_supplier_id)
        and (trim(coalesce(p_search,''))='' or i.name ilike '%' || replace(replace(left(trim(p_search),100),'%','\%'),'_','\_') || '%' escape '\')
      order by i.name limit 100) x);
end $$;
revoke all on function public.supervisor_ai_pilot_stock(uuid,text) from public,anon;
grant execute on function public.supervisor_ai_pilot_stock(uuid,text) to authenticated;

create or replace function private.supervisor_ai_document_title(p_code text)
returns text language sql immutable set search_path = '' as $$
  select title from (values
    ('PROD-PLAN','Daily Production Plan'),('PROD-BATCH','Batch Production Record'),
    ('PROD-MIXING','Dough Mixing Log'),('PROD-PROOFING','Proofing Log'),
    ('PROD-FRYING','Frying Log'),('PROD-FILLING','Filling / Topping Log'),
    ('PROD-YIELD','Product Yield Report'),('PROD-VARIANCE','Production Variance Report'),
    ('PROD-RELEASE','Product Release Form'),('PROD-HOLD','Product Hold Form'),
    ('PROD-DISPOSAL','Product Disposal / Wastage Form'),('QA-CLEANING','Daily Cleaning Checklist'),
    ('QA-PREOP','Pre-Operation Sanitation Checklist'),('QA-POSTOP','Post-Operation Cleaning Checklist'),
    ('QA-CHILLER','Chiller / Filling Temperature Log'),('QA-OIL','Oil Quality Monitoring Log'),
    ('QA-PEST','Pest Control Log'),('QA-CALIBRATION','Equipment Calibration Log'),
    ('QA-CAPA','Corrective Action Report'),('QA-COMPLAINT','Customer Complaint Investigation Form'),
    ('QA-RECALL','Product Recall / Mock Recall Form'),('INV-WD','Company Inventory Withdrawal Slip'),
    ('INV-PR','Purchase Request Form'),('INV-RECEIVING','Receiving Report'),
    ('INV-RAW-INSPECT','Raw Material Inspection Form'),('INV-STOCK-OUT','Stock-Out / Issuance Slip'),
    ('INV-EXPIRED','Expired Item Report'),('INV-FEFO','FEFO Monitoring Sheet')
  ) as allowed(code,title) where code=p_code
$$;
revoke all on function private.supervisor_ai_document_title(text) from public;

-- Existing Document Center policies are permissive for supervisors. Restrict
-- only AI-created drafts so the pilot stays visible to Arlyn and the owner.
create policy supervisor_ai_document_visibility on public.company_document_records
  as restrictive for select to authenticated
  using (document_no not like 'AI-DOC-%' or public.supervisor_ai_pilot_authorized());

create or replace function private.guard_supervisor_ai_document_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_number text;
begin
  if tg_op='INSERT' then v_number := new.document_no; else v_number := old.document_no; end if;
  if v_number like 'AI-DOC-%' and private.supervisor_ai_role() is distinct from 'owner'
    then raise exception 'Only the pilot owner may change an AI-created document' using errcode='42501'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function private.guard_supervisor_ai_document_write() from public;
create trigger guard_supervisor_ai_document_write before insert or update or delete
  on public.company_document_records for each row execute function private.guard_supervisor_ai_document_write();

create or replace function public.supervisor_ai_pilot_submit(p_kind text, p_payload jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_item jsonb; v_ids uuid[] := '{}'; v_supplier public.inventory_suppliers%rowtype;
  v_inventory public.inventory_items%rowtype; v_log public.attendance_logs%rowtype;
  v_schedule public.daily_schedules%rowtype; v_employee public.employees%rowtype;
  v_snapshot jsonb := '[]'::jsonb; v_time time; v_end time; v_date date; v_title text;
begin
  if private.supervisor_ai_role() is distinct from 'supervisor' then raise exception 'Only the pilot supervisor may submit' using errcode='42501'; end if;
  if p_kind='purchase_order' then
    select * into v_supplier from public.inventory_suppliers where id=(p_payload->>'supplier_id')::uuid;
    if not found then raise exception 'Supplier not found'; end if;
    if jsonb_typeof(p_payload->'items') <> 'array' or jsonb_array_length(p_payload->'items') not between 1 and 30 then raise exception 'Select 1 to 30 items'; end if;
    for v_item in select value from jsonb_array_elements(p_payload->'items') loop
      if (v_item->>'item_id')::uuid = any(v_ids) then raise exception 'Duplicate item'; end if;
      v_ids := array_append(v_ids,(v_item->>'item_id')::uuid);
      if (v_item->>'order_qty')::numeric <= 0 or (v_item->>'order_qty')::numeric > 100000000
        or (v_item->>'unit_price')::numeric < 0 or (v_item->>'unit_price')::numeric > 100000000 then raise exception 'Invalid quantity or price'; end if;
      select * into v_inventory from public.inventory_items where id=(v_item->>'item_id')::uuid and supplier_id=v_supplier.id
        and is_active=true and min_stock>0 and current_stock<=min_stock for share;
      if not found then raise exception 'Item is no longer low stock for this supplier'; end if;
      v_snapshot := v_snapshot || jsonb_build_array(jsonb_build_object('item_id',v_inventory.id,'stock',v_inventory.current_stock,
        'name',v_inventory.name,'unit',v_inventory.unit));
    end loop;
    insert into public.supervisor_ai_requests(kind,requested_by,payload,source_snapshot)
      values (p_kind,auth.uid(),jsonb_build_object('supplier_id',v_supplier.id,'supplier_name',v_supplier.name,
        'items',p_payload->'items','notes',left(coalesce(p_payload->>'notes',''),1000)),v_snapshot) returning id into v_id;
  elsif p_kind='schedule' then
    v_date := (p_payload->>'schedule_date')::date;
    v_time := (p_payload->>'shift_start')::time;
    v_end := (p_payload->>'shift_end')::time;
    if v_date not between (now() at time zone 'Asia/Manila')::date and (now() at time zone 'Asia/Manila')::date + 30
      or v_time is null or v_end is null or v_time=v_end then raise exception 'Choose a date within 30 days and distinct shift times'; end if;
    select * into v_employee from public.employees where id=(p_payload->>'employee_id')::uuid and is_active=true;
    if not found then raise exception 'Active employee not found'; end if;
    select * into v_schedule from public.daily_schedules where employee_id=v_employee.id and schedule_date=v_date for share;
    insert into public.supervisor_ai_requests(kind,requested_by,payload,source_snapshot)
      values(p_kind,auth.uid(),jsonb_build_object('employee_id',v_employee.id,'employee_name',v_employee.full_name,
        'schedule_date',v_date,'shift_start',v_time,'shift_end',v_end,'notes',left(coalesce(p_payload->>'notes',''),1000)),
        jsonb_build_object('id',v_schedule.id,'shift_start',v_schedule.shift_start,'shift_end',v_schedule.shift_end,'notes',v_schedule.notes))
      returning id into v_id;
  elsif p_kind='production_document' then
    v_title := private.supervisor_ai_document_title(p_payload->>'form_key');
    v_date := (p_payload->>'document_date')::date;
    if v_title is null then raise exception 'Select a supported production or stock document'; end if;
    if v_date not between (now() at time zone 'Asia/Manila')::date - 7 and (now() at time zone 'Asia/Manila')::date + 30
      then raise exception 'Document date is outside the pilot window'; end if;
    if length(trim(coalesce(p_payload->>'subject',''))) < 5 or length(trim(coalesce(p_payload->>'details',''))) < 10
      then raise exception 'Subject and factual details are required'; end if;
    insert into public.supervisor_ai_requests(kind,requested_by,payload,source_snapshot)
      values(p_kind,auth.uid(),jsonb_build_object('form_key',p_payload->>'form_key','title',v_title,
        'document_date',v_date,'subject',left(trim(p_payload->>'subject'),200),
        'details',left(trim(p_payload->>'details'),5000),'items',left(coalesce(p_payload->>'items',''),2000),
        'remarks',left(coalesce(p_payload->>'remarks',''),2000)),
        jsonb_build_object('source','Document Center catalog','operational_effect',false)) returning id into v_id;
  elsif p_kind='attendance_time_in' then
    v_time := (p_payload->>'new_time_in')::time;
    if v_time is null or length(trim(coalesce(p_payload->>'reason',''))) < 10 then raise exception 'Time and a specific reason are required'; end if;
    select * into v_log from public.attendance_logs where id=(p_payload->>'log_id')::uuid
      and attendance_date=(now() at time zone 'Asia/Manila')::date for share;
    if not found or v_log.time_in is null or v_log.employee_id is distinct from (p_payload->>'employee_id')::uuid
      then raise exception 'Select an existing attendance log for the exact employee and today'; end if;
    insert into public.supervisor_ai_requests(kind,requested_by,payload,source_snapshot)
      values (p_kind,auth.uid(),jsonb_build_object('log_id',v_log.id,'employee_id',v_log.employee_id,
        'employee_name',v_log.employee_name,'attendance_date',v_log.attendance_date,
        'new_time_in',v_time,'reason',left(trim(p_payload->>'reason'),1000)),
        jsonb_build_object('time_in',v_log.time_in,'time_out',v_log.time_out,'updated_at',v_log.updated_at)) returning id into v_id;
  else raise exception 'Unsupported pilot action'; end if;
  return v_id;
end $$;
revoke all on function public.supervisor_ai_pilot_submit(text,jsonb) from public, anon;
grant execute on function public.supervisor_ai_pilot_submit(text,jsonb) to authenticated;

create or replace function public.supervisor_ai_pilot_review(p_request_id uuid,p_decision text,p_payload jsonb default null,p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_req public.supervisor_ai_requests%rowtype; v_payload jsonb; v_item jsonb; v_snap jsonb;
  v_supplier public.inventory_suppliers%rowtype; v_inventory public.inventory_items%rowtype;
  v_log public.attendance_logs%rowtype; v_schedule public.daily_schedules%rowtype;
  v_po_id uuid; v_number text; v_total numeric := 0;
  v_time time; v_end time; v_date date; v_late int; v_shift time; v_grace int; v_ids uuid[] := '{}';
begin
  if private.supervisor_ai_role() is distinct from 'owner' then raise exception 'Owner review required' using errcode='42501'; end if;
  if p_decision not in ('approve','reject') then raise exception 'Invalid decision'; end if;
  select * into v_req from public.supervisor_ai_requests where id=p_request_id for update;
  if not found or v_req.status <> 'pending' then raise exception 'Request already reviewed or missing'; end if;
  if p_decision='reject' then
    update public.supervisor_ai_requests set status='rejected',reviewed_by=auth.uid(),reviewed_at=now(),review_note=left(coalesce(p_note,''),1000)
      where id=p_request_id;
    return jsonb_build_object('status','rejected');
  end if;
  v_payload := coalesce(p_payload,v_req.payload);
  if v_req.kind='purchase_order' then
    if v_payload->>'supplier_id' is distinct from v_req.payload->>'supplier_id' then raise exception 'Supplier cannot change during review'; end if;
    select * into v_supplier from public.inventory_suppliers where id=(v_payload->>'supplier_id')::uuid;
    if not found then raise exception 'Supplier missing'; end if;
    if jsonb_typeof(v_payload->'items') <> 'array' or jsonb_array_length(v_payload->'items') not between 1 and 30 then raise exception 'Select 1 to 30 items'; end if;
    for v_item in select value from jsonb_array_elements(v_payload->'items') loop
      if (v_item->>'item_id')::uuid = any(v_ids) then raise exception 'Duplicate item'; end if;
      v_ids := array_append(v_ids,(v_item->>'item_id')::uuid);
      if not exists(select 1 from jsonb_array_elements(v_req.payload->'items') x where x->>'item_id'=v_item->>'item_id')
        then raise exception 'New items require a new supervisor request'; end if;
      if (v_item->>'order_qty')::numeric <= 0 or (v_item->>'order_qty')::numeric > 100000000
        or (v_item->>'unit_price')::numeric <= 0 or (v_item->>'unit_price')::numeric > 100000000 then raise exception 'Enter valid quantity and positive price for each item'; end if;
      select * into v_inventory from public.inventory_items where id=(v_item->>'item_id')::uuid and supplier_id=v_supplier.id
        and is_active=true and min_stock>0 and current_stock<=min_stock for update;
      if not found then raise exception 'Item is no longer low stock for this supplier'; end if;
      select value into v_snap from jsonb_array_elements(v_req.source_snapshot) where value->>'item_id'=v_item->>'item_id';
      if v_inventory.current_stock is distinct from (v_snap->>'stock')::numeric then raise exception 'Stock changed; prepare a fresh request'; end if;
      v_total := v_total + round((v_item->>'order_qty')::numeric * (v_item->>'unit_price')::numeric,2);
    end loop;
    if exists(select 1 from public.purchase_orders p join public.purchase_order_items pi on pi.po_id=p.id
      where p.supplier_id=v_supplier.id and p.status in ('draft','sent') and pi.item_id=any(v_ids))
      then raise exception 'An open purchase order already includes one of these items'; end if;
    v_number := 'PO-AI-' || to_char(now() at time zone 'Asia/Manila','YYYYMMDD') || '-' || upper(substr(replace(v_req.id::text,'-',''),1,8));
    insert into public.purchase_orders(po_number,supplier_id,supplier_name,payment_terms,status,notes,total_amount)
      values(v_number,v_supplier.id,v_supplier.name,v_supplier.payment_terms,'draft',left(coalesce(v_payload->>'notes',''),1000),round(v_total,2)) returning id into v_po_id;
    for v_item in select value from jsonb_array_elements(v_payload->'items') loop
      select * into v_inventory from public.inventory_items where id=(v_item->>'item_id')::uuid;
      insert into public.purchase_order_items(po_id,item_id,item_name,unit,current_stock,order_qty,unit_price,total_price)
        values(v_po_id,v_inventory.id,v_inventory.name,v_inventory.unit,v_inventory.current_stock,
          (v_item->>'order_qty')::numeric,(v_item->>'unit_price')::numeric,
          round((v_item->>'order_qty')::numeric*(v_item->>'unit_price')::numeric,2));
    end loop;
  elsif v_req.kind='production_document' then
    if v_payload->>'form_key' is distinct from v_req.payload->>'form_key'
      then raise exception 'Document type cannot change during review'; end if;
    v_number := private.supervisor_ai_document_title(v_payload->>'form_key');
    v_date := (v_payload->>'document_date')::date;
    if v_number is null or v_date not between (now() at time zone 'Asia/Manila')::date - 7
      and (now() at time zone 'Asia/Manila')::date + 30 then raise exception 'Unsupported document or date'; end if;
    if length(trim(coalesce(v_payload->>'subject',''))) < 5 or length(trim(coalesce(v_payload->>'details',''))) < 10
      then raise exception 'Subject and factual details are required'; end if;
    insert into public.company_document_records(document_no,form_key,document_type,department,document_date,
      subject,details,items,remarks,prepared_by,status,created_by)
      values('AI-DOC-' || upper(substr(replace(v_req.id::text,'-',''),1,16)),
        v_payload->>'form_key',v_number,case when (v_payload->>'form_key') like 'INV-%' then 'Inventory' else 'Production' end,
        v_date,left(trim(v_payload->>'subject'),200),left(trim(v_payload->>'details'),5000),
        left(coalesce(v_payload->>'items',''),2000),left(coalesce(v_payload->>'remarks',''),2000),
        'Arlyn Verano','draft','Arlyn Verano')
      returning id into v_po_id;
  elsif v_req.kind='schedule' then
    if v_payload->>'employee_id' is distinct from v_req.payload->>'employee_id'
      or v_payload->>'schedule_date' is distinct from v_req.payload->>'schedule_date'
      then raise exception 'Employee and date cannot change during review'; end if;
    v_date := (v_payload->>'schedule_date')::date;
    v_time := (v_payload->>'shift_start')::time;
    v_end := (v_payload->>'shift_end')::time;
    if v_date not between (now() at time zone 'Asia/Manila')::date and (now() at time zone 'Asia/Manila')::date + 30
      or v_time is null or v_end is null or v_time=v_end then raise exception 'Choose a date within 30 days and distinct shift times'; end if;
    if not exists(select 1 from public.employees where id=(v_payload->>'employee_id')::uuid and is_active=true)
      then raise exception 'Employee is no longer active'; end if;
    if exists(select 1 from public.attendance_logs where employee_id=(v_payload->>'employee_id')::uuid
      and attendance_date=v_date and time_in is not null) then raise exception 'Employee already timed in; schedule change blocked'; end if;
    select * into v_schedule from public.daily_schedules where employee_id=(v_payload->>'employee_id')::uuid
      and schedule_date=v_date for update;
    if coalesce(to_jsonb(v_schedule.id),'null'::jsonb) is distinct from v_req.source_snapshot->'id'
      or coalesce(to_jsonb(v_schedule.shift_start),'null'::jsonb) is distinct from v_req.source_snapshot->'shift_start'
      or coalesce(to_jsonb(v_schedule.shift_end),'null'::jsonb) is distinct from v_req.source_snapshot->'shift_end'
      or coalesce(to_jsonb(v_schedule.notes),'null'::jsonb) is distinct from v_req.source_snapshot->'notes'
      then raise exception 'Schedule changed; prepare a fresh request'; end if;
    if v_schedule.id is null then
      insert into public.daily_schedules(employee_id,schedule_date,shift_start,shift_end,notes)
        values((v_payload->>'employee_id')::uuid,v_date,v_time,v_end,left(coalesce(v_payload->>'notes',''),1000))
        returning id into v_po_id;
    else
      update public.daily_schedules set shift_start=v_time,shift_end=v_end,notes=left(coalesce(v_payload->>'notes',''),1000)
        where id=v_schedule.id returning id into v_po_id;
    end if;
  else
    if v_payload->>'log_id' is distinct from v_req.payload->>'log_id' or v_payload->>'employee_id' is distinct from v_req.payload->>'employee_id'
      or v_payload->>'attendance_date' is distinct from v_req.payload->>'attendance_date' then raise exception 'Employee and date cannot change during review'; end if;
    v_time := (v_payload->>'new_time_in')::time;
    if v_time is null or length(trim(coalesce(v_payload->>'reason',''))) < 10 then raise exception 'Time and reason required'; end if;
    if v_time > (now() at time zone 'Asia/Manila')::time then raise exception 'Future time in is not allowed'; end if;
    select * into v_log from public.attendance_logs where id=(v_payload->>'log_id')::uuid for update;
    if not found or v_log.attendance_date <> (now() at time zone 'Asia/Manila')::date
      or v_log.employee_id is distinct from (v_payload->>'employee_id')::uuid
      or v_log.time_in is null or v_log.time_out is not null then raise exception 'Only an open attendance log from today can be corrected automatically'; end if;
    if v_log.updated_at is distinct from (v_req.source_snapshot->>'updated_at')::timestamptz
      or v_log.time_in is distinct from (v_req.source_snapshot->>'time_in')::time then raise exception 'Attendance changed; prepare a fresh request'; end if;
    if exists(select 1 from public.payroll_records p where p.employee_id=v_log.employee_id
      and v_log.attendance_date between p.payroll_start and p.payroll_end) then raise exception 'Payroll already exists for this date'; end if;
    if exists(select 1 from public.time_adjustment_requests t where t.employee_id=v_log.employee_id
      and t.attendance_date=v_log.attendance_date) then raise exception 'Attendance adjustment exists; manual review required'; end if;
    v_shift := v_log.shift_start; v_grace := coalesce(v_log.grace_period_minutes,10);
    if v_shift is null then raise exception 'No shift start; manual review required'; end if;
    v_late := greatest(0, (extract(epoch from (v_time-v_shift)) / 60)::int);
    v_late := case when v_late <= v_grace then 0 when v_late <= 30 then 30 else 60 end;
    update public.attendance_logs set time_in=v_time,late_minutes=v_late,
      status=case when v_late>0 then 'Late' else 'On Time' end,updated_at=now() where id=v_log.id;
    v_po_id := v_log.id;
  end if;
  update public.supervisor_ai_requests set status='approved',reviewed_by=auth.uid(),reviewed_at=now(),
    review_note=left(coalesce(p_note,''),1000),applied_payload=v_payload,applied_record_id=v_po_id where id=p_request_id;
  return jsonb_build_object('status','approved','record_id',v_po_id);
end $$;
revoke all on function public.supervisor_ai_pilot_review(uuid,text,jsonb,text) from public, anon;
grant execute on function public.supervisor_ai_pilot_review(uuid,text,jsonb,text) to authenticated;
notify pgrst, 'reload schema';
