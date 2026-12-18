import {useRef,useState} from 'react'
import {downloadApprovedThirteenthBatch,loadApprovedThirteenthBatch} from './approvedThirteenthRCBC.js'
const fmt=n=>new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(n)
const downloadKey='roma-13th-2026-partial-may26-dec10-downloaded'
export default function ApprovedThirteenthDownload({client,loadXLSX}){
  const [batch,setBatch]=useState(null)
  const [confirmed,setConfirmed]=useState(false)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const lock=useRef(false)
  async function act(download){
    if(lock.current||(download&&!confirmed))return
    lock.current=true;setBusy(true);setError('');setMessage('');setConfirmed(false)
    if(!download)setBatch(null)
    try{
      if(download&&localStorage.getItem(downloadKey)&&!window.confirm('This browser already downloaded this batch. Check RCBC first. Download another copy only if you will not submit a duplicate.'))return
      const verified=await loadApprovedThirteenthBatch(client)
      if(!download){
        setBatch({bankFingerprint:verified.bankFingerprint,totalCentavos:verified.totalCentavos,rows:verified.rows.map(r=>({code:r.employeeCode,name:r.bankAccountName,last4:r.bankAccount.slice(-4),amount:r.netPay}))})
        return
      }
      if(!batch||batch.bankFingerprint!==verified.bankFingerprint){
        setBatch(null)
        throw new Error('Bank details changed after review. Open the batch again and check the accounts.')
      }
      const XLSX=await loadXLSX()
      downloadApprovedThirteenthBatch(XLSX,verified)
      try{localStorage.setItem(downloadKey,'yes')}catch{}
      setMessage('Excel downloaded. Convert it in the RCBC Payroll Generator. Nothing was uploaded or marked paid.')
    }catch(e){setError(e.message||'The Excel could not be prepared. No payment was made.')}
    finally{lock.current=false;setBusy(false)}
  }
  return <div style={{marginTop:14,padding:14,borderRadius:8,border:'1px solid #ddcdb7'}}>
    <h4 style={{margin:'0 0 8px'}}>Approved partial RCBC batch</h4>
    <p>May 26 to December 10, 2026 only. The owner, employees already settled, and staff without valid RCBC details are not included. Pay other periods separately.</p>
    <button type="button" disabled={busy} onClick={()=>void act(false)}>Review May 26–Dec 10 batch</button>
    {batch&&<div>
      <p><strong>{batch.rows.length} employees · {fmt(batch.totalCentavos/100)}</strong></p>
      <div style={{overflowX:'auto',maxHeight:260}}><table style={{width:'100%',textAlign:'left'}}><thead><tr><th scope="col">Employee</th><th scope="col">Account holder</th><th scope="col">Last 4</th><th scope="col">13th-month amount</th></tr></thead><tbody>
        {batch.rows.map(r=><tr key={r.code}><td>{r.code}</td><td>{r.name}</td><td>{r.last4}</td><td>{fmt(Number(r.amount))}</td></tr>)}
      </tbody></table></div>
      <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> I reviewed the accounts and amounts, and this batch has not already been submitted or paid.</label>
    </div>}
    <p><button type="button" disabled={busy||!confirmed||!batch} onClick={()=>void act(true)}>{busy?'Checking…':'Download RCBC Excel'}</button></p>
    {error&&<p role="alert" style={{color:'#921919'}}>{error}</p>}
    {message&&<p role="status">{message}</p>}
  </div>
}
