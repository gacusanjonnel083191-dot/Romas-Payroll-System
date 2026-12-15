import {createElement as h} from 'react'
import {COMPLETED_PAYMENT_VIEWS,PAID_METHOD_VIEWS} from './orderQueueViews.mjs'

export default function CompletedPaymentFilters({payment,method,setPayment,setMethod,busy=false}) {
 const options=(label,items,active,onChoose)=>h('div',{role:'group','aria-label':label},
  items.map(item=>h('button',{type:'button',key:item.id,disabled:busy,'aria-pressed':active===item.id,
   onClick:()=>onChoose(item.id)},item.label)))
 return h('div',{className:'completed-payment-filters'},
  options('Completed order payment status',COMPLETED_PAYMENT_VIEWS,payment,id=>{setPayment(id);setMethod('all')}),
  payment==='paid' ? options('Paid order payment method',PAID_METHOD_VIEWS,method,setMethod) : null)
}
