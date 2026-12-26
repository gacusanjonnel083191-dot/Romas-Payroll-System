import DeliveryFeeChecker from './DeliveryFeeChecker.jsx'
import AdvancePayment,{advanceCentavos,balanceCentavos} from './AdvancePayment.jsx'
import CompletedPaymentFilters from './CompletedPaymentFilters.mjs'
import {confirmOrderHandoff} from './handoff.mjs'
import {latestTeamNote,printedTeamNote} from './teamNote.mjs'
import {chatText} from './chatAlerts.mjs'
import {deliveryNavigationUrl} from './deliveryNavigation.mjs'
import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {createClient} from '@supabase/supabase-js'
import {callStaffOrdering} from './staffApi.mjs'
import {ORDER_QUEUE_VIEWS, ordersForView, orderQueueView, finalStatusEvent, completedOrderMatches, paidMethodGroup, orderPaymentMethod, handoffAction} from './orderQueueViews.mjs'
import {downloadRetailInvoiceWord} from './retailInvoiceWord.mjs'
import {customerRetailInvoiceHtml} from '../../customer-ordering-preview/customer-invoice.mjs'

const url = import.meta.env.VITE_SUPABASE_URL || ''
const key = import.meta.env.VITE_SUPABASE_ANON_KEY || ''
const money = value => `₱${Number(value || 0).toLocaleString('en-PH', {minimumFractionDigits:2, maximumFractionDigits:2})}`
const when = value => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('en-PH', {
  timeZone:'Asia/Manila', dateStyle:'medium', timeStyle:'short',
}).format(new Date(value)) : ''
const ACTIONS = {
  pending_confirmation:['accepted','declined','cancelled'],
  accepted:['preparing','cancelled'],
  preparing:['ready','cancelled'],
  ready:['out_for_delivery','completed','cancelled'],
  out_for_delivery:['completed'],
}
const PAYMENT_BADGES = {
  paid:{tone:'paid',label:'PAID'},
  unpaid:{tone:'unpaid',label:'UNPAID'},
  refunded:{tone:'refunded',label:'REFUNDED'},
}
const UNKNOWN_PAYMENT = {tone:'unknown',label:'PAYMENT STATUS UNAVAILABLE'}
const ACTION_LABELS = {accepted:'Accept order',declined:'Decline request',cancelled:'Cancel order',
  preparing:'Start preparing',ready:'Mark ready',out_for_delivery:'Out for delivery'}

function TeamNotes({order,canEdit,busy,setBusy,request,onVerified,onEditing}) {
  const current = latestTeamNote(order)
  const [draft,setDraft] = useState(null)
  const [error,setError] = useState('')
  const [savedId,setSavedId] = useState(null)
  const version = current?.id ?? null
  const changed = draft && draft.version !== version

  function edit(next) {
    setError('')
    setDraft(next)
    onEditing(next !== null)
  }

  async function save() {
    if (!canEdit || busy || !draft || changed) return
    setBusy(true)
    setError('')
    try {
      const result = await request('staff-team-note',{
        orderId:order.id,invoiceId:order.retailInvoice.id,expectedNoteId:draft.version,note:draft.text.trim()
      })
      const {order:verified} = await request('staff-get',{orderId:order.id})
      const latest = latestTeamNote(verified)
      if (verified?.id !== order.id || !latest || latest.id !== result.noteId || latest.note !== draft.text.trim())
        throw new Error('Could not verify the latest note. Reopen the order before trying again.')
      onVerified(verified)
      setSavedId(latest.id)
      edit(null)
    } catch (failure) {
      setError(failure.message || 'Could not save the note. Reopen the order to check.')
    } finally { setBusy(false) }
  }

  return <>
    {current?.note && <div style={{background:'#fff',borderLeft:'4px solid #ae1720',padding:10,overflowWrap:'anywhere'}}>
      <strong>Team Notes</strong>
      <div style={{whiteSpace:'pre-wrap',lineHeight:1.4}}>{current.note}</div>
    </div>}
    {canEdit && !draft && <button type="button" disabled={busy}
      onClick={()=>edit({version,text:current?.note || ''})}>{current?.note ? 'Edit Team Notes' : 'Add Team Notes'}</button>}
    {canEdit && draft && <div style={{display:'grid',gap:8}}>
      <label>Team Notes
        <textarea rows={4} maxLength={500} value={draft.text} disabled={busy}
          style={{width:'100%',boxSizing:'border-box',font:'inherit',fontSize:16,padding:10,border:'1px solid #aa9486',borderRadius:8,resize:'vertical'}}
          placeholder="Example: Pack in two boxes. Label each box."
          onChange={e=>setDraft({...draft,text:e.target.value})} />
      </label>
      <small>Prints on staff Word copies. Keep sensitive details out. {draft.text.length}/500</small>
      {changed && <div role="alert">The saved note changed. Cancel and reopen the editor to use the latest version.</div>}
      {error && <div role="alert" className="staff-error">{error}</div>}
      <div className="staff-actions">
        <button type="button" disabled={busy || changed || draft.text.trim()===(current?.note || '')}
          onClick={save}>{draft.text.trim() || !current?.note ? 'Save Notes' : 'Clear Notes'}</button>
        <button type="button" disabled={busy} onClick={()=>edit(null)}>Cancel</button>
      </div>
    </div>}
    {!draft && savedId !== null && savedId === version && <small role="status">{current.note ? 'Team notes saved.' : 'Team notes cleared.'}</small>}
  </>
}

function Login({client, stagingPreview}) {
  const [email,setEmail] = useState('')
  const [password,setPassword] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')

  async function signIn(event) {
    event.preventDefault()
    if (!client || busy) return
    setBusy(true)
    setError('')
    try {
      const {error:signInError} = await client.auth.signInWithPassword({
        email:email.trim(), password,
      })
      if (signInError) throw signInError
      setPassword('')
    } catch (failure) {
      setError(failure.message || 'Sign-in failed. Check your staging test account.')
    } finally {
      setBusy(false)
    }
  }

  return <main className="staff-login"><div className="staff-panel">
    <p className="staff-kicker">ROMA'S DONUTS</p><h1>Customer order queue</h1>
    {stagingPreview ? <>
      <p>Staging test sign-in. Use your staging test account.</p>
      <form onSubmit={signIn}>
        <label>Email<input type="email" value={email} onChange={event=>setEmail(event.target.value)} autoComplete="username" required /></label>
        <label>Password<input type="password" value={password} onChange={event=>setPassword(event.target.value)} autoComplete="current-password" required /></label>
        {error && <p className="staff-error" role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy?'Signing in…':'Sign in to staging'}</button>
      </form>
    </> : <>
      <p>Sign in to Roma’s main business system to use the same account here.</p>
      <a href="/">Open main system sign-in</a>
    </>}
  </div></main>
}

