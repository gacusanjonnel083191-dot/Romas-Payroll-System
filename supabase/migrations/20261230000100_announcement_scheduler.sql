-- Scheduled drafts are separate from the legacy publicly readable feed.
create table if not exists private.scheduled_announcements (
 id uuid primary key default gen_random_uuid(),
 title text not null check (length(title) between 1 and 200),
 content text not null check (length(content) between 1 and 10000),
 scheduled_for timestamptz not null,
 created_by uuid not null,
 created_at timestamptz not null default now(),
 cancelled_at timestamptz,
 published_at timestamptz,
 published_announcement_id integer,
 check (cancelled_at is null or published_at is null)
);
alter table private.scheduled_announcements enable row level security;
revoke all on private.scheduled_announcements from public, anon, authenticated;
create index if not exists scheduled_announcements_due_idx
 on private.scheduled_announcements(scheduled_for) where cancelled_at is null and published_at is null;

create or replace function public.owner_schedule_announcement(p_title text,p_content text,p_scheduled_for timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if auth.uid() is null or not private.is_current_owner() then
  raise exception 'Owner access required' using errcode='42501';
 end if;
 if p_scheduled_for is null or p_scheduled_for <= statement_timestamp() or p_scheduled_for > statement_timestamp() + interval '1 year' then
  raise exception 'Select a future posting time within one year' using errcode='22023';
 end if;
 insert into private.scheduled_announcements(title,content,scheduled_for,created_by)
 values (btrim(p_title),btrim(p_content),p_scheduled_for,auth.uid()) returning id into v_id;
 return v_id;
end $$;

create or replace function public.owner_list_scheduled_announcements()
returns table(id uuid,title text,scheduled_for timestamptz)
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.is_current_owner() then
  raise exception 'Owner access required' using errcode='42501';
 end if;
 return query select s.id,s.title,s.scheduled_for from private.scheduled_announcements s
 where s.cancelled_at is null and s.published_at is null
 order by s.scheduled_for;
end $$;

create or replace function public.owner_cancel_scheduled_announcement(p_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.is_current_owner() then
  raise exception 'Owner access required' using errcode='42501';
 end if;
 update private.scheduled_announcements set cancelled_at=statement_timestamp()
 where id=p_id and cancelled_at is null and published_at is null;
 return found;
end $$;

create or replace function private.publish_due_scheduled_announcements()
returns integer language plpgsql security definer set search_path='' as $$
declare v_row private.scheduled_announcements%rowtype; v_public_id integer; v_count integer := 0;
begin
 for v_row in select s.* from private.scheduled_announcements s
  where s.scheduled_for <= statement_timestamp() and s.cancelled_at is null and s.published_at is null
  order by s.scheduled_for,s.id limit 100 for update skip locked
 loop
  insert into public.announcements(title,content,created_by,is_active)
  values(v_row.title,v_row.content,'Management',true) returning id into v_public_id;
  update private.scheduled_announcements set published_at=statement_timestamp(),published_announcement_id=v_public_id
  where id=v_row.id;
  v_count := v_count + 1;
 end loop;
 return v_count;
end $$;

revoke all on function public.owner_schedule_announcement(text,text,timestamptz) from public,anon,authenticated;
revoke all on function public.owner_list_scheduled_announcements() from public,anon,authenticated;
revoke all on function public.owner_cancel_scheduled_announcement(uuid) from public,anon,authenticated;
revoke all on function private.publish_due_scheduled_announcements() from public,anon,authenticated;
grant execute on function public.owner_schedule_announcement(text,text,timestamptz) to authenticated;
grant execute on function public.owner_list_scheduled_announcements() to authenticated;
grant execute on function public.owner_cancel_scheduled_announcement(uuid) to authenticated;

select cron.schedule('romas-publish-scheduled-announcements','* * * * *',
 'select private.publish_due_scheduled_announcements()');
notify pgrst, 'reload schema';
