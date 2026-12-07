import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile,unlink} from 'node:fs/promises'
import {transform} from 'rolldown/utils'
import {JSDOM} from 'jsdom'
import React from 'react'
const dom=new JSDOM('<!doctype html><html><body></body></html>',{url:'http://localhost/'})
for(const [key,value] of Object.entries({window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,MutationObserver:dom.window.MutationObserver,IS_REACT_ACT_ENVIRONMENT:true}))Object.defineProperty(globalThis,key,{configurable:true,value,writable:true})
const {render,screen,fireEvent,waitFor,cleanup}=await import('@testing-library/react')
async function component(path){
 const url=new URL('../'+path,import.meta.url)
 const temp=new URL('./.unified-ui-'+path.split('/').at(-1)+'.mjs',url)
 const source=(await readFile(url,'utf8')).replaceAll('import.meta.env','({})')
 const out=await transform(path,source,{jsx:{runtime:'automatic'}})
 assert.equal(out.errors.length,0)
 await writeFile(temp,out.code)
 try{return (await import(temp.href+'?'+Date.now())).default}finally{await unlink(temp)}
}
test('unlinked event controls require a reason and verified order details',async()=>{
 const Actions=await component('src/EventOrderActions.jsx'),calls=[]
 const order={id:'event',status:'quoted',fulfillment:'pickup',event_time:'10:00:00',quote_total_cents:154700,add_ons:[]}
 render(React.createElement(Actions,{order,origins:[{name:'Dagupan City'}],busy:false,run:async(...args)=>calls.push(args)}))
 try{
  assert.equal(screen.getByRole('button',{name:'Cancel order'}).disabled,true)
  fireEvent.change(screen.getByLabelText('Reason or review note'),{target:{value:'Customer requested cancellation'}})
  fireEvent.click(screen.getByRole('button',{name:'Cancel order'}))
  assert.equal(calls[0][0],'event-staff-cancel')
  assert.equal(calls[0][1].expectedStatus,'quoted')
  assert.equal(screen.getByRole('button',{name:'Continue to order review'}).disabled,true)
  fireEvent.change(screen.getByLabelText('Pickup branch'),{target:{value:'Dagupan City'}})
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.submit(screen.getByRole('button',{name:'Continue to order review'}).closest('form'))
  assert.equal(calls[1][0],'event-staff-create-order')
  assert.equal(calls[1][1].expectedQuoteCents,154700)
  assert.equal(calls[1][1].pickupLocation,'Dagupan City')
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
  if(b.action==='staff-pay')order={...order,payment_status:'paid'}
  if(b.action==='staff-refund')order={...order,payment_status:'refunded',status:'cancelled'}
  const result=b.action==='staff-list'?{orders:[{...order}],orderCounts:{},accessLevel:'full',retailInvoices:[],orderingControl:{enabled:true},deliveryOrigins:[]}
   :b.action==='staff-get'?{order:{...order}}:{}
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

