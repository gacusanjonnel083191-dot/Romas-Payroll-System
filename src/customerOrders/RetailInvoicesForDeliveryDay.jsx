import {useCallback, useEffect, useMemo, useState} from 'react'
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
  const [invoiceCount,setInvoiceCount] = useState(0)
  const [loading,setLoading] = useState(true)
  const [printingId,setPrintingId] = useState('')
  const [error,setError] = useState('')
  const load = useCallback(async () => {
    try {
      const result = await callStaffOrdering(client,serviceUrl,publishableKey,'staff-list')
      setInvoices(result.retailInvoices || [])
      setInvoiceCount(result.retailInvoiceCount || 0)
      setError('')
    } catch (failure) {
      setError(failure.message || 'Online customer invoices could not be loaded.')
    } finally { setLoading(false) }
  },[client,serviceUrl,publishableKey])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 20000)
    const onVisibility = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange',onVisibility)
    return () => { window.clearInterval(timer);document.removeEventListener('visibilitychange',onVisibility) }
  },[load])

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase()
    return invoices.filter(invoice => invoice.status === 'active')
      .filter(invoice => term || day === 'all' || manilaDay(invoice.scheduled_at) === day)
      .filter(invoice => !term || `${invoice.invoice_number} ${invoice.customer_name} ${manilaDay(invoice.scheduled_at)}`.toLowerCase().includes(term))
      .sort((a,b) => Date.parse(b.scheduled_at) - Date.parse(a.scheduled_at))
  },[invoices,day,search])

  async function print(invoice) {
    if (printingId) return
    setPrintingId(invoice.id);setError('')
    try {
      const result = await callStaffOrdering(client,serviceUrl,publishableKey,'staff-get',{orderId:invoice.order_id})
      const current = result.order?.retailInvoice
      if (current?.id !== invoice.id || current.status !== 'active')
        throw new Error('This online invoice is no longer active. Refresh the list.')
      await downloadRetailInvoiceWord(current)
    } catch (failure) { setError(failure.message || 'The invoice could not be printed.') }
    finally { setPrintingId('') }
  }

  return <section aria-label="Online customer invoices" style={{background:'#fff9e9',border:'2px solid #f5c644',borderRadius:14,padding:14,marginBottom:12}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,flexWrap:'wrap'}}>
      <div><strong style={{color:'#8a3e00',fontSize:14}}>Online customer invoices for printing</strong>
        <p style={{margin:'4px 0 0',fontSize:11,color:'#684b24'}}>Accepted website orders for the selected delivery day. Print these separately from the reseller Print All batch.</p></div>
      <button type="button" onClick={() => void load()} disabled={loading} style={{border:0,borderRadius:8,padding:'7px 11px',cursor:'pointer'}}>Refresh</button>
    </div>
    {error && <p role="alert" style={{color:'#a71919',fontSize:12}}>{error}</p>}
    {loading && <p style={{fontSize:12}}>Loading online invoices…</p>}
    {!loading && invoiceCount > invoices.length && <p role="status" style={{fontSize:12,color:'#8a3e00'}}>Showing the latest {invoices.length} of {invoiceCount} online invoices. Open Customer Orders for older invoices.</p>}
    {!loading && (visible.length ? <div className="romas-record-grid" style={{marginTop:10}}>{visible.map(invoice => <div className="romas-record-card" key={invoice.id} style={{background:'white',border:'1px solid #eabf6f',borderRadius:10,padding:12}}>
      <div style={{display:'flex',justifyContent:'space-between',gap:8,flexWrap:'wrap'}}><div><strong>{invoice.invoice_number}</strong><div style={{color:'#a51d20',fontWeight:700}}>{invoice.customer_name}</div><small>Scheduled: {new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(invoice.scheduled_at))}</small></div><strong>{money(invoice.total)}</strong></div>
      <button type="button" onClick={() => void print(invoice)} disabled={Boolean(printingId)} style={{background:'#4a90d9',color:'white',border:0,borderRadius:7,padding:'7px 13px',fontWeight:700,cursor:'pointer',marginTop:10}}>{printingId === invoice.id ? 'Preparing…' : 'PRINT online invoice'}</button>
    </div>)}</div> : <p style={{margin:'10px 0 0',fontSize:12,color:'#76554d'}}>No active online customer invoices for this selection.</p>)}
  </section>
}
