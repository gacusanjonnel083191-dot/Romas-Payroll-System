import CompletedPaymentFilters from './customerOrders/CompletedPaymentFilters.mjs'
import {confirmOrderHandoff} from './customerOrders/handoff.mjs'
import { useCallback, useEffect, useRef, useState } from 'react'
import {EVENT_OCCASIONS, eventOccasionLabel, eventTiersForOccasion, eventMenuReference, eventPrice, eventTierMatches, lookupEventRecipe} from '../supabase/functions/public-ordering/event-preorder-policy.mjs'
import catalog from '../supabase/functions/public-ordering/event-package-catalog.json'
import { callStaffOrdering } from './customerOrders/staffApi.mjs'
import './evPreorders.css'
import {chatText} from './customerOrders/chatAlerts.mjs'
import StaffOrderQueue from './customerOrders/StaffOrderQueue.jsx'
import EventOrderActions from './EventOrderActions.jsx'
import {EVENT_QUEUE_VIEWS,eventQueueStatus,orderQueueView,ordersForView,completedOrderMatches,orderPaymentMethod,paidMethodGroup,handoffAction} from './customerOrders/orderQueueViews.mjs'

const closedStatuses = new Set(['closed'])
const php = value => value == null ? 'Quote required' : new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(value/100)
function cents(value) {
 const text = String(value).trim()
 const n = Math.round(Number(text)*100)
 return /^\d+(?:\.\d{1,2})?$/.test(text) && Number.isSafeInteger(n) && n>=0 && n<=100000000 ? n : null
}
const dateTime = value => value ? new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(value)) : ''
const tierLabel = (id, occasion) => { const t=eventTiersForOccasion(occasion).find(x=>x.id===id); return t?`Package ${t.number} · ${t.min}–${t.max} guests`:id }
const labels = {requested:'Awaiting review / quote',quoted:'Quote ready',closed:'Closed',pending_confirmation:'Needs confirmation',accepted:'Accepted',preparing:'Preparing',ready:'Ready',out_for_delivery:'Out for delivery',completed:'Completed',cancelled:'Cancelled',declined:'Declined',voided:'Voided'}

