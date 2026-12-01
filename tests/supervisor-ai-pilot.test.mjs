import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const owner='59d5c160-a49c-4fa4-8661-acc05435241e'
const arlyn='a03bec87-2fc0-42e2-bd8c-63fb01cbe8a8'
const francis='11111111-1111-4111-8111-111111111111'
const supplier='e32c5120-d1a0-4ff1-a152-0d2c7ea120fd'
const item='22222222-2222-4222-8222-222222222222'
const employee='33333333-3333-4333-8333-333333333333'
const log='44444444-4444-4444-8444-444444444444'

test('Arlyn-only drafts, exact owner approval, stale stock and attendance guards',async()=>{
  const db=new PGlite()
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth; create schema private;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
      create table public.admin_users(auth_user_id uuid,role text,is_active boolean,full_name text);
      insert into public.admin_users values ('${owner}','owner',true,'Owner'),('${arlyn}','supervisor',true,'Arlyn Verano'),('${francis}','supervisor',true,'Francis');
      create table public.inventory_suppliers(id uuid primary key,name text,payment_terms text);
      insert into public.inventory_suppliers values('${supplier}','Artson','COD');
      create table public.inventory_items(id uuid primary key,supplier_id uuid,name text,unit text,current_stock numeric,min_stock numeric,cost_per_unit numeric,is_active boolean);
      insert into public.inventory_items values('${item}','${supplier}','Premix','g',0,10,0,true);
      create table public.employees(id uuid primary key,full_name text,employee_code text,is_active boolean);
      insert into public.employees values('${employee}','Jeric Carlo F. Calaunan','E-01',true);
      create table public.attendance_logs(id uuid primary key,employee_id uuid,employee_name text,attendance_date date,time_in time,time_out time,
        shift_start time,status text,updated_at timestamptz,grace_period_minutes int,late_minutes int);
      insert into public.attendance_logs values('${log}','${employee}','Jeric Carlo F. Calaunan',(now() at time zone 'Asia/Manila')::date,'07:00',null,'06:00','Late',now(),10,50);
      create table public.payroll_records(employee_id uuid,payroll_start date,payroll_end date);
      create table public.time_adjustment_requests(employee_id uuid,attendance_date date);
      create table public.daily_schedules(id uuid primary key default gen_random_uuid(),employee_id uuid,schedule_date date,
        shift_start time,shift_end time,notes text,unique(employee_id,schedule_date));
      create table public.company_document_records(id uuid primary key default gen_random_uuid(),document_no text unique,form_key text,
        document_type text,department text,document_date date,subject text,details text,items text,remarks text,
        prepared_by text,status text,created_by text);
      alter table public.company_document_records enable row level security;
      grant usage on schema public,auth to authenticated;
      grant select on public.company_document_records to authenticated;
      create policy fixture_staff_documents on public.company_document_records for select to authenticated using(true);
      create table public.purchase_orders(id uuid primary key default gen_random_uuid(),po_number text,supplier_id uuid,supplier_name text,payment_terms text,status text,notes text,total_amount numeric);
      create table public.purchase_order_items(id uuid primary key default gen_random_uuid(),po_id uuid,item_id uuid,item_name text,unit text,current_stock numeric,order_qty numeric,unit_price numeric,total_price numeric);`)
    await db.exec(await readFile(new URL('../supabase/migrations/20261201090000_supervisor_ai_pilot.sql',import.meta.url),'utf8'))
    const as = async id => db.query('select set_config($1,$2,false)', ['test.uid',id])
    const submit = async (kind,payload) => (await db.query('select public.supervisor_ai_pilot_submit($1,$2::jsonb) id',[kind,JSON.stringify(payload)])).rows[0].id
    const review = async (id,decision,payload=null) => (await db.query('select public.supervisor_ai_pilot_review($1,$2,$3::jsonb,$4) result',[id,decision,payload&&JSON.stringify(payload),null])).rows[0].result
    await as(francis)
    await assert.rejects(submit('purchase_order',{supplier_id:supplier,items:[{item_id:item,order_qty:20,unit_price:0}]}),/Only the pilot supervisor/)
    await assert.rejects(db.query('select public.supervisor_ai_pilot_claim_model_call()'),/Pilot access denied/)
    await as(arlyn)
    const context=(await db.query('select public.supervisor_ai_pilot_context() data')).rows[0].data
    assert.equal(context.low_stock.length,1)
    assert.equal((await db.query('select public.supervisor_ai_pilot_stock($1,$2) data',[supplier,'Premix'])).rows[0].data.length,1)
    assert.equal((await db.query('select public.supervisor_ai_pilot_stock($1,$2) data',[supplier,'Other'])).rows[0].data.length,0)
    const poPayload={supplier_id:supplier,items:[{item_id:item,order_qty:20,unit_price:0}],notes:'Please review price'}
    const first=await submit('purchase_order',poPayload)
    assert.equal((await db.query('select count(*)::int n from public.purchase_orders')).rows[0].n,0)
    await assert.rejects(review(first,'approve',{...poPayload,items:[{item_id:item,order_qty:20,unit_price:5}]}),/Owner review required/)
    await as(owner)
    await assert.rejects(review(first,'approve',poPayload),/positive price/)
    const approved=await review(first,'approve',{...poPayload,items:[{item_id:item,order_qty:15,unit_price:5}]})
    assert.equal(approved.status,'approved')
    assert.equal(Number((await db.query('select status,total_amount from public.purchase_orders')).rows[0].total_amount),75)
    const preserved=(await db.query('select payload,applied_payload from public.supervisor_ai_requests where id=$1',[first])).rows[0]
    assert.equal(preserved.payload.items[0].unit_price,0)
    assert.equal(preserved.applied_payload.items[0].unit_price,5)
    await assert.rejects(review(first,'approve',poPayload),/already reviewed/)
    await as(arlyn)
    const duplicate=await submit('purchase_order',{...poPayload,items:[{item_id:item,order_qty:10,unit_price:5}]})
    await as(owner)
    await assert.rejects(review(duplicate,'approve',{...poPayload,items:[{item_id:item,order_qty:10,unit_price:5}]}),/open purchase order/)
    await as(arlyn)
    const stale=await submit('purchase_order',{...poPayload,items:[{item_id:item,order_qty:10,unit_price:5}]})
    await db.exec(`update public.inventory_items set current_stock=1 where id='${item}'`)
    await as(owner)
    await assert.rejects(review(stale,'approve',{...poPayload,items:[{item_id:item,order_qty:10,unit_price:5}]}),/Stock changed/)
    assert.equal((await db.query('select count(*)::int n from public.purchase_orders')).rows[0].n,1)
    await as(arlyn)
    const attendance=await submit('attendance_time_in',{employee_id:employee,log_id:log,new_time_in:'06:00',reason:'Camera record confirms 6 am arrival'})
    await as(owner)
    assert.equal((await review(attendance,'approve')).status,'approved')
    assert.equal((await db.query(`select time_in::text,late_minutes from public.attendance_logs where id='${log}'`)).rows[0].late_minutes,0)
    await as(arlyn)
    const second=await submit('attendance_time_in',{employee_id:employee,log_id:log,new_time_in:'06:05',reason:'Verified correction from camera record'})
    await db.exec(`update public.attendance_logs set time_out='15:00' where id='${log}'`)
    await as(owner)
    await assert.rejects(review(second,'approve'),/Only an open attendance log/)
    assert.equal((await db.query(`select time_in::text from public.attendance_logs where id='${log}'`)).rows[0].time_in,'06:00:00')
    await db.exec(`update public.attendance_logs set time_out=null where id='${log}'`)
    await as(arlyn)
    const payrollBlocked=await submit('attendance_time_in',{employee_id:employee,log_id:log,new_time_in:'06:10',reason:'Camera evidence confirms 6:10 arrival'})
    await db.exec(`insert into public.payroll_records values('${employee}',(now() at time zone 'Asia/Manila')::date,(now() at time zone 'Asia/Manila')::date)`)
    await as(owner)
    await assert.rejects(review(payrollBlocked,'approve'),/Payroll already exists/)
    const tomorrow=(await db.query("select ((now() at time zone 'Asia/Manila')::date+1)::text as date_value")).rows[0].date_value
    await as(arlyn)
    const schedulePayload={employee_id:employee,schedule_date:tomorrow,shift_start:'06:00',shift_end:'14:00',notes:'Morning shift'}
    const schedule=await submit('schedule',schedulePayload)
    await as(owner)
    assert.equal((await review(schedule,'approve')).status,'approved')
    assert.equal((await db.query('select shift_start::text from public.daily_schedules')).rows[0].shift_start,'06:00:00')
    await as(arlyn)
    const staleSchedule=await submit('schedule',{...schedulePayload,shift_start:'07:00'})
    await db.exec("update public.daily_schedules set shift_start='08:00'")
    await as(owner)
    await assert.rejects(review(staleSchedule,'approve'),/Schedule changed/)
    await as(arlyn)
    const startedSchedule=await submit('schedule',{...schedulePayload,shift_start:'09:00'})
    await db.query('insert into public.attendance_logs values($1,$2,$3,$4,$5,null,$6,$7,now(),10,0)',
      ['55555555-5555-4555-8555-555555555555',employee,'Jeric Carlo F. Calaunan',tomorrow,'08:00','08:00','On Time'])
    await as(owner)
    await assert.rejects(review(startedSchedule,'approve'),/already timed in/)
    await as(arlyn)
    for(let i=0;i<5;i++) assert.equal((await db.query('select public.supervisor_ai_pilot_claim_model_call() allowed')).rows[0].allowed,true)
    assert.equal((await db.query('select public.supervisor_ai_pilot_claim_model_call() allowed')).rows[0].allowed,false)
    assert.equal((await db.query('select request_count from public.supervisor_ai_model_usage')).rows[0].request_count,5)
    await as(arlyn)
    const documentPayload={form_key:'PROD-VARIANCE',document_date:tomorrow,subject:'Premix yield variance',
      details:'Expected 1000 pieces; actual count requires owner review.',items:'Premix batch 1',remarks:'Draft only'}
    const document=await submit('production_document',documentPayload)
    await assert.rejects(submit('production_document',{...documentPayload,form_key:'PAY-APPROVAL'}),/supported production or stock document/)
    await as(owner)
    assert.equal((await review(document,'approve')).status,'approved')
    const savedDoc=(await db.query('select form_key,status,subject from public.company_document_records')).rows[0]
    assert.equal(savedDoc.form_key,'PROD-VARIANCE')
    assert.equal(savedDoc.status,'draft')
    assert.equal(savedDoc.subject,'Premix yield variance')
    await db.exec("insert into public.company_document_records(document_no,form_key,document_type,document_date,status) values('RD-OLD','DISC-IR','Existing incident form',current_date,'draft')")
    await as(arlyn)
    await assert.rejects(db.query("update public.company_document_records set status='served' where document_no like 'AI-DOC-%'"),/Only the pilot owner/)
    assert.equal((await db.query("select status from public.company_document_records where document_no like 'AI-DOC-%'")).rows[0].status,'draft')
    await db.exec("update public.company_document_records set status='served' where document_no='RD-OLD'")
    await db.exec('set role authenticated')
    assert.equal((await db.query('select count(*)::int n from public.company_document_records')).rows[0].n,2)
    await db.exec('reset role')
    await as(francis)
    await db.exec('set role authenticated')
    assert.equal((await db.query('select count(*)::int n from public.company_document_records')).rows[0].n,1)
    await db.exec('reset role')
    await as(owner)
    await db.exec('set role authenticated')
    assert.equal((await db.query('select count(*)::int n from public.company_document_records')).rows[0].n,2)
    await db.exec('reset role')
    await db.exec('set role anon')
    await assert.rejects(db.query('select public.supervisor_ai_pilot_context()'),/permission denied/)
    await assert.rejects(db.query('select * from public.supervisor_ai_requests'),/permission denied/)
  } finally { await db.close() }
})
