import {calendarMarkup,mountFulfillmentCalendar} from './fulfillment-calendar.mjs';
import {LAST_HOLIDAY_CLOSURE_DATE, HOLIDAY_CLOSURE_NOTICE, CHRISTMAS_CLOSURE_MESSAGE, isClosedFulfillmentDate} from '../supabase/functions/public-ordering/fulfillment-closure.mjs';
import {phDate} from './logic.mjs';
import {DELIVERY_MAP_CENTERS,mountDeliveryPinMap} from './delivery-pin-map.mjs'
import {validDeliveryPoint} from '../supabase/functions/public-ordering/delivery-routing.mjs'

const esc = v => String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const php = c => new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(c/100)
const ADDONS = ['Extra donuts','Take-home packs','On-site styling']
const opt=(v,label=v)=>`<option value="${esc(v)}">${esc(label)}</option>`
const storageKey='romas-last-event-request-v1',pendingKey='romas-pending-event-request-v1'
function saved(store,key){try{return JSON.parse(store.getItem(key)||'null')}catch{return null}}
function save(store,key,v){try{store.setItem(key,JSON.stringify(v))}catch{/* The private link is available for copying instead. */}}
const valid=x=>x&&/^[0-9a-f-]{36}$/i.test(x.orderId||'')&&/^[0-9a-f]{64}$/.test(x.accessToken||'')
export function eventLinkCredential(hash) {
 const p=new URLSearchParams(hash.replace(/^#/,''));const x={orderId:p.get('event'),accessToken:p.get('key')}
 return valid(x)?x:null
}
export function mountEventPreorders(root,{config,call,newCredential,loadTurnstile,initialCredential,addressSearchAvailable=false}) {
 let alive=true, widget=null, security='', submitting=false, venueMap=null, venuePin=null, venuePinAddress=null, searchVersion=0, locationVersion=0
 const destroyMap=()=>{venueMap?.destroy();venueMap=null;++searchVersion}
 const occasionLabel=name=>config.occasionLabels?.[name]??name
 const status=()=>root.querySelector('[data-event-status]')
 const show=(text)=>{if(alive&&status())status().textContent=text}
 const warn='Your event is not booked until Roma’s confirms availability and the final quote. No payment is collected on this page.'
 function tracker(credential) {
  if(!alive)return
  destroyMap()
  const uri=new URL(location.href);uri.hash=new URLSearchParams({event:credential.orderId,key:credential.accessToken}).toString()
  root.innerHTML=`<div class="page-head"><h1>Your event request</h1><p>${warn}</p></div>
   <section class="panel"><p><strong>Private request link:</strong> Keep this link private; anyone with it can view the request and chat.</p>
   <label style="display:block">Private link <input data-event-link readonly style="width:100%;margin:6px 0 10px"></label>
   <button class="btn" data-event-copy>Copy link</button> <button class="btn" data-event-refresh>Refresh status and chat</button>
   <p role="status" data-event-status aria-live="polite"></p><div data-event-details></div></section>`
  root.querySelector('[data-event-link]').value=uri.href
  root.querySelector('[data-event-copy]').onclick=async()=>{try{await navigator.clipboard.writeText(uri.href);show('Private link copied.')}catch{root.querySelector('[data-event-link]').select();show('Copy the selected private link.')} }
  const data=root.querySelector('[data-event-details]')
  async function refresh(){
   try{
    const r=await call('event-track',credential)
    if(!alive)return
    const o=r.order
    const labels={requested:'Waiting for Roma’s review',quoted:'Quote ready for review',closed:'Request closed',pending_confirmation:'Waiting for phone confirmation and acceptance',accepted:'Order accepted',preparing:'Preparing',ready:'Ready',out_for_delivery:'Out for delivery',completed:'Completed',cancelled:'Cancelled',declined:'Declined'}
    data.innerHTML=`<h2>${esc(occasionLabel(o.occasion))} · ${esc(o.event_date)}</h2>
     <p>${esc(o.guest_count)} guests · ${esc(o.fulfillment)} · ${o.design==='customized'?'Customized Design':'Regular Design'}</p>
     <p><strong>${esc(labels[o.effective_status||o.status]||o.status)}</strong></p>
     ${r.linkedOrder?`<p>Order: ${esc(r.linkedOrder.order_code)} · Payment: ${esc(r.linkedOrder.payment_status)}</p><p>${r.linkedOrder.pickup_location?`Pickup: ${esc(r.linkedOrder.pickup_location)}`:''} · ${esc(new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(r.linkedOrder.scheduled_at)))}</p>`:''}
     <p>Delivery: ${o.delivery_fee_cents==null?'Quote required':php(o.delivery_fee_cents)}</p>
     ${o.quote_total_cents==null?'':`<p>Base package: ${php(o.quote_base_cents)} · Design: ${php(o.quote_design_cents)} · Add-ons: ${php(o.quote_addon_cents)}</p><p><strong>Reviewed quote: ${php(o.quote_total_cents)}</strong></p><p>${esc(o.quote_details)}</p>`}
     <p><strong>Your special note:</strong> ${esc(o.customer_note||'None')}</p>
     <h3>Private order chat</h3><div aria-live="polite">${r.messages.map(m=>`<p><strong>${m.sender==='staff'?'Roma’s Donuts':'You'}:</strong> ${esc(m.body)}</p>`).join('')||'<p>No messages yet.</p>'}</div>
     ${['closed','completed','cancelled','declined'].includes(o.effective_status||o.status)?'':`<form data-event-message><label>Reply <input name="message" maxlength="500" required></label> <button class="btn btn-primary" type="submit">Send</button></form>`}`
    const chat=data.querySelector('[data-event-message]')
    if(chat)chat.onsubmit=async e=>{
     e.preventDefault();const submit=chat.querySelector('button');if(submit.disabled)return;submit.disabled=true
     try{await call('event-message',{...credential,message:new FormData(chat).get('message')});await refresh()}
     catch(e){show(e.message);submit.disabled=false}
    }
    show('')
   }catch(e){show(e.message)}
  }
  root.querySelector('[data-event-refresh]').onclick=refresh
  void refresh()
 }
 const last=initialCredential||saved(localStorage,storageKey)
 root.innerHTML=`<div class="page-head"><h1>Request an Event Quote</h1><p>${warn}</p></div>
 ${valid(last)?'<p><button class="btn" type="button" data-event-last>Open private event request</button></p>':''}
 <form data-event-form class="panel" autocomplete="on">
  <div class="field-grid">
   <div class="field"><label>Occasion <select name="occasion" required>${config.occasions.map(x=>opt(x,occasionLabel(x))).join('')}</select></label></div>
   <div class="field"><label>Guest count <input name="guests" type="number" min="20" max="120" required inputmode="numeric" value="40"></label></div>
   <div class="field"><label>Package <select name="packageId" required>${config.tiers.map(t=>opt(t.id,`Package ${t.number} (${t.min}–${t.max} guests)`)).join('')}</select></label></div>
   <div class="field"><label>Design <select name="design"><option value="regular">Regular Design</option><option value="customized">Customized Design (+8%)</option></select></label></div>
   <div class="field"><label>Event date *</label>${calendarMarkup({id:'event-date',label:'Event date',min:phDate()})}${phDate()<=LAST_HOLIDAY_CLOSURE_DATE?`<small class="hint">${HOLIDAY_CLOSURE_NOTICE}</small>`: ''}</div>
   <div class="field"><label>Requested time <input name="time" type="time"></label></div>
   <div class="field"><label>Your name <input name="name" maxlength="120" autocomplete="name" required></label></div>
   <div class="field"><label>Mobile number <input name="phone" maxlength="20" autocomplete="tel" type="tel" required></label></div>
   <div class="field"><label>Fulfillment <select name="fulfillment"><option value="pickup">Pickup</option><option value="delivery">Delivery</option></select></label></div>
  </div>
  <div data-event-venue hidden><div class="field"><label>Municipality <select name="municipality">${config.coverage.map(x=>opt(x)).join('')}</select></label></div>
   <div class="field"><label>Venue address and landmark <input name="venue" maxlength="300" placeholder="Venue, street, barangay, or landmark"></label>
   ${addressSearchAvailable?'<button type="button" class="btn btn-ghost" data-event-find>Find address on map</button><div class="address-results" data-event-results></div>':''}</div>
   <p class="hint">Tap the map or drag the pin to mark the delivery entrance. A pin is optional if you provide the full venue address.</p>
   <div class="map" data-event-map aria-label="Venue delivery map"><div class="map-fallback">Map unavailable? You can still enter the venue address above.</div></div>
   <button type="button" class="btn btn-ghost" data-event-locate>Use my current location</button>
   <button type="button" class="btn btn-ghost" data-event-clear hidden>Remove map pin</button>
   <p class="hint" role="status" data-event-pin-status></p>
   <p class="hint">Roma’s will verify the driving distance and delivery fee before confirming.</p></div>
  <fieldset><legend>Optional add-ons (quoted separately)</legend>${ADDONS.map(x=>`<label style="display:inline-block;margin:4px 12px 4px 0"><input type="checkbox" name="addOns" value="${esc(x)}"> ${esc(x)}</label>`).join('')}</fieldset>
  <div class="field"><label>Special note or dedication <textarea name="note" maxlength="700" rows="3" placeholder="Greeting, theme, and venue instructions"></textarea></label></div>
  <section data-event-package aria-label="Package inclusions"></section>
  <p role="status" aria-live="polite" data-event-price></p><div data-event-security></div>
  <p role="status" data-event-status aria-live="polite"></p><button class="btn btn-primary" type="submit">Send event request</button>
 </form>`
 if(valid(last))root.querySelector('[data-event-last]').onclick=()=>tracker(last)
 const form=root.querySelector('[data-event-form]')
 mountFulfillmentCalendar(form.querySelector('[data-calendar]'))
 const fields=form.elements
 const venue=root.querySelector('[data-event-venue]')
 const pinStatus=venue.querySelector('[data-event-pin-status]')
 const clearPin=venue.querySelector('[data-event-clear]')
 const results=venue.querySelector('[data-event-results]')
 const center=()=>DELIVERY_MAP_CENTERS[fields.municipality.value]||DELIVERY_MAP_CENTERS['Dagupan City']
 const setPin=(point,recenter=false)=>{
  if(!alive||venue.hidden||!venue.isConnected)return
  if(!validDeliveryPoint(point.lat,point.lng)){
   venueMap?.setMarker(venuePin)
   pinStatus.textContent='That location is outside the delivery map. Select the venue on the map or enter its address.'
   return
  }
  ++locationVersion
  venuePin={lat:point.lat,lng:point.lng}
  venuePinAddress=fields.venue.value.trim()
  venueMap?.setMarker(venuePin,{recenter})
  clearPin.hidden=false
  pinStatus.textContent='Delivery pin saved. Check that it marks the venue entrance.'
 }
 const removePin=message=>{
  ++locationVersion;venuePin=null;venuePinAddress=null;venueMap?.setMarker(null)
  clearPin.hidden=true;pinStatus.textContent=message
 }
 clearPin.onclick=()=>removePin('Map pin removed.')
 const venueEdited=()=>{
  ++locationVersion;++searchVersion;results?.replaceChildren()
  if(venuePin&&venuePinAddress!==fields.venue.value.trim())
   removePin('Address changed. Place a new pin if you want to mark this venue.')
 }
 fields.venue.addEventListener('input',venueEdited)
 fields.venue.addEventListener('change',venueEdited)
 venue.querySelector('[data-event-locate]').onclick=()=>{
  if(!navigator.geolocation){pinStatus.textContent='Location is unavailable. Tap the map or enter the venue address.';return}
  const request=++locationVersion, town=fields.municipality.value, address=fields.venue.value.trim()
  const current=()=>alive&&venue.isConnected&&!venue.hidden&&request===locationVersion&&town===fields.municipality.value&&address===fields.venue.value.trim()
  navigator.geolocation.getCurrentPosition(({coords})=>{
   if(current())setPin({lat:coords.latitude,lng:coords.longitude},true)
  },()=>{if(current())pinStatus.textContent='Could not get your location. Tap the map or enter the venue address.'},
  {enableHighAccuracy:true,timeout:10000})
 }
 if(results){
  venue.querySelector('[data-event-find]').onclick=async()=>{
   const request=++searchVersion
   const query=fields.venue.value.trim().slice(0,100)
   const current=()=>alive&&!venue.hidden&&venue.isConnected&&request===searchVersion
   results.textContent=query.length<3?'Enter at least 3 characters.':'Searching…'
   if(query.length<3)return
   try{
    const response=await call('address-suggest',{query})
    if(!current())return
    results.textContent=''
    for(const match of response.suggestions||[]){
     if(!validDeliveryPoint(match.latitude,match.longitude)||typeof match.label!=='string'||!match.label.trim())continue
     const button=document.createElement('button')
     button.type='button';button.textContent=match.label
     button.onclick=()=>{
      fields.venue.value=match.label.slice(0,300)
      results.replaceChildren()
      setPin({lat:Number(match.latitude),lng:Number(match.longitude)},true)
     }
     results.append(button)
    }
    if(!results.childElementCount)results.textContent='No nearby match. Tap the map or use the address you entered.'
   }catch{if(current())results.textContent='Address search is unavailable. Tap the map or use the address you entered.'}
  }
 }
 const update=(e)=>{
  let n=Number(fields.guests.value)
  const tiers=config.occasionTiers?.[fields.occasion.value]??config.tiers
  if(!e||e.target===fields.occasion){
   const selected=fields.packageId.value
   fields.guests.min=tiers[0].min
   fields.packageId.innerHTML=tiers.map(t=>opt(t.id,`Package ${t.number} (${t.min}–${t.max} guests)`)).join('')
   fields.packageId.value=selected
  }
  const tier=tiers.find(t=>n>=t.min&&n<=t.max)
  if(e?.target===fields.guests&&tier)fields.packageId.value=tier.id
  if(e?.target===fields.packageId||e?.target===fields.occasion){
   const selectedTier=tiers.find(t=>t.id===fields.packageId.value)
   if(selectedTier&&(n<selectedTier.min||n>selectedTier.max)){n=selectedTier.min;fields.guests.value=String(n)}
  }
  const requested=config.packages?.find(p=>p.occasion===fields.occasion.value&&p.packageId===fields.packageId.value)??config.previewRecipe
  const price=root.querySelector('[data-event-price]')
  const inclusions=root.querySelector('[data-event-package]')
  inclusions.innerHTML=''
  const delivery=fields.fulfillment.value==='delivery'
  venue.hidden=!delivery;fields.venue.required=delivery
  if(delivery){
   if(!venueMap)venueMap=mountDeliveryPinMap(venue.querySelector('[data-event-map]'),{
    center:center(),pin:venuePin,onPin:setPin,
   })
   else if(e?.target===fields.fulfillment)venueMap.resize()
   if(e?.target===fields.municipality){
    clearPin.click();venueMap?.setCenter(center());++searchVersion;results?.replaceChildren()
   }
  }else{++searchVersion;++locationVersion;results?.replaceChildren()}
  if(!tiers.some(t=>t.id===fields.packageId.value&&n>=t.min&&n<=t.max)){price.textContent='Choose a package for the guest count.';return}
  if(requested?.occasion===fields.occasion.value&&requested.packageId===fields.packageId.value){
   const base=requested.items.reduce((s,r)=>s+r.qty*r.unitCents,0)
   const total=base+(fields.design.value==='customized'?Math.round(base*8/100):0)
   inclusions.innerHTML=`<h2>Package inclusions</h2><ul>${requested.items.map(item=>`<li>${esc(item.qty)} × ${esc(item.name)}</li>`).join('')}</ul><p><strong>${esc(requested.items.reduce((sum,item)=>sum+item.qty,0))} pieces in total</strong></p>`
   price.textContent='Package estimate: '+php(total)+(delivery?' · Delivery quote required.':'.')+' Add-ons are separate. Final price and availability are confirmed by Roma’s.'
  }else price.textContent='Recipe and price require a quote from Roma’s.'
 }
 form.onchange=update;update()
 const securityTarget=root.querySelector('[data-event-security]')
 void loadTurnstile().then(t=>{
  if(!alive||!securityTarget.isConnected)return
  widget=t.render(securityTarget,{sitekey:config.siteKey,action:'customer_order',appearance:'interaction-only',
   callback:token=>{security=token},'expired-callback':()=>{security=''},'error-callback':()=>{security=''}})
 }).catch(()=>show('Security check unavailable. Refresh before sending.'))
 form.onsubmit=async e=>{
  e.preventDefault();if(submitting)return
  if(isClosedFulfillmentDate(form.elements.namedItem('date')?.value)){show(CHRISTMAS_CLOSURE_MESSAGE);return;}
  if(!form.elements.namedItem('date')?.value){show('Choose an event date.');form.querySelector('[data-calendar] summary')?.focus();return}
  if(!security){show('Complete the security check.');return}
  const data=new FormData(form), str=k=>String(data.get(k)||'').trim(), delivery=str('fulfillment')==='delivery'
  // Guard against autofill or other edits that do not fire an input event.
  if(delivery&&venuePin&&venuePinAddress!==str('venue'))
   removePin('Address changed. Place a new pin if you want to mark this venue.')
  const cred=saved(sessionStorage,pendingKey)||newCredential()
  save(sessionStorage,pendingKey,cred)
  const button=form.querySelector('button[type=submit]');submitting=true;button.disabled=true
  try{
   const result=await call('event-submit',{...cred,turnstileToken:security,occasion:str('occasion'),packageId:str('packageId'),guests:Number(str('guests')),
    design:str('design'),date:str('date'),time:str('time'),name:str('name'),phone:str('phone'),fulfillment:str('fulfillment'),venue:delivery?str('venue'):'',
    municipality:delivery?str('municipality'):'',...(delivery&&venuePin?{latitude:venuePin.lat,longitude:venuePin.lng}:{}),addOns:data.getAll('addOns'),note:str('note')})
   const record={orderId:result.orderId,accessToken:cred.accessToken}
   save(localStorage,storageKey,record)
   try{sessionStorage.removeItem(pendingKey)}catch{}
   tracker(record)
  }catch(e){show(e.message);security='';if(widget!=null)window.turnstile?.reset(widget)}
  finally{submitting=false;button.disabled=false}
 }
 if(initialCredential)tracker(initialCredential)
 return ()=>{alive=false;destroyMap();if(widget!=null)try{window.turnstile?.remove(widget)}catch{}}
}


