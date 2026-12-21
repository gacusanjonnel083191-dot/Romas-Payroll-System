import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {PGlite} from '@electric-sql/pglite'
import {makeEmployeeThirteenthStatement} from '../src/employeeThirteenthStatement.js'
const A='10000000-0000-4000-8000-000000000001', B='10000000-0000-4000-8000-000000000002', X='10000000-0000-4000-8000-000000000003'
const TA='20000000-0000-4000-8000-000000000001', TB='20000000-0000-4000-8000-000000000002'
const O='30000000-0000-4000-8000-000000000001'
const from='2026-05-26',to='2026-06-17'
const mission=readFileSync(new URL('../supabase/migrations/20261221225630_employee_thirteenth_statement_delivery.sql',import.meta.url),'utf8')
test('private batch delivery computes released basic pay, isolates staff, and fails atomically',async()=>{
 const db=new PGlite()
 try{
 await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema private;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function private.cash_advance_admin_has_role(text[]) returns boolean language sql stable as $$ select coalesce(auth.uid()='${O}'::uuid,false) and 'owner'=any($1) $$;
 create table employees(id uuid primary key,full_name text,employee_code text,is_active boolean);
 create table payroll_records(employee_id uuid,payroll_start date,payroll_end date,basic_pay numeric,payroll_released boolean,payroll_status text);
 create table attendance_logs(employee_id uuid,attendance_date date,time_in time,time_out time,status text);
 create table private.sessions(token uuid,employee_id uuid,expires_at timestamptz);
 create function private.employee_portal_session_employee(p_token uuid) returns uuid language plpgsql stable as $$
 declare id uuid;
 begin select s.employee_id into id from private.sessions s join public.employees e on e.id=s.employee_id and e.is_active where s.token=p_token and s.expires_at>now();
 if id is null then raise exception 'Session expired' using errcode='28000'; end if;
 return id; end $$;
 insert into employees values ('${A}','A Employee','EMP-A',true),('${B}','B Employee','EMP-B',true),('${X}','X Former','EMP-X',false);
 insert into private.sessions values ('${TA}','${A}',now()+interval '1 day'),('${TB}','${B}',now()+interval '1 day');
 insert into payroll_records values ('${A}','2026-05-26','2026-06-10',2580.06,true,'released'),('${B}','2026-06-01','2026-06-10',1200,true,'released'),('${A}','2026-06-11','2026-06-17',99999,false,'draft');
 insert into attendance_logs values ('${A}','2026-05-29','08:01','17:01','Present'),('${A}','2026-05-29','08:00','17:00','Present'),('${A}','2026-06-01','08:00','17:00','Present'),('${A}','2026-06-02','08:00',null,'Present'),('${A}','2026-06-03','08:00','17:00','Absent'),('${A}','2026-06-14','08:00','17:00','Present'),('${B}','2026-06-04','08:00','17:00','Present');
 `)
 await db.exec(mission)
 const own=async token=>(await db.query('select public.employee_get_thirteenth_statements($1) as x',[token])).rows[0].x
 const preview=async()=>(await db.query('select public.owner_thirteenth_statement_batch($1,$2) as x',[from,to])).rows[0].x
 const publish=async reviews=>(await db.query('select public.owner_publish_thirteenth_statements($1,$2,$3::jsonb) as x',[from,to,JSON.stringify(reviews)])).rows[0].x
 await db.exec('set role anon')
 await assert.rejects(preview,/permission denied/)
 assert.deepEqual(await own(TA),[])
 await assert.rejects(()=>own(B),/Session expired/)
 await assert.rejects(()=>db.query('select * from private.employee_thirteenth_statements'),/permission denied/)
 await db.exec('reset role; set role authenticated')
 await assert.rejects(preview,/Owner access required/)
 await db.exec(`set test.uid='${O}'`)
 const [a,b]=await preview()
 const local=makeEmployeeThirteenthStatement({from,to,employee:{id:A},records:[{employee_id:A,payroll_start:from,payroll_end:'2026-06-10',basic_pay:'2580.06',payroll_released:true,payroll_status:'released'}],
   attendance:['2026-05-29','2026-06-01'].map(attendance_date=>({employee_id:A,attendance_date,time_in:'08:00',time_out:'17:00',status:'Present'}))})
 assert.equal(a.report.totalCents,local.total)
 assert.equal(a.report.computedCents,local.computed)
 assert.deepEqual(a.report.months.map(m=>m.completedDays),[1,1])
 assert.equal(a.report.partial,true)
 assert.equal(b.employeeId,B)
 assert.equal((await preview()).length,2)
 await assert.rejects(()=>publish([a,{...b,report:{...b.report,totalCents:100000}}]),/source or delivery status changed/)
 assert.deepEqual(await own(TA),[])
 assert.equal(await publish([{...a,paidCents:10000}]),1)
 assert.equal((await own(TA))[0].paidCents,10000)
 assert.deepEqual(await own(TB),[])
 await assert.rejects(()=>publish([a]),/delivery status changed/)
 const [freshA,freshB]=await preview()
 assert.equal(await publish([{...freshA,paidCents:10000},freshB]),1)
 assert.equal((await own(TB))[0].code,'EMP-B')
 assert.equal((await own(TB))[0].paidCents,null)
 assert.equal((await own(TA)).length,1)
 await db.exec('reset role')
 assert.equal((await db.query('select count(*)::int n from payroll_records')).rows[0].n,3)
 await db.query('update employees set is_active=false where id=$1',[A])
 await assert.rejects(()=>own(TA),/Session expired/)
 }finally{await db.close()}
})
