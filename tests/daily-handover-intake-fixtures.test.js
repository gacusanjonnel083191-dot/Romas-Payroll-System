import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const owner=readFileSync(new URL('../src/CashHandover.jsx',import.meta.url),'utf8')
const intake=readFileSync(new URL('../src/DailyHandoverEntry.jsx',import.meta.url),'utf8')
const sql=readFileSync(new URL('../supabase/migrations/20261226000000_daily_handover_intake.sql',import.meta.url),'utf8')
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
  assert.match(owner,/!cashEvidence \|\| !expenseEvidence \|\| !gcashEvidence \? 'Incomplete records'/)
  assert.match(owner,/zero not verified/)
})
test('approved expense comparison excludes the cash-only filter by design',()=>{
  assert.match(owner,/cents\(intake\.expenses\)!==cents\(report\.approvedExpenses\)/)
  assert.match(owner,/Approved expenses dated \{date\}, all payment methods/)
  assert.match(intake,/all payment methods, not only paid/)
})
