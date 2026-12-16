import {isClosedFulfillmentDate, CHRISTMAS_CLOSURE_MESSAGE} from './fulfillment-closure.mjs'
import {orderPaymentMethods} from './handoff-payments.mjs'
import {prepareReview} from './event-review.mjs'
import {eventOrderLines} from './event-order-bridge.mjs'
import {consumeRateLimit, normalizePhoneForLimit} from './rate-limit.mjs'
import {verifyTurnstileToken} from './turnstile.mjs'
import {roadRoute, validDeliveryPoint, deliveryFeeForDistance} from './delivery-routing.mjs'
import {cleanText, validPhone, DELIVERY_COVERAGE} from './rules.mjs'
import {EVENT_OCCASIONS, EVENT_TIERS, EVENT_ADDONS, eventTierMatches, eventTiersForOccasion, eventOccasionLabel, lookupEventRecipe, eventMenuReference, eventPrice, eventCredentialsAreValid} from './event-preorder-policy.mjs'

const TABLE='event_preorders', CHAT='event_preorder_messages'
const PUBLIC='id,occasion,package_id,guest_count,event_date,event_time,design,fulfillment,venue,municipality,customer_note,add_ons,recipe_snapshot,reference_cents,delivery_fee_cents,road_km,dispatch_location,quote_base_cents,quote_design_cents,quote_addon_cents,quote_total_cents,quote_details,quoted_at,status,created_at,customer_order_id'
const STAFF=PUBLIC+',customer_name,customer_phone,staff_note,reviewed_at,latitude,longitude,review_data'
const MSG='id,sender,body,created_at'
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const goodTime=/^(?:[01]\d|2[0-3]):[0-5]\d$/
const moneyCents = n => Number.isSafeInteger(n)&&n>=0&&n<=100000000
const manilaToday=(now=Date.now())=>new Date(now+28800000).toISOString().slice(0,10)

