import {useEffect,useRef,useState} from 'react'
import {jsPDF} from 'jspdf'
import {loadEmployeeThirteenthStatement,statementCents} from './employeeThirteenthStatement.js'
const number=new Intl.NumberFormat('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2})
const money=n=>number.format(n/100)
const monthName=s=>new Intl.DateTimeFormat('en-PH',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(s+'-01T00:00:00Z'))
const monthCounts=m=>m.attendanceNeedsReview?['Needs review','Needs review']:!m.hasPayroll?['Not covered','Not covered']:[m.present,m.absent]
const basisNotice='Based on saved basic pay from released cutoffs only. Unreleased or out-of-period earnings are not included.'
const countNotice='Absent means recorded absent, not every day without a time log. Off days and leave are not automatically absences.'
function downloadStatement(r,paid){
  const pdf=new jsPDF({format:'a4'})
  let y=18
  function line(value,{size=10,bold=false,color=[35,30,28]}={}){
    pdf.setFont('helvetica',bold?'bold':'normal').setFontSize(size).setTextColor(...color)
    const lines=pdf.splitTextToSize(String(value),174)
    for(const text of lines){
      if(y>276){pdf.addPage();y=18}
      pdf.text(text,18,y);y+=size>=14?8:5.5
    }
  }
  line("Roma's Donuts",{size:21,bold:true,color:[155,26,34]})
  line('Private employee statement | 13th-month pay',{size:15,bold:true})
  line(r.employeeName,{size:14,bold:true})
  line('Employee code: '+r.employeeCode)
  line('Requested period: '+r.from+' to '+r.to)
  line('Released payroll included: '+r.first+' to '+r.last+' ('+r.basis.length+' cutoffs)')
  line(basisNotice);y+=4
  line('Monthly attendance',{size:14,bold:true})
  for(const m of r.monthly){
    const [p,a]=monthCounts(m)
    line(monthName(m.month)+'   |   Present: '+p+'   |   Absent: '+a)
  }
  line(countNotice);y+=4
  line('Calculation for the covered payroll',{size:14,bold:true})
  line('Total basic pay included: PHP '+money(r.total))
  line('PHP '+money(r.total)+' / 12 = PHP '+money(r.computed)+' computed 13th-month pay')
  line('Less payments confirmed by owner for this coverage: PHP '+money(paid))
  line('Amount still to receive for this coverage: PHP '+money(r.computed-paid),{size:13,bold:true,color:[155,26,34]})
  line('This statement does not certify a bank transfer or cover missing or later earnings.')
  if(r.gaps||r.open) line('Some cutoffs are missing or unreleased. Only the cutoffs below were included.')
  y+=4
  line('Released cutoff details (basic pay)',{size:14,bold:true})
  for(const b of r.basis) line(b.start+' to '+b.end+'   |   PHP '+money(b.cents))
  pdf.save('Romas-13th-Month-'+String(r.employeeCode).replace(/[^A-Za-z0-9-]/g,'')+'-'+r.to+'.pdf')
}
export default function EmployeeThirteenthStatement({client,from,to}){
  const [selected,setSelected]=useState(''),[report,setReport]=useState(null),[paidText,setPaidText]=useState('')
  const [confirmed,setConfirmed]=useState(false),[isLoading,setLoading]=useState(false),[error,setError]=useState('')
  const generation=useRef(0)
  const [directory,setDirectory]=useState({rows:[],error:'',loading:true})
  useEffect(()=>{
    let cancelled=false
    async function loadDirectory(){
      const rows=[]
      try{
        for(let offset=0;offset<5000;offset+=250){
          const {data,error}=await client.from('employee_access').select('id,full_name,employee_code,is_active').order('id').range(offset,offset+249)
          if(error||!Array.isArray(data)) throw Error()
          rows.push(...data)
          if(data.length<250){
            if(!cancelled) setDirectory({rows,error:'',loading:false})
            return
          }
        }
        throw Error()
      }catch{if(!cancelled) setDirectory({rows:[],error:'Could not load the employee directory.',loading:false})}
    }
    void loadDirectory()
    return ()=>{cancelled=true;generation.current++}
  },[client])
  const paid=statementCents(paidText)
  const ready=report?.from===from&&report?.to===to&&report.employeeId===selected
  const attendanceVerified=ready&&!report.monthly.some(m=>m.attendanceNeedsReview)
  const paymentValid=ready&&paid!==null&&paid<=report.computed
  async function view(){
    const seq=++generation.current
    setLoading(true);setError('');setReport(null);setPaidText('');setConfirmed(false)
    try{
      const data=await loadEmployeeThirteenthStatement(client,selected,from,to)
      if(seq===generation.current) setReport({...data,employeeId:selected})
    }catch(e){if(seq===generation.current)setError(e.message||'Could not prepare statement.')}
    finally{if(seq===generation.current)setLoading(false)}
  }
  return <section aria-label="Employee 13th-month statement" style={{border:'1px solid #e4cbbf',borderRadius:10,padding:14,margin:'14px 0'}}>
    <h3 style={{marginTop:0}}>Employee 13th-month statement</h3>
    <p>Preview and download one private PDF to send yourself. This does not notify employees, release pay, or change RCBC.</p>
    <p>Use the From and To dates above. Records must contain full released payroll cutoffs.</p>
    {directory.error&&<p role="alert">{directory.error}</p>}
    <label>Employee <select value={selected} disabled={isLoading||directory.loading} onChange={e=>{setSelected(e.target.value);setReport(null);setError('');setConfirmed(false)}}>
      <option value="">{directory.loading?'Loading employees…':'Choose employee'}</option>
      {[...directory.rows].sort((a,b)=>String(a.full_name).localeCompare(String(b.full_name))).map(e=><option key={e.id} value={e.id}>{e.full_name} ({e.employee_code}){e.is_active===false?' · inactive':''}</option>)}
    </select></label>{' '}
    <button type="button" disabled={!selected||isLoading} onClick={()=>void view()}>{isLoading?'Checking records…':'Preview employee statement'}</button>
    {error&&<p role="alert">{error}</p>}
    {ready&&<div>
      <h4>{report.employeeName} · {report.employeeCode}</h4>
      <p>Requested: {report.from} to {report.to}. Released payroll included: {report.first} to {report.last}.</p>
      <div style={{overflowX:'auto'}}><table><caption>Monthly attendance</caption><thead><tr><th scope="col">Month</th><th scope="col">Present</th><th scope="col">Absent</th></tr></thead><tbody>
        {report.monthly.map(m=>{const [p,a]=monthCounts(m);return <tr key={m.month}><th scope="row">{monthName(m.month)}</th><td>{p}</td><td>{a}</td></tr>})}
      </tbody></table></div>
      <p>{countNotice}</p>
      {!attendanceVerified&&<p role="alert">One or more months could not be matched to released payroll attendance. Resolve the source records before downloading.</p>}
      <p>{basisNotice}</p>
      {(report.gaps||report.open>0)&&<p role="status">Some cutoffs are missing or unreleased. This is not a full-period settlement.</p>}
      <p><strong>₱{money(report.total)} ÷ 12 = ₱{money(report.computed)}</strong> for the included payroll.</p>
      <label>Already paid for this same coverage (₱) <input inputMode="decimal" value={paidText} placeholder="Enter 0 if none" onChange={e=>{setPaidText(e.target.value);setConfirmed(false)}} /></label>
      {paidText&&!paymentValid&&<p role="alert">Enter a valid amount up to the computed pay. Check payment records before continuing.</p>}
      {paymentValid&&<p><strong>Still to receive for this coverage: ₱{money(report.computed-paid)}</strong></p>}
      <p><label><input type="checkbox" disabled={!attendanceVerified||!paymentValid} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} /> I reviewed this employee, the dates and prior payments.</label></p>
      <button type="button" disabled={!attendanceVerified||!paymentValid||!confirmed} onClick={()=>downloadStatement(report,paid)}>Download private PDF</button>
    </div>}
  </section>
}
