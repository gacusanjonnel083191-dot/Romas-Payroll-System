import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {EVENT_OCCASIONS,EVENT_TIERS,EVENT_THEMES,EVENT_VARIANTS,eventTierMatches,lookupEventDraftRecipe,lookupEventRecipe,eventMenuReference,eventPrice,eventCredentialsAreValid} from '../supabase/functions/public-ordering/event-preorder-policy.mjs'
import {handleEventPreorders} from '../supabase/functions/public-ordering/event-preorders.mjs'
import {deliveryFeeForDistance,roadRoute} from '../supabase/functions/public-ordering/delivery-routing.mjs'
import {eventLinkCredential} from '../customer-ordering-preview/event-preorder-ui.mjs'

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const ID='b7f1b38f-6d21-4d43-95b3-032eb7d632fe'
const TOKEN='a'.repeat(64)

test('all 25 approved packages reconcile against the verified workbook',()=>{
 const expected={
  'Kids’ Birthday':[[1547,110],[2471,185],[3217,246],[4059,306],[5330,378]],
  'Baptism':[[1809,121],[2872,194],[3713,258],[4515,315],[5306,355]],
  'Gender Reveal':[[1793,115],[2660,169],[3503,219],[4382,275],[5273,332]],
  'Wedding':[[2251,96],[2976,129],[3701,162],[4426,195],[5151,228]],
  'Adult Party':[[1597,77],[2666,127],[3735,177],[4804,227],[5873,277]],
 }
 assert.equal(EVENT_THEMES.length,7);assert.equal(EVENT_OCCASIONS.length,5);assert.equal(EVENT_VARIANTS.length,21)
 assert.ok(EVENT_THEMES.every(t=>EVENT_OCCASIONS.includes(t.occasion)))
 const rates=new Map(EVENT_VARIANTS.map(v=>[v.name,v.unitCents]))
 for(const o of EVENT_OCCASIONS)for(const t of EVENT_TIERS){
  const [pesos,pieces]=expected[o][t.number-1]
  const recipe=lookupEventRecipe(o,t.id)
  assert.deepEqual(recipe,lookupEventDraftRecipe(o,t.id))
  assert.ok(recipe.length>1&&recipe.every(x=>Number.isInteger(x.qty)&&x.qty>0&&rates.get(x.name)===x.unitCents))
  assert.equal(new Set(recipe.map(x=>x.name)).size,recipe.length)
  assert.equal(recipe.find(x=>x.name==='Giant Donut').qty,o==='Kids’ Birthday'&&t.id==='P5'?2:1)
  assert.equal(recipe.reduce((s,r)=>s+r.qty,0),pieces)
  assert.equal(eventMenuReference(recipe),pesos*100)
  assert.equal(eventPrice(pesos*100,'customized',0,0).total,pesos*108)
 }
 for(const [id,mp,circ] of [['P3',10,40],['P4',12,50],['P5',15,60]]){
  const lines=Object.fromEntries(lookupEventRecipe('Gender Reveal',id).map(x=>[x.name,x.qty]))
  assert.equal(lines['M-Puff'],mp)
  assert.equal(lines['Glazed Circlets'],circ)
  assert.equal(lines['Choco Lollisticks'],undefined)
 }
 assert.ok(eventTierMatches('P1',20,'Kids’ Birthday'))
 assert.ok(!eventTierMatches('P1',29,'Baptism'));assert.ok(eventTierMatches('P1',30,'Baptism'))
 assert.ok(eventTierMatches('P1',40,'Baptism'));assert.ok(!eventTierMatches('P1',41,'Baptism'));assert.ok(eventTierMatches('P2',41,'Baptism'))
})
test('Kids P1 recipe stays fixed and customization applies only to the package',()=>{
 const recipe=lookupEventRecipe('Kids’ Birthday','P1')
 assert.deepEqual(recipe.map(x=>x.qty),[10,15,10,10,20,20,12,6,2,2,2,1])
 assert.equal(eventPrice(154700,'regular',0,0).total,154700)
 assert.equal(eventPrice(154700,'customized',0,0).total,167076)
 assert.deepEqual(eventPrice(154700,'customized',5000,11000),{base:154700,surcharge:12376,addons:5000,delivery:11000,total:183076})
 assert.equal(eventPrice(154700,'customized',0,null),null)
 assert.equal(eventPrice(0,'regular',0,0),null)
})
test('delivery uses existing road pricing, including started kilometers',async()=>{
 assert.deepEqual([0,3,3.001,4,5.2].map(deliveryFeeForDistance),[80,80,90,90,110])
 const a={latitude:16.021,longitude:120.332}, b={latitude:16.056,longitude:120.365}
 const route=await roadRoute(a,b,'stub',async()=>({ok:true,json:async()=>({routes:[{summary:{distance:5200}}]})}))
 assert.deepEqual(route,{km:5.2,fee:110})
 await assert.rejects(roadRoute(a,b,'stub',async()=>({ok:false})))
})
test('private tracking is a UUID plus a cryptographically sized token; invalid links are rejected',()=>{
 assert.ok(eventCredentialsAreValid(ID,TOKEN))
 assert.deepEqual(eventLinkCredential('#event='+ID+'&key='+TOKEN),{orderId:ID,accessToken:TOKEN})
 assert.equal(eventLinkCredential('#event='+ID+'&key=x'),null)
 assert.equal(eventLinkCredential('#order='+ID+'&key='+TOKEN),null)
})
const baseCtx={request:new Request('https://test.invalid',{headers:{origin:'https://roma.test'}}),reply:(status,body)=>({status,...body}),
 rateSecret:'test-not-production',staffIdentity:async()=>null,sha256:async x=>x===TOKEN?'hash':'invalid-hash',enabled:true,siteKey:'stub',secretKey:'stub'}
