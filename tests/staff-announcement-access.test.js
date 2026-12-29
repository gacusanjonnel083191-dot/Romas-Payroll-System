import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

test('staff-only announcements require a verified employee session or a permitted admin', async () => {
 const db=new PGlite()
 try {
  await db.exec(`
   create role anon; create role authenticated; create schema private; create schema cron;
   grant usage on schema private to authenticated;
   create function private.cash_advance_admin_has_role(text[]) returns boolean language sql stable as
    'select coalesce(current_setting(''test.role'',true)=any($1),false)';
   create function private.is_current_owner() returns boolean language sql stable as
    'select current_setting(''test.role'',true) = ''owner''';
   create function private.employee_portal_session_employee(p uuid) returns uuid language plpgsql stable as $$
    begin if p is distinct from '8f66e886-5c9c-4c61-ae8c-5824f40d9705'::uuid then
      raise exception 'Invalid employee session' using errcode='28000'; end if;
      return 'd7ff2a4f-5be8-4c0c-ae67-c291eb183701'::uuid; end $$;
   create table cron.job(jobname text,active boolean);
   create table public.employees(id uuid primary key,full_name text);
   create table public.announcements(id serial primary key,title text,content text,created_at timestamptz default now(),is_active boolean);
   create table public.announcement_views(id serial primary key,announcement_id bigint,employee_id uuid,employee_name text);
   grant all on public.announcements,public.announcement_views to public, anon, authenticated;
   insert into public.employees values('d7ff2a4f-5be8-4c0c-ae67-c291eb183701','Test Staff');
   insert into public.announcements(title,content,is_active) values('Internal','Staff only',true);
  `)
  await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261230000200_staff_only_announcements.sql',import.meta.url),'utf8'))
  const q=async(sql)=>(await db.query(sql)).rows
  await db.exec('set role anon')
  await assert.rejects(q('select * from public.announcements'),{code:'42501'})
  await assert.rejects(q('select * from public.announcement_views'),{code:'42501'})
  await assert.rejects(q('select * from public.employee_portal_unread_announcement(null)'),{code:'28000'})
  const token="'8f66e886-5c9c-4c61-ae8c-5824f40d9705'"
  assert.equal((await q('select title from public.employee_portal_unread_announcement('+token+')'))[0].title,'Internal')
  await q('select public.employee_portal_ack_announcement('+token+',1)')
  await q('select public.employee_portal_ack_announcement('+token+',1)')
  assert.equal((await q('select * from public.employee_portal_unread_announcement('+token+')')).length,0)
  await db.exec('reset role;set role authenticated')
  assert.equal((await q('select * from public.announcements')).length,0)
  await q("select set_config('test.role','supervisor',false)")
  assert.equal((await q('select * from public.announcements')).length,1)
  assert.equal((await q('select * from public.announcement_views')).length,1)
  assert.equal((await q('select public.staff_announcement_scheduler_ready() as ready'))[0].ready,false)
  await q("select set_config('test.role','owner',false)")
  assert.equal((await q('select public.staff_announcement_scheduler_ready() as ready'))[0].ready,false)
  await db.exec(`reset role;
    create function public.owner_schedule_announcement(text,text,timestamptz) returns uuid language sql as 'select null::uuid';
    insert into cron.job values('romas-publish-scheduled-announcements',true);
    set role authenticated;`)
  assert.equal((await q('select public.staff_announcement_scheduler_ready() as ready'))[0].ready,true)
 } finally { await db.close() }
})
