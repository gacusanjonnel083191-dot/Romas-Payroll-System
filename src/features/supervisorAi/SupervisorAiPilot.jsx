import { useCallback, useEffect, useState } from 'react'
import { productionDocumentCatalog, productionDocumentPrompts } from './productionDocumentCatalog.js'

const card = { background:'#fff', border:'1px solid #e3e5e8', borderRadius:12, padding:16, marginBottom:14 }
const input = { width:'100%', padding:'10px 12px', border:'1px solid #cfd3d8', borderRadius:8, boxSizing:'border-box', font:'inherit' }
const button = { padding:'9px 14px', border:0, borderRadius:8, background:'#ca1b1b', color:'#fff', fontWeight:700, cursor:'pointer' }
const money = value => Number(value || 0).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2})
const lineTotal = row => Math.round((Number(row.order_qty || 0)*Number(row.unit_price || 0)+Number.EPSILON)*100)/100
const norm = value => String(value || '').trim().toLowerCase()

export default function SupervisorAiPilot({ supabase, authUserId, publicKey }) {
  const [context,setContext] = useState(null)
  const [phrase,setPhrase] = useState('')
  const [intent,setIntent] = useState(null)
  const [supplierId,setSupplierId] = useState('')
  const [employeeId,setEmployeeId] = useState('')
  const [logId,setLogId] = useState('')
  const [timeIn,setTimeIn] = useState('')
  const [reason,setReason] = useState('')
  const [scheduleDate,setScheduleDate] = useState('')
  const [shiftStart,setShiftStart] = useState('')
  const [shiftEnd,setShiftEnd] = useState('')
  const [documentDraft,setDocumentDraft] = useState({form_key:'',document_date:'',subject:'',details:'',items:'',remarks:''})
  const [documentAnswers,setDocumentAnswers] = useState({})
  const [items,setItems] = useState([])
  const [notes,setNotes] = useState('')
  const [stockQuery,setStockQuery] = useState('')
  const [stockResults,setStockResults] = useState([])
  const [review,setReview] = useState(null)
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)

  const refresh = useCallback(async () => {
    const {data,error} = await supabase.rpc('supervisor_ai_pilot_context')
    if (error) throw error
    setContext(data)
  },[supabase])

  useEffect(() => {
    let cancelled = false
    supabase.rpc('supervisor_ai_pilot_context').then(({data,error}) => {
      if (cancelled) return
      if (error) setMessage(error.message)
      else setContext(data)
    })
    return () => { cancelled = true }
  },[supabase,authUserId])

  const lowItems = (context?.low_stock || []).filter(row => row.supplier_id === supplierId)
  const selectedEmployee = (context?.employees || []).find(row => row.id === employeeId)
  const employeeLogs = (context?.today_logs || []).filter(row => row.employee_id === employeeId)
  const selectedSupplier = (context?.suppliers || []).find(row => row.id === supplierId)

  function chooseSupplier(id, kind = intent) {
    setSupplierId(id)
    if (kind === 'purchase_order') {
      setItems((context?.low_stock || []).filter(row => row.supplier_id === id).map(row => ({
        item_id:row.id, item_name:row.name, unit:row.unit, current_stock:row.current_stock,
        order_qty:Math.max(1, Number(row.min_stock || 0)*2-Number(row.current_stock || 0)),
        unit_price:Number(row.cost_per_unit || 0)
      })))
    }
  }

  async function interpret() {
    setBusy(true); setMessage('')
    try {
      const {data:{session}} = await supabase.auth.getSession()
      if (!session?.access_token) throw new Error('Sign in again to use this pilot.')
      const response = await fetch('/api/supervisor-ai-intent', {
        method:'POST', headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${session.access_token}`,
          'x-roma-supabase-key':publicKey }, body:JSON.stringify({phrase})
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Request could not be interpreted.')
      setIntent(result.intent); setReview(null)
      if (result.intent === 'unsupported') { setMessage('This pilot handles schedules, attendance, supplier stock, P.O.s, and related production or stock documents.'); return }
      if (result.intent === 'attendance_time_in' || result.intent === 'schedule') {
        const matches = (context?.employees || []).filter(row => norm(row.name).includes(norm(result.employee)))
        setEmployeeId(result.employee && matches.length===1 ? matches[0].id : '')
        setLogId('')
        if (result.intent === 'attendance_time_in') setTimeIn(/^([01]\d|2[0-3]):[0-5]\d$/.test(result.time) ? result.time : '')
        else {
          setScheduleDate(/^\d{4}-\d{2}-\d{2}$/.test(result.date) ? result.date : '')
          setShiftStart(/^([01]\d|2[0-3]):[0-5]\d$/.test(result.time) ? result.time : '')
          setShiftEnd(/^([01]\d|2[0-3]):[0-5]\d$/.test(result.end_time) ? result.end_time : '')
        }
        if (matches.length!==1) setMessage('Select the exact employee. Names such as Carlo can match several people.')
      } else if (result.intent === 'production_document') {
        const matches=productionDocumentCatalog.filter(row=>row.code.toLowerCase()===norm(result.document) || row.title.toLowerCase().includes(norm(result.document)))
        setDocumentDraft({form_key:result.document && matches.length===1?matches[0].code:'',document_date:context.today,subject:'',details:'',items:'',remarks:''})
        setDocumentAnswers({})
        if (matches.length!==1) setMessage('Select the exact production or stock document template.')
      } else {
        const matches = (context?.suppliers || []).filter(row => norm(row.name).includes(norm(result.supplier)) || norm(result.supplier).includes(norm(row.name)))
        chooseSupplier(result.supplier && matches.length===1 ? matches[0].id : '',result.intent)
        if (result.intent==='stock_lookup') {
          setStockQuery(result.item || '')
          setStockResults([])
        } else if (matches.length!==1) setMessage('Select the exact supplier before continuing.')
      }
    } catch(error) { setMessage(error.message) }
    finally { setBusy(false) }
  }

  async function submit() {
    setBusy(true); setMessage('')
    try {
      let payload
      if (intent === 'purchase_order') {
        if (!supplierId || !items.length) throw new Error('Select a supplier with low-stock items.')
        payload = { supplier_id:supplierId, items:items.map(row => ({item_id:row.item_id,order_qty:Number(row.order_qty),unit_price:Number(row.unit_price)})), notes }
      } else if (intent === 'schedule') {
        if (!employeeId || !scheduleDate || !shiftStart || !shiftEnd) throw new Error('Select an employee, date, and shift times.')
        payload={employee_id:employeeId,schedule_date:scheduleDate,shift_start:shiftStart,shift_end:shiftEnd,notes}
      } else if (intent === 'production_document') {
        const prompts=productionDocumentPrompts(documentDraft.form_key)
        if (!documentDraft.form_key || !documentDraft.document_date || documentDraft.subject.trim().length<5 || prompts.some(label=>!String(documentAnswers[label] || '').trim()))
          throw new Error('Choose a template, date, subject, and complete each factual field. Use “not yet verified” where appropriate.')
        payload={...documentDraft,details:[...prompts.map(label=>`${label}: ${documentAnswers[label].trim()}`),documentDraft.details.trim()].filter(Boolean).join('\n')}
      } else {
        if (!employeeId || !logId || !timeIn || !reason.trim()) throw new Error('Select an employee, today’s punch, exact time, and a specific reason.')
        payload = {employee_id:employeeId,log_id:logId,new_time_in:timeIn,reason}
      }
      const {error} = await supabase.rpc('supervisor_ai_pilot_submit',{p_kind:intent,p_payload:payload})
      if (error) throw error
      setMessage('Sent to the owner for exact-action approval. No operational record was changed.')
      setIntent(null); await refresh()
    } catch(error) { setMessage(error.message) }
    finally { setBusy(false) }
  }

  async function loadStock() {
    setBusy(true);setMessage('')
    try {
      const {data,error}=await supabase.rpc('supervisor_ai_pilot_stock',{p_supplier_id:supplierId || null,p_search:stockQuery.trim()})
      if (error) throw error
      setStockResults(data || [])
      if ((data || []).length===100) setMessage('Showing the first 100 matching items. Narrow the search for more.')
    } catch(error) {setMessage(error.message)}
    finally {setBusy(false)}
  }

  function openReview(row) {
    setReview({id:row.id,kind:row.kind,payload:structuredClone(row.payload),note:''})
    setMessage('')
  }

  async function decide(decision) {
    setBusy(true); setMessage('')
    try {
      const {data,error} = await supabase.rpc('supervisor_ai_pilot_review',{
        p_request_id:review.id,p_decision:decision,p_payload:review.payload,p_note:review.note
      })
      if (error) throw error
      setReview(null)
      setMessage(decision==='approve' ? `Approved and applied. Record ${data.record_id}.` : 'Request rejected; no operational record changed.')
      await refresh()
    } catch(error) { setMessage(error.message) }
    finally { setBusy(false) }
  }

  if (!context) return <div style={card}><h2>Supervisor AI Pilot</h2><p>{message || 'Loading verified access and current records…'}</p></div>
  return <div style={{maxWidth:980,margin:'0 auto',padding:16,color:'#1a1a2e'}}>
    <h2 style={{margin:'0 0 6px'}}>Supervisor AI Pilot</h2>
    <p style={{margin:'0 0 16px',color:'#555'}}>Arlyn can prepare schedules, attendance corrections, stock summaries, P.O.s, and production or stock document drafts. The owner approves exact changes.</p>
    {message && <div role="status" style={{...card,background:'#fff8e3',borderColor:'#e6c768'}}>{message}</div>}
    {context.role==='supervisor' && <>
      <div style={card}>
        <label htmlFor="supervisor-ai-phrase" style={{display:'block',fontWeight:700,marginBottom:8}}>Ask Roma AI</label>
        <textarea id="supervisor-ai-phrase" value={phrase} onChange={event=>setPhrase(event.target.value)} rows={3} maxLength={500}
          placeholder="Summarize low stocks for Artson; create a P.O. for Artson; correct Carlo’s time in; change Carlo’s schedule; prepare a Production Variance Report"
          style={{...input,resize:'vertical'}} />
        <button style={{...button,marginTop:10}} disabled={busy || phrase.trim().length<3} onClick={interpret}>Interpret request</button>
      </div>
      {intent==='stock_lookup' && <div style={card}>
        <h3>Current inventory lookup</h3>
        <p style={{color:'#666'}}>Read-only results from live inventory. Refresh when you need the latest count.</p>
        <label>Supplier (optional)<select style={input} value={supplierId} onChange={event=>setSupplierId(event.target.value)}><option value="">All suppliers</option>
          {context.suppliers.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
        <label>Item name<input style={input} value={stockQuery} onChange={event=>setStockQuery(event.target.value)} maxLength={100} placeholder="Optional item search"/></label>
        <button style={{...button,marginTop:10}} disabled={busy} onClick={loadStock}>Show current stock</button>
        {stockResults.length>0 && <div style={{overflowX:'auto',marginTop:12}}><table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}>
          <thead><tr><th align="left">Item</th><th align="right">Stock</th><th align="right">Minimum</th><th align="left">Status</th></tr></thead>
          <tbody>{stockResults.map(row=><tr key={row.id}><td>{row.name}</td><td align="right">{row.current_stock} {row.unit}</td>
            <td align="right">{row.min_stock} {row.unit}</td><td>{Number(row.min_stock)>0 && Number(row.current_stock)<=Number(row.min_stock)?'Low stock':'In stock'}</td></tr>)}</tbody>
        </table></div>}
        {stockResults.length===0 && <p>No matching items loaded.</p>}
      </div>}
      {(intent==='low_stock_summary' || intent==='purchase_order') && <div style={card}>
        <h3>{intent==='purchase_order'?'Editable P.O. request':'Low-stock summary'}</h3>
        <label>Supplier <select style={input} value={supplierId} onChange={event=>chooseSupplier(event.target.value)}><option value="">Select supplier</option>
          {context.suppliers.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
        {selectedSupplier && <><p><strong>{lowItems.length}</strong> low-stock item(s) for {selectedSupplier.name}. Current figures are retrieved from inventory.</p>
          {lowItems.length===0 ? <p>No items are currently at or below their minimum stock.</p> : <div style={{overflowX:'auto'}}><table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}><thead><tr><th align="left">Item</th><th align="right">Stock</th><th align="right">Minimum</th><th align="right">Unit cost</th></tr></thead><tbody>
            {lowItems.map(row=><tr key={row.id}><td>{row.name}</td><td align="right">{row.current_stock} {row.unit}</td><td align="right">{row.min_stock} {row.unit}</td><td align="right">{Number(row.cost_per_unit)>0 ? `₱${money(row.cost_per_unit)}` : 'Price needed'}</td></tr>)}
          </tbody></table></div>}
        </>}
        {intent==='purchase_order' && items.length>0 && <>
          <p style={{color:'#666'}}>Suggested quantity is twice the minimum stock less current stock. Edit every quantity and price before sending for approval. A missing price must be supplied by the owner before approval.</p>
          {items.map((row,index)=><div key={row.item_id} style={{display:'grid',gridTemplateColumns:'minmax(160px,2fr) 1fr 1fr',gap:8,alignItems:'center',marginBottom:8}}>
            <span>{row.item_name} ({row.unit})</span>
            <input aria-label={`${row.item_name} quantity`} type="number" min="0.001" step="any" style={input} value={row.order_qty} onChange={event=>setItems(prev=>prev.map((item,i)=>i===index?{...item,order_qty:event.target.value}:item))}/>
            <input aria-label={`${row.item_name} unit price`} type="number" min="0" step="any" style={input} value={row.unit_price} onChange={event=>setItems(prev=>prev.map((item,i)=>i===index?{...item,unit_price:event.target.value}:item))}/>
          </div>)}
          <label>Notes<textarea style={{...input,marginTop:5}} value={notes} onChange={event=>setNotes(event.target.value)} maxLength={1000}/></label>
          <p><strong>Estimated total: ₱{money(items.reduce((sum,row)=>sum+lineTotal(row),0))}</strong></p>
          <button style={button} disabled={busy} onClick={submit}>Send editable P.O. request to owner</button>
        </>}
      </div>}
      {intent==='attendance_time_in' && <div style={card}>
        <h3>Today’s time-in correction request</h3>
        <label>Exact employee<select style={input} value={employeeId} onChange={event=>{setEmployeeId(event.target.value);setLogId('')}}><option value="">Select employee</option>
          {context.employees.map(row=><option key={row.id} value={row.id}>{row.name} ({row.employee_code})</option>)}</select></label>
        {selectedEmployee && <><p>Today: {context.today}. Select the existing punch to correct.</p>
          <select aria-label="Attendance punch" style={input} value={logId} onChange={event=>setLogId(event.target.value)}><option value="">Select today’s punch</option>
            {employeeLogs.map(row=><option key={row.id} value={row.id}>{row.time_in || 'No time in'} — {row.time_out ? 'closed; manual review required' : 'open'}</option>)}</select>
          {employeeLogs.length===0 && <p>No attendance punch exists for this employee today.</p>}</>}
        <label>Correct time in<input style={input} type="time" value={timeIn} onChange={event=>setTimeIn(event.target.value)}/></label>
        <label>Reason and supporting evidence<textarea style={input} rows={3} maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)} placeholder="Explain why the recorded punch is wrong and what verifies the corrected time."/></label>
        <button style={{...button,marginTop:10}} disabled={busy} onClick={submit}>Send attendance request to owner</button>
      </div>}
      {intent==='schedule' && <div style={card}>
        <h3>Schedule request</h3>
        <p style={{color:'#666'}}>One employee and one date per request. The owner can edit the times before approval. A started shift cannot be changed.</p>
        <label>Exact employee<select style={input} value={employeeId} onChange={event=>setEmployeeId(event.target.value)}><option value="">Select employee</option>
          {context.employees.map(row=><option key={row.id} value={row.id}>{row.name} ({row.employee_code})</option>)}</select></label>
        {selectedEmployee && <p>Selected: {selectedEmployee.name}</p>}
        <label>Shift date<input style={input} type="date" value={scheduleDate} min={context.today} onChange={event=>setScheduleDate(event.target.value)}/></label>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
          <label>Start<input style={input} type="time" value={shiftStart} onChange={event=>setShiftStart(event.target.value)}/></label>
          <label>End<input style={input} type="time" value={shiftEnd} onChange={event=>setShiftEnd(event.target.value)}/></label>
        </div>
        {(context.schedules || []).filter(row=>row.employee_id===employeeId && row.schedule_date===scheduleDate).map(row=><p key={row.id}>Current shift: {row.shift_start}–{row.shift_end}</p>)}
        <label>Notes<textarea style={input} maxLength={1000} value={notes} onChange={event=>setNotes(event.target.value)}/></label>
        <button style={{...button,marginTop:10}} disabled={busy} onClick={submit}>Send schedule request to owner</button>
      </div>}
      {intent==='production_document' && <div style={card}>
        <h3>Production or stock document draft</h3>
        <p style={{color:'#666'}}>This creates a draft in Document Center after owner approval. It does not release products, move stock, or certify a safety check.</p>
        <label>Document template<select style={input} value={documentDraft.form_key} onChange={event=>{setDocumentDraft(prev=>({...prev,form_key:event.target.value}));setDocumentAnswers({})}}>
          <option value="">Select document</option>
          {productionDocumentCatalog.map(row=><option key={row.code} value={row.code}>{row.title} ({row.code})</option>)}
        </select></label>
        <label>Document date<input style={input} type="date" value={documentDraft.document_date} onChange={event=>setDocumentDraft(prev=>({...prev,document_date:event.target.value}))}/></label>
        <label style={{display:'block',marginTop:8}}>Subject<input style={input} maxLength={200} value={documentDraft.subject}
          onChange={event=>setDocumentDraft(prev=>({...prev,subject:event.target.value}))}/></label>
        {productionDocumentPrompts(documentDraft.form_key).map(label=><label key={label} style={{display:'block',marginTop:8}}>{label} *
          <textarea style={input} rows={2} maxLength={500} value={documentAnswers[label] || ''}
            onChange={event=>setDocumentAnswers(prev=>({...prev,[label]:event.target.value}))}/></label>)}
        {[['details','Additional factual details'],['items','Products, materials, or checks'],['remarks','Remarks / evidence to verify']].map(([field,label])=>
          <label key={field} style={{display:'block',marginTop:8}}>{label}
            <textarea style={input} rows={field==='details'?4:2} maxLength={field==='details'?1500:2000} value={documentDraft[field]}
              onChange={event=>setDocumentDraft(prev=>({...prev,[field]:event.target.value}))}/></label>)}
        <button style={{...button,marginTop:10}} disabled={busy} onClick={submit}>Send document draft to owner</button>
      </div>}
    </>}
    <div style={card}><h3>{context.role==='owner'?'Owner approval queue':'My requests'}</h3>
      {context.requests.length===0 && <p>No requests yet.</p>}
      {context.requests.map(row=><div key={row.id} style={{borderTop:'1px solid #eee',padding:'12px 0'}}>
        <strong>{row.kind==='purchase_order'?'Purchase order':row.kind==='attendance_time_in'?'Time-in correction':row.kind==='schedule'?'Schedule':'Document draft'}</strong> · {row.status} · {new Date(row.requested_at).toLocaleString('en-PH')}
        <p style={{margin:'5px 0',fontSize:13}}>{row.kind==='purchase_order' ? `${row.payload.supplier_name} · ${row.payload.items.length} line(s)`
          : row.kind==='attendance_time_in' ? `${row.payload.employee_name} · ${row.payload.attendance_date} · ${row.source_snapshot.time_in} → ${row.payload.new_time_in}`
          : row.kind==='schedule' ? `${row.payload.employee_name} · ${row.payload.schedule_date} · ${row.payload.shift_start}–${row.payload.shift_end}`
          : `${row.payload.title} · ${row.payload.document_date} · ${row.payload.subject}`}</p>
        {context.role==='owner' && row.status==='pending' && <button style={button} onClick={()=>openReview(row)}>Review exact action</button>}
        {row.status==='approved' && <small>Applied record: {row.applied_record_id}</small>}
      </div>)}
    </div>
    {context.role==='owner' && review && <div style={{...card,borderColor:'#ca1b1b'}}>
      <h3>Owner review</h3>
      {review.kind==='attendance_time_in' ? <>
        <p>{review.payload.employee_name} · {review.payload.attendance_date}</p>
        <p>Requested reason: {review.payload.reason}</p>
        <label>Exact approved time in<input style={input} type="time" value={String(review.payload.new_time_in).slice(0,5)} onChange={event=>setReview(prev=>({...prev,payload:{...prev.payload,new_time_in:event.target.value}}))}/></label>
      </> : review.kind==='schedule' ? <>
        <p>{review.payload.employee_name} · {review.payload.schedule_date}</p>
        <p>Current shift at request: {review.payload.shift_start}–{review.payload.shift_end}. Approval updates the schedule only if it has not changed or started.</p>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
          <label>Exact start<input style={input} type="time" value={String(review.payload.shift_start).slice(0,5)} onChange={event=>setReview(prev=>({...prev,payload:{...prev.payload,shift_start:event.target.value}}))}/></label>
          <label>Exact end<input style={input} type="time" value={String(review.payload.shift_end).slice(0,5)} onChange={event=>setReview(prev=>({...prev,payload:{...prev.payload,shift_end:event.target.value}}))}/></label>
        </div>
        <label>Notes<textarea style={input} value={review.payload.notes || ''} onChange={event=>setReview(prev=>({...prev,payload:{...prev.payload,notes:event.target.value}}))}/></label>
      </> : review.kind==='production_document' ? <>
        <p><strong>{review.payload.title}</strong> · {review.payload.form_key}</p>
        <p style={{color:'#666'}}>Approval saves an editable draft record in Document Center. It does not certify the form or change inventory or production.</p>
        <label>Document date<input style={input} type="date" value={review.payload.document_date} onChange={event=>setReview(prev=>({...prev,payload:{...prev.payload,document_date:event.target.value}}))}/></label>
        {['subject','details','items','remarks'].map(field=><label key={field} style={{display:'block',marginTop:8}}>{field[0].toUpperCase()+field.slice(1)}
          <textarea style={input} rows={field==='details'?5:2} value={review.payload[field] || ''}
            onChange={event=>setReview(prev=>({...prev,payload:{...prev.payload,[field]:event.target.value}}))}/></label>)}
      </> : <>
        <p>Supplier: {review.payload.supplier_name}. Approval creates a draft P.O.; it does not send it.</p>
        {review.payload.items.map((item,index)=>{
          const stock = (context.low_stock || []).find(row=>row.id===item.item_id)
          return <div key={item.item_id} style={{display:'grid',gridTemplateColumns:'minmax(160px,2fr) 1fr 1fr',gap:8,marginBottom:8,alignItems:'center'}}>
            <span>{stock?.name || item.item_id}</span>
            <input aria-label={`Approve ${stock?.name || 'item'} quantity`} style={input} type="number" min="0.001" step="any" value={item.order_qty} onChange={event=>setReview(prev=>({...prev,payload:{...prev.payload,items:prev.payload.items.map((row,i)=>i===index?{...row,order_qty:event.target.value}:row)}}))}/>
            <input aria-label={`Approve ${stock?.name || 'item'} price`} style={input} type="number" min="0.01" step="any" value={item.unit_price} onChange={event=>setReview(prev=>({...prev,payload:{...prev.payload,items:prev.payload.items.map((row,i)=>i===index?{...row,unit_price:event.target.value}:row)}}))}/>
          </div>
        })}
        <label>Notes<textarea style={input} value={review.payload.notes || ''} onChange={event=>setReview(prev=>({...prev,payload:{...prev.payload,notes:event.target.value}}))}/></label>
        <p><strong>Exact P.O. total: ₱{money(review.payload.items.reduce((sum,row)=>sum+lineTotal(row),0))}</strong></p>
      </>}
      <label>Owner review note<textarea style={input} value={review.note} onChange={event=>setReview(prev=>({...prev,note:event.target.value}))}/></label>
      <div style={{display:'flex',gap:10,marginTop:10}}><button style={button} disabled={busy} onClick={()=>decide('approve')}>Approve exact action</button>
        <button style={{...button,background:'#555'}} disabled={busy} onClick={()=>decide('reject')}>Reject</button>
        <button style={{...button,background:'#888'}} disabled={busy} onClick={()=>setReview(null)}>Cancel</button></div>
    </div>}
    <button style={{...button,background:'#333'}} disabled={busy} onClick={()=>refresh().catch(error=>setMessage(error.message))}>Refresh records</button>
  </div>
}
