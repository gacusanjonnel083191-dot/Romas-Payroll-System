import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import {PGlite} from '@electric-sql/pglite'

const migration = await readFile(new URL('../supabase/migrations/20261024002147_customer_order_paid_sales.sql', import.meta.url), 'utf8')
const staffPaymentMigration=await readFile(new URL('../supabase/migrations/20261217090000_customer_order_payment_staff_access.sql', import.meta.url),'utf8')
const advanceMigration=await readFile(new URL('../supabase/migrations/20261217140000_online_order_advance_payment.sql', import.meta.url),'utf8')
const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const order = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

async function database() {
  const db = new PGlite()
  await db.exec(`
    create role service_role;
    create role authenticated;
    create role anon;
    create table public.admin_users (id uuid primary key, role text not null, is_active boolean not null);
    create table public.customer_order_staff_permissions (admin_user_id uuid, access_level text);
    create table public.customer_order_retail_invoices (order_id uuid, status text, total numeric(12,2));
    create table public.customer_orders (
      id uuid primary key, order_code text not null, customer_name text not null,
      total numeric(12,2) not null, status text not null, event_preorder_id uuid,
      payment_status text not null default 'unpaid', paid_at timestamptz,
      updated_at timestamptz not null default now()
    );
    create table public.daily_sales_online_payments (
      id uuid primary key default gen_random_uuid(), payment_date date not null,
      sales_channel text not null, payment_method text not null,
      reference_number text, customer_name text, amount numeric(12,2) not null,
      notes text, recorded_by text, status text not null,
      count_as_revenue boolean, receipt_already_counted boolean
    );
    create table public.customer_order_events (
      id bigint generated always as identity primary key, order_id uuid,
      actor text, actor_admin_user_id uuid, old_status text,
      new_status text, note text
    );
    grant usage on schema public to service_role, authenticated;
    grant select on public.admin_users, public.customer_order_staff_permissions, public.customer_order_retail_invoices to service_role;
    grant select, update on public.customer_orders to service_role;
    grant select, insert on public.daily_sales_online_payments to service_role;
    grant insert on public.customer_order_events to service_role;
    grant usage on sequence public.customer_order_events_id_seq to service_role;
  `)
  await db.exec(migration+staffPaymentMigration+advanceMigration)
  await db.query('insert into public.admin_users values ($1,$2,true)', [actor, 'owner'])
  await db.query('insert into public.customer_orders (id,order_code,customer_name,total,status) values ($1,$2,$3,$4,$5)', [order, 'RD-2026-TEST00000001', 'Test customer', '156.00', 'ready'])
  await db.query("insert into public.customer_order_staff_permissions values ($1,'full')", [actor])
  await db.query("insert into public.customer_order_retail_invoices values ($1,'active',156.00)", [order])
  return db
}

const pay=(db,amount,version,method='Cash',ref=null)=>db.query('select * from public.customer_settle_order_balance($1,$2,$3,$4,$5,$6)',[order,method,ref,actor,amount,version])
const deposit=(db,amount=50,version=0,returned=false,method='Cash',ref=null)=>db.query('select public.customer_record_order_advance($1,$2,$3,$4,$5,$6,$7) as version',[order,amount,method,ref,actor,version,returned])
const sales=db=>db.query('select amount from public.daily_sales_online_payments')
test('advance plus remaining balance creates one sale for the invoice total',async()=>{
  const db=await database()
  try {
    await db.exec('set role service_role')
    assert.equal((await deposit(db,50,0,false,'GCash','ADV-1')).rows[0].version,1)
    assert.equal((await sales(db)).rows.length,0)
    const partial=(await db.query('select advance_payment_amount,payment_status from public.customer_orders')).rows[0]
    assert.deepEqual(partial,{advance_payment_amount:'50.00',payment_status:'unpaid'})
    await assert.rejects(deposit(db),/refresh order/i)
    await assert.rejects(pay(db,156,0),/balance changed/i)
    await assert.rejects(pay(db,null,null),/balance changed/i)
    await assert.rejects(pay(db,106,1,'GCash','ADV-1'),/advance reference/i)
    const first=(await pay(db,106,1)).rows[0]
    const retry=(await pay(db,106,1)).rows[0]
    assert.equal(first.sale_id,retry.sale_id)
    assert.equal(retry.reused,true)
    assert.deepEqual((await sales(db)).rows,[{amount:'156.00'}])
    await assert.rejects(deposit(db,50,1,true),/refresh order/i)
  } finally { await db.close() }
})
test('invalid deposit, unauthorized access, and return-before-cancel are enforced',async()=>{
  const db=await database()
  try {
    await db.exec('set role authenticated')
    await assert.rejects(deposit(db),/permission denied/)
    await db.exec('set role service_role')
    for(const amount of [0,-1,1.001,156,157]) await assert.rejects(deposit(db,amount))
    await deposit(db,55)
    await assert.rejects(db.query("update public.customer_orders set status='cancelled'"),/online_advance_consistent/)
    await assert.rejects(deposit(db,50,1,true),/must match/)
    await deposit(db,55,1,true)
    await db.query("update public.customer_orders set status='cancelled'")
    assert.equal((await sales(db)).rows.length,0)
    assert.equal((await db.query('select advance_payment_amount from public.customer_orders')).rows[0].advance_payment_amount,'0.00')
  } finally { await db.close() }
})
test('legacy full payment still works for an order with no advance activity',async()=>{
  const db=await database()
  try {
    await db.exec('set role service_role')
    await pay(db,null,null)
    assert.deepEqual((await sales(db)).rows,[{amount:'156.00'}])
  } finally { await db.close() }
})

test('a second order using an already recorded GCash reference stays unpaid',async()=>{
  const {staffPaymentFailure}=await import('../supabase/functions/public-ordering/payment-errors.mjs')
  const db=await database()
  const other='cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  try {
    await db.query("insert into public.customer_orders (id,order_code,customer_name,total,status) values ($1,'RD-TEST-SECOND','Test customer',156,'ready')",[other])
    await db.query("insert into public.customer_order_retail_invoices values ($1,'active',156)",[other])
    await db.exec('set role service_role')
    await pay(db,156,0,'GCash','TEST-TRANSFER')
    await assert.rejects(db.query('select * from public.customer_settle_order_balance($1,$2,$3,$4,$5,$6)',[other,'GCash','TEST-TRANSFER',actor,156,0]),error=>{
      assert.equal(error.code,'23505')
      assert.match(staffPaymentFailure(error,'RI-TEST-FIRST'),/already recorded on invoice RI-TEST-FIRST/)
      assert.doesNotMatch(staffPaymentFailure(error),/TEST-TRANSFER|23505/)
      return true
    })
    assert.deepEqual((await db.query('select payment_status from public.customer_orders where id=$1',[other])).rows,[{payment_status:'unpaid'}])
    assert.deepEqual((await sales(db)).rows,[{amount:'156.00'}])
  } finally { await db.close() }
})

test('only known payment errors are translated and database details stay private',async()=>{
  const {staffPaymentFailure}=await import('../supabase/functions/public-ordering/payment-errors.mjs')
  assert.match(staffPaymentFailure({message:'Advance reference cannot be used for the remaining payment'}),/used for the advance/)
  assert.match(staffPaymentFailure({message:'Balance changed; refresh the order'}),/The balance changed/)
  assert.doesNotMatch(staffPaymentFailure({code:'23505',message:'internal diagnostic details'}),/internal diagnostic/)
})
