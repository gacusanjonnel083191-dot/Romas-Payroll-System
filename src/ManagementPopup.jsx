import {useEffect,useRef,useState} from 'react'
import {acknowledgeManagementPopup,loadManagementPopup} from './managementPopupRules.js'
import './managementPopup.css'

export default function ManagementPopup({client,adminId}){
 const [notice,setNotice]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(false)
 const dialog=useRef(null)
 useEffect(()=>{let active=true
  setNotice(null)
  loadManagementPopup(client,adminId).then(n=>{if(active)setNotice(n)}).catch(()=>{})
  return ()=>{active=false}
 },[client,adminId])
 useEffect(()=>{
  const el=dialog.current
  if(!el || !notice || notice.admin_user_id!==adminId)return
  if(!el.open)el.showModal()
  return ()=>{if(el.open)el.close()}
 },[notice,adminId])
 if(!notice||notice.admin_user_id!==adminId)return null
 async function confirm(){
  if(busy)return
  setBusy(true);setError(false)
  try{if(await acknowledgeManagementPopup(client,adminId,notice)){setNotice(null)}else{setError(true)}}
  catch{setError(true)}
  finally{setBusy(false)}
 }
 return <dialog ref={dialog} className="roma-management-popup" aria-labelledby="roma-management-popup-title" aria-describedby="roma-management-popup-text" onCancel={e=>{e.preventDefault();if(!busy)setNotice(null)}}>
  <h2 id="roma-management-popup-title">{notice.title||'From Management'}</h2>
  <p id="roma-management-popup-text">{notice.message}</p>
  {error&&<p role="alert">Could not mark this as read. Please try again.</p>}
  <div className="roma-management-popup-actions">
   <button type="button" disabled={busy} onClick={()=>setNotice(null)}>Close for now</button>
   <button type="button" disabled={busy} onClick={confirm}>{busy?'Saving…':'Mark as read'}</button>
  </div>
 </dialog>
}
