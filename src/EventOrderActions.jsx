import {useState} from 'react'
import {calculate,physical,prepareReview} from '../supabase/functions/public-ordering/event-review.mjs'
import {EVENT_VARIANTS} from '../supabase/functions/public-ordering/event-preorder-policy.mjs'
import {deliveryFeeForDistance} from '../supabase/functions/public-ordering/delivery-routing.mjs'

const php=n=>n==null?'Pending':new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(n/100)
const amount=n=>n==null?'':String(n/100)
const cents=s=>/^\d+(\.\d{1,2})?$/.test(s)?Math.round(Number(s)*100):NaN
export default function EventOrderActions({order:o,origins,busy,run,onAccepted,error}){
 const saved=o.review_data,delivery=o.fulfillment==='delivery'
 const [d,set]=useState(()=>({
  branch:saved?.branch||o.dispatch_location||(origins.length===1?origins[0].name:''),
  time:o.event_time?.slice(0,5)||'',venue:o.venue||'',landmark:saved?.landmark||'',
  km:String(o.road_km??''),fee:delivery?amount(o.delivery_fee_cents):'',
  base:amount(o.quote_base_cents??o.reference_cents),addons:o.quote_addon_cents?amount(o.quote_addon_cents):'',
  extras:saved?.extraItems||[],noExtras:saved?.noExtras??false,called:false,addressVerified:false,
  details:saved?.details||'',edit:false,reason:'',cancel:false
 }))
 const change=patch=>set(prev=>({...prev,called:false,...(['fee','km','branch','venue'].some(k=>k in patch)?{details:''}:{}),...patch}))
 const route=patch=>change({addressVerified:false,km:'',fee:'',...patch})
 const km=d.km===''?null:Number(d.km)
 const payload={status:o.status,version:o.quoted_at??null,previousKm:o.road_km,previousFee:o.delivery_fee_cents,previousBranch:o.dispatch_location,
  branch:d.branch,time:d.time,venue:d.venue,landmark:d.landmark,km,fee:d.fee===''?null:cents(d.fee),base:cents(d.base),
  addons:d.addons===''?null:cents(d.addons),extraItems:d.extras,noExtras:d.noExtras,called:d.called,addressVerified:d.addressVerified,details:d.details}
 let calc={},issue=''
 try{calc=calculate(o,payload)}catch(e){issue=e.message}
 const {price,summary,manual,extra}=calc
 payload.total=price?.total
 const unchanged=o.status==='quoted'&&price&&o.quote_base_cents===price.base&&o.quote_addon_cents===price.addons&&o.delivery_fee_cents===price.delivery
 payload.details=d.details.trim()||(unchanged&&o.quote_details&&!d.extras.length&&!d.noExtras?o.quote_details:summary)
 const missing=physical(o)&&!d.extras.length&&!d.noExtras
 const badKm=delivery&&(km==null||km<0||km>100||!/^\d+(\.\d{1,3})?$/.test(d.km))
 const invalidAddress=delivery&&(d.venue.trim().length<3||d.landmark.trim().length<3||!d.addressVerified)
 const mismatch=price&&price.addons!==extra
 let saveFirst=false
 if(!issue&&price&&d.branch&&d.time&&!missing&&!badKm&&!invalidAddress){
  try{prepareReview(o,{...payload,called:true},true)}catch(e){
   if(manual&&e.message.startsWith('Save the customized'))saveFirst=true
   else issue=e.message
  }
 }
 const blocked=busy||!price||!d.branch||!d.time||missing||badKm||invalidAddress||!!issue||(delivery&&price.delivery<8000)
 function submit(accept){
  if(blocked||(accept&&(!d.called||saveFirst)))return
  void run(accept?'event-staff-accept':'event-staff-save-review',payload,accept?'Order accepted.':'Customer quote saved.',()=>{if(accept)onAccepted?.()})
 }
 const warn=msg=><p className="evpo-warn">{msg}</p>
 return <section className="evpo-card" style={{textAlign:'left'}}>
  <div className="evpo-between"><h3>Review event order</h3><button type="button" className="evpo-secondary" disabled={busy} onClick={()=>change({edit:!d.edit})}>{d.edit?'Done editing':'Edit order'}</button></div>
  <div className="evpo-fields">
   <label>{delivery?'Dispatch branch':'Pickup branch'}<select value={d.branch} onChange={e=>route({branch:e.target.value})}><option value="">Choose branch</option>{origins.map(b=><option key={b.name}>{b.name}</option>)}</select>{!d.branch&&<small>Choose a branch.</small>}</label>
   <label>Event time (PHT)<input type="time" value={d.time} onChange={e=>change({time:e.target.value})}/>{!d.time&&<small>Confirm the time.</small>}</label>
  </div>
  {delivery&&<>
   <label>Delivery address · {o.municipality}<input value={d.venue} maxLength={300} onChange={e=>route({venue:e.target.value})}/></label>
   <label>Landmark or delivery instructions<input value={d.landmark} maxLength={200} onChange={e=>change({landmark:e.target.value,addressVerified:false})}/></label>
   {o.latitude!=null&&o.longitude!=null&&o.status==='requested'&&d.venue===o.venue&&<button type="button" disabled={!d.branch||busy} onClick={()=>run('event-staff-route',{originLocation:d.branch},'Driving distance calculated.',r=>route({km:String(r.roadKm),fee:amount(r.deliveryFeeCents)}))}>Calculate from customer pin</button>}
   <div className="evpo-fields">
    <label>Verified road km<input type="number" min="0" max="100" step=".001" value={d.km} onChange={e=>route({km:e.target.value})}/></label>
    <label>Delivery fee (₱)<input type="number" min="80" step=".01" value={d.fee} placeholder={km==null?'Enter km':String(deliveryFeeForDistance(km))} onChange={e=>change({fee:e.target.value})}/></label>
   </div>
   {badKm&&warn('Enter the verified distance, 0–100 km, up to 3 decimals. No GPS pin required.')}
   {(!price||price.delivery<8000)&&<small>Minimum delivery fee ₱80. Clear the fee to use distance pricing.</small>}
   <label className="evpo-confirm"><input type="checkbox" checked={d.addressVerified} onChange={e=>change({addressVerified:e.target.checked})}/> I verified the address, landmark and road distance.</label>
   {invalidAddress&&warn('Confirm the address and landmark (at least 3 characters each), then tick the verification box.')}
  </>}
  <h3>Extra donuts and packs</h3>
  {d.extras.map((x,i)=><div className="evpo-fields" key={x.name}>
   <label>{x.name} ({EVENT_VARIANTS.find(v=>v.name===x.name)?.unit})<input type="number" min="1" max="999" value={x.qty||''} onChange={e=>change({extras:d.extras.map((v,j)=>j===i?{...v,qty:Number(e.target.value)}:v),addons:'',details:''})}/></label>
   <button type="button" className="evpo-secondary" onClick={()=>change({extras:d.extras.filter((_,j)=>i!==j),addons:'',details:''})}>Remove {x.name}</button>
  </div>)}
  <label>Add an item<select value="" onChange={e=>change({extras:[...d.extras,{name:e.target.value,qty:1}],noExtras:false,addons:'',details:''})}><option value="">Select extra variant</option>{EVENT_VARIANTS.filter(v=>!d.extras.some(x=>x.name===v.name)).map(v=><option key={v.name} value={v.name}>{v.name} · {php(v.unitCents)} / {v.unit}</option>)}</select></label>
  {physical(o)&&!d.extras.length&&<label className="evpo-confirm"><input type="checkbox" checked={d.noExtras} onChange={e=>change({noExtras:e.target.checked,addons:'',details:''})}/> Customer confirmed no extra donuts or packs</label>}
  {missing&&warn('Extras were requested. Choose a variant or confirm none.')}
  {d.edit&&<div className="evpo-fields"><label>Package price (₱)<input type="number" min=".01" step=".01" value={d.base} onChange={e=>change({base:e.target.value,details:''})}/></label>
  <label>Agreed add-ons (₱)<input type="number" step=".01" min="0" value={d.addons} placeholder={amount(extra)} onChange={e=>change({addons:e.target.value,details:''})}/></label></div>}
  {mismatch&&warn('Agreed add-ons differ from the selected items ('+php(extra)+'). Confirm the negotiated amount.')}
  {o.status==='quoted'&&<details><summary>Previous quote · {php(o.quote_total_cents)}</summary><p>{o.quote_details}</p></details>}
  <dl className="evpo-totals">{[['Package',payload.base],['Design',price?.surcharge],['Add-ons',price?.addons??extra],['Delivery',price?.delivery],['Total',price?.total]].map(([label,value])=><div key={label} style={{display:'contents'}}><dt className={label==='Total'?'evpo-sum':''}>{label}</dt><dd className={label==='Total'?'evpo-sum':''}>{php(value)}</dd></div>)}</dl>
  {o.status==='quoted'&&price&&price.total!==o.quote_total_cents&&warn('Total changed from '+php(o.quote_total_cents)+'. Confirm the new amount with the customer.')}
  {d.edit?<label>Customer-facing quote details<textarea rows="3" maxLength={700} value={d.details} placeholder={summary} onChange={e=>change({details:e.target.value})}/></label>:<p className="evpo-muted">{payload.details}</p>}
  {!price&&warn('Complete the package price, add-ons and delivery details.')}
  {issue&&warn(issue)}
  {manual&&<button type="button" disabled={blocked} onClick={()=>submit(false)}>Save customer quote</button>}
  {saveFirst&&warn('Save this customized or negotiated quote before accepting.')}
  <label className="evpo-confirm"><input type="checkbox" disabled={blocked||saveFirst} checked={d.called} onChange={e=>change({called:e.target.checked})}/> I called the customer and confirmed the package, extras, date, time, location and full total.</label>
  {error&&<p className="evpo-error">{error}</p>}
  <div className="evpo-actions"><button type="button" disabled={blocked||!d.called||saveFirst} onClick={()=>submit(true)}>Accept order</button>
  <button type="button" className="evpo-secondary" disabled={busy} onClick={()=>change({cancel:!d.cancel})}>{d.cancel?'Keep order':'Cancel order'}</button></div>
  {d.cancel&&<><label>Reason or review note<input value={d.reason} maxLength={500} onChange={e=>change({reason:e.target.value})}/></label>
   {['cancel','decline'].map(action=><button key={action} type="button" className="evpo-secondary" disabled={busy||d.reason.trim().length<3} onClick={()=>run('event-staff-'+action,{expectedStatus:o.status,note:d.reason},'Request closed.')}>{action==='cancel'?'Confirm cancellation':'Decline request'}</button>)}</>}
 </section>
}
