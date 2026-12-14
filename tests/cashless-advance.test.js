import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'
import {PGlite} from '@electric-sql/pglite'
const read=path=>fs.readFileSync(new URL(path,import.meta.url),'utf8')
test('authorized bank reconciliation activates only verified advance principal',async t=>{
 const db=new PGlite()
 t.after(()=>db.close())
 await db.exec(read('fixtures/cash-advance-schema.sql'))
 await db.exec(read('../supabase/migrations/20260913230212_cash_advance_integrity.sql'))
 await db.exec(`alter table employees add bank_name text,add bank_account_number text, add bank_account_name text;
 alter table cash_advances alter id set default gen_random_uuid();
 create table sil_manual_releases(payment_method text);
 insert into sil_manual_releases values('cash');
 create table cash_advance_requests(id bigint primary key,employee_id text,employee_name text,status text,reason text,amount numeric,
 ca_ledger_id text,admin_reason text,disapproved_at timestamptz,processed_at timestamptz,approved_at timestamptz,approved_by text,
 processed_by text,request_installments_total int,request_per_payroll_deduction numeric);
 create table notifications(employee_id uuid,employee_name text,type text,title text,message text);
 grant all on final_pay_records,payroll_periods to anon;`)
 const owner=randomUUID(),employee=randomUUID(),payroll=randomUUID()
 await db.query("insert into admin_users(id,auth_user_id,role,is_active) values($1,$1,'owner',true),($2,$2,'payroll',true)",[owner,payroll])
 await db.query("insert into employees(id,employee_code,full_name,bank_name,bank_account_number,bank_account_name) values($1,'T1','Test employee','RCBC','0012345678','Test holder')",[employee])
 await db.query("insert into cash_advance_requests(id,employee_id,status,amount) values(1,$1,'pending',125.37)",[employee])
 await db.exec(read('../supabase/migrations/20261214132219_employee_disbursement_controls.sql'))
 const scalar=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.v
 await db.exec('set role anon')
 await assert.rejects(scalar('select 1 from final_pay_records'),/permission denied/)
 await assert.rejects(scalar('select 1 from payroll_periods'),/permission denied/)
 await db.exec('set role authenticated')
 const login=id=>scalar("select set_config('request.jwt.claim.sub',$1,false) v",[id])
 const approve=()=>scalar('select public.approve_cashless_advance(1,3,125.37) v')
 await login(payroll)
 await assert.rejects(approve(),/Owner access/)
 await login(owner)
 const id=await approve()
 assert.equal(id,await approve())
 assert.equal(await scalar('select count(*)::int v from cash_advances'),0)
 let revision=0
 let attempt=randomUUID()
 const event=(action,ref=null,credit=null,installments=null)=>scalar("select public.cashless_advance_event($1,$2,$3,$4,'Test bank evidence',$5,(now() at time zone 'Asia/Manila')::date,$6,$7) v",[id,attempt,action,ref,credit,installments,revision])
 await db.exec('reset role')
 await login(payroll)
 await assert.rejects(db.query("update employees set bank_account_number='0098765432' where id=$1",[employee]),/Owner authorization/)
 await login(owner)
 await assert.rejects(db.query("insert into employees(id,bank_name,bank_account_number) values($1,'RCBC','0012-345678')",[randomUUID()]),/Another employee/)
 await db.query("update employees set bank_account_number='' where id=$1",[employee])
 await db.exec('set role authenticated')
 await assert.rejects(event('export'),/Beneficiary changed/)
 revision=(await scalar('select public.cashless_advance_page(0) v'))[0].bank_revision
 await assert.rejects(event('export'),/Resolve the employee/)
 await db.exec('reset role')
 await db.query("update employees set bank_account_number='0012345678',is_active=false where id=$1",[employee])
 await db.exec('set role authenticated')
 revision=(await scalar('select public.cashless_advance_page(0) v'))[0].bank_revision
 assert.equal((await event('export')).bankAccount,'0012345678')
 await assert.rejects(event('credit','bad',125.37,3),/Invalid payment transition/)
 await event('submit','submit-1')
 await assert.rejects(event('export'),/processed/)
 await event('fail','failure-1')
 assert.equal(await scalar('select count(*)::int v from cash_advances'),0)
 attempt=randomUUID()
 await event('export')
 await event('submit','submit-2')
 await event('credit','credit-1',25,2)
 assert.equal(Number(await scalar('select balance v from cash_advances')),25)
 assert.equal((await event('credit','credit-1',25,2)).state,'credited')
 attempt=randomUUID()
 assert.equal(Number((await event('export')).netPay),100.37)
 await event('submit','submit-3')
 await assert.rejects(event('credit','credit-1',100.37,3),/duplicate key/)
 await event('credit','credit-2',100.37,3)
 assert.equal(await scalar('select count(*)::int v from cash_advances'),1)
 assert.equal(Number(await scalar('select balance v from cash_advances')),125.37)
 assert.equal(Number(await scalar('select per_payroll_deduction v from cash_advances')),41.79)
 attempt=randomUUID()
 await assert.rejects(event('export'),/Already paid/)
 assert.equal((await scalar('select public.cashless_advance_page(0) v'))[0].credited,125.37)
 await assert.rejects(scalar("insert into cash_advances(id) values(gen_random_uuid())"),/permission denied/)
 const repay=()=>scalar("select public.record_advance_repayment($1,25.37,'receipt-1','statement 1',(now() at time zone 'Asia/Manila')::date) v",[id])
 assert.equal(await repay(),await repay())
 assert.equal(Number(await scalar('select balance v from cash_advances')),100)
 const totals=await scalar('select public.cashless_advance_totals() v')
 assert.equal(totals.approved,totals.credited+totals.outstanding)
 assert.equal(totals.credited,totals.receivable+totals.repaid)
 await assert.rejects(scalar("update cash_advances set amount=200,balance=174.63"),/traceable adjustment|repayments/)
 await db.exec('reset role')
 assert.equal(await scalar('select payment_method v from sil_manual_releases'),'cash')
 await assert.rejects(scalar("insert into sil_manual_releases values('cash')"),/check constraint/)
})
