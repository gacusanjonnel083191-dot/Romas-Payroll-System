import {useCallback,useEffect,useRef,useState} from 'react'
import {crateRequest,fetchCrateRows,crateRecountReset, dailyCrateMovements} from './crateInventory.js'
import {listCrateInventoryPools} from './motherAccountCrates.js'
const cell={padding:'12px 10px',borderBottom:'1px solid #eee',textAlign:'left',verticalAlign:'top'}
const button={minHeight:40,padding:'8px 12px',border:'1px solid #ccc',borderRadius:7,background:'#fff',color:'#222',cursor:'pointer',fontFamily:'inherit'}
const input={width:'100%',minHeight:42,padding:8,border:'1px solid #bbb',borderRadius:6,boxSizing:'border-box'}
export function tripInfo(events, row, day, action, driver) {
 const ids=new Set(row.outletIds.map(String))
 const entries=events.filter(e=>e.business_date===day && e.action===action && ids.has(String(e.location_key)))
 const same=entries.filter(e=>String(e.driver||'').trim().toLowerCase()===driver.trim().toLowerCase())
 const last=same.reduce((n,e)=>{const v=Number(e.reference);return Number.isSafeInteger(v)?Math.max(v,n):n},0)
 return {entries,reference:String(last+1),key:JSON.stringify([day,driver,entries.map(e=>e.id).sort()])}
}
export async function loadCrateDrivers(client) {
 const {data,error}=await client.from('employees').select('full_name').eq('is_active',true).ilike('position','%driver%').order('full_name')
 if(error)throw error
 return [...new Set(data.map(d=>d.full_name?.trim()).filter(Boolean))]
}
export default function CrateInventory({client,resellers,accounts=[],today,adminRole,onSettle}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[search,setSearch]=useState(''),[edit,setEdit]=useState(null),[history,setHistory]=useState(null),[legacy,setLegacy]=useState(null)
 const [form,setForm]=useState({action:'collection',crates:'',covers:'',driver:'',reference:'1',notes:''})
 const lock=useRef(false),request=useRef(null),loadId=useRef(0)
 const [drivers,setDrivers]=useState(null),[manual,setManual]=useState(false),[confirmed,setConfirmed]=useState('')
 useEffect(()=>{
  let active=true
  async function roster(){
   try{
    const names=await loadCrateDrivers(client)
    if(active)setDrivers(names)
   }catch{if(active)setDrivers([])}
  }
  void roster()
  return()=>{active=false}
 },[client])
 const trip=edit && form.action!=='count' ? tripInfo(data?.events||[],edit,today,form.action,form.driver) : null
 const owner=adminRole==='owner'
 const load=useCallback(async()=>{const id=++loadId.current;try{const [locations,events]=await Promise.all([fetchCrateRows(client,'crate_inventory_locations'),fetchCrateRows(client,'crate_inventory_events')]);if(id===loadId.current){setData({locations,events});setError('')}}catch(e){if(id===loadId.current){setData(null);setError(e.message)}}},[client])
 useEffect(()=>{void load();return()=>{loadId.current++}},[load])
 function open(row,action){setManual(false);setConfirmed("");setEdit(row);setForm({action,crates:'',covers:'',driver:'',reference:'1',notes:''});request.current=null;setError('')}
 async function save(e){e.preventDefault();if(lock.current)return;lock.current=true;setBusy(true);setError('')
  try{if(trip && (!data || (trip.entries.length && confirmed!==trip.key)))throw new Error("Check today’s trips before saving.");request.current ||= crypto.randomUUID();const payload=crateRequest({...form,reference:trip?.reference??form.reference,resellerId:edit.id,day:today,requestId:request.current});const {error}=await client.rpc('crate_inventory_save',payload);if(error)throw error;setEdit(null);request.current=null;await load()}catch(e){setError(e.message)}finally{lock.current=false;setBusy(false)}
 }
 async function review(e,approve){if(lock.current)return;lock.current=true;setBusy(true);try{const {error}=await client.rpc('crate_inventory_save',crateRequest({action:approve?'approve':'reject',resellerId:e.location_key==='production'?null:e.location_key,day:today,countEventId:e.id,requestId:crypto.randomUUID()}));if(error)throw error;await load()}catch(e){setError(e.message)}finally{lock.current=false;setBusy(false)}}
 async function showLegacy(){try{const rows=[];for(let start=0;;start+=500){const {data,error}=await client.from('crate_movements').select('id,movement_date,reseller_name,quantity,asset_type,movement_type,is_deleted').order('created_at',{ascending:false}).range(start,start+499);if(error)throw error;rows.push(...(data||[]));if((data||[]).length<500)break}setLegacy(rows)}catch(e){setError(e.message)}}
 const rows=[{id:null,name:'PRODUCTION AREA',key:'production',outletIds:[]},...listCrateInventoryPools(resellers,accounts).map(pool=>({
  id:pool.outletIds[0],key:pool.key,outletIds:pool.outletIds,
  name:pool.accountId ? pool.name+' — Shared crates' : pool.name,
  area:pool.accountId ? pool.outlets.map(r=>r.name).join(' · ') : (pool.outlets[0]?.area||'')
 }))].filter(r=>(r.name+' '+r.area).toLowerCase().includes(search.toLowerCase()))
 return <section style={{background:'white',padding:16,borderRadius:14,color:'#222'}}>
 <h2 style={{color:'#ca1b1b',margin:'0 0 8px'}}>Crates & Covers</h2>
 <p style={{fontSize:13}}>One pooled row per mother account, or per independent outlet. Collected crates are already back in production. Original outlet transactions remain in History. Physically count shared stock once per mother account.</p>
 <div style={{display:'flex',gap:8,flexWrap:'wrap',margin:'12px 0'}}><input aria-label="Search crate outlets" placeholder="Search reseller / outlet" style={{...input,maxWidth:300}} value={search} onChange={e=>setSearch(e.target.value)}/><button type="button" style={button} onClick={load} disabled={busy}>Refresh</button><button type="button" style={button} onClick={showLegacy}>Pre-reset history</button></div>
 {error&&<p role="alert" style={{color:'#a11',padding:10,background:'#fff1f1'}}>{error}</p>}
 {!data?<p role="status">{error?'Inventory unavailable. Retry Refresh.':'Loading inventory…'}</p>:<>
 <p style={{fontSize:12}}>Today: {today} · {crateRecountReset(data.events, today) && 'Sent and received since the recount reset · '} Quantities shown as <strong>crates / covers</strong>. “Awaiting recount” balances are provisional, not verified stock.</p>
 <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',minWidth:720,fontSize:13}}><thead><tr style={{background:'#1a1a2e',color:'white'}}>{['Reseller / Location','Current crates','Current covers','Received today','Sent today','Status / Actions'].map(t=><th key={t} style={cell}>{t}</th>)}</tr></thead><tbody>
 {rows.map(r=>{const members=r.key==='production'?[data.locations.find(l=>l.location_key==='production')].filter(Boolean):data.locations.filter(l=>r.outletIds.includes(String(l.reseller_id)));const loc={crates:members.reduce((s,l)=>s+Number(l.crates||0),0),covers:members.reduce((s,l)=>s+Number(l.covers||0),0),counted:members.some(l=>l.counted)};const m=dailyCrateMovements(data.events,r.key==='production'?'production':r.outletIds,today);const pending=data.events.find(e=>(r.key==='production'?e.location_key==='production':r.outletIds.includes(e.location_key))&&e.action==='count'&&e.status==='pending');return <tr key={r.key}><td style={cell}><strong>{r.name}</strong><div style={{fontSize:11,color:'#666'}}>{r.area}</div><button style={{...button,marginTop:6}} onClick={()=>setHistory(r)}>History</button></td><td style={cell}><strong>{loc?.crates??0}</strong></td><td style={cell}><strong>{loc?.covers??0}</strong></td><td style={cell}>{m.received.join(' / ')}</td><td style={cell}>{m.sent.join(' / ')}</td><td style={cell}><div style={{marginBottom:8,color:pending?'#975600':loc?.counted?'#176b3a':'#975600'}}>{pending?'Count awaiting owner approval':loc?.counted?'Counted + recorded movements':'Awaiting recount'}</div><div style={{display:'flex',gap:6,flexWrap:'wrap'}}>{r.id&&<><button style={button} disabled={busy} onClick={()=>open(r,'collection')}>Return</button><button style={button} disabled={busy} onClick={()=>open(r,'dispatch')}>Deliver</button><button style={button} onClick={()=>onSettle(r)}>Returns / payment</button></>}<button style={button} disabled={busy||!!pending} onClick={()=>open(r,'count')}>Count stock</button></div>{pending&&<div style={{marginTop:8}}>{pending.crates} crates / {pending.covers} covers · {pending.recorded_name}{owner&&<><button style={button} disabled={busy} onClick={()=>review(pending,true)}>Approve</button><button style={button} disabled={busy} onClick={()=>review(pending,false)}>Reject</button></>}</div>}</td></tr>})}
 </tbody></table></div></>}
 {edit&&<div role="dialog" aria-modal="true" aria-label="Record crate movement" style={{position:'fixed',inset:0,zIndex:10000,background:'#0009',display:'grid',placeItems:'center',padding:16}}><form onSubmit={save} style={{background:'#fff',padding:20,borderRadius:12,width:'100%',maxWidth:520,maxHeight:'90vh',overflowY:'auto'}}><h3>{edit.name} — {form.action==='count'?'Physical count':form.action==='collection'?'Received back in production':'Send to outlet'}</h3><p>{form.action==='count'?'Enter the actual stock counted now. Authorized direct counts take effect immediately; other counts require owner approval.':'Enter this trip only. If already entered during settlement, do not record it again here.'}</p>{error&&<p role="alert" style={{color:'#a11'}}>{error}</p>}<div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>{[['crates','Crates'],['covers','Covers']].map(([k,label])=><label key={k}>{label}<input aria-label={label} required type="number" min="0" step="1" style={input} value={form[k]} onChange={e=>{request.current=null;setForm({...form,[k]:e.target.value})}}/></label>)}</div>{trip&&<>
 <label style={{display:'block',marginTop:10}}>Driver
 <select required disabled={busy} style={input} value={manual?'__other':form.driver} onChange={e=>{
  const other=e.target.value==='__other'
  request.current=null;setManual(other);setConfirmed('');setForm({...form,driver:other?'':e.target.value})
 }}>
 <option value="">{drivers===null?'Loading drivers…':'Select driver'}</option>
 {drivers?.map(name=><option key={name}>{name}</option>)}
 <option value="__other">Other driver</option></select></label>
 {drivers?.length===0&&<small>Driver list unavailable. Choose Other driver to enter a name.</small>}
 {manual&&<label>Driver name<input required minLength={2} style={input} value={form.driver} onChange={e=>{request.current=null;setConfirmed('');setForm({...form,driver:e.target.value})}}/></label>}
 <p>Trip reference (automatic) <strong>{form.driver.trim()?trip.reference:'—'}</strong></p>
 {trip.entries.length>0&&<div style={{padding:10,background:'#fff5dc'}}>
 <strong>{form.action==='collection'?'Returns':'Deliveries'} already recorded today for this account</strong>
 {trip.entries.map(e=><div key={e.id}>{e.driver} · Trip {e.reference} · {e.crates} crates / {e.covers} covers</div>)}
 <label><input type="checkbox" required checked={confirmed===trip.key} onChange={e=>setConfirmed(e.target.checked?trip.key:'')}/> This is a separate trip.</label>
 </div>}
 </>}<label style={{display:'block',margin:'10px 0'}}>{form.action==='count'?'Count reference / notes':'Remarks (Optional)'}<input required={form.action==='count'} minLength={form.action==='count'?3:undefined} style={input} value={form.notes} onChange={e=>{request.current=null;setForm({...form,notes:e.target.value})}}/></label><button type="submit" disabled={busy} style={{...button,background:'#fdd412'}}>{busy?'Saving…':'Save'}</button> <button type="button" disabled={busy} style={button} onClick={()=>setEdit(null)}>Cancel</button></form></div>}
 {history&&data&&<section style={{marginTop:16,padding:12,border:'1px solid #ddd'}}><h3>{history.name} — History</h3><button style={button} onClick={()=>setHistory(null)}>Close history</button>{data.events.filter(e=>(history.key==='production'&&['dispatch','collection'].includes(e.action))||history.outletIds.includes(e.location_key)).map(e=><p key={e.id} style={{borderBottom:'1px solid #eee',padding:8,fontSize:13}}>{new Date(e.created_at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})} · {e.action} · {e.crates} crates / {e.covers} covers · {e.status} · {e.recorded_name} · {e.driver} · List {e.reference} · {e.notes}</p>)}</section>}
 {legacy&&<details open style={{marginTop:16}}><summary>Pre-reset history ({legacy.length} records) — excluded from current balances</summary><button style={button} onClick={()=>setLegacy(null)}>Close</button>{legacy.map(e=><p key={e.id} style={{fontSize:12}}>{e.movement_date} · {e.reseller_name} · {e.movement_type} · {e.quantity} {e.asset_type}{e.is_deleted?' · superseded':''}</p>)}</details>}
 </section>
}