test('inactive rollout and nonowner inbox access fail closed without reading DB',async()=>{
 const admin=new Proxy({},{get(){throw Error('DB should not have been accessed')}})
 const off=await handleEventPreorders({...baseCtx,admin,enabled:false,body:{action:'event-submit'}})
 assert.equal(off.status,503)
 const notStaff=await handleEventPreorders({...baseCtx,admin,body:{action:'event-staff-list'},staffIdentity:async()=>({isOwner:false})})
 assert.equal(notStaff.status,403)
 const config=await handleEventPreorders({...baseCtx,admin,body:{action:'event-config'}})
 assert.equal(config.enabled,true)
 assert.equal(config.previewRecipe.packageId,'P1')
 assert.equal(config.previewRecipe.items.length,12)
 assert.equal(config.occasionTiers.Baptism[0].min,30)
 assert.equal(config.occasionLabels['Adult Party'],'Birthday')
})
test('request tokens protect notes and chat; public selection omits staff notes and contact fields',async()=>{
 const touched=[]
 const admin={rpc:async()=>({data:true,error:null}),from:(table)=>({select(fields){
  touched.push([table,fields])
  return {eq:()=>({maybeSingle:async()=>({data:fields==='token_hash'?{token_hash:'hash'}:{id:ID,customer_note:'Greeting'},error:null}),
   order:()=>({limit:async()=>({data:[],error:null})})})}
 }})}
 const denied=await handleEventPreorders({...baseCtx,admin,body:{action:'event-track',orderId:ID,accessToken:'b'.repeat(64)}})
 assert.equal(denied.status,404);assert.deepEqual(touched,[['event_preorders','token_hash']]);touched.length=0
 const good=await handleEventPreorders({...baseCtx,admin,body:{action:'event-track',orderId:ID,accessToken:TOKEN}})
 assert.equal(good.status,200)
 assert.equal(good.order.customer_note,'Greeting')
 assert.doesNotMatch(touched[1][1],/staff_note|customer_phone|token_hash/)
})
test('event tracking respects the existing database rate-limit ceiling',async()=>{
 let requestedLimit
 const admin={rpc:async(name,args)=>{requestedLimit=args.p_limit;return args.p_limit<=100?{data:true,error:null}:{data:null,error:{message:'Invalid rate limit parameters'}}},from:()=>({select:fields=>({eq:()=>({maybeSingle:async()=>({data:fields==='token_hash'?{token_hash:'hash'}:{id:ID}}),order:()=>({limit:async()=>({data:[]})})})})})}
 const result=await handleEventPreorders({...baseCtx,admin,body:{action:'event-track',orderId:ID,accessToken:TOKEN}})
 assert.equal(result.status,200)
 assert.equal(requestedLimit,100)
})
test('migration is repeatable; public roles cannot read either event table; quote integrity enforced',async()=>{
 const db=new PGlite()
 try{
  await db.exec('create role anon; create role authenticated; create role service_role;')
  const migration=read('supabase/migrations/20261206080000_event_preorders.sql')
  await db.exec(migration);await db.exec(migration)
  const q=await db.query(`select has_table_privilege('anon','public.event_preorders','select') as anon_orders, has_table_privilege('authenticated','public.event_preorder_messages','select') as auth_chat, has_table_privilege('service_role','public.event_preorders','insert') as service_insert`)
  assert.deepEqual(q.rows,[{anon_orders:false,auth_chat:false,service_insert:true}])
  const row=await db.query(`insert into public.event_preorders(request_key,token_hash,customer_name,customer_phone,occasion,package_id,guest_count,event_date,design,fulfillment) values($1,$2,'Sample','09123456789','Kids’ Birthday','P1',40,'2027-01-01','customized','delivery') returning id`,[ID,TOKEN])
  await assert.rejects(db.query("update public.event_preorders set status='quoted' where id=$1",[row.rows[0].id]))
  await db.query("update public.event_preorders set status='quoted',quoted_at=now(),quote_base_cents=163500,quote_design_cents=13080,quote_addon_cents=0,delivery_fee_cents=11000,quote_total_cents=187580 where id=$1",[row.rows[0].id])
 }finally{await db.close()}
})

