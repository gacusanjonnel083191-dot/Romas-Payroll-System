import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {retailInvoiceDayBounds} from '../supabase/functions/public-ordering/retail-invoice-calendar.mjs'

test('invoice lookup uses local midnight and excludes the next delivery day',()=>{
  assert.deepEqual(retailInvoiceDayBounds('2026-12-11'),{
    start:'2026-12-10T16:00:00.000Z',end:'2026-12-11T16:00:00.000Z',
  })
  assert.deepEqual(retailInvoiceDayBounds('2026-12-31'),{
    start:'2026-12-30T16:00:00.000Z',end:'2026-12-31T16:00:00.000Z',
  })
  assert.deepEqual(retailInvoiceDayBounds('all'),{start:null,end:null})
  for(const day of [undefined,'',[], '2026-02-29','2026-13-01','2026-12-11T00:00:00Z'])
    assert.equal(retailInvoiceDayBounds(day),null)
})

test('invoice handler scopes existing staff access and filters before paging',()=>{
  const handler=readFileSync(new URL('../supabase/functions/public-ordering/index.ts',import.meta.url),'utf8')
  const block=handler.slice(handler.indexOf("if (action === 'staff-retail-invoices')"),handler.indexOf("if (action === 'staff-list')"))
  assert.ok(handler.indexOf('await staffIdentity(admin, request)')<handler.indexOf(block))
  assert.match(block,/\.eq\('status','active'\)/)
  assert.match(block,/if \(!staff.isOwner\) query.is\('customer_orders.event_preorder_id',null\)/)
  assert.match(block,/\.gte\('scheduled_at',bounds.start\)\.lt\('scheduled_at',bounds.end\)[\s\S]*\.range\(offset,offset\+100\)/)
})
