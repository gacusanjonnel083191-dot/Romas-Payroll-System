begin;
-- Intake is evidence only. It never records a receipt, expense, float, or owner count.
create table private.daily_handover_submitters (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table private.daily_handover_intakes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid unique not null,
  business_date date not null,
  revision integer not null,
  previous_id uuid references private.daily_handover_intakes(id),
  submitted_by uuid not null,
  handover_at timestamptz not null,
  submitted_at timestamptz not null default now(),
  cash numeric(12,2) not null check(cash >= 0),
  expenses numeric(12,2) not null check(expenses >= 0),
  gcash numeric(12,2) not null check(gcash >= 0),
  gcash_expenses numeric(12,2) not null check(gcash_expenses >= 0),
  notes text,
  unique(business_date,revision)
);
revoke all on private.daily_handover_submitters,private.daily_handover_intakes from public,anon,authenticated;
create function private.daily_handover_can_submit() returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from private.daily_handover_submitters s join public.admin_users a on a.auth_user_id=s.user_id
    where s.user_id=auth.uid() and a.is_active=true
  )
$$;
create function private.daily_handover_intake(p_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  allowed boolean := private.daily_handover_can_submit();
  is_owner boolean := auth.uid() is not null and public.business_control_has_role(array['owner']);
  latest jsonb;
  closed boolean;
begin
  if allowed or is_owner then
    select jsonb_build_object('id',i.id,'cash',i.cash,'expenses',i.expenses,'gcash',i.gcash,'gcash_expenses',i.gcash_expenses,'revision',i.revision,'submitted_at',i.submitted_at,'handover_at',i.handover_at,'notes',i.notes)
      into latest from private.daily_handover_intakes i
      where i.business_date=p_day and (is_owner or i.submitted_by=auth.uid()) order by i.revision desc limit 1;
    select owner_physical_count is not null into closed from public.cash_handover_events
      where business_date=p_day order by revision desc limit 1;
    if latest is not null then latest := latest || jsonb_build_object('owner_confirmed',coalesce(closed,false)); end if;
  end if;
  return jsonb_build_object('can_submit',allowed,'latest',latest);
end;
$$;
create function private.submit_daily_cash_handover(p_day date,p_previous_id uuid,p_cash numeric,p_expenses numeric,p_gcash numeric,p_gcash_expenses numeric,p_notes text,p_request_id uuid,p_handover_at timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  i private.daily_handover_intakes%rowtype;
  row_id uuid;
  amount numeric;
begin
  if not private.daily_handover_can_submit() then raise exception 'Daily handover submission access required'; end if;
  if p_day is null or p_day>(now() at time zone 'Asia/Manila')::date or p_request_id is null then raise exception 'Valid date and request ID required'; end if;
  if p_handover_at is null or p_handover_at > clock_timestamp() or (p_handover_at at time zone 'Asia/Manila')::date <> p_day then raise exception 'Actual handover time must be on the business date and not in the future'; end if;
  foreach amount in array array[p_cash,p_expenses,p_gcash,p_gcash_expenses] loop
    if amount is null or amount::text in ('NaN','Infinity','-Infinity') or amount<0 or amount>9999999999.99 or amount<>round(amount,2) then
      raise exception 'Enter each amount with no more than two decimal places';
    end if;
  end loop;
  if length(coalesce(p_notes,''))>1000 then raise exception 'Notes must be at most 1000 characters'; end if;
  perform pg_advisory_xact_lock(hashtextextended('cash-handover:'||p_day::text,0));
  select * into i from private.daily_handover_intakes where request_id=p_request_id;
  if found then
    if i.submitted_by<>auth.uid() or i.business_date<>p_day or i.previous_id is distinct from p_previous_id or i.handover_at<>p_handover_at or i.cash<>p_cash or i.expenses<>p_expenses or i.gcash<>p_gcash or i.gcash_expenses<>p_gcash_expenses or i.notes is distinct from nullif(trim(p_notes),'') then
      raise exception 'Request token already used';
    end if;
    return i.id;
  end if;
  if (select owner_physical_count is not null from public.cash_handover_events where business_date=p_day order by revision desc limit 1) then
    raise exception 'Owner has already counted this date';
  end if;
  select * into i from private.daily_handover_intakes where business_date=p_day order by revision desc limit 1;
  if i.id is distinct from p_previous_id then raise exception 'Handover changed. Refresh before submitting'; end if;
  if i.id is not null and nullif(trim(p_notes),'') is null then raise exception 'Correction reason required'; end if;
  insert into private.daily_handover_intakes(request_id,business_date,revision,previous_id,submitted_by,handover_at,cash,expenses,gcash,gcash_expenses,notes)
    values(p_request_id,p_day,coalesce(i.revision,0)+1,i.id,auth.uid(),p_handover_at,p_cash,p_expenses,p_gcash,p_gcash_expenses,nullif(trim(p_notes),'')) returning id into row_id;
  return row_id;
end;
$$;
revoke all on function private.daily_handover_can_submit() from public,anon,authenticated;
revoke all on function private.daily_handover_intake(date), private.submit_daily_cash_handover(date,uuid,numeric,numeric,numeric,numeric,text,uuid,timestamptz) from public,anon;
grant execute on function private.daily_handover_intake(date), private.submit_daily_cash_handover(date,uuid,numeric,numeric,numeric,numeric,text,uuid,timestamptz) to authenticated;
create function public.daily_cash_handover_intake(p_day date) returns jsonb language sql security invoker set search_path='' as $$
  select private.daily_handover_intake(p_day)
$$;
create function public.submit_daily_cash_handover(p_day date,p_previous_id uuid,p_cash numeric,p_expenses numeric,p_gcash numeric,p_gcash_expenses numeric,p_notes text,p_request_id uuid,p_handover_at timestamptz) returns uuid language sql security invoker set search_path='' as $$
  select private.submit_daily_cash_handover(p_day,p_previous_id,p_cash,p_expenses,p_gcash,p_gcash_expenses,p_notes,p_request_id,p_handover_at)
$$;
revoke all on function public.daily_cash_handover_intake(date), public.submit_daily_cash_handover(date,uuid,numeric,numeric,numeric,numeric,text,uuid,timestamptz) from public,anon;
grant execute on function public.daily_cash_handover_intake(date), public.submit_daily_cash_handover(date,uuid,numeric,numeric,numeric,numeric,text,uuid,timestamptz) to authenticated;
commit;
