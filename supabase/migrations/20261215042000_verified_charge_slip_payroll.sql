begin;

create unique index payroll_adjustments_one_verified_charge_slip
on public.payroll_adjustments (source_id)
where source_type='verified_charge_slip';

create index payroll_adjustments_verified_charge_slip_employee_date
on public.payroll_adjustments (employee_id, adjustment_date)
where source_type='verified_charge_slip';

create function private.post_verified_charge_slip(
  p_document_id uuid, p_expected_updated_at timestamptz, p_cutoff_end date,
  p_authority_ref text, p_employee_auth_ref text
) returns jsonb
language plpgsql security definer set search_path=''
as $$
declare
  d public.company_document_records%rowtype;
  e public.employees%rowtype;
  existing public.payroll_adjustments%rowtype;
  v_values jsonb;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_start date;
  v_linked_status text;
  v_adjustment_id uuid;
  v_actor text;
  v_notes text;
  v_prefix constant text := '__RD_FORM_DATA_V1__:';
begin
  if auth.uid() is null or not exists (select 1 from public.admin_users au where au.auth_user_id=auth.uid() and au.is_active=true and lower(btrim(au.role))='owner') then
    raise exception 'Owner access is required.' using errcode='42501';
  end if;
  select * into strict d from public.company_document_records where id=p_document_id for update;
  if d.form_key is distinct from 'FIN-CHARGE-SLIP' then raise exception 'Not a charge slip.'; end if;
  select * into existing from public.payroll_adjustments
    where source_type='verified_charge_slip' and source_id=d.id::text;
  if found then
    return jsonb_build_object('adjustment_id',existing.id,'cutoff_end',existing.adjustment_date,'already_posted',true);
  end if;
  if d.updated_at is distinct from p_expected_updated_at or coalesce(d.status,'draft') not in ('draft','served') then
    raise exception 'The charge slip changed or is closed. Refresh and review it again.';
  end if;
  if d.subject is distinct from 'Company-Paid Expense' then
    raise exception 'This charge type requires separate review and cannot be posted by this shortcut.';
  end if;
  if left(coalesce(d.remarks,''),length(v_prefix))<>v_prefix then
    raise exception 'Save a structured payroll payment arrangement on the slip first.';
  end if;
  v_values := substring(d.remarks from length(v_prefix)+1)::jsonb -> 'values';
  if v_values #>> '{customFields,paymentMethod}' is distinct from 'Payroll Deduction'
   or coalesce(nullif(v_values #>> '{customFields,installmentCount}',''),'1') <> '1'
   or (coalesce(d.deduction_per_cutoff,0) <> 0 and d.deduction_per_cutoff is distinct from d.amount) then
    raise exception 'Only a single payroll deduction is supported. Cash, offsets and installments are not posted.';
  end if;
  if d.amount is null or d.amount::text in ('NaN','Infinity','-Infinity') or d.amount<=0
     or d.amount<>round(d.amount,2) or d.incident_date is null or coalesce(btrim(d.document_no),'')=''
     or coalesce(btrim(d.items),'')='' then raise exception 'The slip needs a valid amount, incident date and supporting details.'; end if;
  if length(btrim(coalesce(p_authority_ref,''))) not between 8 and 500
    or length(btrim(coalesce(p_employee_auth_ref,''))) not between 8 and 500 then
    raise exception 'Enter the verified legal-basis and signed employee authorization references.';
  end if;
  select * into e from public.employees where id::text=d.employee_id for update;
  if not found or e.is_active is distinct from true then raise exception 'The assigned employee must be active.'; end if;
  select status into v_linked_status from public.employee_charges where company_document_record_id=d.id for update;
  if found and v_linked_status is distinct from 'agreed' then raise exception 'The linked charge is not agreed. Resolve it before posting.'; end if;
  if p_cutoff_end is null or p_cutoff_end<greatest(v_today,d.incident_date,coalesce(d.effective_date,v_today),coalesce(nullif(v_values #>> '{customFields,dueDate}','')::date,v_today))
     or p_cutoff_end>v_today+60 or extract(day from p_cutoff_end) not in (10,25) then
    raise exception 'Select an upcoming cutoff ending on the 10th or 25th, on or after the payment due date.';
  end if;
  v_start := case when extract(day from p_cutoff_end)=25 then p_cutoff_end-14
    else (date_trunc('month',p_cutoff_end)-interval '1 month')::date+25 end;
  lock table public.payroll_periods, public.payroll_records in share row exclusive mode;
  if exists (select 1 from public.payroll_periods p where p.payroll_start<=p_cutoff_end::text and p.payroll_end>=v_start::text
    and (p.computed_at is not null or p.review_sent_at is not null or coalesce(lower(p.payroll_status),'') not in ('','draft','open')))
    or exists (select 1 from public.payroll_records p where p.payroll_start<=p_cutoff_end and p.payroll_end>=v_start) then
    raise exception 'Payroll already exists for that cutoff. Choose a not-yet-computed cutoff.';
  end if;
  if exists (select 1 from public.payroll_adjustments a where
    a.source_id in (d.id::text,(select c.id::text from public.employee_charges c where c.company_document_record_id=d.id))
    or (a.employee_id=e.id and strpos(lower(coalesce(a.notes,'')),lower(d.document_no))>0)) then
    raise exception 'An existing adjustment references this slip. Reconcile it instead of posting twice.';
  end if;
  select coalesce(nullif(btrim(full_name),''),'Owner') into v_actor from public.admin_users
    where auth_user_id=auth.uid() and is_active=true limit 1;
  v_actor := coalesce(v_actor,'Owner');
  v_notes := concat_ws(' | ', 'Charge Slip '||d.document_no, 'Incident date: '||d.incident_date,
    d.subject, nullif(btrim(d.items),''), nullif(btrim(d.details),''));
  insert into public.payroll_adjustments(employee_id, employee_code, employee_name, adjustment_date,
    adjustment_type, category, amount, notes, source_type, source_id, source_payroll_start, source_payroll_end, created_by)
  values(e.id, e.employee_code, e.full_name, p_cutoff_end, 'deduction', 'Charge Slip', d.amount, v_notes,
    'verified_charge_slip', d.id::text, v_start, p_cutoff_end, v_actor) returning id into v_adjustment_id;
  update public.company_document_records set status='closed', closed_date=v_today,
    approved_by=v_actor,owner_approved_by=v_actor,owner_approved_at=now(),updated_at=now() where id=d.id;
  insert into public.audit_logs(action,performed_by,target_employee,details)
    values('VERIFIED CHARGE SLIP POSTED',v_actor,e.full_name,
       concat_ws(' | ', d.document_no, 'PHP '||d.amount, 'Cutoff: '||p_cutoff_end, 'Adjustment: '||v_adjustment_id,
         'Verified authority: '||btrim(p_authority_ref),'Signed authorization: '||btrim(p_employee_auth_ref)));
  return jsonb_build_object('adjustment_id',v_adjustment_id,'cutoff_end',p_cutoff_end,'already_posted',false);
end;
$$;

revoke all on function private.post_verified_charge_slip(uuid,timestamptz,date,text,text) from public,anon,authenticated;
grant execute on function private.post_verified_charge_slip(uuid,timestamptz,date,text,text) to authenticated;

create function public.post_verified_charge_slip(
  p_document_id uuid,p_expected_updated_at timestamptz,p_cutoff_end date,
  p_authority_ref text,p_employee_auth_ref text
) returns jsonb language sql security invoker set search_path=''
as $$ select private.post_verified_charge_slip(p_document_id,p_expected_updated_at,p_cutoff_end,p_authority_ref,p_employee_auth_ref); $$;

revoke all on function public.post_verified_charge_slip(uuid,timestamptz,date,text,text) from public,anon,authenticated;
grant execute on function public.post_verified_charge_slip(uuid,timestamptz,date,text,text) to authenticated;

-- A payroll computation that started before the adjustment was saved cannot
-- publish a stale snapshot missing this deduction.
create function private.guard_payroll_verified_charge_slips()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
  if exists (
    select 1 from public.payroll_adjustments a
    where a.employee_id=new.employee_id and a.source_type='verified_charge_slip'
      and a.adjustment_date between new.payroll_start and new.payroll_end
      and (jsonb_typeof(new.adjustment_breakdown) is distinct from 'array'
        or not coalesce(new.adjustment_breakdown @> jsonb_build_array(jsonb_build_object(
          'id',a.id::text,'type','deduction','amount',a.amount,'date',a.adjustment_date::text)),false))
  ) then
    raise exception 'Payroll is missing a posted charge slip. Recompute this cutoff before continuing.';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_payroll_verified_charge_slips() from public,anon,authenticated;
create trigger check_payroll_verified_charge_slips before insert or update on public.payroll_records
for each row execute function private.guard_payroll_verified_charge_slips();

notify pgrst,'reload schema';
commit;
