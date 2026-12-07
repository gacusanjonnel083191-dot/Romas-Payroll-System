import {EVENT_VARIANTS,eventPrice,eventMenuReference} from './event-preorder-policy.mjs'
import {deliveryFeeForDistance} from './delivery-routing.mjs'
import {eventOrderLines} from './event-order-bridge.mjs'

const peso=n=>'₱'+(n/100).toFixed(2)
const text=(s,max)=>typeof s==='string'?s.trim().slice(0,max):''
export const physical=o=>o.add_ons?.some(x=>['Extra donuts','Take-home packs'].includes(x))
export function calculate(o,d){
 const extras=d.extraItems
 if(!Array.isArray(extras)||extras.length>EVENT_VARIANTS.length)throw Error('Check extra items.')
 const seen=new Set()
 let extra=0
 for(const x of extras){
  const item=EVENT_VARIANTS.find(v=>v.name===x?.name)
  if(!item||seen.has(x.name)||!Number.isInteger(x.qty)||x.qty<1||x.qty>999)throw Error('Use 1–999 per extra item.')
  extra+=item.unitCents*x.qty
  seen.add(x.name)
 }
 const delivery=o.fulfillment==='delivery'
 const fee=delivery?(d.fee??(d.km==null?null:100*deliveryFeeForDistance(d.km))):0
 const addons=d.addons??extra
 const price=eventPrice(d.base,o.design,addons,fee)
 const manual=o.design==='customized'||d.base!==eventMenuReference(o.recipe_snapshot)||addons!==extra||o.add_ons?.includes('On-site styling')===true
 const summary=price?['Package '+peso(price.base),price.surcharge?'design '+peso(price.surcharge):'',
  extras.length?'extras '+extras.map(x=>x.qty+' × '+x.name).join(', '):physical(o)?'no extra donuts':'',
  addons?'add-ons '+peso(addons):'',delivery?'delivery '+peso(fee):'pickup','total '+peso(price.total)].filter(Boolean).join(' · '):''
 return {price,extra,manual,summary}
}
export function prepareReview(o,d,accept){
 if(!['requested','quoted'].includes(o.status)||o.customer_order_id||d.status!==o.status||d.version!==(o.quoted_at??null)||
 d.previousFee!==o.delivery_fee_cents||d.previousKm!==o.road_km||d.previousBranch!==o.dispatch_location)throw Error('Order changed. Reopen it to review current details.')
 if(!o.recipe_snapshot?.length)throw Error('Confirm the package mix first.')
 const {price,manual,summary}=calculate(o,d)
 if(!price||price.total!==d.total)throw Error('Review the updated total.')
 if(physical(o)&&!d.extraItems.length&&d.noExtras!==true)throw Error('Add quantities or confirm no extras.')
 const delivery=o.fulfillment==='delivery',branch=text(d.branch,120),venue=text(d.venue,300),landmark=text(d.landmark,200)
 if(!branch||!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time))throw Error('Select a branch and event time.')
 if(delivery&&(venue.length<3||landmark.length<3||d.addressVerified!==true||!Number.isFinite(d.km)||d.km<0||d.km>100||
 Math.abs(d.km*1000-Math.round(d.km*1000))>1e-7||price.delivery<8000))throw Error('Verify the address, landmark, distance and delivery fee (minimum ₱80).')
 if(accept&&d.called!==true)throw Error('Confirm the full order by phone first.')
 const details=text(d.details,700)||summary
 if(details.length>700)throw Error('Shorten the quote details to 700 characters.')
 const review={status:o.status,version:d.version,previousFee:o.delivery_fee_cents,previousKm:o.road_km,previousBranch:o.dispatch_location,
  time:d.time,branch,venue,landmark,km:delivery?d.km:null,usePin:delivery&&venue===o.venue&&o.latitude!=null&&o.longitude!=null&&!o.review_data?.pinInvalid,pinInvalid:!!o.review_data?.pinInvalid||venue!==o.venue,addressVerified:delivery,called:accept,price,details,extraItems:d.extraItems,noExtras:!d.extraItems.length,manual}
 if(accept&&manual&&(o.status!=='quoted'||o.quote_base_cents!==price.base||o.quote_addon_cents!==price.addons||
 o.delivery_fee_cents!==price.delivery||o.quote_total_cents!==price.total||o.quote_details!==details||
 (o.review_data&&JSON.stringify(o.review_data.extraItems.map(x=>[x.name,x.qty]))!==JSON.stringify(d.extraItems.map(x=>[x.name,x.qty])))))
 throw Error('Save the customized or negotiated quote before accepting.')
 const items=eventOrderLines({...o,add_ons:d.extraItems.length?o.add_ons:[],quote_base_cents:price.base,quote_design_cents:price.surcharge,
 quote_addon_cents:price.addons,delivery_fee_cents:price.delivery,quote_total_cents:price.total},d.extraItems)
 return {review,items}
}
