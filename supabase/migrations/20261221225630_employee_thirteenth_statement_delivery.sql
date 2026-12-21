-- Private, owner-published statement snapshots. No payroll, payment or bank writes.
create table if not exists private.employee_thirteenth_statements (
  employee_id uuid not null references public.employees(id) on delete cascade,
  first_date date not null,
  last_date date not null,
  statement jsonb not null,
  sent_at timestamptz not null default now(),
  sent_by uuid not null,
  primary key (employee_id, first_date, last_date),
  check (first_date <= last_date)
);
alter table private.employee_thirteenth_statements enable row level security;
revoke all on private.employee_thirteenth_statements from public, anon, authenticated;

create or replace function private.compute_employee_thirteenth_statement(p_employee uuid, p_from date, p_to date)
returns jsonb language sql stable set search_path = '' as $$
  with matching as (
    select p.payroll_start as d1,p.payroll_end as d2,p.basic_pay as basic,
           (p.payroll_released is true and p.payroll_status='released') as released
    from public.payroll_records p
    where p.employee_id=p_employee and p.payroll_start<=p_to and p.payroll_end>=p_from
  ), cutoffs as (
    select *,lag(d2) over(order by d1,d2) as previous_end from matching where released
  ), checked as (
    select count(*) as n,min(d1) as first_day,max(d2) as last_day,
           coalesce(sum((basic*100)::bigint),0) as total_cents,
           bool_or(basic is null or basic<0 or basic<>round(basic,2) or d1< p_from or d2>p_to
             or d2<d1 or d1<=previous_end) as invalid,
           coalesce(bool_or(d1>previous_end+1),false) as gaps
    from cutoffs
  ), worked as (
    select distinct a.attendance_date
    from public.attendance_logs a
    where a.employee_id=p_employee and a.attendance_date between p_from and p_to
      and a.time_in is not null and a.time_out is not null
      and lower(btrim(coalesce(a.status,'')))<>'absent'
      and exists(select 1 from cutoffs c where a.attendance_date between c.d1 and c.d2)
  ), months as (
    select g::date as d from generate_series(date_trunc('month',p_from::timestamp),date_trunc('month',p_to::timestamp),interval '1 month') g
  )
  select case
    when n=0 then jsonb_build_object('error','No released payroll in the selected period.')
    when invalid then jsonb_build_object('error','A cutoff overlaps, crosses the selected dates, or has invalid basic pay. Review the source.')
    else jsonb_build_object(
      'from',p_from,'to',p_to,'first',first_day,'last',last_day,'totalCents',total_cents,
      'computedCents',round(total_cents/12),
      'partial',gaps or first_day>p_from or last_day<p_to or exists (select 1 from matching where released is not true),
      'basis',(select jsonb_agg(jsonb_build_object('from',d1,'to',d2,'basicCents',(basic*100)::bigint) order by d1,d2) from cutoffs),
      'months',(select jsonb_agg(jsonb_build_object('month',to_char(m.d,'YYYY-MM'),
        'completedDays',(select count(*) from worked w where w.attendance_date>=m.d and w.attendance_date<(m.d+interval '1 month')),
        'covered',exists(select 1 from cutoffs c where c.d2>=m.d and c.d1<(m.d+interval '1 month'))) order by m.d) from months m)
    )
  end from checked;
$$;
revoke all on function private.compute_employee_thirteenth_statement(uuid,date,date) from public, anon, authenticated;

