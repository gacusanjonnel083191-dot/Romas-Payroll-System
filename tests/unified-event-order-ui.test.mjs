import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile,unlink} from 'node:fs/promises'
import {transform} from 'rolldown/utils'
import {JSDOM} from 'jsdom'
import React from 'react'
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/',pretendToBeVisual:true})
for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,MutationObserver:dom.window.MutationObserver,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,key,{configurable:true,value,writable:true})
const {render,screen,fireEvent,waitFor,cleanup}=await import('@testing-library/react')
async function component(path, preprocess=source=>source){
 const url=new URL('../'+path,import.meta.url)
 const temp=new URL('./.unified-ui-'+path.split('/').at(-1)+'.mjs',url)
 const source=preprocess((await readFile(url,'utf8')).replaceAll('import.meta.env','({})'))
 const out=await transform(path,source,{jsx:{runtime:'automatic'}})
 assert.equal(out.errors.length,0)
 await writeFile(temp,out.code)
 try{return (await import(temp.href+'?'+Date.now())).default}finally{await unlink(temp)}
}
test('single review calculates optional extras and requires a real phone confirmation',async()=>{
 const Actions=await component('src/EventOrderActions.jsx'),calls=[]
 const order={id:'event',design:'regular',status:'requested',fulfillment:'pickup',event_time:'10:00:00',reference_cents:600,recipe_snapshot:[{name:'Choco Balls',qty:1,unitCents:600}],delivery_fee_cents:0,add_ons:['Extra donuts']}
 render(React.createElement(Actions,{order,origins:[{name:'Dagupan City'}],busy:false,run:async(...args)=>calls.push(args)}))
 try{
  const button=name=>screen.getByRole('button',{name})
  assert.equal(button('Accept order').disabled,true)
  fireEvent.change(screen.getByLabelText(/Add an item/),{target:{value:'Choco Balls'}})
  fireEvent.click(screen.getByLabelText(/I called/))
  fireEvent.click(button('Accept order'))
  assert.equal(calls[0][0],'event-staff-accept')
  assert.equal(calls[0][1].total,1200)
  fireEvent.click(button('Edit order'))
  assert.equal(button('Accept order').disabled,true)
  fireEvent.click(button('Cancel order'))
  assert.equal(button('Confirm cancellation').disabled,true)
  fireEvent.change(screen.getByLabelText('Reason or review note'),{target:{value:'Customer request'}})
  fireEvent.click(button('Confirm cancellation'))
  assert.equal(calls[1][0],'event-staff-cancel')
 }finally{cleanup()}
})
test('event uses the actual regular Accept, Cancel, payment and refund controls with the same guards',async()=>{
 const Queue=await component('src/customerOrders/StaffOrderQueue.jsx')
 const originalFetch=globalThis.fetch,calls=[]
 const id='33333333-3333-4333-8333-333333333333'
 let order={id,event_preorder_id:'event',order_code:'RD-EV-TEST',customer_name:'Synthetic event',customer_phone:'09000000000',
 status:'pending_confirmation',payment_status:'unpaid',fulfillment_type:'pickup',pickup_location:'Dagupan City',pickup_address_snapshot:'Test branch',
 scheduled_at:'2027-01-15T10:00:00+08:00',subtotal:1547,delivery_fee:0,total:1547,phone_verified_at:null,
 notes:'Confirmed test package',items:[{product_id:'event-choco-balls',product_name:'Choco Balls',quantity:1,pieces_per_unit:5,unit_price:30,line_total:30,unit_label:'5 pcs'}],messages:[],events:[],retailInvoice:null}
 globalThis.fetch=async(_url,options)=>{
  const b=JSON.parse(options.body);calls.push(b)
  if(b.action==='staff-phone-confirm')order={...order,phone_verified_at:new Date().toISOString()}
  if(b.action==='staff-status')order={...order,status:b.status}
  if(b.action==='staff-pay')order={...order,payment_status:'paid',receipt:{sale_id:'sale-1',payment_method:'Cash',amount:1547}}
  if(b.action==='staff-refund')order={...order,payment_status:'refunded',status:'cancelled'}
  const result=b.action==='staff-list'?{orders:[{...order}],orderCounts:{},accessLevel:'full',retailInvoices:[],orderingControl:{enabled:true},deliveryOrigins:[]}
   :b.action==='staff-get'?{order:{...order}}:b.action==='staff-pay'?{saleId:'sale-1'}:{}
  return {ok:true,json:async()=>({ok:true,...result})}
 }
 const client={auth:{getSession:async()=>({data:{session:{access_token:'local-test-only'}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}}
 render(React.createElement(Queue,{client,serviceUrl:'http://localhost',publishableKey:'local-test-only',embedded:true,orderKind:'event',focusOrderId:id}))
 try{
  await waitFor(()=>assert.ok(screen.getByRole('button',{name:'Accept order'})))
  assert.equal(screen.getByRole('button',{name:'Accept order'}).disabled,true)
  assert.equal(screen.getByRole('button',{name:'Cancel order'}).disabled,false)
  fireEvent.click(screen.getByLabelText(/I spoke with the customer/))
  fireEvent.click(screen.getByRole('button',{name:'Record phone confirmation'}))
  await waitFor(()=>assert.equal(screen.getByRole('button',{name:'Accept order'}).disabled,false))
  fireEvent.click(screen.getByRole('button',{name:'Accept order'}))
  await waitFor(()=>assert.ok(screen.getByRole('button',{name:'Start preparing'})))
  assert.equal(calls.find(x=>x.action==='staff-status').expectedStatus,'pending_confirmation')
  fireEvent.click(screen.getByLabelText('I verified receipt of the full payment.'))
  fireEvent.click(screen.getByRole('button',{name:'Record paid online sale'}))
  await waitFor(()=>assert.ok(screen.getByRole('button',{name:'Record full refund and reversal'})))
  assert.equal(screen.queryByRole('button',{name:'Cancel order'}),null)
  assert.equal(screen.getByRole('button',{name:'Record full refund and reversal'}).disabled,true)
  assert.ok(calls.filter(x=>x.action==='staff-list').every(x=>x.orderKind==='event'))
 }finally{cleanup();globalThis.fetch=originalFetch}
})


test('saved delivery with no GPS, explicit no extras and changed amount',async()=>{
 const Actions=await component('src/EventOrderActions.jsx'),calls=[]
 const order={id:'event',design:'regular',status:'quoted',quoted_at:'2026-12-07',fulfillment:'delivery',event_time:null,reference_cents:287200,recipe_snapshot:[{name:'Choco Balls',qty:1,unitCents:287200}],delivery_fee_cents:11000,road_km:5.002,dispatch_location:'Dagupan City',venue:'Test venue',municipality:'Test town',quote_total_cents:299700,quote_base_cents:287200,quote_addon_cents:1500,add_ons:['Extra donuts']}
 render(React.createElement(Actions,{order,origins:[{name:'Dagupan City'}],busy:false,run:async(...args)=>calls.push(args)}))
 try{
  const btn=screen.getByRole('button',{name:'Accept order'})
  assert.equal(btn.disabled,true)
  fireEvent.change(screen.getByLabelText(/Event time/),{target:{value:'12:00'}})
  fireEvent.change(screen.getByLabelText(/Landmark/),{target:{value:'Gate one'}})
  fireEvent.click(screen.getByLabelText(/I verified/))
  fireEvent.click(screen.getByLabelText(/Customer confirmed no extra/))
  assert.ok(screen.getByText(/Total changed/))
  fireEvent.click(screen.getByLabelText(/I called/))
  fireEvent.click(btn)
  assert.equal(calls[0][1].total,298200)
  assert.equal(calls[0][1].noExtras,true)
  assert.equal(calls[0][1].km,5.002)
 }finally{cleanup()}
})


test('event inbox shows separate tabs and only the matching order records',async()=>{
 const Queue=await component('src/EventPreOrders.jsx',source=>source
  .replace("import './evPreorders.css'","")
  .replace("import catalog from '../supabase/functions/public-ordering/event-package-catalog.json'","import catalog from '../supabase/functions/public-ordering/event-package-catalog.json' with {type:'json'}")
  .replace("import StaffOrderQueue from './customerOrders/StaffOrderQueue.jsx'","const StaffOrderQueue=()=>null")
  .replace("import EventOrderActions from './EventOrderActions.jsx'","const EventOrderActions=()=>null"))
 const originalFetch=globalThis.fetch
 const base={occasion:'Wedding',event_date:'2090-01-01',guest_count:40,reviewed_at:'2026-12-07'}
 const orders=[
  {...base,id:'pending',customer_name:'Pending Event',status:'quoted'},
  {...base,id:'ongoing',customer_name:'Ongoing Event',status:'quoted',linked_order:{status:'preparing'}},
  {...base,id:'future',customer_name:'Reserved Event',status:'quoted',linked_order:{status:'accepted',scheduled_at:'2090-01-01T09:00:00+08:00'}},
  {...base,id:'cancelled',customer_name:'Cancelled Event',status:'closed',closed_action:'cancelled'},
  {...base,id:'declined',customer_name:'Declined Event',status:'closed',closed_action:'declined'},
  {...base,id:'legacy',customer_name:'Legacy Event',status:'closed'},
  {...base,id:'waiting',customer_name:'Handed-over Event',status:'quoted',linked_order:{status:'completed',payment_status:'unpaid',fulfillment_type:'pickup'}},
  {...base,id:'settled',customer_name:'Settled Event',status:'quoted',linked_order:{status:'completed',payment_status:'paid',payment_method:'Cash'}},
 ]
 globalThis.fetch=async(url,options)=>{
  assert.equal(JSON.parse(options.body).action,'event-staff-list')
  return {ok:true,json:async()=>({ok:true,orders,origins:[]})}
 }
 const client={auth:{getSession:async()=>({data:{session:{access_token:'local-test-only'}}})}}
 render(React.createElement(Queue,{client,serviceUrl:'http://localhost',publishableKey:'local-test-only',enabled:true}))
 try{
  await waitFor(()=>assert.ok(screen.getByText('Pending Event')))
  for(const [tab,name] of [['Awaiting Payment','Handed-over Event'],['Completed','Settled Event'],['Ongoing','Ongoing Event'],['Future Reservations','Reserved Event'],['Cancelled','Cancelled Event'],['Voided / Declined','Declined Event'],['Closed (legacy)','Legacy Event']]){
   const button=screen.getByRole('button',{name:tab+' (1)',exact:true})
   fireEvent.click(button)
   assert.equal(button.getAttribute('aria-pressed'),'true')
   assert.ok(screen.getByText(name))
   assert.equal(screen.queryByText('Pending Event'),null)
  }
 }finally{cleanup();globalThis.fetch=originalFetch}
})

test('one regular order list shows payment status and searches by invoice, with chronological refresh',async()=>{
 const Queue=await component('src/customerOrders/StaffOrderQueue.jsx')
 const originalFetch=globalThis.fetch
 const rows=[31,11,24,21].map(day=>({
  id:String(day),order_code:'Order-'+day,customer_name:'Test '+day,status:'accepted',total:250,
  scheduled_at:'2090-12-'+day+'T'+({11:'08:00',24:'16:30'}[day]||'10:00')+':00+08:00',
  fulfillment_type:day===24?'delivery':'pickup',payment_status:({11:'paid',21:'unpaid',24:'refunded'})[day],
 }))
 const payload=orders=>({ok:true,orders,orderCounts:{},accessLevel:'view',orderingControl:{enabled:true},
   retailInvoices:orders.map(r=>({...r,status:'active',order_id:r.id,invoice_number:'RI-2090-'+r.id.padStart(12,'0'),issued_at:r.scheduled_at,subtotal:250,delivery_fee:0})),retailInvoiceCount:orders.length})
 let data=payload(rows)
 const requests=[]
 globalThis.fetch=async(_url,options)=>{
  const request=JSON.parse(options.body)
  requests.push(request)
  const order=data.orders.find(r=>r.id===request.orderId)
  const invoice=data.retailInvoices.find(r=>r.order_id===request.orderId)
  return {ok:true,json:async()=>request.action==='staff-list'?data:{ok:true,order:{...order,items:[],messages:[],retailInvoice:{...invoice,items:[{quantity:1,unit_price:250,line_total:250,product_name:'Test donut',unit_label:'box'}]}}}}
 }
 const client={auth:{getSession:async()=>({data:{session:{access_token:'local-test-only'}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}}
 const {container}=render(React.createElement(Queue,{client,serviceUrl:'http://localhost',publishableKey:'local-test-only',embedded:true,orderKind:'regular'}))
 const cards=()=>[...container.querySelectorAll('.staff-order-card')]
 const codes=()=>cards().map(e=>e.querySelector('.staff-order-card-code').textContent)
 const badges=()=>cards().map(e=>e.querySelector('.staff-payment-badge').textContent)
 try{
  await waitFor(()=>assert.match(screen.getByRole('button',{name:/Future Reservations/}).textContent,/4/))
  assert.equal(screen.queryByLabelText('Retail customer invoices'),null)
  fireEvent.click(screen.getByRole('button',{name:/Future Reservations/}))
  assert.deepEqual(codes(),['Order-11 · RI-2090-000000000011','Order-21 · RI-2090-000000000021','Order-24 · RI-2090-000000000024','Order-31 · RI-2090-000000000031'])
  assert.deepEqual(badges(),['PAID','UNPAID','REFUNDED','PAYMENT STATUS UNAVAILABLE'])
  assert.equal(screen.queryByRole('dialog'),null)
  assert.equal(screen.getAllByRole('button',{name:'View invoice'}).length,4)
  assert.equal(screen.getAllByRole('button',{name:'Print invoice'}).length,4)
  const search=screen.getByRole('searchbox')
  fireEvent.change(search,{target:{value:'RI-2090-000000000021'}})
  assert.deepEqual(codes(),['Order-21 · RI-2090-000000000021'])
  fireEvent.change(search,{target:{value:'Test 2'}})
  assert.deepEqual(codes(),['Order-21 · RI-2090-000000000021','Order-24 · RI-2090-000000000024'])
  fireEvent.change(search,{target:{value:''}})
  data=payload([...rows.map(r=>r.id==='21'?{...r,payment_status:'paid'}:r),{...rows[0],id:'new',order_code:'Order-new',scheduled_at:'2090-12-24T09:00:00+08:00'}])
  fireEvent.click(screen.getByRole('button',{name:'Refresh'}))
  await waitFor(()=>assert.deepEqual(codes(),['Order-11 · RI-2090-000000000011','Order-21 · RI-2090-000000000021','Order-new · RI-2090-000000000new','Order-24 · RI-2090-000000000024','Order-31 · RI-2090-000000000031']))
  assert.equal(badges()[1],'PAID')
  fireEvent.click(cards()[1].querySelector('.staff-order-card-actions button'))
  await waitFor(()=>assert.ok(screen.getByRole('dialog',{name:'Retail invoice RI-2090-000000000021'})))
  assert.equal(requests.at(-1).orderId,'21')
  fireEvent.click(screen.getByRole('button',{name:'Close',exact:true}))
  fireEvent.click(cards()[0].querySelector('.staff-order-card-open'))
  await waitFor(()=>assert.ok(screen.getByRole('dialog',{name:'Selected order'})))
  await waitFor(()=>assert.ok(screen.getByText('Retail order invoice RI-2090-000000000011')))
  assert.equal(requests.at(-1).orderId,'11')
 }finally{cleanup();globalThis.fetch=originalFetch}
})
test('online invoice cards fit the shared grid and keep archive cards read-only',async()=>{
 const Card=await component('src/customerOrders/RetailInvoiceList.jsx')
 const row={id:'1',order_id:'web',invoice_number:'RI-TEST',customer_name:'Synthetic customer',
  scheduled_at:'2026-12-10T16:00:00Z',total:350,fulfillment_type:'pickup',
  customer_orders:{status:'accepted',payment_status:'unpaid'}}
 const make=archived=>React.createElement('div',{className:'romas-record-grid'},
  React.createElement('div',{className:'romas-record-card'},'Reseller invoice'),
  React.createElement(Card,{invoice:{...row,result_action:'deleted'},archived}))
 const view=render(make(false))
 try{
  const grid=view.container.querySelector('.romas-record-grid')
  assert.equal(grid.children.length,2)
  assert.equal(grid.lastElementChild.getAttribute('data-invoice-source'),'online')
  assert.match(screen.getByText(/^Pickup:/).textContent,/Dec 11, 2026/)
  assert.ok(screen.getByRole('button',{name:'PRINT invoice'}))
  view.rerender(make(true))
  assert.ok(screen.getByText('DELETED'))
  assert.equal(screen.queryByRole('button',{name:'PRINT invoice'}),null)
 }finally{cleanup()}
})

test('Mark as Paid is explicit, uses the verified order and checks the saved receipt',async()=>{
 const Card=await component('src/customerOrders/RetailInvoiceList.jsx')
 const original=globalThis.fetch
 const invoice={id:'invoice-1',order_id:'order-1',invoice_number:'RI-2026-ABCDEF123456',customer_name:'Test customer',
  scheduled_at:'2026-12-21T10:00:00+08:00',fulfillment_type:'delivery',total:794,status:'active',
  customer_orders:{status:'accepted',payment_status:'unpaid',event_preorder_id:'test-event'}}
 const calls=[];let paid=false;let notify=0
 globalThis.fetch=async(_,options)=>{
  const body=JSON.parse(options.body);calls.push(body)
  if(body.action==='staff-pay'){
   paid=true
   return {ok:true,json:async()=>({ok:true,saleId:'sale-1'})}
  }
  return {ok:true,json:async()=>({ok:true,order:{id:invoice.order_id,status:'accepted',payment_status:paid?'paid':'unpaid',
   retailInvoice:invoice,receipt:paid?{sale_id:'sale-1',amount:794}:null}})}
 }
 const client={auth:{getSession:async()=>({data:{session:{access_token:'local-test-only'}}})}}
 const make=(canRecordPayments,record=invoice)=>React.createElement(Card,{invoice:record,client,serviceUrl:'https://unit.test',
  publishableKey:'local-test-only',canRecordPayments,onPaymentRecorded:()=>{notify++}})
 const view=render(make(false))
 try{
  assert.equal(screen.queryByRole('button',{name:'Mark as Paid'}),null)
  view.rerender(make(true))
  fireEvent.click(screen.getByRole('button',{name:'Mark as Paid'}))
  assert.equal(calls.length,0)
  const submit=screen.getByRole('button',{name:'Confirm full payment'})
  assert.equal(submit.disabled,true)
  fireEvent.change(screen.getByLabelText('Payment method'),{target:{value:'GCash'}})
  fireEvent.click(screen.getByRole('checkbox'))
  assert.equal(submit.disabled,true)
  fireEvent.change(screen.getByLabelText('Reference number'),{target:{value:'test reference'}})
  assert.equal(submit.disabled,true)
  fireEvent.click(screen.getByRole('checkbox'))
  assert.equal(submit.disabled,false)
  fireEvent.click(submit)
  await waitFor(()=>assert.equal(notify,1))
  assert.deepEqual(calls.map(x=>x.action),['staff-get','staff-pay','staff-get'])
  assert.deepEqual(calls[1],{action:'staff-pay',orderId:'order-1',paymentMethod:'GCash',referenceNumber:'test reference'})
  view.rerender(make(true,{...invoice,customer_orders:{...invoice.customer_orders,payment_status:'paid'}}))
  assert.equal(screen.queryByRole('button',{name:'Mark as Paid'}),null)
  assert.ok(screen.getByRole('button',{name:'PRINT invoice'}))
 }finally{cleanup();globalThis.fetch=original}
})

test('closed event alert jumps straight to the chat even outside the recent queue',async()=>{
 const Queue=await component('src/EventPreOrders.jsx',source=>source
  .replace("import './evPreorders.css'","")
  .replace("import catalog from '../supabase/functions/public-ordering/event-package-catalog.json'","import catalog from '../supabase/functions/public-ordering/event-package-catalog.json' with {type:'json'}")
  .replace("import StaffOrderQueue from './customerOrders/StaffOrderQueue.jsx'","const StaffOrderQueue=()=>null")
  .replace("import EventOrderActions from './EventOrderActions.jsx'","const EventOrderActions=()=>null"))
 const previous=globalThis.fetch,calls=[]
 const order={id:'legacy',status:'closed',closed_action:'cancelled',customer_name:'Synthetic closed request',occasion:'Wedding',event_date:'2026-12-16',guest_count:40}
 globalThis.fetch=async(_url,options)=>{
  const payload=JSON.parse(options.body);calls.push(payload)
  return {ok:true,json:async()=>payload.action==='event-staff-list'?{ok:true,orders:[],origins:[]}:{ok:true,order,linkedOrder:null,messages:[{id:1,sender:'customer',body:'Closed request chat',created_at:'2026-12-08T10:00:00Z'}]}}
 }
 const client={auth:{getSession:async()=>({data:{session:{access_token:'local-test-only'}}})}}
 render(React.createElement(Queue,{client,serviceUrl:'http://localhost',publishableKey:'local-test-only',enabled:true,chatFocus:{eventId:order.id}}))
 try{
  await waitFor(()=>assert.ok(screen.getByText('Closed request chat')))
  assert.match(screen.getByRole('button',{name:/^Cancelled/}).getAttribute('aria-pressed'),/^true$/)
  assert.equal(calls.find(call=>call.action==='event-staff-get').orderId,order.id)
  assert.equal(calls.some(call=>call.action==='event-staff-chat-read'),false)
 }finally{cleanup();globalThis.fetch=previous}
})

test('an invoice with an alert opens only its own thread, never payment or an archive',async()=>{
 const Card=await component('src/customerOrders/RetailInvoiceList.jsx')
 const calls=[]
 const invoice={id:'a',order_id:'linked',invoice_number:'RI-ALERT',total:400}
 const alert={orderId:'linked',eventId:'event',unreadCount:2}
 const make=archived=>React.createElement(Card,{invoice,chatAlert:alert,onOpenChat:x=>calls.push(x),archived})
 const view=render(make(false))
 try{
  fireEvent.click(screen.getByRole('button',{name:'Open chat · 2 unread chats'}))
  assert.deepEqual(calls,[alert])
  view.rerender(make(true))
  assert.equal(screen.queryByRole('button',{name:/Open chat/}),null)
 }finally{cleanup()}
})

test('chat inbox identifies matching invoices and explicitly labels requests without one',async()=>{
 const Inbox=await component('src/customerOrders/OrderChatAlerts.jsx',source=>source.replace("import './orderChatAlerts.css'",""))
 const invoice={orderId:'online',customerName:'Invoice customer',invoiceNumber:'RI-TEST-9',unreadCount:2}
 const noInvoice={eventId:'closed',customerName:'Closed event',eventDate:'2026-12-16',unreadCount:1}
 const opened=[]
 const view=render(React.createElement(Inbox,{alerts:[invoice,noInvoice],unreadCount:3,onOpen:a=>opened.push(a),onClose:()=>opened.push('close')}))
 try{
  assert.ok(screen.getByRole('dialog',{name:'Customer chats'}))
  assert.ok(screen.getByText('3 unread messages in 2 conversations'))
  fireEvent.click(screen.getByRole('button',{name:/Invoice customer.*RI-TEST-9.*View invoice/i}))
  fireEvent.click(screen.getByRole('button',{name:/Closed event.*No invoice.*Open chat/i}))
  fireEvent.click(screen.getByRole('button',{name:'Close'}))
  assert.deepEqual(opened,[invoice,noInvoice,'close'])
 }finally{view.unmount()}
})

test('Unpaid handoff waits for verified payment; already-paid delivery goes straight to GCash',async()=>{
 const Queue=await component('src/customerOrders/StaffOrderQueue.jsx')
 const originalFetch=globalThis.fetch,originalConfirm=window.confirm,requests=[]
 let orders=[
  {id:'A',customer_name:'Unpaid pickup',order_code:'RD-A',status:'accepted',payment_status:'unpaid',fulfillment_type:'pickup',scheduled_at:'2026-01-01T09:00:00+08:00',total:600},
  {id:'B',customer_name:'Paid delivery',order_code:'RD-B',status:'preparing',payment_status:'paid',fulfillment_type:'delivery',scheduled_at:'2026-01-01T10:00:00+08:00',delivery_quoted_at:'2026-01-01',total:650},
 ]
 const invoices=orders.map(order=>({id:'invoice-'+order.id,order_id:order.id,invoice_number:'RI-'+order.id,status:'active'}))
 window.confirm=()=>true
 globalThis.fetch=async(_url,options)=>{
  const req=JSON.parse(options.body);requests.push(req)
  const current=orders.find(row=>row.id===req.orderId)
  let response={ok:true}
  if(req.action==='staff-list')response={ok:true,orders,accessLevel:'full',retailInvoices:invoices}
  if(req.action==='staff-handoff'){
   assert.equal(req.expectedStatus,current.status)
   orders=orders.map(row=>row.id===req.orderId?{...row,status:'completed',payment_method:row.payment_status==='paid'?'GCash':null}:row)
  }
  if(req.action==='staff-pay'){
   assert.equal(current.id,'A');assert.equal(current.status,'completed');assert.equal(current.payment_status,'unpaid');assert.equal(req.paymentMethod,'Cash')
   orders=orders.map(row=>row.id===current.id?{...row,payment_status:'paid',payment_method:'Cash'}:row)
   response={ok:true,saleId:'SALE-A'}
  }
  if(req.action==='staff-get')response={ok:true,order:{...current,receipt:current.payment_status==='paid'?{payment_method:current.payment_method,sale_id:current.id==='A'?'SALE-A':'SALE-B',amount:current.total}:null,items:[],messages:[]}}
  return {ok:true,json:async()=>response}
 }
 const client={auth:{getSession:async()=>({data:{session:{access_token:'fake'}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}}
 render(React.createElement(Queue,{client,serviceUrl:'http://localhost',publishableKey:'fake',embedded:true,orderKind:'regular'}))
 try{
  await waitFor(()=>assert.match(screen.getByRole('button',{name:/^Ongoing/}).textContent,/2/))
  fireEvent.click(screen.getByRole('button',{name:/^Ongoing/}))
  fireEvent.click(screen.getByRole('button',{name:'Mark as Picked Up'}))
  await waitFor(()=>assert.ok(screen.getByRole('button',{name:'Record Payment'})))
  assert.equal(screen.getByRole('button',{name:/^Awaiting Payment/}).getAttribute('aria-current'),'page')
  assert.equal(requests.some(r=>r.action==='staff-pay'),false)
  fireEvent.click(screen.getByRole('button',{name:/^Completed/}))
  assert.equal(screen.queryByText('Unpaid pickup'),null)
  fireEvent.click(screen.getByRole('button',{name:/^Awaiting Payment/}))
  fireEvent.click(screen.getByRole('button',{name:'Record Payment'}))
  await waitFor(()=>assert.ok(screen.getByRole('button',{name:'Record paid online sale'}).disabled))
  fireEvent.click(screen.getByLabelText('I verified receipt of the full payment.'))
  fireEvent.click(screen.getByRole('button',{name:'Record paid online sale'}))
  await waitFor(()=>assert.equal(screen.getByRole('button',{name:'Cash',exact:true}).getAttribute('aria-pressed'),'true'))
  assert.ok(screen.getByText('Unpaid pickup'))
  fireEvent.click(screen.getByRole('button',{name:/^Awaiting Payment/}))
  assert.equal(screen.queryByText('Unpaid pickup'),null)
  fireEvent.click(screen.getByRole('button',{name:/^Ongoing/}))
  fireEvent.click(screen.getByRole('button',{name:'Mark as Delivered'}))
  await waitFor(()=>assert.equal(screen.getByRole('button',{name:'GCash',exact:true}).getAttribute('aria-pressed'),'true'))
  assert.ok(screen.getByText('Paid delivery'))
  assert.equal(screen.queryByText('Unpaid pickup'),null)
  assert.equal(requests.filter(r=>r.action==='staff-pay').length,1)
  assert.equal(requests.filter(r=>r.action==='staff-handoff').length,2)
 }finally{cleanup();window.confirm=originalConfirm;globalThis.fetch=originalFetch}
})
