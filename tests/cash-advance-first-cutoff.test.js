import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
test('cash disbursement, payroll rebuild, salary cap and ordered settlement', async () => {
  const db = new PGlite()
  const query = async (sql, args = []) => (await db.query(sql, args)).rows
  const employee = '00000000-0000-0000-0000-000000000001'
  try {
    await db.exec(read('./fixtures/cash-advance-schema.sql'))
    await db.exec(read('../supabase/migrations/20260913230212_cash_advance_integrity.sql'))
    await db.exec(`alter table public.employees add hire_date date;
      alter table public.cash_advances alter id set default gen_random_uuid(), alter created_at set default clock_timestamp();
      create table public.cash_advance_requests(id bigint primary key,employee_id text,employee_code text,employee_name text,
        reason text,amount numeric,status text,approved_at timestamptz,processed_at timestamptz,approved_by text,processed_by text,
        ca_ledger_id text,request_installments_total int,request_per_payroll_deduction numeric);
      grant select,update on public.cash_advance_requests to authenticated;
      update private.ca_integrity_control set release_hold=false;
      insert into public.payroll_periods(id,payroll_end,payroll_status) values (1,'2026-11-25','locked'),(2,'2026-05-25',null);`)
    // Freeze only the clock in the isolated database for the December 15 scenario.
    const migration = read('../supabase/migrations/20261215010000_cash_advance_first_cutoff.sql')
      .replaceAll('statement_timestamp()', "timestamptz '2026-12-15 08:00+08'")
      .replaceAll('issued:=clock_timestamp()', "issued:=timestamptz '2026-12-15 08:00+08'")
    await db.exec(migration)
    await db.exec(migration)
    const anchorMigration = read('../supabase/migrations/20261215020000_cash_advance_payroll_history_anchor.sql')
      .replaceAll('statement_timestamp()', "timestamptz '2026-12-15 08:00+08'")
    await db.exec(anchorMigration)
    await query("select set_config('request.jwt.claim.sub',$1,false)", [employee])
    await query("insert into public.admin_users(id,auth_user_id,role,is_active,full_name) values($1,$1,'owner',true,'Test')",[employee])
    const disburse = async n => (await query('select public.disburse_cash_advance_request($1,5) as ca',[n]))[0].ca
    const save = async (date,ids,amount=0,recipient=employee) => query(`insert into public.payroll_records
      (id,employee_id,payroll_start,payroll_end,payroll_status,employee_acknowledgement,
       cash_advance_deduction,cash_advance_breakdown,considered_advance_ids,total_earnings,total_deductions,created_at)
      values(gen_random_uuid(),$1,'2026-11-26',$2,'draft','draft',$3,$4,$5,$3,$3,clock_timestamp())`,
      [recipient,date,amount,JSON.stringify(amount ? [{id:ids[0],amount}] : []),ids])
    for (const [i,amount] of [5000,31500,10000].entries()) {
      await query("insert into public.employees(id,is_active) values($1,true)", [employee.slice(0,-1)+(i+1)])
      await query("insert into public.cash_advance_requests(id,employee_id,status,amount) values($1,$2,'pending',$3)",
        [i+1,i===0 ? employee : employee.slice(0,-1)+(i+1),amount])
    }
    await db.exec('set role authenticated')
    const first = await disburse(1)
    assert.equal(first.stage,'uncomputed')
    assert.equal(first.first_deduction_end,'2026-12-10')
    await assert.rejects(disburse(1),/no longer pending/)
    const send = () => query("update public.payroll_records set review_sent_at=clock_timestamp(), payroll_status='under_review',employee_acknowledgement='pending'")
    await save('2026-12-10',[first.id],400)
    const emp2 = employee.slice(0,-1)+'2', emp3 = employee.slice(0,-1)+'3'
    await save('2026-12-10',[],0,emp2)
    await save('2026-12-10',[],0,emp3)
    const second = await disburse(2)
    assert.equal(second.stage,'draft')
    assert.equal(second.first_deduction_end,first.first_deduction_end)
    await assert.rejects(send(),/Reopen the saved payroll/)
    await query('delete from public.payroll_records')
    await save('2026-12-10',[first.id],400)
    await save('2026-12-10',[second.id],0,emp2)
    await save('2026-12-10',[],0,emp3)
    await send()
    const third = await disburse(3)
    assert.equal(third.stage,'review')
    assert.equal(third.first_deduction_end,first.first_deduction_end)
    assert.equal(Number((await query('select sum(amount) total from public.cash_advances'))[0].total),46500)
    assert.equal((await query('select min(advance_date)::text d from public.cash_advances'))[0].d,'2026-12-15')
    await assert.rejects(save('2026-12-25',[first.id]),/earlier cash advance cutoff/)
    const release = () => query("select public.cash_advance_payroll_command('release','2026-11-26','2026-12-10') as result")
    await assert.rejects(release(),/Reopen the saved payroll/)
    await query('delete from public.payroll_records')
    await save('2026-12-10',[first.id],400)
    await save('2026-12-10',[second.id],0,emp2)
    await save('2026-12-10',[third.id],0,emp3)
    await assert.rejects(release(),/not ready for release/)
    await send()
    assert.equal((await release())[0].result.amount,400)
    assert.equal((await release())[0].result.existing,true)
    assert.equal(Number((await query('select balance from public.cash_advances where id=$1',[first.id]))[0].balance),4600)
    await db.exec('reset role')
    await query("insert into public.cash_advance_requests(id,employee_id,status,amount) values(4,$1,'pending',100)",[employee])
    await db.exec('set role authenticated')
    assert.equal((await disburse(4)).first_deduction_end,'2026-12-25')
  } finally { await db.close() }
})
