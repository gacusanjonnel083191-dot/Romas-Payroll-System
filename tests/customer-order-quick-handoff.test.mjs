import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {test} from 'node:test'
import {PGlite} from '@electric-sql/pglite'
import {canPerformStaffAction} from '../supabase/functions/public-ordering/staff-access.mjs'
import {orderPaymentMethods} from '../supabase/functions/public-ordering/handoff-payments.mjs'
import {handoffAction,completedOrderMatches,paidMethodGroup,orderQueueView} from '../src/customerOrders/orderQueueViews.mjs'
import {confirmOrderHandoff} from '../src/customerOrders/handoff.mjs'

const pickup='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const delivery='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const future='cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const pending='dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const missing='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const actor='11111111-1111-4111-8111-111111111111'
const scheduled='2026-12-15T09:00:00+08:00'
const now=Date.parse('2026-12-15T13:00:00+08:00')
const base={id:pickup,status:'accepted',fulfillment_type:'pickup',scheduled_at:scheduled,payment_status:'unpaid'}

test('one audited handoff from Accepted, preserving paid and unpaid states without sales writes',async()=>{
 const db=new PGlite()
 try{
  await db.exec(`
   create role anon; create role authenticated; create role service_role;
   create table public.customer_orders(id uuid primary key,status text,fulfillment_type text,
     scheduled_at timestamptz,payment_status text,updated_at timestamptz);
   create table public.customer_order_retail_invoices(order_id uuid,status text);
   create table public.customer_order_events(order_id uuid,actor text,actor_admin_user_id uuid,old_status text,new_status text,note text);
   create table public.daily_sales_online_payments(customer_order_id uuid,payment_method text,amount numeric,status text);
   grant select,update on public.customer_orders to service_role;
   grant select on public.customer_order_retail_invoices to service_role;
   grant insert on public.customer_order_events to service_role;
  `)
  await db.exec(await readFile(new URL('../supabase/migrations/20261215044500_customer_order_quick_handoff.sql',import.meta.url),'utf8'))
  await db.query(`insert into public.customer_orders values
   ($1,'accepted','pickup',now()-interval '1 day','unpaid',now()),
   ($2,'preparing','delivery',now()-interval '1 day','paid',now()),
   ($3,'accepted','pickup',now()+interval '2 days','paid',now()),
   ($4,'pending_confirmation','pickup',now()-interval '1 day','unpaid',now()),
   ($5,'ready','pickup',now()-interval '1 day','unpaid',now())`,[pickup,delivery,future,pending,missing])
  await db.query("insert into public.customer_order_retail_invoices values ($1,'active'),($2,'active'),($3,'active'),($4,'active')",[pickup,delivery,future,pending])
  await db.query("insert into public.daily_sales_online_payments values ($1,'GCash',600,'active')",[delivery])
  for (const role of ['anon','authenticated']) {
   const {rows:[row]}=await db.query("select has_function_privilege($1,'public.customer_finish_staff_handoff(uuid,text,text,uuid)','execute') allowed",[role])
   assert.equal(row.allowed,false)
  }
  await db.exec('set role service_role')
  const handoff=async (id,status,type)=>(await db.query('select public.customer_finish_staff_handoff($1,$2,$3,$4) as saved',[id,status,type,actor])).rows[0].saved
  assert.equal(await handoff(pickup,'ready','pickup'),false)
  assert.equal(await handoff(pickup,'accepted','delivery'),false)
  assert.equal(await handoff(future,'accepted','pickup'),false)
  assert.equal(await handoff(pending,'pending_confirmation','pickup'),false)
  assert.equal(await handoff(missing,'ready','pickup'),false)
  assert.equal(await handoff(pickup,'accepted','pickup'),true)
  assert.equal(await handoff(delivery,'preparing','delivery'),true)
  assert.equal(await handoff(pickup,'accepted','pickup'),false)
  await db.exec('reset role')
  assert.deepEqual((await db.query('select status,payment_status from public.customer_orders where id in ($1,$2) order by id',[pickup,delivery])).rows,
   [{status:'completed',payment_status:'unpaid'},{status:'completed',payment_status:'paid'}])
  assert.equal((await db.query('select * from public.customer_order_events')).rows.length,2)
  assert.deepEqual((await db.query('select customer_order_id,payment_method from daily_sales_online_payments')).rows,[{customer_order_id:delivery,payment_method:'GCash'}])
 } finally {await db.close()}
})

test('completion action and paid filters do not confuse status, unknown method, or refunds',()=>{
 assert.equal(orderQueueView(base,{now}),'processing')
 assert.equal(handoffAction(base,now),'Mark as Picked Up')
 assert.equal(handoffAction({...base,fulfillment_type:'delivery'},now),'Mark as Delivered')
 assert.equal(handoffAction({...base,scheduled_at:'2026-12-16T00:00:00+08:00'},now),'')
 assert.equal(handoffAction({...base,payment_status:'refunded'},now),'')
 const completed={...base,status:'completed'}
 assert.equal(orderQueueView(completed,{now}),'awaitingPayment')
 assert.equal(orderQueueView({status:'accepted',linked_order:completed},{event:true,now}),'awaitingPayment')
 assert.equal(completedOrderMatches(completed,'all'),false)
 assert.equal(completedOrderMatches(completed,'paid','cash'),false)
 const paid={...completed,payment_status:'paid',payment_method:'GCash'}
 assert.equal(completedOrderMatches(paid,'paid','gcash'),true)
 assert.equal(completedOrderMatches(paid,'paid','cash'),false)
 assert.equal(completedOrderMatches({...paid,payment_method:null},'paid','other'),true)
 assert.equal(completedOrderMatches({...paid,payment_status:'refunded'},'paid','gcash'),false)
 assert.equal(paidMethodGroup({...paid,receipt:{payment_method:'Cash'}}),'cash')
 assert.equal(canPerformStaffAction('view','staff-handoff'),false)
 assert.equal(canPerformStaffAction('full','staff-handoff'),true)
})

test('queue classification reads payment methods only for authorized scoped completed paid orders',async()=>{
 const calls=[]
 const result=await orderPaymentMethods({
  from(table){calls.push(table);return this},
  select(cols){calls.push(cols);return this},
  in(key,ids){calls.push([key,ids]);return this},
  async eq(){
   return {data:[
    {customer_order_id:pickup,payment_method:'Cash',amount:600},
    {customer_order_id:delivery,payment_method:'GCash',amount:20},
    {customer_order_id:'not-authorized',payment_method:'Cash',amount:600}
   ]}
  }
 },[{id:pickup,status:'completed',payment_status:'paid',total:600},
    {id:delivery,status:'completed',payment_status:'paid',total:600},
    {id:future,status:'accepted',payment_status:'paid',total:600}])
 assert.deepEqual([...result],[[pickup,'Cash']])
 assert.deepEqual(calls,['daily_sales_online_payments','customer_order_id,payment_method,amount',['customer_order_id',[pickup,delivery]]])
})

test('click uses the audited handoff and verifies completion without calling payment',async()=>{
 const calls=[]
 const result=await confirmOrderHandoff(async (action,payload)=>{
  calls.push([action,payload])
  return action==='staff-get'?{order:{...base,status:'completed'}}:{ok:true}
 },base)
 assert.equal(result.payment_status,'unpaid')
 assert.deepEqual(calls,[['staff-handoff',{orderId:pickup,expectedStatus:'accepted',fulfillmentType:'pickup'}],['staff-get',{orderId:pickup}]])
})
