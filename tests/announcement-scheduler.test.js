import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { philippineAnnouncementTime } from '../src/announcementScheduleTime.js'
test('Philippine midnight is converted independently of the device zone',()=>{
 assert.equal(philippineAnnouncementTime('2027-01-01T00:00'),'2026-12-31T16:00:00.000Z')
 assert.equal(philippineAnnouncementTime('2027-02-29T00:00'),null)
 assert.equal(philippineAnnouncementTime('2027-01-01T00:00Z'),null)
})
test('scheduled queue stays private, validates timing, cancels, and publishes once',async()=>{
 const db=new PGlite()
 try {
  await db.exec(`create role anon; create role authenticated; create schema private; create schema auth; create schema cron;
   create function auth.uid() returns uuid language sql stable as
   'select nullif(current_setting(''test.uid'',true),'''')::uuid';
   create function private.is_current_owner() returns boolean language sql stable as
   'select current_setting(''test.owner'',true) = ''yes''';
   create function cron.schedule(text,text,text) returns bigint language sql as 'select 1::bigint';
   create table public.announcements(id serial primary key,title text,content text,created_by text,is_active boolean);
   grant select on public.announcements to anon,authenticated;
   grant usage on schema private to anon,authenticated;
   select set_config('test.uid','12345678-0000-0000-0000-123456789abc',false);
   select set_config('test.owner','yes',false);`)
  await db.exec(fs.readFileSync(new URL('../supabase/migrations/20261230000100_announcement_scheduler.sql',import.meta.url),'utf8'))
  const q=async(sql)=>(await db.query(sql)).rows
  await db.exec('set role authenticated')
  await assert.rejects(q("select public.owner_schedule_announcement('Invalid','draft',now())"),{code:'22023'})
  await q("select public.owner_schedule_announcement('Scheduled','draft',now()+interval '1 minute')")
  await q("select public.owner_schedule_announcement('Canceled','draft',now()+interval '1 minute')")
  assert.equal((await q("select public.owner_cancel_scheduled_announcement((select id from public.owner_list_scheduled_announcements() where title='Canceled'))"))[0].owner_cancel_scheduled_announcement,true)
  await assert.rejects(q('select * from private.scheduled_announcements'),{code:'42501'})
  await q("select set_config('test.owner','no',false)")
  await assert.rejects(q('select * from public.owner_list_scheduled_announcements()'),{code:'42501'})
  await db.exec('reset role; set role anon')
  await assert.rejects(q('select * from public.owner_list_scheduled_announcements()'),{code:'42501'})
  assert.equal((await q('select * from public.announcements')).length,0)
  await db.exec('reset role')
  assert.equal((await q('select private.publish_due_scheduled_announcements()'))[0].publish_due_scheduled_announcements,0)
  await db.exec("update private.scheduled_announcements set scheduled_for=now()-interval '1 minute'")
  assert.equal((await q('select private.publish_due_scheduled_announcements()'))[0].publish_due_scheduled_announcements,1)
  assert.equal((await q('select private.publish_due_scheduled_announcements()'))[0].publish_due_scheduled_announcements,0)
  assert.deepEqual(await q('select title,created_by from public.announcements'),[{title:'Scheduled',created_by:'Management'}])
 } finally { await db.close() }
})