export async function handleEventPreorders({admin,request,body,reply,rateSecret,staffIdentity,sha256,enabled,siteKey,secretKey,apiKey}) {
 const action=body.action
 const fail=(status,message)=>reply(status,{ok:false,message})
 const ok=(payload={})=>reply(200,{ok:true,...payload})
 const ip=request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('cf-connecting-ip') || 'unknown'
 const limit=async (key,identifier,max,seconds)=>{
  const r=await consumeRateLimit(admin,rateSecret,'event-'+key,identifier,max,seconds)
  return r==='allowed'?null:fail(r==='limited'?429:503,r==='limited'?'Too many requests. Please wait and try again.':'Event ordering is temporarily unavailable.')
 }
 if(action==='event-config')return ok({enabled:enabled&&Boolean(siteKey&&secretKey),siteKey:enabled&&secretKey?siteKey:'',occasions:EVENT_OCCASIONS,tiers:EVENT_TIERS,coverage:DELIVERY_COVERAGE,
   occasionTiers:Object.fromEntries(EVENT_OCCASIONS.map(o=>[o,eventTiersForOccasion(o)])),occasionLabels:Object.fromEntries(EVENT_OCCASIONS.map(o=>[o,eventOccasionLabel(o)])),
   packages:EVENT_OCCASIONS.flatMap(occasion=>eventTiersForOccasion(occasion).map(tier=>({occasion,packageId:tier.id,items:lookupEventRecipe(occasion,tier.id)}))),
   previewRecipe:{occasion:EVENT_OCCASIONS[0],packageId:'P1',items:lookupEventRecipe(EVENT_OCCASIONS[0],'P1')}})
 if (!enabled) return fail(503,'Event pre-orders are not open yet.')
 if(action==='event-submit'){
  if(!siteKey||!secretKey)return fail(503,'Event request verification is not configured.')
  if(isClosedFulfillmentDate(cleanText(body.date,10)))return fail(422,CHRISTMAS_CLOSURE_MESSAGE)
  const bad=await limit('submit-ip',ip,8,3600);if(bad)return bad
  const requestKey=String(body.requestId||''),token=String(body.accessToken||'')
  if(!eventCredentialsAreValid(requestKey,token))return fail(422,'Refresh the form and try again.')
  const hash=await sha256(token)
  const existing=await admin.from(TABLE).select('id,token_hash').eq('request_key',requestKey).maybeSingle()
  if(existing.error)return fail(503,'The request could not be checked.')
  if(existing.data)return existing.data.token_hash===hash?ok({orderId:existing.data.id}):fail(409,'Refresh the form and try again.')
  const name=cleanText(body.name,120), phone=cleanText(body.phone,20), date=cleanText(body.date,10), time=cleanText(body.time,5)
  const day=new Date(date+'T00:00:00Z')
  const guests=body.guests, occasion=body.occasion, packageId=body.packageId,
  design=body.design, fulfillment=body.fulfillment, venue=cleanText(body.venue,300), town=cleanText(body.municipality,120)
  if(name.length<2||!validPhone(phone)||!/^\d{10,13}$/.test(normalizePhoneForLimit(phone))||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==date||date<manilaToday()||
   (time&&!goodTime.test(time))||!EVENT_OCCASIONS.includes(occasion)||!eventTierMatches(packageId,guests,occasion)||!['regular','customized'].includes(design)||!['pickup','delivery'].includes(fulfillment))
   return fail(422,'Check your details, event date and guest count for the selected package.')
  if(fulfillment==='delivery'&&(!venue||!DELIVERY_COVERAGE.includes(town)))return fail(422,'Enter the venue address and select a municipality in our delivery area.')
  const hasPin=body.latitude!=null||body.longitude!=null
  if(hasPin&&(fulfillment!=='delivery'||typeof body.latitude!=='number'||typeof body.longitude!=='number'||!validDeliveryPoint(body.latitude,body.longitude)))
   return fail(422,'Check the venue map pin or leave it for Roma’s to verify.')
  const badPhone=await limit('submit-phone',normalizePhoneForLimit(phone),4,3600);if(badPhone)return badPhone
  const origin=request.headers.get('origin')
  if(!origin||!await verifyTurnstileToken(body.turnstileToken,secretKey,new URL(origin).hostname))
   return fail(422,'Complete the security check before sending the request.')
  const addons=Array.isArray(body.addOns)?EVENT_ADDONS.filter(x=>body.addOns.includes(x)):[]
  const recipe=lookupEventRecipe(occasion,packageId)
  const result=await admin.from(TABLE).insert({request_key:requestKey,token_hash:hash,customer_name:name,customer_phone:phone,occasion,package_id:packageId,
   guest_count:guests,event_date:date,event_time:time||null,design,fulfillment,venue:fulfillment==='delivery'?venue:'',municipality:fulfillment==='delivery'?town:'',
   latitude:hasPin?body.latitude:null,longitude:hasPin?body.longitude:null,
   customer_note:cleanText(body.note,700),add_ons:addons,recipe_snapshot:recipe,reference_cents:eventMenuReference(recipe),
   delivery_fee_cents:fulfillment==='pickup'?0:null}).select('id').single()
  if(result.error?.code==='23505'){
   const replay=await admin.from(TABLE).select('id,token_hash').eq('request_key',requestKey).maybeSingle()
   if(replay.data?.token_hash===hash)return ok({orderId:replay.data.id})
  }
  return result.error?fail(503,'The request could not be saved. Try again.'):ok({orderId:result.data.id})
 }

 const customer=action==='event-track'||action==='event-message'
 const staff=!customer?await staffIdentity(admin,request):null
 if(!customer && !staff?.isOwner)return fail(403,'Event pre-order owner access is required.')
 if(action==='event-staff-badge'){
  const [unreviewed,unread,active]=await Promise.all([
   admin.from(TABLE).select('id',{count:'exact',head:true}).is('reviewed_at',null).eq('status','requested'),
   admin.from(CHAT).select('preorder_id,event:event_preorders!inner(id,customer_name,event_date)',{count:'exact'}).eq('sender','customer').is('read_by_staff_at',null).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(200),
   admin.from(TABLE).select('status,linked_order:customer_orders!event_preorders_customer_order_id_fkey(status)').neq('status','closed').limit(1001),
  ])
  const threadAlerts=new Map()
  for(const row of unread.data||[]){
   const alert=threadAlerts.get(row.preorder_id)
   if(alert)alert.unreadCount+=1
   else if(row.event)threadAlerts.set(row.preorder_id,{eventId:row.preorder_id,customerName:row.event.customer_name,eventDate:row.event.event_date,unreadCount:1})
  }
  return unreviewed.error||unread.error||active.error||active.data?.length>1000?fail(503,'Could not refresh event alerts.'):ok({newCount:unreviewed.count||0,unreadCount:unread.count||0,chats:[...threadAlerts.values()],activeCount:(active.data||[]).filter(o=>!['completed','cancelled','declined'].includes(o.linked_order?.status)).length})
 }
 if(action==='event-staff-list'){
  const fields='id,customer_name,occasion,event_date,event_time,package_id,guest_count,status,reviewed_at,created_at,customer_order_id'
  const linked='linked_order:customer_orders!event_preorders_customer_order_id_fkey'
  const columns='(id,status,scheduled_at,fulfillment_type,payment_status,total)'
  const [{data,error},awaiting,origins]=await Promise.all([
   admin.from(TABLE).select(fields+','+linked+columns).order('created_at',{ascending:false}).limit(75),
   admin.from(TABLE).select(fields+','+linked+'!inner'+columns,{count:'exact'}).eq('linked_order.status','completed').eq('linked_order.payment_status','unpaid').order('event_date',{ascending:true}).order('id',{ascending:true}).limit(75),
   admin.from('customer_pickup_locations').select('name').eq('is_active',true).not('latitude','is',null).not('longitude','is',null).order('name'),
  ])
  if(error||awaiting.error||origins.error)return fail(503,'Could not load event requests.')
  const rows=[...new Map([...(data||[]),...(awaiting.data||[])].map(row=>[row.id,row])).values()]
  const closedIds=rows.filter(row=>row.status==='closed'&&!row.linked_order).map(row=>row.id)
  const audit=closedIds.length
   ?await admin.from('event_preorder_status_events').select('preorder_id,action').in('preorder_id',closedIds)
    .in('action',['cancelled','declined']).order('created_at',{ascending:false}).limit(150)
   :{data:[],error:null}
  if(audit.error)return fail(503,'Could not load event closure statuses.')
  const closed=new Map()
  for(const entry of audit.data||[])if(!closed.has(entry.preorder_id))closed.set(entry.preorder_id,entry.action)
  const methods=await orderPaymentMethods(admin,rows.map(row=>row.linked_order))
  return ok({orders:rows.map(row=>({...row,closed_action:closed.get(row.id)||null,linked_order:row.linked_order?{...row.linked_order,payment_method:methods.get(row.linked_order.id)||null}:null})),origins:origins.data||[],canHandoff:staff.accessLevel==='full',awaitingPaymentCount:awaiting.count||0})
 }
 const id=String(body.orderId||'')
 if(!UUID.test(id))return fail(422,'Choose an event request.')
 if(customer){
  const bad=await limit(action==='event-track'?'track':'message-ip',ip,action==='event-track'?100:25,3600);if(bad)return bad
  const token=String(body.accessToken||'')
  if(!eventCredentialsAreValid(id,token))return fail(404,'This private request was not found.')
  const {data}=await admin.from(TABLE).select('token_hash').eq('id',id).maybeSingle()
  if(!data||data.token_hash!==await sha256(token))return fail(404,'This private request was not found.')
  if(action==='event-message'){
   const limited=await limit('message-request',id,20,3600);if(limited)return limited
  }
 }
 const {data:order,error}=await admin.from(TABLE).select(customer?PUBLIC:STAFF).eq('id',id).maybeSingle()
 if(error||!order)return fail(404,'Event request not found.')
 let linked=null
 if(order.customer_order_id){
  const result=await admin.from('customer_orders').select('id,order_code,status,payment_status,total,scheduled_at,pickup_location,delivery_fee').eq('id',order.customer_order_id).maybeSingle()
  if(result.error||!result.data)return fail(503,'The linked order is temporarily unavailable.')
  linked=result.data
 }
 if(action==='event-staff-accept'||action==='event-staff-save-review'){
  if(staff.accessLevel!=='full')return fail(403,'Full order-management access is required.')
  const accept=action==='event-staff-accept'
  if(linked)return fail(409,'Already processed. Refresh to see the linked order.')
  let prepared
  try{prepared=prepareReview(order,body,accept)}catch(e){return fail(422,e.message)}
  const {data,error}=await admin.rpc('event_review_order',{p_id:id,p_actor:staff.id,p_review:prepared.review,p_items:prepared.items,p_accept:accept})
  return error||!data?fail(409,'Could not save. Reopen the request and check the date, active branch and ordering status.'):ok({orderId:data})
 }
 if(action==='event-staff-create-order'){
  if(staff.accessLevel!=='full')return fail(403,'Full order-management access is required.')
  if(order.customer_order_id)return ok({orderId:order.customer_order_id})
  if(order.status!=='quoted'||body.expectedQuoteCents!==order.quote_total_cents)return fail(409,'Refresh and review the saved quote first.')
  let items
  try{items=eventOrderLines(order,body.extraItems||[])}catch(e){return fail(422,e.message)}
  const latitude=body.latitude??order.latitude,longitude=body.longitude??order.longitude
  if(order.fulfillment==='delivery'&&(!validDeliveryPoint(latitude,longitude)||typeof latitude!=='number'||typeof longitude!=='number'))return fail(422,'Confirm the delivery map pin.')
  const {data,error}=await admin.rpc('event_create_customer_order',{
   p_preorder_id:id,p_actor_admin_user_id:staff.id,p_expected_quote_cents:body.expectedQuoteCents,
   p_pickup_location:cleanText(body.pickupLocation,120)||null,p_event_time:order.event_time||cleanText(body.time,8)||null,
   p_latitude:latitude??null,p_longitude:longitude??null,p_landmark:cleanText(body.landmark,200),
   p_items:items,
  })
  return error||!data?fail(409,'Order review could not be opened. Confirm pickup branch, date, time, delivery details and that ordering is open. Refresh before retrying.'):ok({orderId:data})
 }
 if(action==='event-staff-cancel'||action==='event-staff-decline'){
  if(staff.accessLevel!=='full')return fail(403,'Full order-management access is required.')
  if(linked)return fail(409,'Use the linked order controls for cancellation and refunds.')
  const {data,error}=await admin.rpc('event_close_request',{
   p_preorder_id:id,p_actor_admin_user_id:staff.id,p_expected_status:body.expectedStatus,
   p_action:action==='event-staff-cancel'?'cancelled':'declined',p_note:cleanText(body.note,500),
  })
  return error||data!==true?fail(409,'Request changed or a reason is missing. Refresh and try again.'):ok()
 }
 if(action==='event-track'||action==='event-staff-get'){
  const messages=linked
   ?await admin.from('customer_order_messages').select(MSG).eq('order_id',linked.id).order('created_at',{ascending:false}).limit(150)
   :await admin.from(CHAT).select(MSG).eq('preorder_id',id).order('created_at',{ascending:false}).limit(150)
  if(messages.error)return fail(503,'Could not load the order chat.')
  const original=linked&&!customer
   ?await admin.from(CHAT).select(MSG).eq('preorder_id',id).order('created_at',{ascending:false}).limit(150)
   :null
  if(original?.error)return fail(503,'Could not load the original event chat.')
  let closedAction=null
  if(!customer&&order.status==='closed'&&!linked){
   const audit=await admin.from('event_preorder_status_events').select('action').eq('preorder_id',id)
    .in('action',['cancelled','declined']).order('created_at',{ascending:false}).limit(1).maybeSingle()
   if(audit.error)return fail(503,'Could not load the event closure status.')
   closedAction=audit.data?.action||null
  }
  return ok({order:{...order,effective_status:linked?.status||order.status,...(customer?{}:{closed_action:closedAction})},linkedOrder:linked,messages:(messages.data||[]).reverse(),...(original?{originalMessages:(original.data||[]).reverse()}:{})})
 }
 if(action==='event-message'||action==='event-staff-message'){
  const message=cleanText(body.message,500)
  if(!message||order.status==='closed'||['cancelled','declined','completed'].includes(linked?.status))return fail(422,'Enter a message on an open request.')
  const row=await admin.rpc('event_send_message',{p_preorder_id:id,p_sender:customer?'customer':'staff',p_actor_admin_user_id:staff?.id||null,p_body:message})
  return row.error||row.data!==true?fail(503,'Message could not be saved.'):ok()
 }
 if(action==='event-staff-review'){
  const stamp=new Date().toISOString()
  const a=await admin.from(TABLE).update({reviewed_at:stamp,reviewed_by:staff.id}).eq('id',id).is('reviewed_at',null)
  return a.error?fail(503,'Could not mark the request reviewed.'):ok()
 }
 if(action==='event-staff-chat-read'){
  const stamp=new Date().toISOString()
  const b=await admin.from(CHAT).update({read_by_staff_at:stamp}).eq('preorder_id',id).eq('sender','customer').is('read_by_staff_at',null).lte('created_at',stamp)
  return b.error?fail(503,'Could not mark the chat read.'):ok()
 }
 if(action==='event-staff-note'){
  const updated=await admin.from(TABLE).update({staff_note:cleanText(body.note,700)}).eq('id',id)
  return updated.error?fail(503,'Could not save staff note.'):ok()
 }
 if(action==='event-staff-route'){
  if(order.status!=='requested'||order.fulfillment!=='delivery')return fail(409,'Delivery can only be set on an open delivery request.')
  const branch=cleanText(body.originLocation,120)
  const origin=await admin.from('customer_pickup_locations').select('latitude,longitude').eq('is_active',true).eq('name',branch).maybeSingle()
  if(origin.error||!origin.data)return fail(422,'Select a verified dispatch branch.')
  let route
  if(body.roadKm!==undefined){
   const km=body.roadKm
   if(typeof km!=='number'||!Number.isFinite(km)||km<0||km>100||Math.abs(km*1000-Math.round(km*1000))>1e-7)
    return fail(422,'Enter a verified road distance up to 100 km (three decimal places).')
   route={km,fee:deliveryFeeForDistance(km)}
  }else{
   if(order.latitude==null||order.longitude==null)return fail(422,'No verified pin. Enter a verified road distance or ask the customer for the venue pin.')
   try{route=await roadRoute(origin.data,{latitude:order.latitude,longitude:order.longitude},apiKey)}
   catch{return fail(503,'Route unavailable. Verify the pin or enter the checked road distance. No free delivery fee was applied.')}
  }
  const saved=await admin.from(TABLE).update({dispatch_location:branch,road_km:route.km,delivery_fee_cents:Math.round(route.fee*100)}).eq('id',id).eq('status','requested').select('id').maybeSingle()
  return saved.error||!saved.data?fail(409,'Delivery quote could not be saved. Refresh and check the request.'):ok({roadKm:route.km,deliveryFeeCents:Math.round(route.fee*100)})
 }
 if(action==='event-staff-quote'){
  if(order.status!=='requested'||order.delivery_fee_cents==null)return fail(409,'Review an open request and confirm delivery before quoting.')
  if(body.deliveryFeeCents!==order.delivery_fee_cents)return fail(409,'The fee changed while you were quoting. Refresh and review the new total.')
  const addOnCents=body.addOnCents, baseCents=body.baseCents,details=cleanText(body.details,700)
  if(body.confirmed!==true||!moneyCents(addOnCents)||!moneyCents(baseCents)||(!details&&(order.add_ons?.length||!order.recipe_snapshot?.length||order.design==='customized')))
   return fail(422,'Confirm the date, capacity, design, base price and any requested add-ons. Add quote details if needed.')
  const quote=eventPrice(baseCents,order.design,addOnCents,order.delivery_fee_cents)
  if(!quote)return fail(422,'Enter a valid positive base price.')
  const stamp=new Date().toISOString()
  const result=await admin.from(TABLE).update({quote_base_cents:quote.base,quote_design_cents:quote.surcharge,quote_addon_cents:quote.addons,
   quote_total_cents:quote.total,quote_details:details,status:'quoted',reviewed_at:order.reviewed_at||stamp,reviewed_by:staff.id,
   quoted_at:stamp,quoted_by:staff.id}).eq('id',id).eq('status','requested').eq('delivery_fee_cents',quote.delivery).select('id').maybeSingle()
  return result.error||!result.data?fail(409,'Quote not saved. Refresh and verify the request and delivery fee.'):ok()
 }
 return fail(400,'Unknown event action.')
}



