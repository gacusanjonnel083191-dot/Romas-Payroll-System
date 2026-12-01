-- The existing trigger now routes overtime for every department directly to the owner.
drop policy if exists time_adjustment_production_supervisor_review on public.time_adjustment_requests;
create or replace function public.guard_production_overtime_approval_chain()
returns trigger language plpgsql security invoker
set search_path = pg_catalog, public
as $$
declare
  actual_reason text;
begin
  if new.request_type = 'overtime' and tg_op = 'INSERT' then
    actual_reason := btrim(split_part(coalesce(new.employee_reason,''), 'OT-TIME-RANGE[', 1));
    if char_length(actual_reason) < 15 or
       lower(actual_reason) = any(array[
         'operational requirements / volume of work',
         'rush order / client deadline',
         'staff shortage / manpower gap',
         'management request',
         'inventory or restocking task',
         'others'
       ]::text[]) then
      raise exception using errcode='P0001',
        message='OT_SPECIFIC_REASON_REQUIRED: Describe the actual work performed and why overtime was needed (at least 15 characters).';
    end if;
  end if;

  if tg_op = 'INSERT' then
    if new.request_type = 'overtime' and (
      new.status is distinct from 'pending' or new.supervisor_reviewed_at is not null
      or new.supervisor_reviewed_by is not null or new.supervisor_reviewed_name is not null
      or new.supervisor_review_note is not null) then
      raise exception 'Overtime requests must start pending owner approval.';
    end if;
    return new;
  end if;
  if old.request_type = 'overtime' or new.request_type = 'overtime' then
    if not exists (select 1 from public.admin_users u where u.auth_user_id = auth.uid()
      and u.is_active and (lower(btrim(u.role)) = 'owner' or 'owner' = any(
        string_to_array(lower(replace(coalesce(u.extra_roles,''),' ','')), ',')))) then
      raise exception 'Only the owner may review overtime.';
    end if;
    if row(new.employee_id,new.request_type,new.employee_reason,new.employee_code,new.employee_name,
           new.supervisor_reviewed_at,new.supervisor_reviewed_by,new.supervisor_reviewed_name,new.supervisor_review_note)
      is distinct from row(old.employee_id,old.request_type,old.employee_reason,old.employee_code,old.employee_name,
           old.supervisor_reviewed_at,old.supervisor_reviewed_by,old.supervisor_reviewed_name,old.supervisor_review_note) then
      raise exception 'Overtime filing identity and historical supervisor details are locked.';
    end if;
    if new.status = 'approved' and old.status not in ('approved','pending') then
      raise exception 'Only pending overtime can be approved.';
    end if;
  end if;
  return new;
end;
$$;
