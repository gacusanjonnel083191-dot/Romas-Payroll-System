import { useCallback, useEffect, useState } from 'react'
import { writeRCBCGenerator } from './rcbcGenerator.js'

const labels = { generated:'File generated', submitted:'Awaiting bank confirmation', failed:'Transfer failed', void:'Unsubmitted file voided' }
const panel = {background:'white',border:'1px solid #ddd',borderRadius:10,padding:14,marginBottom:14}
const fields = {display:'flex',gap:8,flexWrap:'wrap',alignItems:'center'}
const button = {padding:'6px 10px',borderRadius:5,border:'1px solid #aaa',background:'white',cursor:'pointer'}
const input = {padding:6,maxWidth:'100%',boxSizing:'border-box'}

export default function CashlessPayments({client,loadExcel,formatMoney,canProcess}) {
 const [rows,setRows]=useState([])
 const [totals,setTotals]=useState(null)
 const [offset,setOffset]=useState(0)
 const [revision,refresh]=useState(0)
 const [message,setMessage]=useState('')
 const [busy,setBusy]=useState(false)
 const [selected,setSelected]=useState(null)
 const [action,setAction]=useState('')
 const [history,setHistory]=useState([])
 const [form,setForm]=useState({})
 const reload=useCallback(()=>refresh(v=>v+1),[])
 useEffect(()=>{
  let active=true
  setRows([])
  Promise.all([client.rpc('cashless_advance_page',{p_offset:offset}),client.rpc('cashless_advance_totals')])
   .then(([page,summary])=>{
    if(active){setRows(page.data||[]);setTotals(summary.data);if(page.error||summary.error)setMessage((page.error||summary.error).message)}
   }).catch(error=>{if(active)setMessage(error.message)})
  return ()=>{active=false}
 },[client,offset,revision])
 function edit(key,value){setForm(v=>({...v,[key]:value}))}
 async function select(row,next){
  setMessage('');setSelected(row.id);setAction(next);setHistory([])
  setForm({reference:'',evidence:'',credit:next==='repay'?row.collectible:(row.amount-row.credited).toFixed(2),installments:row.installments,date:''})
  if(next==='history'){
   setBusy(true)
   try {
    const {data,error}=await client.rpc('cashless_advance_history',{p_id:row.id})
    if(error)throw error
    setHistory(data)
   } catch(error){setMessage(error.message)}finally{setBusy(false)}
  }
 }
 async function process(row){
  if(busy)return
  setBusy(true);setMessage('')
  try {
   const excel=action==='export'?await loadExcel():null
   const attempt=action==='export'&&row.state!=='generated'?crypto.randomUUID():row.attempt
   const {data,error}=action==='repay'?await client.rpc('record_advance_repayment',{p_obligation:row.id,p_amount:form.credit,p_reference:form.reference,p_evidence:form.evidence,p_date:form.date}):await client.rpc('cashless_advance_event',{
    p_obligation:row.id,p_revision:row.bank_revision,p_attempt:attempt,p_action:action,p_reference:form.reference||null,
    p_evidence:form.evidence||null,p_credit:action==='credit'?form.credit:null,
    p_installments:action==='credit'?Number(form.installments):null,p_date:action==='credit'?form.date:null
   })
   if(error)throw error
   if(excel)writeRCBCGenerator(excel,[data],attempt,`RCBC_Generator_Input_${attempt}.xlsx`)
   setSelected(null);setMessage(action==='export'?'Workbook prepared for the RCBC Employee Payments Client Program.':'Bank record updated.')
  } catch(error){setMessage(error.message)}finally{setBusy(false);reload()}
 }
 return <section style={panel}>
  <h3>Cash advance disbursements</h3>
  {totals&&<div style={{...fields,gap:16,marginBottom:12}}>{[
   ['Approved',totals.approved],['Confirmed credits',totals.credited],['Pending disbursement',totals.outstanding],
   ['Employee receivables',totals.receivable],['Repaid',totals.repaid]
  ].map(([label,value])=><div key={label}><small>{label}</small><br/><strong>{formatMoney(value)}</strong></div>)}</div>}
  <div style={fields}><button style={button} disabled={busy} onClick={reload}>Refresh</button>
  {offset>0&&<button style={button} disabled={busy} onClick={()=>setOffset(offset-50)}>Previous 50</button>}
  {rows.length===50&&<button style={button} disabled={busy} onClick={()=>setOffset(offset+50)}>Next 50</button>}</div>
  <p role="status">{message}</p>
  {!rows.length&&<p>No approved cash advances on this page.</p>}
  {rows.map(row=>{
   const balance=Number(row.amount)-Number(row.credited)
   const state=balance===0?'Paid':labels[row.state]||(row.credited>0?'Partially paid':'Approved')
   const actions=[['history','Payment history']]
   if(canProcess && balance>0){
    if(row.state!=='submitted')actions.push(['export',row.state==='generated'?'Download existing file':'Review and generate file'])
    if(row.state==='generated')actions.push(['submit','Record submission'],['void','Void unsubmitted file'])
    if(row.state==='submitted')actions.push(['credit','Confirm bank result'],['fail','Record failed transfer'])
   }
   if(canProcess && row.collectible>0)actions.push(['repay','Record bank repayment'])
   return <article key={row.id} style={{borderTop:'1px solid #ddd',padding:'10px 0'}}>
    <strong>{row.full_name}</strong> · {row.employee_code} · {state}
    <p>Approved {formatMoney(row.amount)} · Credited {formatMoney(row.credited)} · Outstanding {formatMoney(balance)}</p>
    <p>Collectible {formatMoney(row.collectible||0)} · Remaining installments {row.installments_remaining||0}</p>
    <p>{row.bank_name||'Missing bank'} · {row.bank_account_name||'Missing account holder'} · {row.last_four?'•••• '+row.last_four:'Missing account number'}</p>
    {row.attempt&&<p>File reference {row.attempt}{row.submitted_ref&&' · Submission '+row.submitted_ref}</p>}
    <div style={fields}>{actions.map(([key,label])=><button style={button} key={key} disabled={busy} onClick={()=>select(row,key)}>{label}</button>)}</div>
    {selected===row.id&&(action==='history'?<ol>{history.map(h=><li key={h.id}>{new Date(h.occurred_at).toLocaleString()} · {h.action} · {h.actor} {h.after_state?.reference} {h.evidence}</li>)}</ol>:
     <form onSubmit={event=>{event.preventDefault();process(row)}} style={{marginTop:10}}>
      <p>{{repay:'Verify the incoming repayment against the company bank statement.',export:'Approve the displayed beneficiary and outstanding amount for export.',credit:'Verify the bank’s final result for this attempt, including the outcome of any unpaid remainder. Review the remaining repayment schedule.',fail:'Verify that the bank credited zero and closed this attempt.',void:'Verify the file was never submitted and retire every copy.',submit:'Record the bank submission receipt.'}[action]}</p>
      <div style={fields}>
      {action!=='export'&&<><label>Bank or case reference <input style={input} required value={form.reference} onChange={e=>edit('reference',e.target.value)}/></label><label>Supporting evidence reference <input style={input} required value={form.evidence} onChange={e=>edit('evidence',e.target.value)}/></label></>}
      {['credit','repay'].includes(action)&&<><label>Credited amount <input style={input} required type="number" step=".01" min=".01" max={action==='repay'?row.collectible:balance} value={form.credit} onChange={e=>edit('credit',e.target.value)}/></label><label>Credit date <input style={input} required type="date" value={form.date} onChange={e=>edit('date',e.target.value)}/></label></>}
      {action==='credit'&&<><label>Remaining installments <input style={input} required type="number" min="1" value={form.installments} onChange={e=>edit('installments',e.target.value)}/></label></>}
      <button style={button} disabled={busy}>Confirm</button><button style={button} type="button" disabled={busy} onClick={()=>setSelected(null)}>Close</button></div>
     </form>)}
   </article>
  })}
 </section>
}
