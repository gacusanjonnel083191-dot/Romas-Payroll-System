import { useEffect, useRef, useState } from 'react'
import { validCashAmount } from './cashHandover.js'

export default function DailyHandoverEntry({ supabase, today }) {
  const [open, setOpen] = useState(false)
  const [access, setAccess] = useState(null)
  const [date, setDate] = useState(today)
  const [entry, setEntry] = useState({ cash:'', expenses:'', gcash:'', gcashExpenses:'', at:'', notes:'' })
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const request = useRef(null)
  const lock = useRef(false)
  useEffect(() => {
    let current = true
    supabase.rpc('daily_cash_handover_intake', { p_day:date }).then(({data,error}) => {
      if (!current) return
      if (error) { setAccess(null); setStatus(error.message); return }
      setAccess({ ...data, date })
      const last = data?.latest
      setEntry({cash:last?.cash == null ? '' : String(last.cash),expenses:last?.expenses == null ? '' : String(last.expenses),gcash:last?.gcash == null ? '' : String(last.gcash),gcashExpenses:last?.gcash_expenses == null ? '' : String(last.gcash_expenses),at:last?.handover_at ? new Date(new Date(last.handover_at).getTime()+28800000).toISOString().slice(0,16) : '',notes:''})
    })
    return () => { current = false }
  }, [supabase, date, refresh])
  if (!access?.can_submit && !open) return null
  const active = access?.date === date ? access : null
  const last = active?.latest
  const valid = Boolean(active?.can_submit && !last?.owner_confirmed && entry.at.slice(0,10) === date && Number.isFinite(Date.parse(entry.at+':00+08:00')) && Date.parse(entry.at+':00+08:00') <= Date.now() && ['cash','expenses','gcash','gcashExpenses'].every(key => validCashAmount(entry[key])) && (!last || entry.notes.trim()))
  const save = async event => {
    event.preventDefault()
    if (!valid || lock.current) return
    lock.current = true; setSaving(true); setStatus('')
    const payload = { p_day:date,p_previous_id:last?.id || null,p_handover_at:new Date(entry.at+':00+08:00').toISOString(),p_cash:Number(entry.cash),p_expenses:Number(entry.expenses),p_gcash:Number(entry.gcash),p_gcash_expenses:Number(entry.gcashExpenses),p_notes:entry.notes.trim() || null }
    const signature = JSON.stringify(payload)
    try {
      if (request.current?.signature !== signature) request.current = { signature, id:crypto.randomUUID() }
      const {error} = await supabase.rpc('submit_daily_cash_handover', {...payload,p_request_id:request.current.id})
      if (error) throw error
      request.current = null
      setAccess(null); setRefresh(value => value + 1)
      setStatus('Submitted for owner review. This does not post a sale, payment, or expense.')
    } catch(error) { setStatus(error.message || 'Could not submit. Retry without changing the amounts.') }
    finally { lock.current = false; setSaving(false) }
  }
  return <section aria-label="Daily cash handover">
    <button type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>Daily Cash Handover</button>
    {open && <form onSubmit={save}>
      <p>Report what you handed to the owner, the day’s expenses, GCash received, and expenses actually paid via GCash on that date. The GCash fields do not change cash handed over. Enter 0 only when confirmed. Do not include outlet opening floats.</p>
      <label>Business date (Manila) <input required type="date" max={today} value={date} disabled={saving} onChange={e=>{setAccess(null);setStatus('');setDate(e.target.value)}} /></label>
      {!active && <p>Handover details are unavailable until this date is loaded.</p>}
      {last?.owner_confirmed && <p>Owner confirmed. Ask the owner to review any correction.</p>}
      {active?.can_submit && !last?.owner_confirmed && <>
        <label style={{display:'block'}}>Actual handover time (Philippine time) <input required type="datetime-local" value={entry.at} min={date+'T00:00'} max={date+'T23:59'} disabled={saving} onChange={e=>setEntry(value=>({...value,at:e.target.value}))} /></label>
        {Object.entries({cash:'Cash actually handed to owner',expenses:'Total expenses dated this day (all payment methods, not only paid)',gcash:'GCash received',gcashExpenses:'Expenses paid via GCash'}).map(([key,label])=><label key={key} style={{display:'block'}}>{label} <input required type="number" min="0" step="0.01" value={entry[key]} disabled={saving} onChange={e=>setEntry(value=>({...value,[key]:e.target.value}))} /></label>)}
        <label style={{display:'block'}}>{last ? 'Reason for correction' : 'Notes (optional)'} <textarea required={Boolean(last)} maxLength={1000} value={entry.notes} disabled={saving} onChange={e=>setEntry(value=>({...value,notes:e.target.value}))} /></label>
        <button type="submit" disabled={saving || !valid}>{saving ? 'Submitting…' : last ? 'Submit correction' : 'Submit for owner review'}</button>
      </>}
      {status && <p role="status">{status}</p>}
    </form>}
  </section>
}
