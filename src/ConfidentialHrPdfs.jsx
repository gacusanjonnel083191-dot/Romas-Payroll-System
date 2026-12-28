import {useEffect,useState} from 'react'
const bucket='confidential-hr-pdfs', table='confidential_hr_pdfs'
const cols='id,file_name,viewer_id,print_requested,ready,created_at'
const box={padding:16,border:'1px solid #e7d0cd',borderRadius:12,background:'white',marginBottom:14}
const btn={padding:'8px 12px',borderRadius:8,border:'1px solid #892721',background:'white',color:'#761f1b',fontWeight:700}
function checked(r){if(r.error)throw r.error;return r.data}
export function ConfidentialHrPrintNotice({client,userId,onOpen}){
 const [active,setActive]=useState(false)
 useEffect(()=>{let valid=true;setActive(false)
  if(userId)client.rpc('has_confidential_hr_print_request').then(r=>{if(valid)setActive(!r.error&&r.data===true)})
  return ()=>{valid=false}
 },[client,userId])
 return active?<aside aria-label="Private management note" style={box}>
  <strong>From Management</strong><p>Please print the assigned signed attendance letters. Give each employee only their own letter.</p>
  <button type="button" style={btn} onClick={onOpen}>Open assigned letters</button>
 </aside>:null
}
export default function ConfidentialHrPdfs({client,userId,owner}){
 const [rows,setRows]=useState([]),[staff,setStaff]=useState([]),[viewer,setViewer]=useState('')
 const [file,setFile]=useState(null),[note,setNote]=useState(false),[busy,setBusy]=useState(false)
 const [status,setStatus]=useState(''),[pdf,setPdf]=useState(null)
 const list=()=>client.from(table).select(cols).order('created_at',{ascending:false})
 const refresh=async()=>setRows(checked(await list())||[])
 useEffect(()=>{let valid=true
  Promise.all([list(),owner?client.rpc('list_confidential_hr_pdf_viewers'):Promise.resolve({data:[]})]).then(([a,b])=>{
   if(!valid)return
   if(a.error||b.error){setStatus('Could not load private HR PDFs.');return}
   setRows(a.data||[]);setStaff(b.data||[])
  })
  return ()=>{valid=false}
 },[client,userId,owner])
 useEffect(()=>()=>{if(pdf)URL.revokeObjectURL(pdf.url)},[pdf])
 async function upload(e){
  e.preventDefault();if(!owner||!file||busy)return
  const form=e.currentTarget
  setStatus('');setBusy(true)
  let id
  try{
   if(!/\.pdf$/i.test(file.name)||file.size>5242880||String.fromCharCode(...new Uint8Array(await file.slice(0,5).arrayBuffer()))!=='%PDF-')
    throw new Error('Choose a valid PDF up to 5 MB.')
   id=crypto.randomUUID()
   checked(await client.from(table).insert({id,file_name:file.name,viewer_id:viewer||null,print_requested:!!viewer&&note}))
   checked(await client.storage.from(bucket).upload(id+'.pdf',file,{contentType:'application/pdf',upsert:false,cacheControl:'0'}))
   checked(await client.from(table).update({ready:true}).eq('id',id).select('id').single())
   form.reset();setFile(null);setViewer('');setNote(false)
   await refresh();setStatus('Private PDF saved.')
  }catch(error){
   if(id){const row=await client.from(table).select('ready').eq('id',id).maybeSingle()
    if(!row.error && row.data && !row.data.ready){
     const clean=await client.storage.from(bucket).remove([id+'.pdf'])
     if(!clean.error)await client.from(table).delete().eq('id',id)
    }
   }
   setStatus(error instanceof Error?error.message:'Upload could not be verified. Refresh before retrying.')
  }finally{setBusy(false)}
 }
 async function open(row){
  setBusy(true);setStatus('');setPdf(null)
  try{const data=checked(await client.storage.from(bucket).download(row.id+'.pdf'))
   setPdf({url:URL.createObjectURL(new Blob([data],{type:'application/pdf'})),name:row.file_name})
  }catch{setStatus('This PDF could not be opened. Confirm that you still have access.')}
  finally{setBusy(false)}
 }
 async function change(row,next,request){
  setBusy(true);setStatus('');setPdf(null)
  try{checked(await client.from(table).update({viewer_id:next||null,print_requested:!!next&&request}).eq('id',row.id).select('id').single());await refresh();setStatus('PDF access updated.')}
  catch{setStatus('Could not update access. Please refresh and try again.')}
  finally{setBusy(false)}
 }
 const options=staff.map(v=><option key={v.id} value={v.id}>{v.full_name}</option>)
 return <section style={box} aria-label="Confidential HR PDFs">
  <h3>Confidential HR PDFs</h3><p>Only the owner and the specifically assigned supervisor can open a file.</p>
  {owner&&<form onSubmit={upload} style={{display:'flex',alignItems:'end',gap:12,flexWrap:'wrap'}}>
   <label>PDF (up to 5 MB)<br/><input type="file" accept=".pdf,application/pdf" required onChange={e=>setFile(e.target.files?.[0]||null)}/></label>
   <label>Who can view and print?<br/><select value={viewer} onChange={e=>{setViewer(e.target.value);if(!e.target.value)setNote(false)}}><option value="">Owner only</option>{options}</select></label>
   <label><input type="checkbox" checked={note} disabled={!viewer} onChange={e=>setNote(e.target.checked)}/> Request printing with a private note from Management</label>
   <button style={btn} disabled={busy||!file}>Upload private PDF</button>
  </form>}
  {status&&<p role="status">{status}</p>}
  {pdf&&<div style={box}><strong>{pdf.name}</strong> <a href={pdf.url} target="_blank" rel="noopener noreferrer">Open PDF to print</a> · <a href={pdf.url} download={pdf.name}>Download PDF</a> <button type="button" style={btn} onClick={()=>setPdf(null)}>Close PDF</button></div>}
  {rows.length===0?<p>No private PDFs are available to you.</p>:<ul style={{paddingLeft:20}}>
   {rows.map(r=><li key={r.id} style={{marginBottom:12,overflowWrap:'anywhere'}}>
    <strong>{r.file_name}</strong>{' '}
    {r.ready?<button type="button" style={btn} disabled={busy} onClick={()=>open(r)}>View / print</button>:<span>Upload not published</span>}
    {r.print_requested&&<span> · Print requested</span>}
    {owner&&<div><label>Assigned viewer: <select aria-label={'Viewer for '+r.file_name} value={r.viewer_id||''} disabled={busy||!r.ready} onChange={e=>change(r,e.target.value,false)}>
     <option value="">Owner only</option>{options}{r.viewer_id&&!staff.some(s=>s.id===r.viewer_id)&&<option value={r.viewer_id}>Inactive viewer</option>}
    </select></label>{' '}<button type="button" style={btn} disabled={busy||!r.ready||!r.viewer_id} onClick={()=>change(r,r.viewer_id,!r.print_requested)}>{r.print_requested?'Clear print note':'Request printing'}</button></div>}
   </li>)}
  </ul>}
 </section>
}
