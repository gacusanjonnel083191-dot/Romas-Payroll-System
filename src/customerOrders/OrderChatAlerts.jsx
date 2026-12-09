import React from 'react'

const panel={border:'1px solid #d8bf7a',borderRadius:10,background:'#fff9e8',padding:'10px 14px',margin:'0 0 12px',color:'#282134',textAlign:'left'}
const jump={border:'1px solid #d8bf7a',borderRadius:8,padding:'8px 10px',background:'#fff',color:'#442b07',fontWeight:700,cursor:'pointer',textAlign:'left'}
import {chatText} from './chatAlerts.mjs'
export default function OrderChatAlerts({alerts=[],onOpen,label='Chats needing attention'}) {
 if(!alerts.length)return null
 return <section style={panel} aria-label={label}>
  <strong>{label}</strong>
  <div style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:7}}>
   {alerts.map(alert=><button type="button" key={alert.orderId||alert.eventId} style={jump} onClick={()=>onOpen(alert)}>
    {alert.customerName||'Customer'} · {alert.invoiceNumber||alert.orderCode||`Event ${alert.eventDate||''}`} · {chatText(alert.unreadCount)}
   </button>)}
  </div>
 </section>
}
