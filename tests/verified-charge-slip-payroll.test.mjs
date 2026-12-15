import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('verified charge slip posts once, rejects unsafe cases and protects stale payroll', async () => {
 const db = new PGlite()
 const doc = '00000000-0000-4000-8000-000000000001'
 const emp = '00000000-0000-4000-8000-000000000002'
 const ts = '2026-12-15T04:00:00Z'
 await db.exec(`
  create role anon; create role authenticated;
  create schema private; create schema auth;
  create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
  create function private.cash_advance_admin_has_role(text[]) returns boolean language sql as $$select current_setting('app.role',true)='owner'$$;
  create table public.employees(id uuid primary key, employee_code text, full_name text,is_active boolean);
  create table public.company_document_records(id uuid primary key, form_key text, updated_at timestamptz, status text, subject text,
    remarks text, deduction_per_cutoff numeric, amount numeric, incident_date date,effective_date date, items text, details text, employee_id text,
    document_no text, closed_date date, approved_by text,owner_approved_by text,owner_approved_at timestamptz);
  create table public.employee_charges(id uuid,company_document_record_id uuid,status text);
  create table public.admin_users(full_name text,auth_user_id uuid,is_active boolean,role text,extra_roles text);
  create table public.audit_logs(action text,performed_by text,target_employee text, details text);
  create table public.payroll_adjustments(id uuid primary key default gen_random_uuid(), employee_id uuid,employee_code text,employee_name text,adjustment_date date,
    adjustment_type text,category text,amount numeric,notes text,source_type text,source_id text,source_payroll_start date,source_payroll_end date,created_by text);
  create table public.payroll_records(employee_id uuid,payroll_start date,payroll_end date,adjustment_breakdown jsonb);
  create table public.payroll_periods(payroll_start text,payroll_end text,computed_at timestamptz,review_sent_at timestamptz,payroll_status text);
  grant usage on schema private to authenticated;
  insert into public.employees values ('${emp}','T01','Test Employee',true);
  insert into public.company_document_records (id,form_key,updated_at,status,subject,remarks,amount,incident_date,items,details,employee_id,document_no)
  values ('${doc}','FIN-CHARGE-SLIP','${ts}','draft','Company-Paid Expense',
    '__RD_FORM_DATA_V1__:{"values":{"customFields":{"paymentMethod":"Payroll Deduction"}}}', 120.50, current_date,'Receipt 123','Expense detail','${emp}','RD-CS-TEST');
 `)
 await db.exec(await readFile(new URL('../supabase/migrations/20261215042000_verified_charge_slip_payroll.sql',import.meta.url),'utf8'))
 const { rows:[{ cutoff }] } = await db.query(`select case when extract(day from current_date)<=25 then
  (date_trunc('month', current_date)::date+24)::text else ((date_trunc('month', current_date)+interval '1 month')::date+9)::text end cutoff`)
 const post = (...override) => db.query('select public.post_verified_charge_slip($1,$2,$3,$4,$5) result',
   [doc,ts,cutoff,'Verified basis LAB-001','Signed form EMP-002'].map((v,i)=>override[i]??v))
 assert.equal((await db.query("select has_function_privilege('anon','public.post_verified_charge_slip(uuid,timestamptz,date,text,text)','execute') ok")).rows[0].ok,false)
 await assert.rejects(post(), /Owner access/)
 await db.exec(`select set_config('app.uid','${emp}',false),set_config('app.role','payroll',false)`)
 await assert.rejects(post(), /Owner access/)
 await db.query("insert into public.admin_users values ('Test Supervisor',$1,true,'supervisor','owner')",[emp])
 await assert.rejects(post(), /Owner access/)
 await db.exec("update public.admin_users set role='owner',extra_roles=null")
 await assert.rejects(post(null,'2026-12-16T04:00:00Z'),/changed or is closed/)
 await assert.rejects(post(null,null,null,''), /references/)
 await db.exec("update public.company_document_records set subject='Wastage / Spoilage'")
 await assert.rejects(post(), /separate review/)
 await db.exec("update public.company_document_records set subject='Company-Paid Expense',deduction_per_cutoff=25")
 await assert.rejects(post(), /single payroll deduction/)
 await db.exec("update public.company_document_records set deduction_per_cutoff=null")
 await db.exec(`insert into public.employee_charges values (gen_random_uuid(),'${doc}','disputed')`)
 await assert.rejects(post(), /not agreed/)
 await db.exec("delete from public.employee_charges")
 await db.query("insert into public.payroll_periods values ($1,$1,now(),null,'draft')",[cutoff])
 await assert.rejects(post(), /Payroll already exists/)
 await db.exec("delete from public.payroll_periods")
 const first = (await post()).rows[0].result
 const second = (await post()).rows[0].result
 assert.equal(first.already_posted,false)
 assert.equal(second.already_posted,true)
 assert.equal(first.adjustment_id,second.adjustment_id)
 const { rows:[adjustment] }=await db.query('select * from public.payroll_adjustments')
 assert.equal(adjustment.employee_id,emp)
 assert.equal(Number(adjustment.amount),120.5)
 assert.equal(adjustment.adjustment_type,'deduction')
 assert.match(adjustment.notes,/RD-CS-TEST.*Receipt 123.*Expense detail/)
 assert.doesNotMatch(adjustment.notes,/LAB-001|EMP-002/)
 assert.equal((await db.query('select count(*) n from audit_logs')).rows[0].n,1)
 await assert.rejects(db.query('insert into public.payroll_records values ($1,$2,$2,null)',[emp,cutoff]),/Recompute/)
 await db.query('insert into public.payroll_records values ($1,$2,$2,$3::jsonb)',[emp,cutoff,JSON.stringify([{id:first.adjustment_id,type:'deduction',amount:120.5,date:cutoff}])])
 await db.close()
})
