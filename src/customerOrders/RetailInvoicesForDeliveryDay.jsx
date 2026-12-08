import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {callStaffOrdering} from './staffApi.mjs'
import {downloadRetailInvoiceWord} from './retailInvoiceWord.mjs'

const manilaDay = value => {
  if (!value) return ''
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone:'Asia/Manila', year:'numeric', month:'2-digit', day:'2-digit',
  }).formatToParts(new Date(value))
  const part = type => parts.find(item => item.type === type)?.value || ''
  return `${part('year')}-${part('month')}-${part('day')}`
}
const money = value => `₱${Number(value || 0).toLocaleString('en-PH', {minimumFractionDigits:2, maximumFractionDigits:2})}`

export default function RetailInvoicesForDeliveryDay({client, serviceUrl, publishableKey, day, search = ''}) {
  const [invoices,setInvoices] = useState([])
  const [hasMore,setHasMore] = useState(false)
  const [loading,setLoading] = useState(true)
  const [printingId,setPrintingId] = useState('')
  const [error,setError] = useState('')
  const [printError,setPrintError] = useState('')
  const requestSeq = useRef(0)
  const activeRequest = useRef(false)
  const expanded = useRef(false)
  const load = useCallback(async (offset = 0, background = false) => {
    if (background && (activeRequest.current || expanded.current)) return
    activeRequest.current = true
    const seq = ++requestSeq.current
    if (!background) setLoading(true)
    try {
      const result = await callStaffOrdering(client,serviceUrl,publishableKey,'staff-retail-invoices',{day,offset})
      if (seq !== requestSeq.current) return
      setInvoices(previous => offset ? [...previous,...result.retailInvoices] : result.retailInvoices)
      expanded.current = offset > 0
      setHasMore(result.hasMore)
      setError('')
    } catch (failure) {
      if (seq === requestSeq.current) setError(failure.message || 'Online customer invoices could not be loaded.')
    } finally {
      if (seq === requestSeq.current) {
        activeRequest.current = false
        setLoading(false)
      }
    }
  },[client,serviceUrl,publishableKey,day])

  useEffect(() => {
    void load()
    const refreshIfVisible = () => { if (document.visibilityState === 'visible') void load(0,true) }
    const timer = window.setInterval(refreshIfVisible,20000)
    document.addEventListener('visibilitychange',refreshIfVisible)
    return () => {
      requestSeq.current++
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange',refreshIfVisible)
    }
  },[load])

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase()
    return invoices.filter(invoice => !term || `${invoice.invoice_number} ${invoice.customer_name} ${manilaDay(invoice.scheduled_at)}`.toLowerCase().includes(term))
  },[invoices,search])

  async function print(invoice) {
    if (printingId) return
    setPrintingId(invoice.id);setPrintError('')
    try {
      const result = await callStaffOrdering(client,serviceUrl,publishableKey,'staff-get',{orderId:invoice.order_id})
      const current = result.order?.retailInvoice
      if (current?.id !== invoice.id || current.status !== 'active')
        throw new Error('This online invoice is no longer active. Refresh the list.')
      await downloadRetailInvoiceWord(current)
    } catch (failure) { setPrintError(failure.message || 'The invoice could not be printed.') }
    finally { setPrintingId('') }
  }

  return <section aria-label="Online customer invoices" style={{background:'#fff9e9',border:'2px solid #f5c644',borderRadius:14,padding:14,marginBottom:12}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,flexWrap:'wrap'}}>
      <div><strong style={{color:'#8a3e00',fontSize:14}}>Online customer invoices for printing</strong>
        <p style={{margin:'4px 0 0',fontSize:11,color:'#684b24'}}>Accepted website orders by scheduled delivery or pickup date (Philippine time). Print these separately from the reseller Print All batch.</p></div>
      <button type="button" onClick={() => void load()} disabled={loading} style={{border:0,borderRadius:8,padding:'7px 11px',cursor:'pointer'}}>Refresh</button>
    </div>
    {error && <p role="alert" style={{color:'#a71919',fontSize:12}}>{error}</p>}
    {printError && <p role="alert" style={{color:'#a71919',fontSize:12}}>{printError}</p>}
    {loading && <p style={{fontSize:12}}>Loading online invoices…</p>}
    {!loading && !error && (visible.length ? <div className="romas-record-grid" style={{marginTop:10}}>{visible.map(invoice => <div className="romas-record-card" key={invoice.id} style={{background:'white',border:'1px solid #eabf6f',borderRadius:10,padding:12}}>
      <div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}><div><strong>{invoice.invoice_number}</strong><div style={{color:'#a51d20',fontWeight:700}}>{invoice.customer_name}</div><small>Scheduled: {new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(invoice.scheduled_at))}</small></div><strong>{money(invoice.total)}</strong></div>
      <button type="button" onClick={() => void print(invoice)} disabled={Boolean(printingId)} style={{background:'#4a90d9',color:'white',border:0,borderRadius:7,padding:'7px 13px',fontWeight:700,cursor:'pointer',marginTop:10}}>{printingId === invoice.id ? 'Preparing…' : 'PRINT online invoice'}</button>
    </div>)}</div> : <p style={{margin:'10px 0 0',fontSize:12,color:'#76554d'}}>{search.trim() ? 'No matching online invoices in the loaded results.' : day === 'all' ? 'No active online customer invoices.' : `No accepted online invoices for ${day}.`}</p>)}
    {!loading && !error && hasMore && <button type="button" onClick={() => void load(invoices.length)}>Load more online invoices</button>}
  </section>
}