function QuoteTotals({price, base, design, extras, delivery, final=false}) {
 return <dl className="evpo-totals">
  <dt>Base package</dt><dd>{php(price?.base??base)}</dd>
  <dt>Design surcharge ({design==='customized'?'8%':'0%'})</dt><dd>{php(price?.surcharge??null)}</dd>
  <dt>Add-ons</dt><dd>{php(price?.addons??extras)}</dd>
  <dt>Delivery</dt><dd>{php(price?.delivery??delivery)}</dd>
  <dt className="evpo-sum">{final?'Reviewed quote':'Draft total'}</dt><dd className="evpo-sum">{php(price?.total??null)}</dd>
 </dl>
}
function RecipeLines({items}) {
 if(!items?.length)return <p className="evpo-muted">Recipe not set. Agree on the assortment before issuing a quote.</p>
 return <ul className="evpo-recipe">{items.map(({name,qty,unitCents})=>
  <li key={name}><span>{name}</span><strong>{qty}</strong>{unitCents!=null&&<small>{php(unitCents)} menu reference</small>}</li>)}</ul>
}
function Planner() {
 const [occasion,setOccasion]=useState(EVENT_OCCASIONS[0]),[tier,setTier]=useState('P1')
 const [headcount,setHeadcount]=useState('40'),[design,setDesign]=useState('regular')
 const [amount,setAmount]=useState(''),[extras,setExtras]=useState('0'),[shipping,setShipping]=useState('0')
 const [changes,setChanges]=useState({}),[edit,setEdit]=useState(false),[theme,setTheme]=useState('')
 const themeOptions = catalog.themes.filter(t=>t.occasion===occasion)
 const original = catalog.occasions.find(x=>x.name===occasion)?.packages.find(x=>x.id===tier)?.items||[]
 const approved = lookupEventRecipe(occasion,tier).length>0
 const variants = catalog.variants
 const lines=Object.values(Object.fromEntries([...variants.map(v=>({...v,qty:0})),...original].filter(v=>v?.name&&Number.isInteger(v.unitCents)).map(v=>[v.name,v])))
 const planned = lines.map(v=>({...v,qty:changes[v.name]===undefined?v.qty:Number(changes[v.name])})).filter(v=>v.qty>0)
 const validMix=Object.values(changes).every(x=>Number.isInteger(Number(x))&&Number(x)>=0&&Number(x)<=500)
 const reference=validMix?eventMenuReference(planned):null,base=amount.trim()===''?reference:cents(amount)
 const quote=eventPrice(base,design,cents(extras),cents(shipping))
 const tiers=eventTiersForOccasion(occasion)
 const nextTier=tiers.find(t=>eventTierMatches(t.id,Number(headcount),occasion))
 const reset=()=>{setChanges({});setAmount('');setEdit(false)}
 return <div className="evpo-layout">
  <div className="evpo-card">
   <h3>Package planner</h3><p className="evpo-muted">These quantities change only your estimate. Nothing is saved, sent, or booked here.</p>
   <div className="evpo-fields">
    <label>Occasion<select value={occasion} onChange={e=>{setOccasion(e.target.value);setTheme('');reset()}}>{EVENT_OCCASIONS.map(v=><option key={v} value={v}>{eventOccasionLabel(v)}</option>)}</select></label>
    <label>Fixed package<select value={tier} onChange={e=>{setTier(e.target.value);reset()}}>{tiers.map(t=><option key={t.id} value={t.id}>{tierLabel(t.id,occasion)}</option>)}</select></label>
    <label>Guest count<input type="number" min={tiers[0].min} max={tiers.at(-1).max} value={headcount} onChange={e=>setHeadcount(e.target.value)}/></label>
    <label>Design<select value={design} onChange={e=>setDesign(e.target.value)}><option value="regular">Regular Design</option><option value="customized">Customized Design (+8%)</option></select></label>
   {themeOptions.length>1&&<label>Visual theme<select value={theme||themeOptions[0].id} onChange={e=>setTheme(e.target.value)}>{themeOptions.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}</select></label>}
   </div>
   <p className={nextTier?.id===tier?'evpo-muted':'evpo-warn'}>{nextTier?.id===tier?'Guest count fits this package. The mix stays fixed.':nextTier?`${tierLabel(nextTier.id,occasion)} fits this headcount. The mix stays fixed until you switch packages.`:'No fixed package fits this guest count for the selected occasion. Quote separately.'}</p>
   <p className="evpo-tag">{approved?'Approved package':original.length?'Recommended mix · not approved':'No default recipe yet'}</p>
   <p className="evpo-muted">{planned.reduce((sum,item)=>sum+item.qty,0)} treats in this mix</p>
   <RecipeLines items={planned}/>
   <button type="button" className="evpo-secondary" onClick={()=>setEdit(x=>!x)}>{edit?'Hide local quantity edits':'Try quantity changes for this estimate'}</button>
   {edit&&<div className="evpo-fields evpo-edit">
    {lines.map(({name,qty})=><label key={name}>{name}<input type="number" min="0" max="500" step="1" value={changes[name]??qty} onChange={e=>setChanges({...changes,[name]:e.target.value})}/></label>)}
    {!validMix&&<p className="evpo-warn">Use a whole quantity from 0 to 500 for each item.</p>}
   </div>}
  </div>
  <div className="evpo-card">
   <h3>Draft quote</h3>
   <div className="evpo-fields">
    <label>Base package (₱)<input type="number" min="0" step=".01" value={amount} placeholder={reference==null?'Enter a base price':(reference/100).toFixed(2)} onChange={e=>setAmount(e.target.value)}/></label>
    <label>Add-ons (₱)<input type="number" min="0" step=".01" value={extras} onChange={e=>setExtras(e.target.value)}/></label>
    <label>Delivery (₱)<input type="number" min="0" step=".01" value={shipping} onChange={e=>setShipping(e.target.value)}/></label>
   </div>
   <QuoteTotals price={quote} base={base} design={design} extras={cents(extras)} delivery={cents(shipping)}/>
   <p className="evpo-muted">The approved price loads with the standard quantities. Local edits affect this estimate only. The 8% surcharge applies to the base package only.</p>
   {design==='customized'&&<p className="evpo-muted">Agree on colors, theme, and labels. Quote complex work separately before accepting the event.</p>}
  </div>
 </div>
}

