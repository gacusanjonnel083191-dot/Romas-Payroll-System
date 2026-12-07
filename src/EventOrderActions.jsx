import {useState} from 'react'
import catalog from '../supabase/functions/public-ordering/event-package-catalog.json' with {type:'json'}

export default function EventOrderActions({order,origins,busy,run}){
 const [note,setNote]=useState(''),[pickup,setPickup]=useState(''),[time,setTime]=useState('')
 const [pin,setPin]=useState(order.latitude!=null?order.latitude+', '+order.longitude:'')
 const [landmark,setLandmark]=useState(''),[extras,setExtras]=useState({}),[confirmed,setConfirmed]=useState(false)
 function changed(setter,value){setter(value);setConfirmed(false)}
 return <section className="evpo-card">
  <label>Reason or review note<input value={note} maxLength={500} onChange={e=>setNote(e.target.value)}/></label>
  <div className="evpo-actions">
   <button type="button" disabled={busy||note.trim().length<3} onClick={()=>void run('event-staff-decline',{expectedStatus:order.status,note},'Request declined.')}>Decline request</button>
   <button type="button" className="evpo-secondary" disabled={busy||note.trim().length<3} onClick={()=>void run('event-staff-cancel',{expectedStatus:order.status,note},'Order cancelled.')}>Cancel order</button>
  </div>
  {order.status==='quoted'&&<form onSubmit={e=>{
   e.preventDefault();if(!confirmed||busy)return
   const coordinates=pin.split(',').map(x=>Number(x.trim()))
   void run('event-staff-create-order',{expectedQuoteCents:order.quote_total_cents,pickupLocation:pickup,time,
    latitude:pin?coordinates[0]:null,longitude:pin?coordinates[1]:null,landmark,
    extraItems:Object.entries(extras).filter(([,qty])=>Number(qty)>0).map(([name,qty])=>({name,qty:Number(qty)}))
   },'Order ready for review. Confirm the customer by phone, then use Accept order.')
  }}>
   <h3>Confirm order details</h3><p>Opening order review does not accept the order or record payment.</p>
   {order.fulfillment==='pickup'?<label>Pickup branch<select required value={pickup} onChange={e=>changed(setPickup,e.target.value)}><option value="">Select branch</option>{origins.map(b=><option key={b.name}>{b.name}</option>)}</select></label>
   :<><label>Verified venue coordinates<input required value={pin} onChange={e=>changed(setPin,e.target.value)} placeholder="Latitude, longitude"/></label><label>Delivery landmark<input required minLength={3} maxLength={200} value={landmark} onChange={e=>changed(setLandmark,e.target.value)}/></label></>}
   {!order.event_time&&<label>Confirmed event time<input type="time" required value={time} onChange={e=>changed(setTime,e.target.value)}/></label>}
   {order.add_ons?.some(x=>['Extra donuts','Take-home packs'].includes(x))&&<fieldset><legend>Additional quantities agreed with the customer</legend><p>Enter extra pieces or boxes only. The package mix is already included.</p><div className="evpo-fields">{catalog.variants.map(v=><label key={v.name}>{v.name}<input type="number" min="0" max="999" step="1" value={extras[v.name]||''} onChange={e=>{setExtras(x=>({...x,[v.name]:e.target.value}));setConfirmed(false)}}/></label>)}</div></fieldset>}
   <label className="evpo-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I verified the package, extra quantities, date, time, location and full quoted amount.</label>
   <button type="submit" disabled={busy||!confirmed}>Continue to order review</button>
  </form>}
 </section>
}

