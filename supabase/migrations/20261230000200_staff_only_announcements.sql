-- Legacy employee portal uses a revocable employee session, not an Auth role.
-- Gate raw tables to existing announcement administrators; employee access is via narrow RPCs.
alter table public.announcements enable row level security;
alter table public.announcement_views enable row level security;
revoke all on public.announcements, public.announcement_views from public, anon, authenticated;
grant select, insert, update, delete on public.announcements to authenticated;
grant select on public.announcement_views to authenticated;
revoke all on sequence public.announcements_id_seq, public.announcement_views_id_seq from public, anon, authenticated;
grant usage on sequence public.announcements_id_seq to authenticated;

drop policy if exists announcement_staff_admin_manage on public.announcements;
create policy announcement_staff_admin_manage on public.announcements for all to authenticated
 using (private.cash_advance_admin_has_role(array['owner','manager','hr','supervisor']))
 with check (private.cash_advance_admin_has_role(array['owner','manager','hr','supervisor']));
drop policy if exists announcement_staff_admin_read_views on public.announcement_views;
create policy announcement_staff_admin_read_views on public.announcement_views for select to authenticated
 using (private.cash_advance_admin_has_role(array['owner','manager','hr','supervisor']));

create or replace function public.employee_portal_unread_announcement(p_session_token uuid)
returns table(id integer,title text,content text,created_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
declare v_employee uuid;
begin
 v_employee := private.employee_portal_session_employee(p_session_token);
 return query select a.id,a.title,a.content,a.created_at
 from (select aa.id,aa.title,aa.content,aa.created_at from public.announcements aa
  where aa.is_active order by aa.created_at desc nulls last,aa.id desc limit 1) a
 where not exists (
  select 1 from public.announcement_views v where v.announcement_id=a.id and v.employee_id=v_employee
 );
end $$;

create or replace function public.employee_portal_ack_announcement(p_session_token uuid,p_announcement_id integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_employee uuid; v_name text;
begin
 v_employee := private.employee_portal_session_employee(p_session_token);
 select e.full_name into v_name from public.employees e where e.id=v_employee for update;
 if not exists(select 1 from public.announcements a where a.id=p_announcement_id and a.is_active)
 then return false; end if;
 insert into public.announcement_views(announcement_id,employee_id,employee_name)
 select p_announcement_id,v_employee,v_name
 where not exists(select 1 from public.announcement_views v
  where v.announcement_id=p_announcement_id and v.employee_id=v_employee);
 return true;
end $$;

create or replace function public.staff_announcement_scheduler_ready()
returns boolean language sql stable security definer set search_path='' as $$
 select (select private.is_current_owner())
  and (select relrowsecurity from pg_class where oid='public.announcements'::regclass)
  and (select relrowsecurity from pg_class where oid='public.announcement_views'::regclass)
  and not has_table_privilege('anon','public.announcements','SELECT')
  and not has_table_privilege('anon','public.announcement_views','SELECT')
  and to_regprocedure('public.owner_schedule_announcement(text,text,timestamp with time zone)') is not null
  and exists (select 1 from cron.job where jobname='romas-publish-scheduled-announcements' and active);
$$;

revoke all on function public.employee_portal_unread_announcement(uuid) from public,anon,authenticated;
revoke all on function public.employee_portal_ack_announcement(uuid,integer) from public,anon,authenticated;
revoke all on function public.staff_announcement_scheduler_ready() from public,anon,authenticated;
grant execute on function public.employee_portal_unread_announcement(uuid) to anon,authenticated;
grant execute on function public.employee_portal_ack_announcement(uuid,integer) to anon,authenticated;
grant execute on function public.staff_announcement_scheduler_ready() to authenticated;
notify pgrst, 'reload schema';
