begin;

-- NULL retains the original date rule on advances already on the ledger.
alter table public.cash_advances add column if not exists first_deduction_end date;
alter table public.payroll_records add column if not exists considered_advance_ids uuid[];

create or replace function private.ca_cutoff_end(d date) returns date
language sql immutable strict set search_path='' as $$
  select case when extract(day from d)<=10 then date_trunc('month',d)::date+9
              when extract(day from d)<=25 then date_trunc('month',d)::date+24
              else (date_trunc('month',d)+interval '1 month')::date+9 end
$$;

-- Both the period header and its payslips can carry finalization state.
create or replace function private.ca_first_open_cutoff(candidate date) returns date
language plpgsql stable security definer set search_path='' as $$
begin
  while exists(select 1 from public.payroll_records where payroll_end=candidate
    and (payroll_locked or payroll_approved or payroll_released or approved_at is not null
      or released_at is not null or lower(payroll_status) in ('approved','released','locked')))
    or exists(select 1 from public.payroll_periods where payroll_end=candidate::text
      and lower(payroll_status) in ('approved','released','locked')) loop
    candidate:=private.ca_cutoff_end(candidate+1);
  end loop;
  return candidate;
end $$;
revoke all on function private.ca_first_open_cutoff(date) from public,anon,authenticated;

-- The existing payroll settlement lock orders disbursement, draft saves and release.
create or replace function private.ca_assign_first_cutoff() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  issued date := (statement_timestamp() at time zone 'Asia/Manila')::date;
  seed date;
  hired date;
begin
  if tg_op='UPDATE' then
    if new.first_deduction_end is distinct from old.first_deduction_end then
      raise exception 'First deduction cutoff is fixed at disbursement.';
    end if;
    return new;
  end if;
  perform pg_advisory_xact_lock(731946285019::bigint);
  select min(e) into seed from (
    select min(payroll_end) e from public.payroll_records
    union all select min(payroll_end::date) from public.payroll_periods
  ) history;
  -- With no payroll history, begin at the most recently completed cutoff.
  seed:=least(seed,case when extract(day from issued)<10 then (date_trunc('month',issued)-interval '1 month')::date+24
    when extract(day from issued)<25 then date_trunc('month',issued)::date+9 else date_trunc('month',issued)::date+24 end);
  select hire_date into hired from public.employees where id=new.employee_id;
  new.first_deduction_end:=private.ca_first_open_cutoff(private.ca_cutoff_end(greatest(seed,hired)));
  return new;
end $$;
revoke all on function private.ca_assign_first_cutoff() from public,anon,authenticated;
drop trigger if exists ca_assign_first_cutoff on public.cash_advances;
create trigger ca_assign_first_cutoff before insert or update of first_deduction_end on public.cash_advances
for each row execute function private.ca_assign_first_cutoff();

