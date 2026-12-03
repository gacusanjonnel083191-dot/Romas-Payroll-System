export function crateRequest({action,resellerId=null,crates=0,covers=0,day,driver='',reference='',notes='',invoiceId=null,countEventId=null,requestId}) {
  const c=Number(crates||0),v=Number(covers||0)
  if(!Number.isSafeInteger(c)||!Number.isSafeInteger(v)||c<0||v<0)throw new Error('Use whole quantities of zero or more.')
  return {p_request_id:requestId,p_action:action,p_reseller_id:resellerId,p_crates:c,p_covers:v,p_day:day,p_driver:driver.trim(),p_reference:reference.trim(),p_notes:notes,p_invoice_id:invoiceId,p_count_event_id:countEventId}
}
export async function fetchCrateRows(client,table) {
  const rows=[]
  for(let start=0;;start+=500){
    const {data,error}=await client.from(table).select('*').order(table==='crate_inventory_locations'?'location_key':'created_at',{ascending:false}).range(start,start+499)
    if(error)throw error
    rows.push(...(data||[]))
    if((data||[]).length<500)return rows
  }
}
export function crateRecountReset(events, day) {
  // The final zero-count event marks the start of the December 3 recount.
  return events.find(event => event.business_date === day &&
    event.id === 'ba33a988-31f8-4098-b6ef-d4a501f03dd2')
}

export function dailyCrateMovements(events,key,day){
  const reset = crateRecountReset(events, day)
  const result={sent:[0,0],received:[0,0]}
  const production=key==='production'
  const keys=new Set((Array.isArray(key)?key:[key]).map(String))
  for(const e of events){
    if(e.business_date!==day||!['dispatch','collection'].includes(e.action)||(!production&&!keys.has(String(e.location_key))))continue
    if (reset && Date.parse(e.created_at) <= Date.parse(reset.created_at)) continue
    const sent=production?e.action==='dispatch':e.action==='collection'
    const pair=result[sent?'sent':'received'];pair[0]+=e.crates;pair[1]+=e.covers
  }
  return result
}
