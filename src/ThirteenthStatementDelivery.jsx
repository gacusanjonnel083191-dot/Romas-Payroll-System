import {useEffect,useRef,useState} from 'react'
import {statementCents,validStatementPeriod} from './employeeThirteenthStatement.js'
import './thirteenthStatementDelivery.css'

const pesos=new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'})
const money=cents=>pesos.format(cents/100)
const monthLabel=month=>new Intl.DateTimeFormat('en-PH',{year:'numeric',month:'long',timeZone:'UTC'}).format(new Date(month+'-01T00:00:00Z'))
const dateTime=stamp=>new Intl.DateTimeFormat('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}).format(new Date(stamp))
const paidValue=row=>row.previousPaidCents==null?'':(row.previousPaidCents/100).toFixed(2)
const isValidPaid=(value,r)=>value.trim()===''||(statementCents(value)!==null&&statementCents(value)<=r.computedCents)

export function ThirteenthComputation({report,paidCents=null}) {
  return <div className="rd13-delivery-details">
    <p><strong>Released payroll covered:</strong> {report.first} to {report.last}</p>
    {report.partial&&<p className="rd13-delivery-warning"><strong>Partial coverage.</strong> Only the released cutoffs below are included. This is not a full-year settlement.</p>}
    <div className="rd13-delivery-tables">
      <table><caption>Monthly completed workdays</caption><thead><tr><th scope="col">Month</th><th scope="col">Completed workdays</th></tr></thead><tbody>
        {report.months.map(m=><tr key={m.month}><th scope="row">{monthLabel(m.month)}</th><td>{m.covered?m.completedDays:'Not covered'}</td></tr>)}
      </tbody></table>
      <table><caption>Released basic pay by cutoff</caption><thead><tr><th scope="col">Cutoff</th><th scope="col">Basic pay</th></tr></thead><tbody>
        {report.basis.map(p=><tr key={p.from}><th scope="row">{p.from} to {p.to}</th><td>{money(p.basicCents)}</td></tr>)}
      </tbody></table>
    </div>
    <p>Each day counts once if a worked shift has both a time-in and a time-out. Only dates in the included cutoffs count.</p>
    <p className="rd13-delivery-total"><strong>{money(report.totalCents)} total basic pay ÷ 12 = {money(report.computedCents)}</strong> 13th-month pay for this coverage.</p>
    {paidCents==null?<p>Payment status is not confirmed on this statement.</p>:<>
      <p>Less confirmed prior payments for these dates: {money(paidCents)}</p>
      <p><strong>Remaining for these dates: {money(report.computedCents-paidCents)}</strong></p>
    </>}
  </div>
}

export default function ThirteenthStatementDelivery({client,from,to}) {
  const [review,setReview]=useState(null),[paid,setPaid]=useState({}),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('')
  const [confirm,setConfirm]=useState(null)
  const lock=useRef(false)
  const active=review?.from===from&&review?.to===to
  const ready=active?review.rows.filter(row=>!row.report?.error):[]
  const unsent=ready.filter(row=>!row.sentAt)
  const eligible=rows=>rows.length>0&&rows.every(row=>isValidPaid(paid[row.employeeId]??'',row.report))
  async function loadBatch(){
    const {data,error}=await client.rpc('owner_thirteenth_statement_batch',{p_from:from,p_to:to})
    if(error||!Array.isArray(data)) throw Error('Could not compute the batch. Check the selected dates and your owner access.')
    setPaid(Object.fromEntries(data.map(row=>[row.employeeId,paidValue(row)])))
    setReview({from,to,rows:data})
  }
  async function compute(){
    if(lock.current||!validStatementPeriod(from,to))return
    lock.current=true;setBusy(true);setConfirm(null);setReview(null);setError('');setNotice('')
    try{await loadBatch()}
    catch(e){setError(e.message)}
    finally{lock.current=false;setBusy(false)}
  }
  async function publish(){
    if(lock.current||!active||!confirm||!eligible(confirm))return
    lock.current=true;setBusy(true);setError('');setNotice('')
    const reviews=confirm.map(({employeeId,name,code,report,sentAt})=>({employeeId,name,code,report,sentAt,paidCents:statementCents(paid[employeeId]??'')}))
    setConfirm(null)
    try{
      const result=await client.rpc('owner_publish_thirteenth_statements',{p_from:from,p_to:to,p_reviews:reviews})
      if(result.error||!Number.isInteger(result.data)) throw Error('The send could not be confirmed. Compute the batch again and check the Sent status before retrying.')
      setNotice(result.data===0?'No changes. The reviewed statement was already sent.':`${result.data} statement(s) sent to My Payslips. No payments were made or updated.`)
      setReview(null)
      try{await loadBatch()}catch{setError('Sent status could not be refreshed. Compute the batch again to check.')}
    }catch(e){setError(e.message);setReview(null)}
    finally{lock.current=false;setBusy(false)}
  }
  return <section className="rd13-delivery" aria-label="Send employee 13th-month statements">
    <h3>Compute and send 13th-month statements</h3>
    <p>Use the From and To dates above. Compute all active staff from released payroll, review the breakdown, then send to <strong>My Payslips</strong>. This does not release pay, send email, or change RCBC.</p>
    <button type="button" disabled={busy||!validStatementPeriod(from,to)} onClick={()=>void compute()}>{busy?'Working…':'Compute all employee statements'}</button>
    {error&&<p role="alert" className="rd13-delivery-warning">{error}</p>}
    {notice&&<p role="status">{notice}</p>}
    {active&&<>
      <p><strong>{ready.length} ready</strong> · {unsent.length} not yet sent · {review.rows.length-ready.length} skipped</p>
      <p>Inactive staff cannot sign in to receive these. Use the individual PDF for former employees. You can leave prior payment blank if not verified; it will not show as unpaid.</p>
      <button type="button" disabled={busy||!!confirm||!eligible(unsent)} onClick={()=>setConfirm(unsent)}>Send all ({unsent.length} unsent)</button>
      <div style={{overflowX:'auto'}}><table>
        <thead><tr><th scope="col">Employee</th><th scope="col">Computation</th><th scope="col">Confirmed prior payment</th><th scope="col">Delivery</th></tr></thead>
        <tbody>{review.rows.map(row=><tr key={row.employeeId}>
          <th scope="row">{row.name}<br/><small>{row.code}</small></th>
          {row.report?.error?<td colSpan={3}>{row.report.error} Not sent.</td>:<>
            <td><details><summary>{money(row.report.computedCents)} · View calculation</summary><ThirteenthComputation report={row.report} paidCents={statementCents(paid[row.employeeId]??'')}/></details></td>
            <td><input aria-label={`Confirmed payment for ${row.name}`} type="text" inputMode="decimal" placeholder="Unconfirmed" value={paid[row.employeeId]??''} disabled={busy||!!confirm} onChange={e=>setPaid(p=>({...p,[row.employeeId]:e.target.value}))}/>
            {!isValidPaid(paid[row.employeeId]??'',row.report)&&<small role="alert">Enter an amount within this statement’s total.</small>}</td>
            <td>{row.sentAt&&<p>Sent {dateTime(row.sentAt)}</p>}
              <button type="button" disabled={busy||!!confirm||!eligible([row])} onClick={()=>setConfirm([row])}>{row.sentAt?'Send update':'Send'}</button></td>
          </>}
        </tr>)}</tbody>
      </table></div>
      {confirm&&<div role="group" aria-label="Confirm statement delivery" className="rd13-delivery-confirm">
        <p><strong>{confirm.length===1?`Send to ${confirm[0].name}?`:`Send ${confirm.length} statements?`}</strong> Each employee will see only their own calculation in My Payslips.</p>
        <p>Requested period: {from} to {to}. Only released cutoffs are included; this does not make or record a payment.</p>
        <button type="button" disabled={busy} onClick={()=>void publish()}>Confirm send</button>{' '}
        <button type="button" disabled={busy} onClick={()=>setConfirm(null)}>Cancel</button>
      </div>}
    </>}
  </section>
}

export function MyThirteenthStatements({client,sessionToken}) {
  const [state,setState]=useState({loading:true,data:[],error:false})
  useEffect(()=>{
    let cancelled=false
    if(!sessionToken){setState({loading:false,data:[],error:true});return}
    setState({loading:true,data:[],error:false})
    void (async()=>{
      try{
        const {data,error}=await client.rpc('employee_get_thirteenth_statements',{p_session_token:sessionToken})
        if(error||!Array.isArray(data)) throw Error()
        if(!cancelled)setState({loading:false,data,error:false})
      }catch{if(!cancelled)setState({loading:false,data:[],error:true})}
    })()
    return()=>{cancelled=true}
  },[client,sessionToken])
  return <section className="rd13-delivery" aria-label="My 13th-month pay statements">
    <h3>My 13th-month pay statements</h3>
    {state.loading?<p>Loading statements…</p>:state.error?<p role="alert">Could not load your 13th-month statements. Reopen My Payslips or sign in again.</p>:state.data.length===0?<p>No 13th-month statements have been sent to you.</p>:state.data.map(r=><details key={r.first+':'+r.last}>
      <summary>{r.first} to {r.last} · {money(r.computedCents)}{r.partial?' · Partial coverage':''}</summary>
      <p>{r.name} · {r.code} · Sent {dateTime(r.sentAt)}</p>
      <ThirteenthComputation report={r} paidCents={r.paidCents}/>
    </details>)}
  </section>
}