-- Record approval and actual disbursement together, exactly once per pending request.
create or replace function public.disburse_cash_advance_request(p_request bigint,p_installments integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  req public.cash_advance_requests%rowtype;
  ca public.cash_advances%rowtype;
  actor text;
  issued timestamptz;
  stage text;
begin
  if not private.cash_advance_admin_has_role(array['owner']) then raise exception 'Owner access required.'; end if;
  if p_installments is null or p_installments<1 then raise exception 'Invalid installment count.'; end if;
  perform pg_advisory_xact_lock(731946285019::bigint);
  select * into req from public.cash_advance_requests where id=p_request for update;
  if not found or lower(req.status) is distinct from 'pending' then raise exception 'Request is no longer pending. Refresh requests.'; end if;
  if req.amount is null or req.amount<=0 then raise exception 'Invalid advance amount.'; end if;
  select full_name into strict actor from public.admin_users where auth_user_id=auth.uid() and is_active;
  issued:=clock_timestamp();
  insert into public.cash_advances(employee_id,employee_name,employee_code,advance_date,approved_at,approved_by,
    amount,amount_paid,balance,per_payroll_deduction,installments_total,installments_remaining,source_request_id,notes,status)
  values(req.employee_id::uuid,req.employee_name,req.employee_code,(issued at time zone 'Asia/Manila')::date,issued,actor,
    req.amount,0,req.amount,ceil(req.amount*100/p_installments)/100,p_installments,p_installments,req.id::text,req.reason,'Unpaid')
  returning * into ca;
  update public.cash_advance_requests set status='approved',approved_at=issued,processed_at=issued,
    approved_by=actor,processed_by=actor,ca_ledger_id=ca.id::text,request_installments_total=p_installments,
    request_per_payroll_deduction=ca.per_payroll_deduction where id=req.id;
  if not found then raise exception 'Request could not be updated.'; end if;
  select case when bool_or(review_sent_at is not null or lower(payroll_status) in ('review','under_review')
     or lower(employee_acknowledgement) in ('pending','agreed','disputed','auto-acknowledged')) then 'review'
     when count(*)>0 then 'draft' else 'uncomputed' end into stage from public.payroll_records where payroll_end=ca.first_deduction_end;
  return jsonb_build_object('id',ca.id,'first_deduction_end',ca.first_deduction_end,'stage',stage);
end $$;
revoke all on function public.disburse_cash_advance_request(bigint,integer) from public,anon;
grant execute on function public.disburse_cash_advance_request(bigint,integer) to authenticated;

-- Compare the set read by the calculator (including zero-salary deferrals) with
-- the set at save/review/release. Never silently modify a computed payslip.
create or replace function private.ca_validate_cutoff(r public.payroll_records) returns void
language plpgsql security definer set search_path='' as $$
declare expected uuid[]; earliest date;
begin
  select array_agg(id order by id),min(private.ca_first_open_cutoff(first_deduction_end))
    into expected,earliest from public.cash_advances
    where employee_id=r.employee_id and first_deduction_end<=r.payroll_end and balance>0
    and lower(coalesce(status,'')) not in ('cancelled','canceled','void','voided','paid');
  if private.ca_first_open_cutoff(r.payroll_end)<>r.payroll_end then
    raise exception 'This payroll cutoff is locked or released.';
  end if;
  if earliest<r.payroll_end then
    raise exception 'Settle the earlier cash advance cutoff ending % before computing or releasing this cutoff.',earliest;
  end if;
  if coalesce(expected,'{}') <> array(select x from unnest(r.considered_advance_ids) x order by x) then
    raise exception 'Cash advances changed. Reopen the saved payroll, recompute the draft and send it for employee review again.';
  end if;
end $$;
revoke all on function private.ca_validate_cutoff(public.payroll_records) from public,anon,authenticated;

create or replace function private.ca_check_draft() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(731946285019::bigint);
  if tg_op='UPDATE' and new.considered_advance_ids is distinct from old.considered_advance_ids then
    raise exception 'Recompute payroll through the audited draft undo workflow.';
  end if;
  if tg_op='INSERT' or (new.review_sent_at is distinct from old.review_sent_at and new.review_sent_at is not null) then
    perform private.ca_validate_cutoff(new);
  end if;
  return new;
end $$;
revoke all on function private.ca_check_draft() from public,anon,authenticated;
drop trigger if exists ca_check_draft on public.payroll_records;
create trigger ca_check_draft before insert or update of review_sent_at,considered_advance_ids on public.payroll_records
for each row execute function private.ca_check_draft();

-- Keep all deployed receipt, authorization and reconciliation checks in place.
-- Abort on an unfamiliar function body instead of overwriting local changes.
do $migration$
declare
  body text:=pg_get_functiondef('private.ca_payroll_command(text,date,date)'::regprocedure);
  guard text:='ca.advance_date>p_end';
  hook text:='gen:=case when b.state=';
begin
  if strpos(body,'private.ca_validate_cutoff(r)')=0 then
    if strpos(body,guard)=0 or strpos(body,hook)=0 then raise exception 'Unrecognized payroll settlement function.'; end if;
    body:=replace(body,guard,'coalesce(ca.first_deduction_end,ca.advance_date)>p_end');
    body:=replace(body,hook,'if exists(select 1 from public.cash_advances c join public.employees e on e.id=c.employee_id
      where e.is_active and c.first_deduction_end<=p_end and c.balance>0 and lower(c.status)=''unpaid''
        and not exists(select 1 from public.payroll_records p where p.payroll_start=p_start and p.payroll_end=p_end and p.employee_id=c.employee_id))
      then raise exception ''Cash advance recipient is missing from payroll. Recompute and renew employee review.''; end if;
    for r in select * from public.payroll_records where payroll_start=p_start and payroll_end=p_end loop
      if r.payroll_locked or lower(r.payroll_status) in (''locked'',''approved'') or r.released_at is not null then raise exception ''Payroll is locked.''; end if;
      perform private.ca_validate_cutoff(r);
    end loop;
    '||hook);
    execute body;
  end if;
end $migration$;
notify pgrst,'reload schema';
commit;
