import test from 'node:test'
import assert from 'node:assert/strict'
import {ordersForView, orderQueueView, eventQueueStatus, finalStatusEvent} from '../src/customerOrders/orderQueueViews.mjs'
import {nextManilaDayStart} from '../supabase/functions/public-ordering/queue-calendar.mjs'

const now=Date.parse('2026-12-08T09:00:00+08:00')
const today='2026-12-08T18:00:00+08:00', tomorrow='2026-12-09T09:00:00+08:00'
test('regular statuses are exclusive, and priority work is not hidden in reservations', () => {
 const cases=[
  ['pending_confirmation',tomorrow,'pending'],['accepted',today,'processing'],['accepted',tomorrow,'reservations'],
  ['preparing',tomorrow,'processing'],['ready',today,'processing'],['out_for_delivery',today,'processing'],
  ['completed',tomorrow,'completed'],['cancelled',tomorrow,'cancelled'],['declined',tomorrow,'voided'],['voided',today,'voided'],
 ]
 const orders=cases.map(([status,scheduled_at],id)=>({id,status,scheduled_at}))
 for(const [id,[,,view]] of cases.entries())assert.equal(orderQueueView(orders[id],{now}),view)
 assert.deepEqual(ordersForView(orders,'cancelled',{now}).map(x=>x.id),[7])
 assert.deepEqual(ordersForView(orders,'voided',{now}).map(x=>x.id),[8,9])
})
test('reservations roll into ongoing at Manila midnight and list nearest dates first',()=>{
 const early={status:'accepted',scheduled_at:'2026-12-08T16:00:00Z'}
 const late={status:'accepted',scheduled_at:'2026-12-10T09:00:00+08:00'}
 assert.equal(nextManilaDayStart(now),'2026-12-08T16:00:00.000Z')
 assert.deepEqual(ordersForView([late,early],'reservations',{now}),[early,late])
 assert.equal(orderQueueView(early,{now:Date.parse('2026-12-08T16:00:00Z')}),'processing')
})
test('event closure provenance distinguishes Cancelled from Declined, including linked and legacy records',()=>{
 const ctx={event:true,now}
 const cancelled={status:'closed',closed_action:'cancelled',event_date:'2026-12-30'}
 assert.equal(eventQueueStatus(cancelled),'cancelled')
 assert.equal(orderQueueView(cancelled,ctx),'cancelled')
 assert.equal(orderQueueView({...cancelled,closed_action:'declined'},ctx),'voided')
 assert.equal(orderQueueView({...cancelled,closed_action:null},ctx),'closed')
 assert.equal(orderQueueView({status:'quoted',event_date:'2026-12-30'},ctx),'pending')
 assert.equal(orderQueueView({status:'quoted',event_date:'2026-12-30',linked_order:{status:'cancelled'}},ctx),'cancelled')
 assert.equal(orderQueueView({status:'quoted',event_date:'2026-12-30',linked_order:{status:'accepted',scheduled_at:today}},ctx),'processing')
 assert.equal(orderQueueView({status:'quoted',event_date:'2026-12-30',linked_order:{status:'accepted',scheduled_at:tomorrow}},ctx),'reservations')
})
test('final void event identifies the staff action even after other audit events', () => {
  const order = {status:'cancelled',events:[
    {new_status:'accepted',actor_name:'Sheryl'},
    {old_status:'accepted',new_status:'cancelled',actor_name:'Jonnel'},
    {old_status:'cancelled',new_status:'cancelled',actor_name:null,note:'Later system event'},
  ]}
  assert.equal(finalStatusEvent(order).actor_name,'Jonnel')
  assert.equal(finalStatusEvent({...order,events:order.events.slice(0,2)}).actor_name,'Jonnel')
  assert.equal(finalStatusEvent({...order,status:'accepted'}),null)
})