test('owner must confirm a price and the verified delivery snapshot before saving a quote',async()=>{
 const current={id:ID,design:'customized',status:'requested',recipe_snapshot:lookupEventRecipe('Kids’ Birthday','P1'),
  add_ons:[],delivery_fee_cents:null,reviewed_at:null}
 let update=null
 const admin={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:current})})}),update:values=>{
  update=values
  const chain={eq:()=>chain,select:()=>chain,maybeSingle:async()=>({data:{id:ID}})}
  return chain
 }})}
 const ctx={...baseCtx,admin,staffIdentity:async()=>({id:ID,isOwner:true}),
  body:{action:'event-staff-quote',orderId:ID,confirmed:true,baseCents:163500,addOnCents:0,details:'Confirmed custom theme',deliveryFeeCents:11000}}
 assert.equal((await handleEventPreorders(ctx)).status,409)
 current.delivery_fee_cents=11000
 assert.equal((await handleEventPreorders({...ctx,body:{...ctx.body,deliveryFeeCents:9500}})).status,409)
 assert.equal((await handleEventPreorders({...ctx,body:{...ctx.body,confirmed:false}})).status,422)
 assert.equal(update,null)
 assert.equal((await handleEventPreorders(ctx)).status,200)
 assert.equal(update.quote_total_cents,187580)
 assert.equal(update.quote_design_cents,13080)
 assert.equal(update.status,'quoted')
 assert.equal(Object.hasOwn(update,'payment_status'),false)
})

test('event orders share Customer Orders navigation while retaining owner-only access',()=>{
 const app=read('src/App.jsx'),ui=read('src/EventPreOrders.jsx'),publicApp=read('customer-ordering-preview/main.js')
 assert.match(app,/key:'customerOrders',label:`Regular Orders/)
 assert.match(app,/EVENT_PREORDERS_ENABLED && canManageEventPreOrders\?\[\{key:'eventPreOrders'/)
 assert.match(app,/activeTab==='eventPreOrders' && canManageEventPreOrders/)
 assert.match(ui,/event-staff-chat-read/)
 assert.match(publicApp,/LIVE_ORDERING&&EVENT_PREORDERS_UI/)
 assert.match(publicApp,/data-nav="events"/)
})



test('owner event queue reads final closure reasons without relabeling unaudited legacy requests',async()=>{
 const calls=[]
 const rows=[
  {id:'cancelled',status:'closed',linked_order:null},
  {id:'declined',status:'closed',linked_order:null},
  {id:'legacy',status:'closed',linked_order:null},
  {id:'booked',status:'quoted',linked_order:{status:'accepted',scheduled_at:'2027-01-15T09:00:00+08:00'}},
 ]
 const payload={event_preorders:rows,customer_pickup_locations:[],event_preorder_status_events:[
  {preorder_id:'cancelled',action:'cancelled'},
  {preorder_id:'declined',action:'declined'},
 ]}
 const admin={from(table){
  const chain={then(resolve){resolve({data:payload[table],error:null})}}
  for(const name of ['select','eq','in','order','limit'])chain[name]=(...args)=>{calls.push([table,name,args]);return chain}
  return chain
 }}
 const r=await handleEventPreorders({...baseCtx,admin,body:{action:'event-staff-list'},staffIdentity:async()=>({isOwner:true})})
 assert.equal(r.status,200)
 assert.deepEqual(r.orders.map(x=>x.closed_action),['cancelled','declined',null,null])
 assert.equal(r.orders[3].linked_order.scheduled_at,rows[3].linked_order.scheduled_at)
 assert.deepEqual(calls.find(([table,method])=>table==='event_preorder_status_events'&&method==='in')[2],
  ['preorder_id',['cancelled','declined','legacy']])
})
