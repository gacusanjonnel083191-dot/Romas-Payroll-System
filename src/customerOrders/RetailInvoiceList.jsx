import {advanceCentavos,paymentCentavos} from './AdvancePayment.jsx'
import {chatText} from './chatAlerts.mjs'
import {useCallback,useEffect,useRef,useState} from 'react'
import {callStaffOrdering} from './staffApi.mjs'
import {downloadRetailInvoiceWord} from './retailInvoiceWord.mjs'
import {canMarkOnlineInvoicePaid,fetchInvoiceRegister,manilaInvoiceDay,ONLINE_PAYMENT_METHODS} from './invoiceRegister.mjs'

const initial = {invoices:[],voided:[],loading:false,error:'',canRecordPayments:false}
const paymentFieldLabelStyle = {display:'grid',gap:5,fontSize:16,fontWeight:600}
const paymentFieldStyle = {
  boxSizing:'border-box',width:'100%',minWidth:0,minHeight:44,padding:'8px 10px',
  border:'1px solid #aab4b0',borderRadius:6,background:'#fff',color:'#222',
  fontSize:16,lineHeight:1.4
}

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

export default function RetailInvoiceCard({invoice,client,serviceUrl,publishableKey,cardStyle,buttonStyle,archived=false,canRecordPayments=false,onPaymentRecorded,chatAlert,onOpenChat,chatTarget,isChatTarget=false}) {
  const [printing,setPrinting]=useState(false)
  const [error,setError]=useState('')
  const [paymentError,setPaymentError]=useState('')
  const [showPayment,setShowPayment]=useState(false)
  const [method,setMethod]=useState('')
  const [reference,setReference]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const [recording,setRecording]=useState(false)
  const paymentLock=useRef(false)
  const advance=advanceCentavos(invoice.customer_orders)
  const balance=paymentCentavos(invoice.total)-advance
  const advanceVersion=invoice.customer_orders?.advance_payment_version ?? 0
  useEffect(()=>{setConfirmed(false)},[advanceVersion,balance])
  const eligible=!archived && canRecordPayments && canMarkOnlineInvoicePaid(invoice)
  const validPayment=eligible && confirmed && ONLINE_PAYMENT_METHODS.includes(method) && (method==='Cash'||reference.trim())
  const label=archived ? (invoice.result_action==='deleted'?'DELETED':'VOIDED') :
    invoice.customer_orders?.payment_status==='paid'?'PAID':invoice.customer_orders?.payment_status==='unpaid'?(advance?'PARTIALLY PAID':'UNPAID'):'STATUS UNAVAILABLE'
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
  function resetPayment() {
    setShowPayment(false);setMethod('');setReference('');setConfirmed(false);setPaymentError('')
  }
  async function recordPayment(event) {
    event.preventDefault()
    if (!validPayment || paymentLock.current) return
    paymentLock.current=true
    setRecording(true);setError('');setPaymentError('')
    const request=(action,payload={})=>callStaffOrdering(client,serviceUrl,publishableKey,action,{orderId:invoice.order_id,...payload})
    let writeAcknowledged=false
    try {
      const {order}=await request('staff-get')
      const current=order?.retailInvoice
      if (order?.id!==invoice.order_id || current?.id!==invoice.id || current.status!=='active' ||
        Number(current.total)!==Number(invoice.total) || advanceCentavos(order)!==advance || (order.advance_payment_version??0)!==advanceVersion || !canMarkOnlineInvoicePaid({customer_orders:order}))
        throw new Error('This invoice or payment status changed. Refresh before recording anything.')
      const saved=await request('staff-pay',{paymentMethod:method,amountCentavos:balance,expectedAdvanceVersion:advanceVersion,referenceNumber:method==='Cash'?'':reference.trim()})
      writeAcknowledged=true
      const {order:verified}=await request('staff-get')
      if (verified?.payment_status!=='paid' || verified.retailInvoice?.id!==invoice.id ||
        !saved.saleId || saved.saleId!==verified.receipt?.sale_id || Number(verified.receipt.amount)!==Number(invoice.total))
        throw new Error('Payment was submitted, but the receipt could not be verified. Refresh before trying again.')
      resetPayment()
      onPaymentRecorded?.()
    } catch (reason) {
      if (writeAcknowledged) {
        resetPayment()
        setError('Payment was submitted, but the receipt could not be verified. Refresh before trying again.')
      } else {
        setConfirmed(false)
        setPaymentError(reason.message||'Payment could not be verified. Refresh the invoice before trying again.')
      }
    } finally {
      paymentLock.current=false
      setRecording(false)
    }
  }
  return <div className="romas-record-card" style={{...cardStyle,border:'2px solid #6995b944'}} data-invoice-source="online" data-online-invoice-number={invoice.invoice_number} data-chat-target={isChatTarget} tabIndex={-1}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',flexWrap:'wrap',gap:8,marginBottom:8}}>
      <div><strong style={{fontSize:14}}>{invoice.invoice_number}</strong>
        <div style={{color:'#ca1b1b',fontSize:13,fontWeight:700}}>{invoice.customer_name}</div>
        <small style={{color:'#686877'}}>{invoice.fulfillment_type==='pickup'?'Pickup':'Delivery'}: {scheduled(invoice.scheduled_at)}</small>
      </div>
      <div style={{textAlign:'right'}}><strong style={{fontSize:18}}>{money(invoice.total)}</strong>
        <div style={{fontSize:10,fontWeight:800,color:label==='PAID'?'#2d8a4e':'#555'}}>{label}</div>
        {advance>0 && !archived && <small>Advance {money(advance/100)} · Balance {money(label==='PAID'?0:balance/100)}</small>}
      </div>
    </div>
    <span style={{color:'#254c71',background:'#e9f1f9',borderRadius:8,padding:'3px 7px',fontSize:10,fontWeight:800}}>ONLINE ORDER</span>
    {!archived && <button type="button" onClick={print} disabled={printing||recording||showPayment} style={{...buttonStyle,width:'auto',marginLeft:8}}>{printing?'Preparing…':'PRINT invoice'}</button>}
    {(chatAlert||chatTarget) && !archived && <button type="button" onClick={()=>onOpenChat?.(chatAlert||chatTarget)} style={{...buttonStyle,width:'auto',marginLeft:8,background:'#ffe7a3',color:'#442b07'}}>Open chat{chatAlert?` · ${chatText(chatAlert.unreadCount)}`:''}</button>}
    {eligible && !showPayment && <button type="button" onClick={()=>{setError('');setShowPayment(true)}} disabled={printing} style={{...buttonStyle,width:'auto',marginLeft:8,background:'#216d42',color:'#fff'}}>{advance?'Record Balance':'Mark as Paid'}</button>}
    {eligible && showPayment && <form onSubmit={recordPayment} aria-label="Confirm received payment" style={{marginTop:10,padding:10,border:'1px solid #b9d3c3',borderRadius:8,display:'grid',gap:10,textAlign:'left'}}>
      <strong>{advance?'Record remaining balance':'Record full payment'} of {money(balance/100)}</strong>
      <small>This records a sale for {manilaInvoiceDay(new Date().toISOString())} (Philippine time). Do not use it if the sale was already recorded elsewhere or needs an earlier date.</small>
      <label style={paymentFieldLabelStyle}>Payment method
        <select style={paymentFieldStyle} value={method} disabled={recording} required onChange={event=>{setMethod(event.target.value);setReference('');setConfirmed(false);setPaymentError('')}}>
          <option value="">Choose payment method</option>{ONLINE_PAYMENT_METHODS.map(item=><option key={item}>{item}</option>)}
        </select>
      </label>
      {method && method!=='Cash' && <label style={paymentFieldLabelStyle}>Reference number
        <input style={paymentFieldStyle} required value={reference} maxLength={120} disabled={recording} onChange={event=>{setReference(event.target.value);setConfirmed(false);setPaymentError('')}} />
      </label>}
      <label style={{display:'flex',alignItems:'flex-start',gap:8,fontSize:16,lineHeight:1.4}}>
        <input type="checkbox" style={{width:18,height:18,margin:'2px 0 0',flexShrink:0}} checked={confirmed} disabled={recording} onChange={event=>setConfirmed(event.target.checked)} />
        <span>Payment received and not yet recorded.</span>
      </label>
      {paymentError && <div role="alert" style={{background:'#fff0ed',color:'#921919',border:'1px solid #d99',borderRadius:8,padding:12,fontSize:14,lineHeight:1.4}}><strong>Check payment details</strong><div>{paymentError}</div></div>}
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
        <button type="submit" disabled={recording||!validPayment} style={{...buttonStyle,width:'auto'}}>{recording?'Recording…':advance?'Confirm balance payment':'Confirm full payment'}</button>
        <button type="button" disabled={recording} onClick={resetPayment} style={{...buttonStyle,width:'auto'}}>Cancel</button>
      </div>
    </form>}
    {error && <p role="alert" style={{color:'#a71919',fontSize:12}}>{error}</p>}
  </div>
}
