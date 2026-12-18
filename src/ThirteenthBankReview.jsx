import {useEffect,useRef,useState} from 'react'
import {readThirteenthSources} from './thirteenthBankReview.js'

export default function ThirteenthBankReview({client}) {
  const defaultYear=Number(new Intl.DateTimeFormat('en',{timeZone:'Asia/Manila',year:'numeric'}).format(new Date()))
  const [year,setYear]=useState(defaultYear)
  const [result,setResult]=useState(null)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const sequence=useRef(0)
  useEffect(()=>()=>{sequence.current++},[])
  async function check() {
    const request=++sequence.current
    setResult(null);setMessage('');setBusy(true)
    try {
      const summary=await readThirteenthSources(client,Number(year))
      if(request===sequence.current) setResult(summary)
    } catch(error) {
      if(request===sequence.current) setMessage(error.message || 'Could not complete the payroll source check.')
    } finally {
      if(request===sequence.current) setBusy(false)
    }
  }
  return <section aria-label="13th-month bank preparation" style={{border:'1px solid #d7cdbd',background:'#fffdf8',borderRadius:10,padding:14,marginBottom:16,color:'#222'}}>
    <h3 style={{margin:'0 0 8px'}}>13th-month bank preparation</h3>
    <p style={{margin:'0 0 10px'}}>Review payroll coverage and any 13th-month amounts recorded in final pay. This check does not calculate an upload amount or record a payment.</p>
    <label>Payroll year <input type="number" min="2000" max="2100" value={year} disabled={busy} onChange={e=>{setYear(e.target.value);setResult(null);setMessage('')}} style={{width:96,marginRight:10}} /></label>
    <button type="button" disabled={busy} onClick={check}>{busy?'Checking…':'Check payroll sources'}</button>
    {message && <p role="alert" style={{color:'#921919'}}>{message}</p>}
    {result && <div role="status">
      <ul>
        <li>{result.cutoffCount} released cutoffs; coverage: {result.firstStart ?? 'no released payroll'} to {result.lastEnd ?? 'no released payroll'}.</li>
        {!result.coversYear && <li>The app does not show released payroll covering both ends of the year. Reconcile missing months and the year-end cutoff separately.</li>}
        {result.unreleasedCount>0 && <li>{result.unreleasedCount} payroll rows are not fully released.</li>}
        {result.crossYearCount>0 && <li>{result.crossYearCount} rows cross a year boundary. Verify the basic pay earned within the selected year.</li>}
        {result.missingBasisCount>0 && <li>{result.missingBasisCount} released rows show basic pay but do not have a positive verified 13th-month basis recorded. Reconcile the underlying pay; do not use zero as a substitute.</li>}
        <li>{result.finalPayOverlapCount} final-pay records include a 13th-month amount. Verify credit before treating any amount as paid.</li>
      </ul>
      {Number(year)===2026 && <p><strong>2026 split:</strong> Through May 25 is paid separately. From May 26 onward is prepared for RCBC. Reconcile prior credits against the correct portion.</p>}

    </div>}
    <div style={{marginTop:12}}>
      <button type="button" disabled aria-describedby="rcbc-download-locked" style={{minHeight:40,cursor:'not-allowed',opacity:.65}}>Download RCBC Excel</button>
      <p id="rcbc-download-locked" style={{margin:'6px 0 0'}}>Locked until December earnings and prior 13th-month credits are reconciled and the payout batch is approved. No file is generated from an estimate.</p>
    </div>
  </section>
}