create or replace function public.owner_thirteenth_statement_batch(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.cash_advance_admin_has_role(array['owner']) then
    raise exception 'Owner access required.' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_from>p_to or extract(year from p_from)<>extract(year from p_to)
      or extract(year from p_from) not between 2000 and 2100 then
    raise exception 'Choose dates within one calendar year.' using errcode='22023';
  end if;
  return (with employee_reports as materialized (
    select e.id,e.full_name,e.employee_code,private.compute_employee_thirteenth_statement(e.id,p_from,p_to) report
    from public.employees e where e.is_active is true
  )
  select coalesce(jsonb_agg(jsonb_build_object('employeeId',r.id,'name',r.full_name,'code',r.employee_code,
    'report',r.report,'sentAt',s.sent_at,'previousPaidCents',s.statement->'paidCents') order by r.full_name,r.employee_code,r.id),'[]'::jsonb)
  from employee_reports r left join private.employee_thirteenth_statements s
    on s.employee_id=r.id and s.first_date=(r.report->>'first')::date and s.last_date=(r.report->>'last')::date);
end;
$$;
revoke all on function public.owner_thirteenth_statement_batch(date,date) from public, anon, authenticated;
grant execute on function public.owner_thirteenth_statement_batch(date,date) to authenticated;

create or replace function public.owner_publish_thirteenth_statements(p_from date,p_to date,p_reviews jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_batch jsonb; v_item jsonb; v_current jsonb; v_report jsonb; v_emp uuid; v_paid bigint; v_count integer:=0;
begin
  if not private.cash_advance_admin_has_role(array['owner']) then
    raise exception 'Owner access required.' using errcode='42501';
  end if;
  if jsonb_typeof(p_reviews) is distinct from 'array' then
    raise exception 'Select reviewed statements.' using errcode='22023';
  end if;
  if jsonb_array_length(p_reviews) not between 1 and 200
    or (select count(distinct i->>'employeeId') from jsonb_array_elements(p_reviews) i)<>jsonb_array_length(p_reviews) then
    raise exception 'Select one or more distinct employee statements.' using errcode='22023';
  end if;
  -- Serialize publication so concurrent confirmations cannot replace a reviewed status.
  perform pg_advisory_xact_lock(7121301);
  v_batch := public.owner_thirteenth_statement_batch(p_from,p_to);
  for v_item in select value from jsonb_array_elements(p_reviews) loop
    v_emp:=(v_item->>'employeeId')::uuid;
    select value into v_current from jsonb_array_elements(v_batch) where value->>'employeeId'=v_emp::text;
    v_report:=v_current->'report';
    if v_report is null or v_report ? 'error'
      or v_report is distinct from v_item->'report'
      or v_current->'name' is distinct from v_item->'name'
      or v_current->'code' is distinct from v_item->'code'
      or v_current->'sentAt' is distinct from v_item->'sentAt' then
      raise exception 'The source or delivery status changed. Compute and review the batch again.' using errcode='40001';
    end if;
    perform 1 from public.employees where id=v_emp and is_active is true for share;
    if not found then
      raise exception 'Employee access changed. Compute and review the batch again.' using errcode='40001';
    end if;
    v_paid:=null;
    if v_item->>'paidCents' is not null then
      if v_item->>'paidCents' !~ '^\d{1,12}$' then
        raise exception 'Invalid previously paid amount.' using errcode='22023';
      end if;
      v_paid:=(v_item->>'paidCents')::bigint;
      if v_paid>(v_report->>'computedCents')::bigint then
        raise exception 'Previous payment exceeds the calculation for this coverage.' using errcode='22023';
      end if;
    end if;
    insert into private.employee_thirteenth_statements as s(employee_id,first_date,last_date,statement,sent_by)
      values(v_emp,(v_report->>'first')::date,(v_report->>'last')::date,
        v_report||jsonb_build_object('name',v_current->'name','code',v_current->'code','paidCents',v_paid),auth.uid())
      on conflict(employee_id,first_date,last_date) do update
        set statement=excluded.statement,sent_at=now(),sent_by=excluded.sent_by
        where s.statement is distinct from excluded.statement;
    if found then v_count:=v_count+1; end if;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.owner_publish_thirteenth_statements(date,date,jsonb) from public, anon, authenticated;
grant execute on function public.owner_publish_thirteenth_statements(date,date,jsonb) to authenticated;

create or replace function public.employee_get_thirteenth_statements(p_session_token uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_employee uuid;
begin
  v_employee := private.employee_portal_session_employee(p_session_token);
  return (select coalesce(jsonb_agg(q.statement||jsonb_build_object('sentAt',q.sent_at) order by q.last_date desc,q.sent_at desc),'[]'::jsonb)
    from (select s.statement,s.sent_at,s.last_date from private.employee_thirteenth_statements s
          where s.employee_id=v_employee order by s.last_date desc,s.sent_at desc limit 50) q);
end;
$$;
revoke all on function public.employee_get_thirteenth_statements(uuid) from public, anon, authenticated;
grant execute on function public.employee_get_thirteenth_statements(uuid) to anon, authenticated;
notify pgrst, 'reload schema';