export default function EventPreOrders({client,serviceUrl,publishableKey, enabled, onAlertsChange, onForecastChanged, onPaymentRecorded, chatFocus, chatAlerts=[]}) {
 const [view,setView]=useState(enabled?'inbox':'planner')
 const [queueView,setQueueView]=useState('pending')
 const [completedPayment,setCompletedPayment]=useState('all')
 const [completedMethod,setCompletedMethod]=useState('all')
 const [canHandoff,setCanHandoff]=useState(false)
 const [paymentRequest,setPaymentRequest]=useState(null)
 const [awaitingCount,setAwaitingCount]=useState(null)
 const [orders,setOrders]=useState([]),[origins,setOrigins]=useState([]),[detail,setDetail]=useState(null)
 const [selectedId,setSelectedId]=useState(null),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false)
 const [error,setError]=useState(''),[notice,setNotice]=useState('')
 const [staffNote,setStaffNote]=useState(''),[chat,setChat]=useState('')
 const legacyChatRef=useRef(null)
 const selected=useRef(null),loadGeneration=useRef(0),listGeneration=useRef(0),actionBusy=useRef(false)
 const call=useCallback((action,data={})=>callStaffOrdering(client,serviceUrl,publishableKey,action,data),[client,serviceUrl,publishableKey])
 const list=useCallback(async()=>{
  const token=++listGeneration.current
  const r=await call('event-staff-list')
  if(token===listGeneration.current){setOrders(r.orders||[]);setOrigins(r.origins||[]);setCanHandoff(r.canHandoff===true);setAwaitingCount(r.awaitingPaymentCount??null)}
 },[call])
 const load=useCallback(async id=>{
  const token=++loadGeneration.current
  const r=await call('event-staff-get',{orderId:id})
  if(token===loadGeneration.current&&selected.current===id){setDetail(r);return r}
 },[call])
 useEffect(()=>{
  if(!enabled||view!=='inbox')return undefined
  let active=true,inFlight=false
  const refresh=async()=>{
   if(inFlight||document.hidden)return
   inFlight=true
   try{await list()}catch(e){if(active)setError(e.message)}
   finally{inFlight=false}
  }
  void refresh()
  const timer=window.setInterval(()=>void refresh(),60_000)
  const onVisibility=()=>{if(!document.hidden)void refresh()}
  document.addEventListener('visibilitychange',onVisibility)
  return ()=>{active=false;++listGeneration.current;window.clearInterval(timer);document.removeEventListener('visibilitychange',onVisibility)}
 },[enabled,view,list])

 const choose=useCallback(async (id,fromAlert=false,forPayment=false) => {
  setPaymentRequest(forPayment?id:null)
  selected.current=id;setSelectedId(id);setDetail(null);setLoading(true);setError('');setNotice('')
  setStaffNote('');setChat('')
  const token=++loadGeneration.current
  try{
   const r=await call('event-staff-get',{orderId:id})
   if(token!==loadGeneration.current||selected.current!==id)return
   setDetail(r);setStaffNote(r.order.staff_note||'')
   if(fromAlert){
    const next=orderQueueView({...r.order,linked_order:r.linkedOrder},{event:true})
    if(next)setQueueView(next)
   }
  }catch(e){if(selected.current===id&&token===loadGeneration.current)setError(e.message)}
  finally{if(selected.current===id&&token===loadGeneration.current)setLoading(false)}
 },[call])
 useEffect(()=>{
  if(!enabled||!chatFocus?.eventId)return
  setView('inbox')
  void choose(chatFocus.eventId,true)
 },[enabled,chatFocus,choose])
 useEffect(()=>{
  if(chatFocus?.eventId===detail?.order?.id && !chatFocus?.orderId && legacyChatRef.current)
   legacyChatRef.current.scrollIntoView?.({block:'start'})
 },[loading,detail?.order?.id,chatFocus])
 async function run(action,payload,done,onSuccess) {
  const id=selected.current
  if(actionBusy.current||!id)return
  setError('');setNotice('');actionBusy.current=true;setBusy(true)
  try {
   const result=await call(action,{orderId:id,...payload})
   if(selected.current===id){
    onSuccess?.(result);setNotice(done);const latest=await load(id)
    if(action==='event-staff-cancel')setQueueView('cancelled')
    else if(action==='event-staff-decline')setQueueView('voided')
    else if(action==='event-staff-accept'&&latest){
     const next=orderQueueView({...latest.order,linked_order:latest.linkedOrder},{event:true})
     if(next)setQueueView(next)
    }
   }
   await list()
   void onAlertsChange?.()
  } catch(e){setError(e.message)}
  finally{actionBusy.current=false;setBusy(false)}
 }
 const order=detail?.order
 const bucketOrder=order?{...order,linked_order:detail.linkedOrder}:null
 const queueOrders=ordersForView(orders,queueView,{event:true})
 const visibleOrders=queueView==='completed' ? queueOrders.filter(o=>completedOrderMatches(o.linked_order,completedPayment,completedMethod)) : queueOrders
 const activeOrder=bucketOrder && orderQueueView(bucketOrder,{event:true})===queueView ? order : null
 function chooseView(next){
  setPaymentRequest(null);selected.current=null;++loadGeneration.current;setSelectedId(null);setDetail(null)
  setLoading(false);setNotice('');setCompletedPayment('all');setCompletedMethod('all');setQueueView(next)
 }
 async function completeHandoff(event) {
  const linked=event.linked_order
  const label=handoffAction(linked)
  if (!canHandoff || actionBusy.current || !label) return
  if (!window.confirm(`${label}? Confirm the customer already received this event order. Payment status will not change.`)) return
  actionBusy.current=true;setBusy(true);setError('');setNotice('')
  try {
   const verified=await confirmOrderHandoff(call,linked)
   chooseView(orderQueueView(verified))
   const payment=['paid','refunded'].includes(verified.payment_status)?verified.payment_status:'all'
   setCompletedPayment(payment)
   setCompletedMethod(payment==='paid'?paidMethodGroup(verified):'all')
   setOrders(rows=>rows.map(row=>row.id===event.id?{...row,linked_order:{...row.linked_order,status:verified.status,
    payment_status:verified.payment_status,payment_method:orderPaymentMethod(verified)}}:row))
   setNotice(verified.payment_status==='unpaid'?'Handoff recorded. Verify and record payment in Awaiting Payment.':'Handoff recorded. The existing payment was not changed.')
   onForecastChanged?.()
   void onAlertsChange?.()
   await list()
  } catch(e){setError(e.message)}
  finally{actionBusy.current=false;setBusy(false)}
 }
 function verifiedLinkedPayment(verified){
  if(verified.status!=='completed'){void refresh();return}
  chooseView('completed');setCompletedPayment('paid');setCompletedMethod(paidMethodGroup(verified))
  setOrders(rows=>rows.map(row=>row.customer_order_id===verified.id?{...row,linked_order:{...row.linked_order,payment_status:'paid',payment_method:orderPaymentMethod(verified)}}:row))
  setNotice('Payment recorded and receipt verified.')
  void list().catch(e=>setError(e.message))
 }
 function linkedChange(){
  onForecastChanged?.()
  const id=selected.current
  void (async()=>{
   try{
    if(id){const latest=await load(id);const next=latest&&orderQueueView({...latest.order,linked_order:latest.linkedOrder},{event:true});if(next)setQueueView(next)}
    await list()
   }catch(e){setError(e.message)}
  })()
 }
 const refresh=async()=>{setError('');try{await list();if(selected.current)await load(selected.current);void onAlertsChange?.()}catch(e){setError(e.message)}}
 const noPin=order?.latitude==null||order?.longitude==null
 return <section className="evpo" aria-label="Events Pre-Orders">
  <header className="evpo-head"><h2>Events Pre-Orders</h2><p>Review the package, verify fulfillment and confirm the total with the customer by phone.</p></header>
  <nav className="evpo-views" aria-label="Event pre-order views">
   {enabled&&<button type="button" aria-pressed={view==='inbox'} onClick={()=>setView('inbox')}>Request inbox</button>}
   <button type="button" aria-pressed={view==='planner'} onClick={()=>setView('planner')}>Package planner</button>
  </nav>
  {!enabled&&<p className="evpo-warn" role="status">Customer intake is disabled. The package planner is available for internal review only.</p>}
  {view==='planner'?<Planner/>:<>
   {error&&<p className="evpo-error" role="alert">{error}</p>}{notice&&<p className="evpo-notice" role="status">{notice}</p>}
   <div className="evpo-layout">
    <aside className="evpo-card evpo-inbox">
     <div className="evpo-between"><h3>Event order queue</h3><button type="button" className="evpo-secondary" onClick={()=>void refresh()} disabled={busy}>Refresh</button></div>
     <nav className="evpo-queue-tabs" aria-label="Event order status views">
      {EVENT_QUEUE_VIEWS.filter(tab=>tab.id!=='closed'||queueView==='closed'||ordersForView(orders,'closed',{event:true}).length>0).map(tab=>
       <button key={tab.id} type="button" aria-pressed={queueView===tab.id} disabled={busy}
        onClick={()=>chooseView(tab.id)}>{tab.label} ({(tab.id==='awaitingPayment'?awaitingCount:null)??ordersForView(orders,tab.id,{event:true}).length}){ordersForView(orders,tab.id,{event:true}).some(o=>chatAlerts.some(a=>a.eventId===o.id))?' · !':''}</button>)}
     </nav>
     {queueView==='completed' && <CompletedPaymentFilters payment={completedPayment} method={completedMethod}
      setPayment={value=>{chooseView('completed');setCompletedPayment(value)}} setMethod={setCompletedMethod} busy={busy} />}
     {queueView==='awaitingPayment' && <p className="evpo-muted">Already handed over. Verify payment before recording it.{awaitingCount>queueOrders.length?` Showing ${queueOrders.length} of ${awaitingCount}.`:''}</p>}
     {queueView!=='awaitingPayment'&&orders.length>=75&&<p className="evpo-muted">Recent event requests.</p>}
     {visibleOrders.length?visibleOrders.map(o=>{
      const handoff=queueView==='processing'&&canHandoff?handoffAction(o.linked_order):''
      const paidMethod=o.linked_order?.payment_status==='paid'?orderPaymentMethod(o.linked_order):''
      return <div key={o.id} className="evpo-queue-entry"><button type="button" className="evpo-request" aria-pressed={o.id===selectedId} onClick={()=>void choose(o.id)} disabled={busy}>
       <strong>{o.customer_name}</strong><span>{eventOccasionLabel(o.occasion)} · {o.event_date}</span><small>{o.guest_count} guests · {queueView==='awaitingPayment'?(o.linked_order?.fulfillment_type==='delivery'?'Delivered · Unpaid':'Picked up · Unpaid'):(labels[eventQueueStatus(o)]||eventQueueStatus(o))}{paidMethod?` · Paid: ${paidMethod}`:''}</small>
       {chatAlerts.filter(a=>a.eventId===o.id).map(a=><span key={a.orderId||a.eventId} className="evpo-tag">{chatText(a.unreadCount)}</span>)}
       {!o.reviewed_at&&o.status==='requested'&&<span className="evpo-tag">New request</span>}
      </button>{handoff&&<button type="button" className="evpo-handoff-button" disabled={busy} onClick={()=>void completeHandoff(o)}>{handoff}</button>}{queueView==='awaitingPayment'&&canHandoff&&<button type="button" className="evpo-handoff-button" disabled={busy} onClick={()=>void choose(o.id,false,true)}>Record Payment</button>}</div>
     }):<p className="evpo-muted">No event orders in this view.</p>}
    </aside>
    <div className="evpo-detail">
     {loading?<p role="status" className="evpo-card">Loading request…</p>:!activeOrder?<p className="evpo-card">Select an order in this view to see its details and chat.</p>:<>
      <section className="evpo-card"><div className="evpo-between"><h3>{order.customer_name} · {eventOccasionLabel(order.occasion)}</h3><button type="button" className="evpo-secondary" disabled={busy} onClick={()=>void run('event-staff-review',{},'Request marked as reviewed.')}>Mark reviewed</button></div>
       <p>{order.customer_phone} · {order.event_date}{order.event_time?` at ${String(order.event_time).slice(0,5)}`:''} PHT · {order.guest_count} guests</p>
       <p>{tierLabel(order.package_id,order.occasion)} · {order.design==='customized'?'Customized Design':'Regular Design'} · {labels[eventQueueStatus(bucketOrder)]||eventQueueStatus(bucketOrder)}</p>
       <p><strong>Fulfillment:</strong> {order.fulfillment==='delivery'?`Delivery · ${order.venue}, ${order.municipality}`:'Pickup'}</p>
       {order.fulfillment==='delivery'&&!noPin&&<p><a href={`https://www.openstreetmap.org/?mlat=${Number(order.latitude)}&mlon=${Number(order.longitude)}#map=16/${Number(order.latitude)}/${Number(order.longitude)}`} target="_blank" rel="noreferrer">Check customer’s venue pin</a></p>}
       <p><strong>Customer note:</strong> {order.customer_note||'None'}</p>
       <p><strong>Requested add-ons:</strong> {order.add_ons?.length?order.add_ons.join(', '):'None'}</p>
       <details><summary>Package contents · {php(order.reference_cents)}</summary><RecipeLines items={order.recipe_snapshot}/></details>
      </section>
      {!order.customer_order_id&&!closedStatuses.has(order.status)&&<EventOrderActions key={order.id+'-'+order.quoted_at} order={order} origins={origins} busy={busy} run={run} onAccepted={onForecastChanged} error={error}/>}
      {order.customer_order_id&&<p className="evpo-notice">Linked order · {php(order.quote_total_cents)} · {order.quote_details}</p>}
      <section className="evpo-card"><h3>Staff-only note</h3><p className="evpo-muted">Internal note, not shown to the customer.</p>
       <form onSubmit={e=>{e.preventDefault();void run('event-staff-note',{note:staffNote},'Staff note saved.')}}><label>Internal note<textarea rows="3" maxLength={700} value={staffNote} onChange={e=>setStaffNote(e.target.value)}/></label><button type="submit" disabled={busy}>Save staff note</button></form>
      </section>
      {order.customer_order_id&&<div className="customer-order-module"><StaffOrderQueue key={order.customer_order_id} client={client} serviceUrl={serviceUrl} publishableKey={publishableKey} embedded orderKind="event" chatFocus={chatFocus?.orderId===order.customer_order_id?chatFocus:null} chatAlerts={chatAlerts} onChatAlertsChange={onAlertsChange} focusOrderId={order.customer_order_id} focusPayment={paymentRequest===order.id} onOrdersChange={onAlertsChange} onForecastChanged={linkedChange} onPaymentRecorded={onPaymentRecorded} onVerifiedPayment={verifiedLinkedPayment}/></div>}
      {(!order.customer_order_id||chatAlerts.some(a=>a.eventId===order.id&&!a.orderId))&&<section ref={legacyChatRef} className="evpo-card"><div className="evpo-between"><h3>{order.customer_order_id?'Original event request chat':'Private order chat'}</h3><button type="button" className="evpo-secondary" disabled={busy} onClick={()=>void run('event-staff-chat-read',{},'Chat marked as read.')}>Mark chat read</button></div>
       <div className="evpo-messages" aria-live="polite">{(detail.originalMessages??detail.messages)?.length?(detail.originalMessages??detail.messages).map(m=><p key={m.id}><strong>{m.sender==='staff'?'Roma’s Donuts':'Customer'}</strong> <small>{dateTime(m.created_at)}</small><br/>{m.body}</p>):<p>No messages yet.</p>}</div>
       {!order.customer_order_id&&!closedStatuses.has(order.status)&&<form onSubmit={e=>{e.preventDefault();if(chat.trim())void run('event-staff-message',{message:chat.trim()},'Reply sent.',()=>setChat(''))}}>
        <label>Reply to customer<textarea rows="2" maxLength={500} required value={chat} onChange={e=>setChat(e.target.value)}/></label><button type="submit" disabled={busy||!chat.trim()}>Send reply</button></form>}
      </section>}
     </>}
    </div>
   </div>
  </>}
 </section>
}


