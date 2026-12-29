import React, { useCallback, useEffect, useState } from 'react'
import { philippineAnnouncementTime } from './announcementScheduleTime.js'

const postingTime = new Intl.DateTimeFormat('en-PH', {
 timeZone:'Asia/Manila', dateStyle:'medium', timeStyle:'short'
})
export default function AnnouncementScheduler({ client, title, content, onScheduled, notify, buttonStyle, inputStyle }) {
 const [open,setOpen] = useState(false)
 const [when,setWhen] = useState('')
 const [rows,setRows] = useState([])
 const [error,setError] = useState('')
 const [busy,setBusy] = useState(false)
 const refresh = useCallback(async () => {
  const { data,error } = await client.rpc('owner_list_scheduled_announcements')
  setError(error ? 'Could not load scheduled announcements.' : '')
  if (!error) setRows(data || [])
 },[client])
 useEffect(()=>{ refresh() },[refresh])
 async function schedule() {
  const cleanTitle=title.trim(), cleanContent=content.trim(), instant=philippineAnnouncementTime(when)
  if (!cleanTitle || !cleanContent) return notify('Please enter a title and message.','red')
  if (cleanTitle.length>200 || cleanContent.length>10000) return notify('Use up to 200 characters for the title and 10,000 for the message.','red')
  if (!instant || Date.parse(instant)<=Date.now()) return notify('Choose a future date and time.','red')
  const label=postingTime.format(new Date(instant))
  if (!window.confirm('Schedule this announcement for '+label+' Philippine time? It will publish to the existing public feed.')) return
  setBusy(true)
  try {
   const { data,error }=await client.rpc('owner_schedule_announcement',{p_title:cleanTitle,p_content:cleanContent,p_scheduled_for:instant})
   if (error || !data) return notify('Unable to confirm the schedule. Refresh the scheduled list before retrying.','red')
   onScheduled()
   setWhen('')
   setOpen(false)
   notify('Scheduled for '+label+' Philippine time.')
   await refresh()
  } finally { setBusy(false) }
 }
 async function cancel(id) {
  if (!window.confirm('Cancel this scheduled announcement?')) return
  setBusy(true)
  try {
   const { data,error }=await client.rpc('owner_cancel_scheduled_announcement',{p_id:id})
   if (error || !data) notify('Not canceled. It may have already been posted.','red')
   else notify('Scheduled announcement canceled.')
   await refresh()
  } finally { setBusy(false) }
 }
 return <div style={{marginTop:8}}>
  <button type="button" style={buttonStyle} aria-expanded={open} onClick={()=>setOpen(!open)}>Schedule for later</button>
  {open && <div style={{marginTop:8}}>
   <label htmlFor="announcement-publish-time">Post date and time (Philippine time)</label>
   <input id="announcement-publish-time" type="datetime-local" value={when} onChange={e=>setWhen(e.target.value)} style={inputStyle} />
   <button type="button" disabled={busy} style={buttonStyle} onClick={schedule}>Confirm schedule</button>
  </div>}
  <section aria-label="Scheduled announcements" style={{marginTop:16}}>
   <strong>Scheduled announcements</strong>{' '}
   <button type="button" disabled={busy} onClick={refresh}>Refresh</button>
   {error && <p role="status">{error}</p>}
   {!error && !rows.length && <p>No announcements scheduled.</p>}
   {rows.map(row=><div key={row.id} style={{display:'flex',flexWrap:'wrap',gap:8,marginTop:8}}>
    <span>{row.title} · {postingTime.format(new Date(row.scheduled_for))} PHT</span>
    <button type="button" disabled={busy} onClick={()=>cancel(row.id)}>Cancel</button>
   </div>)}
  </section>
 </div>
}
