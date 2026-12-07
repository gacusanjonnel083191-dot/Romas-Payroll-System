import {prepareReview} from '../supabase/functions/public-ordering/event-review.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import catalog from '../supabase/functions/public-ordering/event-package-catalog.json' with {type:'json'}
import {eventOrderLines} from '../supabase/functions/public-ordering/event-order-bridge.mjs'
import {summarizeAcceptedOnlineOrders} from '../src/customerOrderForecast.js'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const OWNER='11111111-1111-4111-8111-111111111111',STAFF='22222222-2222-4222-8222-222222222222'
const ID='33333333-3333-4333-8333-333333333333'
const recipe=catalog.occasions[0].packages[0].items
function quoted(items=recipe,extra={}){
 const base=items.reduce((s,r)=>s+r.qty*r.unitCents,0)
 return {recipe_snapshot:items,quote_base_cents:base,quote_design_cents:0,quote_addon_cents:0,delivery_fee_cents:0,quote_total_cents:base,add_ons:[],...extra}
}
test('all 25 packages and negotiated prices reconcile to the centavo and forecast exact physical quantities',()=>{
 for(const occasion of catalog.occasions)for(const p of occasion.packages)for(const custom of [false,true]){
  const o=quoted(p.items),base=o.quote_base_cents-137
  Object.assign(o,{quote_base_cents:base,quote_design_cents:custom?Math.round(base*.08):0,quote_addon_cents:12345,delivery_fee_cents:11000})
  o.quote_total_cents=base+o.quote_design_cents+o.quote_addon_cents+o.delivery_fee_cents
  const lines=eventOrderLines(o)
  assert.equal(lines.reduce((s,r)=>s+Math.round(r.price*100),0)+o.delivery_fee_cents,o.quote_total_cents)
  const payload={ok:true,date:'2027-01-15',orders:[{id:ID,status:'accepted',scheduled_at:'2027-01-15T10:00:00+08:00'}],items:lines.map(r=>({order_id:ID,product_id:r.id,product_name:r.name,quantity:r.quantity,pieces_per_unit:r.piecesPerUnit}))}
  const summary=summarizeAcceptedOnlineOrders(payload,payload.date)
  const expected=p.items.reduce((s,r)=>s+r.qty*(r.name.includes('6-piece box')?6:r.name.includes('12-piece box')?12:1),0)
  assert.equal(summary.totalPieces,expected)
  assert.equal(Object.keys(summary.piecesByVariant).some(x=>/service/i.test(x)),false)
 }
})
test('additional donuts are explicit and duplicate or unknown items fail closed',()=>{
 const o=quoted(recipe,{add_ons:['Extra donuts'],quote_addon_cents:600,quote_total_cents:155300})
 assert.throws(()=>eventOrderLines(o),/additional donut quantities/)
 const lines=eventOrderLines(o,[{name:'Choco Balls',qty:1}])
 assert.equal(lines.find(x=>x.id==='event-extra-choco-balls').piecesPerUnit,1)
 assert.throws(()=>eventOrderLines(o,[{name:'Unknown',qty:1}]),/quantities/)
 assert.throws(()=>eventOrderLines(o,[{name:'Choco Balls',qty:1},{name:'Choco Balls',qty:2}]),/quantities/)
})
async function database(){
 const db=new PGlite()
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema private;
 create table public.admin_users(id uuid primary key,full_name text,role text,extra_roles text,is_active boolean);
 insert into public.admin_users values('${OWNER}','Owner','owner','',true),('${STAFF}','Staff','manager','',true);
 create table public.daily_sales_online_payments(id uuid,customer_order_id uuid);
 `)
 for(const file of ['20261015074848_public_customer_order_foundation.sql','20261027132531_customer_order_staff_phone_confirmation.sql','20261029090000_customer_ordering_control.sql','20261029091500_customer_delivery_quote.sql','20261030090000_customer_order_completion.sql','20261102015558_customer_order_retail_invoices.sql','20261206080000_event_preorders.sql','20261207090000_unified_customer_event_orders.sql','20261207133000_event_order_review.sql']){
  await db.exec(read('supabase/migrations/'+file))
 }
 await db.exec(`update customer_ordering_control set enabled=true;
 update customer_pickup_locations set address='Verified test branch',latitude=16.04,longitude=120.34,is_active=true where name='Dagupan City';`)
 return db
}
async function seed(db,{id=ID,fulfillment='pickup',addons=[]}={}){
 const o=quoted()
 await db.query(`insert into event_preorders(id,request_key,token_hash,customer_name,customer_phone,occasion,package_id,guest_count,event_date,event_time,design,fulfillment,recipe_snapshot,reference_cents,delivery_fee_cents,quote_base_cents,quote_design_cents,quote_addon_cents,quote_total_cents,status,quoted_at,venue,municipality,dispatch_location,road_km,add_ons)
 values($1,gen_random_uuid(),repeat('a',64),'TEST ONLY','09000000000','Kids Birthday','P1',40,'2027-01-15','10:00','regular',$2,$3::jsonb,154700,$4,154700,0,0,$5,'quoted',now(),'Test venue','Dagupan City',$6,$7,$8::jsonb)`,
 [id,fulfillment,JSON.stringify(recipe),fulfillment==='delivery'?11000:0,fulfillment==='delivery'?165700:154700,fulfillment==='delivery'?'Dagupan City':null,fulfillment==='delivery'?6:null,JSON.stringify(addons)])
 return eventOrderLines(o)
}
async function convert(db,lines,{owner=OWNER,id=ID,quote=154700,pickup='Dagupan City',lat=null,lon=null,landmark=''}={}){
 return (await db.query('select event_create_customer_order($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb) id',[id,owner,quote,pickup,null,lat,lon,landmark,JSON.stringify(lines)])).rows[0].id
}
async function status(db,id,from,to){
 return (await db.query('select customer_set_order_status($1,$2,$3,$4,null) ok',[id,from,to,OWNER])).rows[0].ok
}
test('pickup conversion is atomic/idempotent; same acceptance, invoice and cancellation audit flow',async()=>{
 const db=await database()
 try{
  const lines=await seed(db)
  await db.query("select event_send_message($1,'customer',null,'Before conversion')",[ID])
  await assert.rejects(convert(db,lines,{owner:STAFF}),/Owner access/)
  await assert.rejects(convert(db,lines,{quote:1}),/quote/)
  await assert.rejects(convert(db,lines,{pickup:'Missing'}),/pickup branch/)
  await assert.rejects(convert(db,lines.map((r,i)=>({...r,price:i===0?r.price+.01:r.price}))),/reconcile/)
  assert.equal((await db.query('select count(*)::int n from customer_orders')).rows[0].n,0)
  const id=await convert(db,lines)
  assert.equal(await convert(db,lines),id)
  assert.equal((await db.query('select count(*)::int n from customer_orders')).rows[0].n,1)
  assert.equal((await db.query('select count(*)::int n from customer_order_retail_invoices')).rows[0].n,0)
  assert.equal(await status(db,id,'pending_confirmation','accepted'),false)
  await db.query('select customer_confirm_order_phone($1,$2)',[id,OWNER])
  assert.equal(await status(db,id,'pending_confirmation','accepted'),true)
  assert.equal(await status(db,id,'pending_confirmation','accepted'),false)
  const invoice=(await db.query('select * from customer_order_retail_invoices where order_id=$1',[id])).rows[0]
  assert.equal(Number(invoice.total),1547)
  assert.equal(invoice.items.reduce((s,r)=>s+Math.round(Number(r.line_total)*100),0),154700)
  await db.query("select event_send_message($1,'customer',null,'After conversion')",[ID])
  assert.deepEqual((await db.query('select body from customer_order_messages order by id')).rows.map(r=>r.body),['Before conversion','After conversion'])
  assert.equal(await status(db,id,'accepted','cancelled'),true)
  assert.equal((await db.query('select status from customer_order_retail_invoices')).rows[0].status,'pending_removal')
  assert.equal((await db.query('select count(*)::int n from customer_order_retail_invoice_removals')).rows[0].n,1)
  assert.equal((await db.query("select event_send_message($1,'customer',null,'Should not send') ok",[ID])).rows[0].ok,false)
  await db.exec('set role anon')
  await assert.rejects(db.query('select * from event_preorder_status_events'),/permission denied/)
  await assert.rejects(convert(db,lines),/permission denied/)
 }finally{await db.close()}
})
test('delivery retains the saved quote, requires pin and call, then completes via the shared fulfillment buttons',async()=>{
 const db=await database()
 try{
  const lines=await seed(db,{fulfillment:'delivery'})
  await assert.rejects(convert(db,lines,{quote:165700}),/pin/)
  const id=await convert(db,lines,{quote:165700,lat:16.04,lon:120.34,landmark:'Test gate'})
  assert.equal(await status(db,id,'pending_confirmation','accepted'),false)
  await db.query('select customer_confirm_order_phone($1,$2)',[id,OWNER])
  assert.equal(await status(db,id,'pending_confirmation','accepted'),true)
  assert.equal(await status(db,id,'accepted','preparing'),true)
  assert.equal(await status(db,id,'preparing','ready'),true)
  assert.equal(await status(db,id,'ready','completed'),false)
  assert.equal(await status(db,id,'ready','out_for_delivery'),true)
  assert.equal(await status(db,id,'out_for_delivery','completed'),true)
  assert.equal(Number((await db.query('select total from customer_order_retail_invoices')).rows[0].total),1657)
 }finally{await db.close()}
})
test('unlinked cancellation preserves request and reason, rejects stale/repeated actions',async()=>{
 const db=await database()
 try{
  await seed(db)
  const cancel=(owner=OWNER,expected='quoted')=>db.query("select event_close_request($1,$2,$3,'cancelled','Customer requested cancellation') ok",[ID,owner,expected])
  await assert.rejects(cancel(STAFF),/Owner access/)
  assert.equal((await cancel(OWNER,'requested')).rows[0].ok,false)
  assert.equal((await cancel()).rows[0].ok,true)
  assert.equal((await cancel()).rows[0].ok,false)
  assert.equal((await db.query('select count(*)::int n from customer_orders')).rows[0].n,0)
  assert.equal((await db.query('select action from event_preorder_status_events')).rows[0].action,'cancelled')
  assert.equal((await db.query('select count(*)::int n from event_preorders')).rows[0].n,1)
 }finally{await db.close()}
})


test('event-only verified address, direct acceptance, rollback, idempotency and invoice',async()=>{
 const db=await database()
 try{
  await seed(db,{fulfillment:'delivery'})
  await db.exec("update event_preorders set status='requested',quoted_at=null,add_ons='[\"Extra donuts\"]'")
  const o=(await db.query('select * from event_preorders')).rows[0]
  const d={status:'requested',version:null,previousFee:11000,previousKm:o.road_km,previousBranch:o.dispatch_location,
   branch:'Dagupan City',time:'10:00',venue:'Test venue',landmark:'Gate one',km:6,base:154700,extraItems:[],total:165700,addressVerified:true,called:true}
  assert.throws(()=>prepareReview(o,d,true),/quantities/)
  d.noExtras=true
  assert.throws(()=>prepareReview(o,{...d,called:false},true),/phone/)
  assert.throws(()=>prepareReview(o,{...d,addressVerified:false},true),/address/)
  const {review,items}=prepareReview(o,d,true)
  const go=async(actor=OWNER,r=review,lines=items)=>(await db.query('select event_review_order($1,$2,$3,$4,true) id',[ID,actor,JSON.stringify(r),JSON.stringify(lines)])).rows[0].id
  await assert.rejects(go(STAFF),/Owner/)
  await assert.rejects(go(OWNER,{...review,previousFee:0}),/Stale/)
  await assert.rejects(go(OWNER,review,items.slice(1)),/reconcile/)
  assert.equal((await db.query('select status from event_preorders')).rows[0].status,'requested')
  const id=await go()
  assert.equal(await go(),id)
  const row=(await db.query('select * from customer_orders')).rows[0]
  assert.equal(row.status,'accepted')
  assert.equal(row.delivery_latitude,null)
  assert.ok(row.phone_verified_at)
  await assert.rejects(db.query('update customer_orders set event_preorder_id=null'),/fulfillment_details/)
  const inv=(await db.query('select total from customer_order_retail_invoices')).rows
  assert.equal(inv.length,1)
  assert.equal(Number(inv[0].total),1657)
 }finally{await db.close()}
})

test('custom price requires saved quote and a new call before acceptance',()=>{
 const o={...quoted(),fulfillment:'pickup',status:'requested',quoted_at:null,design:'customized'}
 const d={status:'requested',version:null,previousFee:0,previousKm:null,previousBranch:null,branch:'Dagupan City',time:'10:00',base:100000,extraItems:[{name:'Choco Balls',qty:2}],total:109200,called:true}
 Object.assign(o,{road_km:null,dispatch_location:null})
 assert.throws(()=>prepareReview(o,d,true),/Save the customized/)
 const {review}=prepareReview(o,d,false)
 assert.equal(review.price.surcharge,8000)
 assert.equal(review.price.addons,1200)
 assert.equal(review.called,false)
 Object.assign(o,{review_data:review,status:'quoted',quoted_at:'new',quote_base_cents:100000,quote_addon_cents:1200,quote_total_cents:109200,quote_details:review.details})
 assert.throws(()=>prepareReview(o,d,true),/changed/)
 assert.equal(prepareReview(o,{...d,status:'quoted',version:'new'},true).review.price.total,109200)
})
