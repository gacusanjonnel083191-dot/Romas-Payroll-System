import React, {useEffect,useRef} from 'react'
import {chatText} from './chatAlerts.mjs'
import './orderChatAlerts.css'

export default function OrderChatAlerts({alerts=[],unreadCount=0,onOpen,onClose}) {
 const dialog=useRef(null)
 useEffect(()=>{
  const node=dialog.current
  if(!node)return
  if(typeof node.showModal==='function')node.showModal()
  else node.setAttribute('open','')
  return ()=>{if(node.open&&typeof node.close==='function')node.close()}
 },[])
 const count=unreadCount===1?'1 unread message':`${unreadCount} unread messages`
 return <dialog ref={dialog} id="romas-chat-inbox" className="romas-chat-inbox" aria-labelledby="romas-chat-title" onCancel={event=>{event.preventDefault();onClose()}}>
  <header className="romas-chat-inbox__header">
   <div><small>ROMA’S DONUTS</small><h2 id="romas-chat-title">Customer chats</h2><p>{count} in {alerts.length} {alerts.length===1?'conversation':'conversations'}</p></div>
   <button type="button" autoFocus onClick={onClose}>Close</button>
  </header>
  <div className="romas-chat-inbox__body">
   {!alerts.length?<p>{unreadCount?'Conversation details aren’t available yet. Close and reopen Chats to refresh.':'You’re all caught up.'}</p>:
    <ul>
    {alerts.map(alert=><li key={alert.orderId||alert.eventId}>
     <button type="button" className="romas-chat-inbox__row" onClick={()=>onOpen(alert)}>
      <span><strong>{alert.customerName||'Customer'}</strong>
      <small>{alert.invoiceNumber||alert.orderCode||(alert.eventDate?`Event · ${alert.eventDate}`:'Event request')}{!alert.invoiceNumber?' · No invoice':''}</small></span>
      <span className="romas-chat-inbox__action"><small>{chatText(alert.unreadCount)}</small><strong>{alert.invoiceNumber?'View invoice':'Open chat'} →</strong></span>
     </button>
    </li>)}
    </ul>}
  </div>
 </dialog>
}
