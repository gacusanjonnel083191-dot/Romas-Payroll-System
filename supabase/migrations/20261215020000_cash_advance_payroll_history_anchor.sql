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
    -- Historical headers with no workflow state or payslips may predate
    -- the payroll ledger. Saved drafts and reviews enter through payroll_records.
    union all select min(payroll_end::date) from public.payroll_periods
      where nullif(trim(payroll_status),'') is not null
  ) history;
  -- With no payroll history, begin at the most recently completed cutoff.
  seed:=least(seed,case when extract(day from issued)<10 then (date_trunc('month',issued)-interval '1 month')::date+24
    when extract(day from issued)<25 then date_trunc('month',issued)::date+9 else date_trunc('month',issued)::date+24 end);
  select hire_date into hired from public.employees where id=new.employee_id;
  new.first_deduction_end:=private.ca_first_open_cutoff(private.ca_cutoff_end(greatest(seed,hired)));
  return new;
end $$;
revoke all on function private.ca_assign_first_cutoff() from public,anon,authenticated;