export default function StaffOrderQueue({client: providedClient = null, serviceUrl = url, publishableKey = key, embedded = false, canCheckDeliveryFee = false, onOrdersChange, onPaymentRecorded, onVerifiedPayment, onForecastChanged, orderKind = 'all', focusOrderId = null, focusPayment = false, chatFocus = null, chatAlerts = [], onOpenChat, onChatAlertsChange}) {
  const client = useMemo(() => providedClient || (url && key ? createClient(url, key, {
    auth: {persistSession:true, autoRefreshToken:true},
  }) : null), [providedClient])
  const request = useCallback((action, payload) => callStaffOrdering(client, serviceUrl, publishableKey, action, action==='staff-list'?{...payload,orderKind}:payload), [client, serviceUrl, publishableKey,orderKind])
  const [session,setSession] = useState(null)
  const [accessLevel,setAccessLevel] = useState('view')
  const [orders,setOrders] = useState([])
  const [queueView,setQueueView] = useState('pending')
  const [completedPayment,setCompletedPayment] = useState('all')
  const [completedMethod,setCompletedMethod] = useState('all')
  const [handoffNotice,setHandoffNotice] = useState('')
  const handoffBusy=useRef(false)
  const paymentFocus=useRef(focusPayment?focusOrderId:null)
  const paymentAnchor=useRef(null)
  const [orderCounts,setOrderCounts] = useState({})
  const [retailInvoices,setRetailInvoices] = useState([])
  const [orderSearch,setOrderSearch] = useState('')
  const [invoicePreview,setInvoicePreview] = useState(null)
  const [pendingRetailInvoiceRemovals,setPendingRetailInvoiceRemovals] = useState([])
  const [canReviewRetailInvoices,setCanReviewRetailInvoices] = useState(false)
  const [removalNotes,setRemovalNotes] = useState({})
  const [orderingControl,setOrderingControl] = useState(null)
  const [orderingEvents,setOrderingEvents] = useState([])
  const [deliveryOrigins,setDeliveryOrigins] = useState([])
  const [automaticDeliveryQuoteAvailable,setAutomaticDeliveryQuoteAvailable] = useState(false)
  const [selectedId,setSelectedId] = useState(focusOrderId || '')
  useEffect(()=>{if(focusOrderId)setSelectedId(focusOrderId)},[focusOrderId])
  const [detail,setDetail] = useState(null)
  const chatAnchor = useRef(null)
  const pendingChatScroll = useRef(null)
  useEffect(()=>{
    if(!chatFocus?.orderId)return
    pendingChatScroll.current=chatFocus.orderId
    setDetail(null)
    setSelectedId(chatFocus.orderId)
    setDetailRefresh(value=>value+1)
  },[chatFocus])
  const [detailRefresh,setDetailRefresh] = useState(0)
  useEffect(()=>{if(focusPayment&&focusOrderId){paymentFocus.current=focusOrderId;setSelectedId(focusOrderId);setDetailRefresh(value=>value+1)}},[focusPayment,focusOrderId])
  const [message,setMessage] = useState('')
  const [editingNote,setEditingNote] = useState(false)
  const [statusNote,setStatusNote] = useState('')
  const [phoneCallConfirmed,setPhoneCallConfirmed] = useState(false)
  const [deliveryOrigin,setDeliveryOrigin] = useState('')
  const [deliveryRoute,setDeliveryRoute] = useState(null)
  const [roadKm,setRoadKm] = useState('')
  const [routeError,setRouteError] = useState('')
  const [routeLoading,setRouteLoading] = useState(false)
  const [paymentMethod,setPaymentMethod] = useState('Cash')
  const [paymentReference,setPaymentReference] = useState('')
  const [paymentConfirmed,setPaymentConfirmed] = useState(false)
  const [paymentError,setPaymentError] = useState('')
  const [refundMethod,setRefundMethod] = useState('Cash')
  const [refundReference,setRefundReference] = useState('')
  const [refundReason,setRefundReason] = useState('')
  const [refundConfirmed,setRefundConfirmed] = useState(false)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [loading,setLoading] = useState(false)
  useEffect(()=>{
    setEditingNote(false);setMessage('');setStatusNote('');setPhoneCallConfirmed(false)
    setDeliveryOrigin('');setDeliveryRoute(null);setRoadKm('');setRouteError('')
    setPaymentMethod('Cash');setPaymentReference('');setPaymentConfirmed(false);setPaymentError('')
    setRefundMethod('Cash');setRefundReference('');setRefundReason('');setRefundConfirmed(false)
  },[selectedId])

  const visibleOrders = useMemo(()=>focusOrderId?orders.filter(order=>order.id===focusOrderId):ordersForView(orders,queueView),[orders,queueView,focusOrderId])
  const invoiceByOrder = useMemo(()=>new Map(retailInvoices.filter(invoice=>invoice.status==='active').map(invoice=>[invoice.order_id,invoice])),[retailInvoices])
  const search = orderSearch.trim().toLowerCase()
  const completedRows = useMemo(()=>!focusOrderId&&queueView==='completed'
    ? visibleOrders.filter(order=>completedOrderMatches(order,completedPayment,completedMethod)) : visibleOrders,
    [visibleOrders,focusOrderId,queueView,completedPayment,completedMethod])
  const matchingOrders = useMemo(()=>!search ? completedRows : completedRows.filter(order=>{
    const invoice=invoiceByOrder.get(order.id)
    return [order.order_code,order.customer_name,invoice?.invoice_number].some(value=>String(value??'').toLowerCase().includes(search))
  }),[completedRows,invoiceByOrder,search])
  const selected = useMemo(()=>visibleOrders.find(order=>order.id===(focusOrderId||selectedId)),[visibleOrders,selectedId,focusOrderId])
  const selectedDetail = (selected || focusOrderId===selectedId || chatFocus?.orderId===selectedId) && detail?.id===selectedId ? detail : null
  const selectedAlert=chatAlerts.find(alert=>alert.orderId===selectedId)
  useEffect(()=>{
    if(!selectedDetail)return
    if(chatFocus?.orderId===selectedDetail.id && !focusOrderId){
      const view=orderQueueView(selectedDetail)
      if(view)setQueueView(view)
    }
    if(pendingChatScroll.current===selectedDetail.id && chatAnchor.current){
      pendingChatScroll.current=null
      chatAnchor.current.scrollIntoView?.({block:'start'})
      chatAnchor.current.focus?.({preventScroll:true})
    }
  },[selectedDetail?.id,chatFocus,focusOrderId])
  const routeOrderId = selectedDetail?.id
  const routeEligible = selectedDetail?.fulfillment_type==='delivery' && selectedDetail?.status==='pending_confirmation' && !selectedDetail?.event_preorder_id
  const navigationUrl = selectedDetail?.fulfillment_type==='delivery' && !selectedDetail?.event_preorder_id
    ? deliveryNavigationUrl(selectedDetail.delivery_latitude, selectedDetail.delivery_longitude) : null
  const voidEvent = finalStatusEvent(selectedDetail)

  useEffect(()=>{
    if (!selectedDetail || selectedDetail.id!==paymentFocus.current || !paymentAnchor.current) return
    paymentFocus.current=null
    paymentAnchor.current.scrollIntoView?.({block:'center'})
    paymentAnchor.current.focus?.({preventScroll:true})
  },[selectedDetail?.id,accessLevel,focusPayment])
  function changeQueueView(view) {
    setHandoffNotice('')
    setCompletedPayment('all')
    setCompletedMethod('all')
    setQueueView(view)
    setOrderSearch('')
    setSelectedId('')
    setDetail(null)
  }

  function closeSelectedOrder() {
    setSelectedId('')
    setDetail(null)
  }

  useEffect(()=>{
    if (!client) return undefined
    client.auth.getSession().then(({data})=>setSession(data.session))
    const {data:{subscription}} = client.auth.onAuthStateChange((_event,next)=>setSession(next))
    return ()=>subscription.unsubscribe()
  },[client])

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const result = await request('staff-list')
      setOrders(result.orders)
      setOrderCounts(result.orderCounts || {})
      setRetailInvoices(result.retailInvoices || [])
      setInvoicePreview(null)
      setPendingRetailInvoiceRemovals(result.pendingRetailInvoiceRemovals || [])
      setCanReviewRetailInvoices(result.canReviewRetailInvoices === true)
      onOrdersChange?.(result.orders)
      setAccessLevel(result.accessLevel)
      setOrderingControl(result.orderingControl)
      setOrderingEvents(result.orderingEvents || [])
      setDeliveryOrigins(result.deliveryOrigins || [])
      setAutomaticDeliveryQuoteAvailable(result.automaticDeliveryQuoteAvailable===true)
      setSelectedId(current=>{
        const nextOrders = focusOrderId?result.orders.filter(order=>order.id===focusOrderId):ordersForView(result.orders,queueView)
        return focusOrderId || (chatFocus?.orderId===current || nextOrders.some(order=>order.id===current) ? current : '')
      })
      setDetail(null)
      setDetailRefresh(current=>current+1)
      setError('')
    } catch (failure) { setError(failure.message) }
    finally { setLoading(false) }
  },[request,onOrdersChange,queueView,focusOrderId,chatFocus])

  useEffect(()=>{
    if(!session)return undefined
    let active=true
    request('staff-list').then(result=>{
      if(active){setAccessLevel(result.accessLevel);setOrders(result.orders);setOrderCounts(result.orderCounts || {});setRetailInvoices(result.retailInvoices || []);setPendingRetailInvoiceRemovals(result.pendingRetailInvoiceRemovals || []);setCanReviewRetailInvoices(result.canReviewRetailInvoices === true);setOrderingControl(result.orderingControl);setOrderingEvents(result.orderingEvents || []);setDeliveryOrigins(result.deliveryOrigins || []);setAutomaticDeliveryQuoteAvailable(result.automaticDeliveryQuoteAvailable===true);onOrdersChange?.(result.orders)}
    }).catch(failure=>{if(active)setError(failure.message)})
    return ()=>{active=false}
  },[session,request,onOrdersChange])
  useEffect(()=>{
    if (!session || !selectedId) return undefined
    let active = true
    request('staff-get',{orderId:selectedId}).then(result=>{
      if(active){setDetail(result.order);setError('')}
    }).catch(failure=>{if(active)setError(failure.message)})
    return ()=>{active=false}
  },[session,selectedId,detailRefresh,request])

  // Keep the selected conversation current without resetting the staff member's draft.
  useEffect(()=>{
    if (!session || !selectedId) return undefined
    let active = true
    let inFlight = false
    const updateConversation = async () => {
      if (!active || inFlight || document.visibilityState === 'hidden') return
      inFlight = true
      try {
        const result = await request('staff-get',{orderId:selectedId})
        if (active) setDetail(result.order)
      } catch {
        // The normal fetch and Refresh button surface errors; a background
        // retry should not replace an existing conversation with an error.
      } finally { inFlight = false }
    }
    const timer = window.setInterval(updateConversation, 8000)
    document.addEventListener('visibilitychange', updateConversation)
    return ()=>{active=false;window.clearInterval(timer);document.removeEventListener('visibilitychange', updateConversation)}
  },[session,selectedId,request])

  // Pick up newly submitted orders and status changes while this page stays open.
  useEffect(()=>{
    if (!session) return undefined
    let active = true
    let inFlight = false
    const updateQueue = async () => {
      if (!active || inFlight || document.visibilityState === 'hidden') return
      inFlight = true
      try {
        const result = await request('staff-list')
        if (!active) return
        setOrders(result.orders)
        setOrderCounts(result.orderCounts || {})
        setRetailInvoices(result.retailInvoices || [])
        setPendingRetailInvoiceRemovals(result.pendingRetailInvoiceRemovals || [])
        onOrdersChange?.(result.orders)
        setOrderingControl(result.orderingControl)
      } catch {
        // Preserve the last good queue until the next poll or manual Refresh.
      } finally { inFlight = false }
    }
    const timer = window.setInterval(updateQueue, 20000)
    document.addEventListener('visibilitychange', updateQueue)
    return ()=>{active=false;window.clearInterval(timer);document.removeEventListener('visibilitychange', updateQueue)}
  },[session,request,onOrdersChange])

  useEffect(()=>{
    if (!routeEligible || !routeOrderId || !deliveryOrigin || accessLevel!=='full'
      || !automaticDeliveryQuoteAvailable) {
      return undefined
    }
    let active=true
    request('staff-delivery-route',{orderId:routeOrderId,originLocation:deliveryOrigin})
      .then(result=>{if(active)setDeliveryRoute({...result,origin:deliveryOrigin})})
      .catch(failure=>{if(active)setRouteError(failure.message)})
      .finally(()=>{if(active)setRouteLoading(false)})
    return ()=>{active=false}
  },[routeOrderId,routeEligible,deliveryOrigin,accessLevel,automaticDeliveryQuoteAvailable,request])

  function showHandoffResult(order) {
    if (focusOrderId) return
    const view=orderQueueView(order)
    changeQueueView(view)
    if(view!=='completed')return
    const payment=['paid','refunded'].includes(order.payment_status)?order.payment_status:'all'
    setCompletedPayment(payment)
    setCompletedMethod(payment==='paid'?paidMethodGroup(order):'all')
  }

  async function completeHandoff(order) {
    if (accessLevel!=='full' || busy || handoffBusy.current || !handoffAction(order)) return
    if (!window.confirm(`${handoffAction(order)}: ${order.order_code}? Confirm the customer already received the order. Payment status will not change.`)) return
    handoffBusy.current=true
    setBusy(true);setError('');setHandoffNotice('')
    try {
      const verified=await confirmOrderHandoff(request,order)
      await refresh()
      setOrders(rows=>rows.some(row=>row.id===verified.id)
        ? rows.map(row=>row.id===verified.id?{...row,...verified,payment_method:orderPaymentMethod(verified)}:row)
        : [{...verified,payment_method:orderPaymentMethod(verified)},...rows])
      showHandoffResult(verified)
      setHandoffNotice(verified.payment_status==='unpaid'
        ? 'Handoff recorded. Verify and record payment in Awaiting Payment.' : 'Handoff recorded. The existing payment was not changed.')
      onForecastChanged?.()
    } catch(failure){setError(failure.message)}
    finally{handoffBusy.current=false;setBusy(false)}
  }

  async function updateStatus(status) {
    if (!detail || busy) return
    setBusy(true)
    try {
      await request('staff-status',{
        orderId:detail.id,expectedStatus:detail.status,status,note:statusNote,
      })
      onForecastChanged?.()
      setStatusNote('')
      if(!focusOrderId&&['cancelled','declined'].includes(status))changeQueueView(orderQueueView({...detail,status}))
      await refresh()
      const result = await request('staff-get',{orderId:detail.id})
      if(status==='completed'&&result.order?.status==='completed') {
        showHandoffResult(result.order)
        if(result.order.payment_status==='unpaid')setHandoffNotice('Handoff recorded. Verify and record payment in Awaiting Payment.')
      }
      setDetail(result.order)
    } catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }

  async function printRetailInvoice(invoice = detail?.retailInvoice) {
    if (!invoice || busy) return
    setBusy(true);setError('')
    try {
      const result = await request('staff-get',{orderId:invoice.order_id})
      const current = result.order?.retailInvoice
      if (current?.id !== invoice.id || current.status !== 'active')
        throw new Error('This invoice is no longer active. Refresh the list.')
      await downloadRetailInvoiceWord(current, result.order)
    } catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }

  async function openRetailInvoice(invoice) {
    if (busy) return
    setBusy(true);setError('');setInvoicePreview(null)
    try {
      const result = await request('staff-get',{orderId:invoice.order_id})
      if (result.order?.retailInvoice?.id !== invoice.id || result.order.retailInvoice.status !== 'active')
        throw new Error('This invoice is no longer active. Refresh the list.')
      const current = result.order.retailInvoice
      setInvoicePreview({...current, previewHtml:customerRetailInvoiceHtml(current, result.order, printedTeamNote(current, result.order)).replace('</style>', '.actions{display:none!important}</style>')})
    } catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }

  async function reviewRetailInvoiceRemoval(removal,decision) {
    if (!canReviewRetailInvoices || busy) return
    const note = String(removalNotes[removal.id] || '').trim()
    if (decision === 'reject' && note.length < 3) {
      setError('Enter a reason before rejecting the removal request.')
      return
    }
    if (!window.confirm(`${decision === 'approve' ? 'Approve' : 'Reject'} removal of retail invoice ${removal.invoice_number}? A clean unpaid invoice is deleted after approval; one with payment history is voided and retained.`)) return
    setBusy(true);setError('')
    try {
      await request('staff-invoice-review',{requestId:removal.id,decision,note})
      await refresh()
      if (selectedId === removal.order_id) {
        const result = await request('staff-get',{orderId:removal.order_id})
        setDetail(result.order)
      }
    } catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }

  async function confirmPhoneByCall(event) {
    event.preventDefault()
    if (!detail || busy || !phoneCallConfirmed || detail.status!=='pending_confirmation') return
    setBusy(true);setError('')
    try {
      await request('staff-phone-confirm',{orderId:detail.id})
      setPhoneCallConfirmed(false)
      await refresh()
      const result = await request('staff-get',{orderId:detail.id})
      setDetail(result.order)
    } catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }

  async function quoteDelivery(event) {
    event.preventDefault()
    if (!detail || busy || detail.fulfillment_type!=='delivery' || detail.status!=='pending_confirmation') return
    setBusy(true);setError('')
    try {
      await request('staff-delivery-quote', {
        orderId:detail.id,originLocation:deliveryOrigin,
        ...(!automaticDeliveryQuoteAvailable?{roadKm:Number(roadKm)}:{}),
      })
      setPhoneCallConfirmed(false)
      await refresh()
      const result = await request('staff-get',{orderId:detail.id})
      setDetail(result.order)
    } catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }

  async function sendMessage(event) {
    event.preventDefault()
    if (!detail || !message.trim() || busy) return
    setBusy(true)
    try {
      await request('staff-message',{orderId:detail.id,message:message.trim()})
      setMessage('')
      void onChatAlertsChange?.()
      const result = await request('staff-get',{orderId:detail.id})
      setDetail(result.order)
    } catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }

  async function reviewCustomerCart(revision,decision) {
    if (!detail?.id || accessLevel!=='full' || busy || revision?.state!=='pending') return
    setBusy(true);setError('')
    try {
      await request('staff-cart-review',{orderId:detail.id,revisionId:revision.id,decision})
      if(decision==='approve') onForecastChanged?.()
      const result=await request('staff-get',{orderId:detail.id})
      setDetail(result.order)
      await refresh()
    } catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }
  async function markOrderChatRead() {
    if (!selectedDetail || busy || !selectedAlert) return
    const lastSeen = Math.max(0,...selectedDetail.messages.filter(item=>item.sender==='customer').map(item=>Number(item.id)))
    if (!lastSeen) return
    setBusy(true)
    try {
      await request('staff-chat-read',{orderId:selectedDetail.id,lastSeenMessageId:lastSeen})
      void onChatAlertsChange?.()
    } catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }

  async function recordPayment(event) {
    event.preventDefault()
    if (!detail || busy || !paymentConfirmed) return
    setBusy(true);setError('');setPaymentError('')
    try {
      const saved=await request('staff-pay',{
        orderId:detail.id,paymentMethod,amountCentavos:balanceCentavos(detail),expectedAdvanceVersion:detail.advance_payment_version ?? 0,
        referenceNumber:paymentMethod==='Cash'?'':paymentReference.trim(),
      })
      setPaymentReference('');setPaymentConfirmed(false)
      onPaymentRecorded?.()
      const {order:verified}=await request('staff-get',{orderId:detail.id})
      if (verified?.id!==detail.id || verified.payment_status!=='paid' || !saved.saleId || verified.receipt?.sale_id!==saved.saleId || Number(verified.receipt.amount)!==Number(detail.total))
        throw new Error('Payment was submitted, but the receipt could not be verified. Refresh before trying again.')
      await refresh()
      if(verified.status==='completed') showHandoffResult(verified)
      onVerifiedPayment?.(verified)
      setHandoffNotice('Payment recorded and receipt verified.')
    } catch(failure){
      setPaymentConfirmed(false)
      setPaymentError(failure.message || 'Payment could not be confirmed. Check the invoice before trying again.')
    }
    finally{setBusy(false)}
  }

  async function recordRefund(event) {
    event.preventDefault()
    if (!detail || busy || !refundConfirmed || refundReason.trim().length < 10) return
    setBusy(true);setError('')
    try {
      await request('staff-refund',{
        orderId:detail.id,refundMethod,reason:refundReason.trim(),
        referenceNumber:refundMethod==='Cash'?'':refundReference.trim(),
      })
      onForecastChanged?.()
      setRefundReference('');setRefundReason('');setRefundConfirmed(false)
      if(!focusOrderId)changeQueueView('cancelled')
      await refresh()
    } catch(failure){setError(failure.message)}
    finally{setBusy(false)}
  }

  async function toggleOrdering() {
    if (accessLevel !== 'full' || !orderingControl || busy || loading) return
    const enabled = !orderingControl.configuredEnabled
    if (enabled && !orderingControl.canOpen) return
    setBusy(true);setError('')
    try {
      await request('staff-ordering-set', {enabled,expectedVersion:orderingControl.version})
      await refresh()
    } catch(failure) {await refresh();setError(failure.message)}
    finally {setBusy(false)}
  }

  if (!client) return <main className="staff-login"><div className="staff-panel">
    <h1>Customer orders are not configured</h1>
    <p>Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY before using this staff page.</p>
  </div></main>
  if (!session) return <Login client={client} stagingPreview={!embedded && import.meta.env.DEV && import.meta.env.VITE_STAGING_STAFF_LOGIN === 'true'} />

  return <main className={`staff-app${embedded?' staff-embedded':''}`}>
    <header><div><p className="staff-kicker">ROMA'S DONUTS · STAFF</p><h1>Customer orders</h1><p>{accessLevel==='full'?'Full access':'View only'}</p></div>
      <div className="staff-header-actions"><button onClick={()=>void refresh()} disabled={loading}>Refresh</button>
        {!embedded && <><a href="/">Main system</a><button onClick={()=>void client.auth.signOut()}>Sign out of main system</button></>}</div></header>
    {canCheckDeliveryFee && <DeliveryFeeChecker client={client} serviceUrl={serviceUrl} publishableKey={publishableKey} />}
    {!focusOrderId && orderingControl && <section className="staff-ordering-control" aria-label="Customer ordering availability">
      <div><strong role="status">Customer ordering is {orderingControl.enabled?'OPEN':'CLOSED'}</strong>
        <p>{orderingControl.canOpen?'New customer requests follow the published pickup hours and 5 PM next-day cutoff. Delivery requests require a staff quote and customer confirmation.':'Opening is temporarily locked by the server.'}</p>
        {orderingEvents.length > 0 && <details><summary>Ordering change history</summary><ol>
          {orderingEvents.map(event=><li key={event.id}>{event.actor_name} {event.new_enabled?'opened':'closed'} ordering · {when(event.created_at)}</li>)}
        </ol></details>}
      </div>
      {accessLevel==='full' && <button type="button" onClick={()=>void toggleOrdering()}
        disabled={busy||loading||(!orderingControl.canOpen&&!orderingControl.configuredEnabled)}
        aria-label={orderingControl.configuredEnabled?'Close customer ordering':'Open customer ordering'}>
        {busy?'Saving…':orderingControl.configuredEnabled?'Close ordering':'Open ordering'}
      </button>}
    </section>}
    {error && <p role="alert" className="staff-error">{error}</p>}
      {invoicePreview && <div className="staff-invoice-overlay" role="presentation" onClick={()=>setInvoicePreview(null)}>
        <div className="staff-invoice-dialog" role="dialog" aria-modal="true" aria-label={`Retail invoice ${invoicePreview.invoice_number}`} onClick={event=>event.stopPropagation()}>
          <div className="staff-invoice-dialog-header"><strong>{invoicePreview.invoice_number}</strong><div>
            <button type="button" disabled={busy} onClick={()=>void printRetailInvoice(invoicePreview)}>PRINT invoice</button>
            <button type="button" onClick={()=>setInvoicePreview(null)}>Close</button>
          </div></div>
          <iframe title={`Retail invoice ${invoicePreview.invoice_number}`} srcDoc={invoicePreview.previewHtml} sandbox="" />
        </div>
      </div>}
    {!focusOrderId && canReviewRetailInvoices && pendingRetailInvoiceRemovals.length > 0 && <section className="staff-panel" aria-label="Retail invoice removal approvals">
      <h2>Retail invoices awaiting owner approval ({pendingRetailInvoiceRemovals.length})</h2>
      <p className="staff-hint">Cancelled orders are already excluded from the production forecast. Approve removal to delete a clean unpaid invoice or void one with payment history. The invoice snapshot remains in the audit request.</p>
      {pendingRetailInvoiceRemovals.map(item=><div className="staff-row" key={item.id}>
        <div><strong>{item.invoice_number}</strong> · {item.invoice_snapshot?.customer_name} · {money(item.invoice_snapshot?.total)}
          <br /><small>Requested {when(item.requested_at)}</small>
          <label>Review note<input value={removalNotes[item.id] || ''} onChange={event=>setRemovalNotes(notes=>({...notes,[item.id]:event.target.value}))} maxLength={500} /></label>
        </div>
        <div className="staff-actions"><button disabled={busy} onClick={()=>void reviewRetailInvoiceRemoval(item,'approve')}>Approve removal</button>
          <button disabled={busy} onClick={()=>void reviewRetailInvoiceRemoval(item,'reject')}>Reject</button></div>
      </div>)}
    </section>}
    <div className="staff-layout">
      <section className="staff-panel staff-list" aria-label="Order queue">
        <h2>Orders {loading && <small>Refreshing…</small>}</h2>
        <nav hidden={Boolean(focusOrderId)} className="staff-queue-tabs" aria-label="Order status views">
          {ORDER_QUEUE_VIEWS.map(view=><button type="button" key={view.id} className={queueView===view.id?'active':''} aria-current={queueView===view.id?'page':undefined}
            onClick={()=>changeQueueView(view.id)}>{view.label} <span>{(view.id==='voided'?orderCounts.declined:view.id==='processing'&&orderCounts.reservations==null?null:orderCounts[view.id]) ?? ordersForView(orders,view.id).length}</span></button>)}
        </nav>
        {handoffNotice && <p className="staff-hint" role="status">{handoffNotice}</p>}
        {!focusOrderId && queueView==='completed' && <CompletedPaymentFilters payment={completedPayment} method={completedMethod}
          setPayment={setCompletedPayment} setMethod={setCompletedMethod} busy={busy} />}
        {!focusOrderId && <label className="staff-order-search">Find an order in this tab
          <input type="search" value={orderSearch} onChange={event=>setOrderSearch(event.target.value)} placeholder="Customer, order or invoice number" />
        </label>}
        {queueView==='awaitingPayment' && <p className="staff-hint">Already delivered or picked up. Record payment only after confirming receipt.</p>}
        {queueView==='voided' && <p className="staff-hint">Declined or voided orders. Invoice voids are tracked separately.</p>}
        {matchingOrders.length===0 && <p>{search?'No matching orders in this tab.':'No orders in this view.'}</p>}
        {(queueView==='voided'?orderCounts.declined:orderCounts[queueView]) > visibleOrders.length && <p className="staff-hint">Showing {visibleOrders.length} of {queueView==='voided'?orderCounts.declined:orderCounts[queueView]} orders in this view.</p>}
        {matchingOrders.map(order=>{
          const invoice=invoiceByOrder.get(order.id)
          const badge=order.payment_status==='unpaid' && advanceCentavos(order)>0 ? {tone:'unpaid',label:'PARTIALLY PAID'} : Object.hasOwn(PAYMENT_BADGES,order.payment_status)?PAYMENT_BADGES[order.payment_status]:UNKNOWN_PAYMENT
          const alert=chatAlerts.find(item=>item.orderId===order.id)
          const handoff=invoice && accessLevel==='full' && (queueView==='processing'||focusOrderId) ? handoffAction(order) : ''
          const canCollect=invoice && accessLevel==='full' && order.status==='completed' && order.payment_status==='unpaid'
          const paidMethod=order.payment_status==='paid'?orderPaymentMethod(order):''
          return <article className={`staff-order-card${selectedId===order.id?' selected':''}`} key={order.id}>
            <button type="button" className="staff-order-card-open" onClick={()=>{setDetail(null);setPhoneCallConfirmed(false);setDeliveryOrigin('');setDeliveryRoute(null);setRoadKm('');setRouteError('');setPaymentConfirmed(false);setPaymentReference('');setRefundConfirmed(false);setRefundReference('');setRefundReason('');setSelectedId(order.id);setDetailRefresh(current=>current+1)}}>
              <span className="staff-order-card-top"><strong>{order.customer_name}</strong><span className="staff-payment-badge" data-payment-tone={badge.tone}>{badge.label}{paidMethod? ` · ${paidMethod}`:''}</span></span>
              <span className="staff-order-card-code">{order.order_code}{invoice && <> · {invoice.invoice_number}</>}</span>
              <span>{when(order.scheduled_at)} · {order.fulfillment_type==='delivery'?'Delivery':'Pickup'}</span>
              <span className="staff-order-card-total"><span>{orderQueueView(order)==='awaitingPayment'?(order.fulfillment_type==='delivery'?'Delivered':'Picked up'):order.status.replaceAll('_',' ')}</span><strong>{order.fulfillment_type==='delivery'&&!order.delivery_quoted_at?'Fee pending':money(order.total)}</strong></span>
              {alert && (!onOpenChat || !invoice) && <strong className="staff-order-chat-indicator">{chatText(alert.unreadCount)}</strong>}
            </button>
            {invoice && <div className="staff-order-card-actions">
              {handoff && <button type="button" className="staff-handoff-button" disabled={busy} onClick={()=>void completeHandoff(order)}>{handoff}</button>}
              {canCollect && <button type="button" className="staff-handoff-button" disabled={busy} onClick={()=>{
                paymentFocus.current=order.id
                setDetail(null);setSelectedId(order.id);setDetailRefresh(value=>value+1)
              }}>Record Payment</button>}
              <button type="button" disabled={busy} onClick={()=>void openRetailInvoice(invoice)}>View invoice</button>
              <button type="button" disabled={busy} onClick={()=>void printRetailInvoice(invoice)}>Print invoice</button>
              {alert && onOpenChat && <button type="button" disabled={busy} onClick={()=>onOpenChat(alert)}>Open chat · {chatText(alert.unreadCount)}</button>}
            </div>}
          </article>
        })}
      </section>
      {selectedId && <div className="staff-order-detail-overlay" role="presentation" onClick={closeSelectedOrder}>
      <section className="staff-panel staff-detail" role="dialog" aria-modal="true" aria-label="Selected order" onClick={event=>event.stopPropagation()}>
        <button type="button" className="staff-detail-close" onClick={closeSelectedOrder}>Close order</button>
        {!selectedDetail ? <p>{selected||focusOrderId===selectedId||chatFocus?.orderId===selectedId?'Loading order…':'Select an order.'}</p> : <>
          <div className="staff-title"><h2>{selectedDetail.order_code}</h2><span>{selectedDetail.status.replaceAll('_',' ')}</span></div>
          {voidEvent && <p className="staff-void-audit" role="status"><strong>{selectedDetail.status==='cancelled'?'Cancelled':selectedDetail.status==='voided'?'Voided':'Declined'} by {voidEvent.actor_name || (voidEvent.actor==='customer'?'Customer':'System')}</strong> on {when(voidEvent.created_at)}{voidEvent.note?` · ${voidEvent.note}`:''}. Full activity appears in Order history below.</p>}
          <p><strong>{detail.customer_name}</strong> · {detail.customer_phone}</p>
          {detail.fulfillment_type==='delivery' && <>
            <p><strong>Delivery destination:</strong> {detail.delivery_address}, {detail.delivery_municipality}</p>
            <p><strong>Landmark:</strong> {detail.delivery_landmark}</p>
            {navigationUrl ? <p><a className="staff-delivery-navigation" href={navigationUrl} target="_blank" rel="noopener noreferrer">Navigate to delivery pin ↗</a></p>
              : detail.event_preorder_id && detail.delivery_latitude!=null && detail.delivery_longitude!=null
                ? <p><a href={`https://www.openstreetmap.org/?mlat=${Number(detail.delivery_latitude)}&mlon=${Number(detail.delivery_longitude)}#map=16/${Number(detail.delivery_latitude)}/${Number(detail.delivery_longitude)}`} target="_blank" rel="noreferrer">View customer map pin ↗</a></p>
                : <p>No valid delivery pin saved.</p>}
            {detail.delivery_quoted_at
              ? <p className="staff-hint" role="status">Delivery quote: {detail.distance_km} road km from {detail.delivery_origin_location}; fee {money(detail.delivery_fee)}. Confirm the full {money(detail.total)} with the customer before accepting.</p>
              : <p className="staff-hint" role="status">Road distance and delivery fee have not been confirmed. This request cannot be accepted yet.</p>}
            {detail.status==='pending_confirmation' && !detail.event_preorder_id && accessLevel==='full' && <form className="staff-payment" onSubmit={quoteDelivery}>
              <h3>Set delivery quote</h3>
              <p className="staff-hint">Verify the destination pin, then select the actual dispatch location. {automaticDeliveryQuoteAvailable?'Driving distance and the delivery fee are calculated automatically.':'Measure the road distance before entering it below.'} Rate: ₱80 for the first 3 km plus ₱10 for each additional started km. Saving a new quote clears any earlier phone confirmation.</p>
              <label>Dispatch location<select value={deliveryOrigin} onChange={event=>{setDeliveryRoute(null);setRouteError('');setRouteLoading(Boolean(event.target.value&&automaticDeliveryQuoteAvailable));setDeliveryOrigin(event.target.value)}} required>
                <option value="">Select location</option>
                {deliveryOrigins.map(origin=><option key={origin.name} value={origin.name}>{origin.name}</option>)}
              </select></label>
              {automaticDeliveryQuoteAvailable ? <>
                {routeLoading && <p role="status">Calculating driving route and delivery fee…</p>}
                {routeError && <p role="alert" className="staff-error">{routeError}</p>}
                {deliveryRoute?.origin===deliveryOrigin && <p role="status"><strong>{deliveryRoute.roadKm} road km · {money(deliveryRoute.deliveryFee)} delivery fee · {money(deliveryRoute.total)} order total</strong><br /><small>Road route by HeiGIT openrouteservice using OpenStreetMap data. Review this quote before saving; the route is checked again when saved.</small></p>}
              </> : <label>Verified road distance (km)<input type="number" min="0" max="100" step="0.001" value={roadKm} onChange={event=>setRoadKm(event.target.value)} required /></label>}
              <button disabled={busy||!deliveryOrigin||(automaticDeliveryQuoteAvailable?(routeLoading||!deliveryRoute||deliveryRoute.origin!==deliveryOrigin):(roadKm===''||Number(roadKm)<0||Number(roadKm)>100))}>{busy?'Saving…':'Save delivery quote'}</button>
            </form>}
          </>}
          {detail.phone_verified_at
            ? <p className="staff-hint" role="status">Phone confirmed by staff call on {when(detail.phone_verified_at)}.</p>
            : detail.status==='pending_confirmation' && accessLevel==='full'
              ? <form className="staff-payment" onSubmit={confirmPhoneByCall}>
                <h3>Confirm customer by phone</h3>
                <p className="staff-hint">Call {detail.customer_phone} and confirm the customer’s name, order, {detail.fulfillment_type==='delivery'?'delivery address, requested time, and full quoted total':'pickup location, and requested time'} before accepting.</p>
                <label className="staff-payment-confirm"><input type="checkbox" checked={phoneCallConfirmed} onChange={event=>setPhoneCallConfirmed(event.target.checked)} /> I spoke with the customer at this number and they agreed to the order details{detail.fulfillment_type==='delivery'?' and full delivery charge':''}.</label>
                <button disabled={busy||!phoneCallConfirmed||(detail.fulfillment_type==='delivery'&&!detail.delivery_quoted_at)}>{busy?'Saving…':'Record phone confirmation'}</button>
              </form>
              : <p className="staff-hint">Phone confirmation was not recorded for this order.</p>}
          <p>{when(detail.scheduled_at)} · {detail.fulfillment_type}</p>
          <p>{detail.fulfillment_type==='pickup'
            ? `${detail.pickup_location} — ${detail.pickup_address_snapshot}`
            : `${detail.delivery_address}, ${detail.delivery_municipality}`}</p>
          {detail.notes && <p><strong>Notes:</strong> {detail.notes}</p>}
          <h3>Items</h3>
          {detail.items.map(item=><div className="staff-row" key={item.product_id}>
            <span>{item.quantity} × {item.product_name}</span><strong>{money(item.line_total)}</strong>
          </div>)}
          <div className="staff-row"><span>Subtotal</span><strong>{money(detail.subtotal)}</strong></div>
          <div className="staff-row"><span>Delivery</span><strong>{detail.fulfillment_type==='delivery'&&!detail.delivery_quoted_at?'Pending quote':money(detail.delivery_fee)}</strong></div>
          <div className="staff-row staff-total"><span>Total · {detail.payment_status==='unpaid' && advanceCentavos(detail)>0?'partially paid':detail.payment_status}</span><strong>{detail.fulfillment_type==='delivery'&&!detail.delivery_quoted_at?'Pending quote':money(detail.total)}</strong></div>
          {detail.payment_status!=='refunded' && advanceCentavos(detail)>0 && <>
            <div className="staff-row"><span>Advance payment received</span><strong>{money(advanceCentavos(detail)/100)}</strong></div>
            <div className="staff-row staff-total"><span>Balance due</span><strong>{money(detail.payment_status==='paid'?0:balanceCentavos(detail)/100)}</strong></div>
          </>}
          {detail.paid_at && <p className="staff-hint">Payment recorded {when(detail.paid_at)}. This order is linked to one separate online sale.</p>}
          {detail.refunded_at && <p className="staff-hint">Full refund recorded {when(detail.refunded_at)}. The original sale remains in the ledger, with a separate reversing entry{detail.receipt?.refund?.id? ` (${detail.receipt.refund.id})` : ''}.</p>}
          {detail.retailInvoice?.status === 'active' && <section className="staff-payment" aria-label="Retail order invoice">
            <h3>Retail order invoice {detail.retailInvoice.invoice_number}</h3>
            <p className="staff-hint">Issued at retail prices when the verified order was accepted. This invoice is separate from reseller invoices and the payment receipt.</p>
            {detail.cartEdit?.revision?.state==='pending' && <section className="order-cart-review">
              <h3>Revised cart awaiting review</h3>
              <p>The current items and invoice below have not changed.</p>
              <ul>{detail.cartEdit.revision.items.map(item=><li key={item.id}>{item.quantity} × {item.name}</li>)}</ul>
              <p>Proposed subtotal: ₱{Number(detail.cartEdit.revision.subtotal).toFixed(2)}. Delivery fee unchanged.</p>
              {detail.payment_status!=='unpaid'||Number(detail.advance_payment_amount)>0
                ? <p>Payment is recorded. Coordinate any additional payment or refund separately. This will not update the order automatically.</p>
                : accessLevel==='full' && <button type="button" disabled={busy} onClick={()=>void reviewCustomerCart(detail.cartEdit.revision,'approve')}>Approve revised cart</button>}
              {accessLevel==='full' && <button type="button" disabled={busy} onClick={()=>void reviewCustomerCart(detail.cartEdit.revision,'decline')}>Decline revision</button>}
            </section>}
            <TeamNotes key={detail.id} order={detail} canEdit={accessLevel==='full'} busy={busy} setBusy={setBusy}
              request={request} onEditing={setEditingNote}
              onVerified={verified=>setDetail(previous=>previous?.id===verified.id ? verified : previous)} />
            {accessLevel==='full' && !detail.event_preorder_id && detail.payment_status==='unpaid' &&
              ['accepted','preparing','ready','out_for_delivery','completed'].includes(detail.status) &&
              <AdvancePayment key={detail.id+':'+(detail.advance_payment_version??0)} order={detail} request={request}
                busy={busy||editingNote} setBusy={setBusy} onSaved={verified=>{
                  setDetail(verified);setPaymentConfirmed(false);setPaymentReference('');void refresh()
                }} />}
            <div className="staff-actions">
              <button type="button" disabled={busy || editingNote} onClick={()=>void openRetailInvoice(detail.retailInvoice)}>View invoice</button>
              <button type="button" disabled={busy || editingNote} onClick={()=>void printRetailInvoice()}>PRINT invoice · Download Word</button>
            </div>
          </section>}
          {detail.retailInvoice?.status === 'pending_removal' && <p className="staff-hint" role="status">Retail invoice {detail.retailInvoice.invoice_number} awaits owner approval for removal. This cancelled order is excluded from the forecast.</p>}
          {detail.retailInvoiceRemoval?.status === 'approved' && <p className="staff-hint" role="status">Retail invoice {detail.retailInvoiceRemoval.invoice_number} was {detail.retailInvoiceRemoval.result_action} after owner approval on {when(detail.retailInvoiceRemoval.reviewed_at)}.</p>}
          {accessLevel==='full' && <><h3>Review</h3>
          <label>Reason or review note<input value={statusNote} onChange={event=>setStatusNote(event.target.value)} maxLength={500} /></label>
          <div className="staff-actions">{(ACTIONS[detail.status]||[])
            .filter(action=>(action!=='out_for_delivery'||detail.fulfillment_type==='delivery')
              && (action!=='completed'||(detail.fulfillment_type==='pickup'&&detail.status==='ready')||(detail.fulfillment_type==='delivery'&&detail.status==='out_for_delivery'))
              && (action!=='cancelled'||(detail.payment_status!=='paid' && advanceCentavos(detail)===0)))
            .map(action=><button key={action} disabled={busy||(action==='accepted'&&(!detail.phone_verified_at||(detail.fulfillment_type==='delivery'&&!detail.delivery_quoted_at)))} onClick={()=>void updateStatus(action)}>{action==='completed'?(detail.fulfillment_type==='delivery'?'Mark delivered':'Mark picked up'):(ACTION_LABELS[action] || action.replaceAll('_',' '))}</button>)}</div>
          {detail.payment_status==='unpaid' && advanceCentavos(detail)>0 &&
            <p className="staff-hint">To cancel this order, first return the advance and record the return.</p>}
          {detail.payment_status==='unpaid' && ['accepted','preparing','ready','out_for_delivery','completed'].includes(detail.status) && <form className="staff-payment" onSubmit={recordPayment} ref={paymentAnchor} tabIndex={-1}>
            <h3>{advanceCentavos(detail)>0?'Record remaining balance':'Confirm payment and record online sale'}</h3>
            <p className="staff-hint">Record this once, only after receiving and checking the {money(balanceCentavos(detail)/100)} {advanceCentavos(detail)>0?'remaining balance':'full payment'}. This automatically adds one separate online sale to Daily Sales, apart from the outlet POS.</p>
            <label>Payment method<select value={paymentMethod} onChange={event=>{setPaymentMethod(event.target.value);setPaymentReference('');setPaymentConfirmed(false);setPaymentError('')}}>
              {['Cash','GCash','Maya','Bank Transfer','QR PH'].map(method=><option key={method}>{method}</option>)}
            </select></label>
            {paymentMethod!=='Cash' && <label>Payment reference<input value={paymentReference} onChange={event=>{setPaymentReference(event.target.value);setPaymentConfirmed(false);setPaymentError('')}} maxLength={120} required /></label>}
            <label className="staff-payment-confirm"><input type="checkbox" checked={paymentConfirmed} onChange={event=>setPaymentConfirmed(event.target.checked)} /> I verified this payment was received.</label>
            {paymentError && <div role="alert" className="staff-error"><strong>Check payment details</strong><div>{paymentError}</div></div>}
            <button disabled={busy||!paymentConfirmed||paymentMethod!=='Cash'&&!paymentReference.trim()}>{busy?'Recording…':'Record paid online sale'}</button>
          </form>}
          {detail.payment_status==='paid' && ['accepted','preparing','ready','out_for_delivery','completed'].includes(detail.status) && <form className="staff-payment" onSubmit={recordRefund}>
            <h3>Record full refund</h3>
            <p className="staff-hint">Use this only after returning the full {money(detail.total)} to the customer. This page records the reversal; it does not send money. Unfulfilled orders will be cancelled and removed from the production forecast. Completed orders keep their fulfillment history.</p>
            <label>Refund method<select value={refundMethod} onChange={event=>{setRefundMethod(event.target.value);setRefundReference('');setRefundConfirmed(false)}}>
              {['Cash','GCash','Maya','Bank Transfer','QR PH'].map(method=><option key={method}>{method}</option>)}
            </select></label>
            {refundMethod!=='Cash' && <label>Refund transaction reference<input value={refundReference} onChange={event=>setRefundReference(event.target.value)} maxLength={120} required /></label>}
            <label>Refund reason<input value={refundReason} onChange={event=>setRefundReason(event.target.value)} minLength={10} maxLength={500} required /></label>
            <label className="staff-payment-confirm"><input type="checkbox" checked={refundConfirmed} onChange={event=>setRefundConfirmed(event.target.checked)} /> I verified that the full refund was issued to the customer.</label>
            <button disabled={busy||!refundConfirmed||refundReason.trim().length<10||refundMethod!=='Cash'&&!refundReference.trim()}>{busy?'Recording…':'Record full refund and reversal'}</button>
          </form>}</>}
          <h3>Order history</h3>
          <div className="staff-messages" aria-label="Order audit trail">{(detail.events||[]).map(event=><div key={event.id}>
            <strong>{event.actor_name || (event.actor==='customer'?'Customer':'System')}</strong> <small>{when(event.created_at)}</small>
            <p style={{overflowWrap:'anywhere'}}>{event.new_status==='team_note' ? (event.note ? 'Team notes' : 'Team notes cleared') : <>{event.old_status && event.old_status!==event.new_status ? `${event.old_status.replaceAll('_',' ')} → ` : ''}{event.new_status.replaceAll('_',' ')}</>}{event.note ? ` · ${event.note}` : ''}</p>
          </div>)}</div>
          <h3 ref={chatAnchor} tabIndex={-1}>Order chat{selectedAlert?` · ${chatText(selectedAlert.unreadCount)}`:''}</h3>
          {selectedAlert && accessLevel==='full' && <button type="button" onClick={()=>void markOrderChatRead()} disabled={busy}>Mark chat read</button>}
          <div className="staff-messages">{detail.messages.map(item=><div key={item.id}>
            <strong>{item.sender==='staff'?'Roma’s team':'Customer'}</strong> <small>{when(item.created_at)}</small>
            <p>{item.body}</p>
          </div>)}</div>
          {accessLevel==='full' && <form className="staff-chat" onSubmit={sendMessage}><input aria-label="Reply to customer" value={message} onChange={event=>setMessage(event.target.value)} maxLength={500} required />
            <button disabled={busy}>Send</button></form>}
        </>}
      </section>
      </div>}
    </div>
  </main>
}



