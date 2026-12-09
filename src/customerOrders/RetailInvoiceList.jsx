import {useCallback,useEffect,useRef,useState} from 'react'
import {callStaffOrdering} from './staffApi.mjs'
import {downloadRetailInvoiceWord} from './retailInvoiceWord.mjs'
import {fetchInvoiceRegister} from './invoiceRegister.mjs'

const initial = {invoices:[],voided:[],loading:false,error:''}
const money = value => `₱${Number(value || 0).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2})}`
const scheduled = value => value && Number.isFinite(Date.parse(value))
  ? new Intl.DateTimeFormat('en-PH',{timeZone:'Asia/Manila',dateStyle:'medium',timeStyle:'short'}).format(new Date(value)) : 'Date unavailable'

export function useRetailInvoiceRegister(enabled, client, serviceUrl, publishableKey, viewer) {
  const [state,setState]=useState(initial)
  const sequence=useRef(0)
  const busy=useRef(false)
  const refresh=useCallback(async (background=false)=>{
    if (!enabled || (background && busy.current)) return
    const seq=++sequence.current
    busy.current=true
    if (!background) setState(prev=>({...prev,loading:true,error:''}))
    try {
      const rows=await fetchInvoiceRegister(payload=>callStaffOrdering(client,serviceUrl,publishableKey,'staff-retail-invoices',payload))
      if (seq===sequence.current) setState({...rows,loading:false,error:''})
    } catch (e) {
      if (seq===sequence.current) setState(prev=>({...prev,loading:false,error:e.message||'Online invoices could not be loaded.'}))
    } finally {
      if (seq===sequence.current) busy.current=false
    }
  },[enabled,client,serviceUrl,publishableKey,viewer])
  useEffect(()=>{
    setState(initial)
    if (!enabled) return
    void refresh()
    const onVisible=()=>{if(document.visibilityState==='visible')void refresh(true)}
    const timer=window.setInterval(onVisible,60000)
    document.addEventListener('visibilitychange',onVisible)
    return ()=>{
      sequence.current++
      busy.current=false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange',onVisible)
    }
  },[enabled,refresh])
  return {...state,refresh}
}

export default function RetailInvoiceCard({invoice,client,serviceUrl,publishableKey,cardStyle,buttonStyle,archived=false}) {
  const [printing,setPrinting]=useState(false)
  const [error,setError]=useState('')
  const label=archived ? (invoice.result_action==='deleted'?'DELETED':'VOIDED') :
    invoice.customer_orders?.payment_status==='paid'?'PAID':invoice.customer_orders?.payment_status==='unpaid'?'UNPAID':'STATUS UNAVAILABLE'
  async function print() {
    setPrinting(true);setError('')
    try {
      const result=await callStaffOrdering(client,serviceUrl,publishableKey,'staff-get',{orderId:invoice.order_id})
      const current=result.order?.retailInvoice
      if (current?.id!==invoice.id || current.status!=='active') throw new Error('This invoice is no longer active. Refresh invoices.')
      await downloadRetailInvoiceWord(current, result.order)
    } catch (reason) {setError(reason.message||'The invoice could not be printed.')}
    finally {setPrinting(false)}
  }
  return <div className="romas-record-card" style={{...cardStyle,border:'2px solid #6995b944'}} data-invoice-source="online">
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',flexWrap:'wrap',gap:8,marginBottom:8}}>
      <div><strong style={{fontSize:14}}>{invoice.invoice_number}</strong>
        <div style={{color:'#ca1b1b',fontSize:13,fontWeight:700}}>{invoice.customer_name}</div>
        <small style={{color:'#686877'}}>{invoice.fulfillment_type==='pickup'?'Pickup':'Delivery'}: {scheduled(invoice.scheduled_at)}</small>
      </div>
      <div style={{textAlign:'right'}}><strong style={{fontSize:18}}>{money(invoice.total)}</strong>
        <div style={{fontSize:10,fontWeight:800,color:label==='PAID'?'#2d8a4e':'#555'}}>{label}</div>
      </div>
    </div>
    <span style={{color:'#254c71',background:'#e9f1f9',borderRadius:8,padding:'3px 7px',fontSize:10,fontWeight:800}}>ONLINE ORDER</span>
    {!archived && <button type="button" onClick={print} disabled={printing} style={{...buttonStyle,width:'auto',marginLeft:8}}>{printing?'Preparing…':'PRINT invoice'}</button>}
    {error && <p role="alert" style={{color:'#a71919',fontSize:12}}>{error}</p>}
  </div>
}
