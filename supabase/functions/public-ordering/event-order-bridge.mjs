import catalog from './event-package-catalog.json' with {type:'json'}

// Snapshot the approved mix. Prices reconcile in integer centavos, even for a negotiated base.
export function eventOrderLines(order, extraItems = []) {
 const recipe=order.recipe_snapshot
 if(!Array.isArray(recipe)||!recipe.length)throw new Error('The package mix must be confirmed first.')
 if(!Array.isArray(extraItems)||extraItems.length>catalog.variants.length)throw new Error('Check the extra donut quantities.')
 const variants=new Map(catalog.variants.map(v=>[v.name,v]))
 const seen=new Set()
 for(const item of extraItems){
  if(!variants.has(item.name)||seen.has(item.name)||!Number.isSafeInteger(item.qty)||item.qty<1||item.qty>999)throw new Error('Check the extra donut quantities.')
  seen.add(item.name)
 }
 if(order.add_ons?.some(x=>['Extra donuts','Take-home packs'].includes(x))&&!extraItems.length)throw new Error('Enter the additional donut quantities agreed with the customer.')
 const weight=recipe.reduce((sum,r)=>sum+r.qty*r.unitCents,0)
 if(!Number.isSafeInteger(weight)||weight<=0||!Number.isSafeInteger(order.quote_base_cents)||order.quote_base_cents<=0)throw new Error('Confirm the package price first.')
 const amounts=recipe.map((r,index)=>{
  if(!variants.has(r.name)||!Number.isSafeInteger(r.qty)||r.qty<1||r.qty>999)throw new Error('The package mix is invalid.')
  const exact=order.quote_base_cents*r.qty*r.unitCents/weight
  return {index,cents:Math.floor(exact),remainder:exact-Math.floor(exact)}
 })
 let left=order.quote_base_cents-amounts.reduce((s,r)=>s+r.cents,0)
 for(const row of [...amounts].sort((a,b)=>b.remainder-a.remainder||a.index-b.index)){if(left-->0)row.cents++}
 const slug=name=>name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-$/,'')
 const line=(r,index,extra=false)=>({id:'event-'+(extra?'extra-':'')+slug(r.name),name:r.name,quantity:1,unitLabel:r.qty+' '+(variants.get(r.name)?.unit==='box'?'boxes':'pcs'),piecesPerUnit:r.qty,price:extra?0:amounts[index].cents/100})
 const lines=recipe.map((r,i)=>line(r,i)).concat(extraItems.map((r,i)=>line(r,i,true)))
 for(const [id,name,cents]of [['design','Customized design (+8%)',order.quote_design_cents],['addons','Agreed add-ons',order.quote_addon_cents]]){
  if(!Number.isSafeInteger(cents)||cents<0)throw new Error('The quote is incomplete.')
  if(cents)lines.push({id:'event-service-'+id,name,quantity:1,unitLabel:'service',piecesPerUnit:0,price:cents/100})
 }
 const cents=lines.reduce((s,l)=>s+Math.round(l.price*100)*l.quantity,0)
 if(cents+order.delivery_fee_cents!==order.quote_total_cents)throw new Error('The quote does not reconcile.')
 return lines
}

