import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {buildOwnerDailyReceipts} from '../src/ownerDailyReceipts.js'
const owner=readFileSync(new URL('../src/CashHandover.jsx',import.meta.url),'utf8')
const intake=readFileSync(new URL('../src/DailyHandoverEntry.jsx',import.meta.url),'utf8')
const sql=readFileSync(new URL('../supabase/migrations/20261226093650_daily_handover_intake.sql',import.meta.url),'utf8')
test('a slow date switch cannot expose or copy the previous day',()=>{
  const selector=owner.match(/const currentIntake = (.*)/)[1]
  const select=new Function('intakeResult','date','intakeRefresh','return '+selector)
  const first={date:'2026-12-02',refresh:0,latest:{cash:100}}
  assert.equal(select(first,'2026-12-03',0),null)
  assert.equal(select(first,'2026-12-02',1),null)
  assert.equal(select(first,'2026-12-02',0),first)
})
test('late submission sends the selected Manila handover time, not now',()=>{
  const picker=intake.match(/p_handover_at:(.*?),p_cash:/)[1]
  const toTime=new Function('entry','return '+picker)
  assert.equal(toTime({at:'2026-12-02T00:10'}),'2026-12-01T16:10:00.000Z')
  assert.match(sql,/p_handover_at at time zone 'Asia\/Manila'/)
  assert.match(owner,/new Date\(intake\.handover_at\)/)
})
test('zero without recorded evidence is not a verified tally',()=>{
  assert.match(owner,/!cashEvidence \|\| !expenseEvidence \|\| !gcashEvidence \|\| !gcashExpenseEvidence \? 'Incomplete records'/)
  assert.match(owner,/zero not verified/)
})
test('approved expense comparison excludes the cash-only filter by design',()=>{
  assert.match(owner,/cents\(intake\.expenses\)!==cents\(report\.approvedExpenses\)/)
  assert.match(owner,/Approved expenses dated \{date\}, all payment methods/)
  assert.match(intake,/all payment methods, not only paid/)
})

test('only confirmed GCash expenses paid on the selected date count, without changing physical cash',()=>{
  const day='2026-12-26'
  const report=rows=>buildOwnerDailyReceipts({},day,rows)
  const others=[{payment_method:'gcash',paid_date:'2026-12-25',classified_amount:200}, {payment_method:'other_online',paid_date:day,classified_amount:300}, {payment_method:'cash',paid_date:day,classified_amount:50}]
  const before=report(others)
  assert.equal(before.gcashExpensesPaid,null)
  const after=report([...others,{payment_method:'gcash',paid_date:day,expense_date:'2026-12-24',classified_amount:91.05}])
  assert.equal(after.gcashExpensesPaid,91.05)
  assert.equal(after.netRecordedCash,before.netRecordedCash)
  assert.equal(after.totals.gcash,before.totals.gcash)
  assert.match(intake,/p_gcash_expenses:Number\(entry\.gcashExpenses\)/)
  assert.match(sql,/i\.gcash_expenses<>p_gcash_expenses/)
  assert.match(owner,/cents\(intake\.gcash_expenses\)!==cents\(report\.gcashExpensesPaid\)/)
})

test('handover stores both GCash amounts independently and requires the expense field',async()=>{
  const {PGlite}=await import('@electric-sql/pglite')
  const db=new PGlite()
  const myra='11111111-1111-4111-a111-111111111111'
  const other='22222222-2222-4222-a222-222222222222'
  const ownerId='33333333-3333-4333-a333-333333333333'
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema private; create schema auth; grant usage on schema private,auth to authenticated;
      create function auth.uid() returns uuid language sql stable as 'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
      create table auth.users(id uuid primary key);
      create table public.admin_users(auth_user_id uuid,is_active boolean);
      create table public.cash_handover_events(business_date date,revision int,owner_physical_count numeric);
      create function public.business_control_has_role(text[]) returns boolean language sql stable as
        'select auth.uid() = ''${ownerId}''::uuid';
      insert into auth.users values ('${myra}'),('${other}'),('${ownerId}');
      insert into public.admin_users values ('${myra}',true),('${other}',true),('${ownerId}',true);
    `)
    await db.exec(sql)
    await db.exec(`insert into private.daily_handover_submitters values ('${myra}'); set role authenticated;`)
    const asUser=async id=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[id])
    const submit=(expense)=>db.query("select public.submit_daily_cash_handover('2026-12-25',null,150,120,270,$1,null,'44444444-4444-4444-a444-444444444444','2026-12-25T10:00:00+08') as id",[expense])
    const intake=async()=> (await db.query("select public.daily_cash_handover_intake('2026-12-25') as value")).rows[0].value
    await asUser(other)
    await assert.rejects(submit(90),/submission access required/)
    await asUser(myra)
    await assert.rejects(submit(null),/Enter each amount/)
    const saved=(await submit(90)).rows[0].id
    assert.equal((await submit(90)).rows[0].id,saved)
    await assert.rejects(submit(95),/Request token already used/)
    await asUser(ownerId)
    const {latest} = await intake()
    assert.deepEqual([latest.cash,latest.gcash,latest.gcash_expenses],[150,270,90])
    await asUser(other)
    assert.deepEqual(await intake(),{can_submit:false,latest:null})
  } finally {
    await db.close()
  }
})

