import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const path = '../supabase/migrations/'
const migrations = [
  '20261015074848_public_customer_order_foundation.sql',
  '20261029091500_customer_delivery_quote.sql',
  '20261221080000_customer_checkout_delivery_quote.sql',
].map(name => readFileSync(new URL(path + name, import.meta.url), 'utf8'))

test('checkout quote is atomic, preserves idempotent retries, and is private to the service role', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table public.admin_users(id uuid primary key)`)
    for (const migration of migrations) await db.exec(migration)
    await db.exec(`update public.customer_pickup_locations set address='Test dispatch origin',
      latitude=16.04, longitude=120.33, is_active=true where name='Dagupan City'`)
    const origin = 'Dagupan City'
    const items = JSON.stringify([{id:'box',name:'Box of 6',quantity:1,unitLabel:'box',
      piecesPerUnit:6,price:160}])
    const submit = `select * from public.customer_submit_quoted_delivery_order(
      $1::uuid,$2,$3,$4,$5,$6,$7,$8,$9::numeric,$10::numeric,$11::timestamptz,
      $12,$13,$14::numeric,$15::jsonb,$16,$17::numeric,$18::numeric)`
    const args = (n, km, fee, location = origin) => [
      `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,
      'a'.repeat(64), `RD-2030-${String(n).padStart(12,'0')}`, 'Test Customer', '09123456789',
      'Dagupan City', 'Test delivery address', 'Test landmark', 16.05, 120.35,
      '2030-01-01T10:00:00+08:00', 'box', '', 160, items, location, km, fee,
    ]
    await db.exec('set role service_role')
    for (const [n, km, fee] of [[1,3,80],[2,3.001,90],[3,4,90],[4,4.001,100]]) {
      const {rows:[created]} = await db.query(submit, args(n,km,fee))
      assert.equal(created.reused,false)
      const {rows:[order]} = await db.query(`select delivery_fee::int as fee,
        total::int as total, distance_km::float as km, delivery_origin_location as origin,
        status, delivery_quoted_at is not null as quoted from public.customer_orders where id=$1`, [created.id])
      assert.deepEqual(order,{fee,total:160+fee,km,origin,status:'pending_confirmation',quoted:true})
      const {rows:[retry]} = await db.query(submit,args(n,99,0,'Unavailable origin'))
      assert.deepEqual(retry,{...created,reused:true})
      const {rows:events} = await db.query('select actor, note from public.customer_order_events where order_id=$1', [created.id])
      assert.equal(events.length,1)
      assert.equal(events[0].actor,'system')
      assert.match(events[0].note,/received with checkout quote/)
    }
    await assert.rejects(db.query(submit,args(5,3.001,80)), /delivery fee changed/)
    await assert.rejects(db.query(submit,args(6,4,90,'Asingan')), /dispatch location is unavailable/)
    const {rows:[counts]} = await db.query(`select
      (select count(*)::int from public.customer_orders) as orders,
      (select count(*)::int from public.customer_order_items) as items,
      (select count(*)::int from public.customer_order_events) as events`)
    assert.deepEqual(counts,{orders:4,items:4,events:4})
    await db.exec('reset role; set role anon')
    await assert.rejects(db.query(submit,args(7,3,80)), /permission denied/)
    await db.exec('reset role; set role authenticated')
    await assert.rejects(db.query(submit,args(8,3,80)), /permission denied/)
  } finally {
    await db.close()
  }
})
