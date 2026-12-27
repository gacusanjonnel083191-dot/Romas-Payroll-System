import assert from 'node:assert/strict'
import {test} from 'node:test'
import {JSDOM} from 'jsdom'
import {createServer} from 'vite'
import {createElement, act} from 'react'
import {createRoot} from 'react-dom/client'

test('staff can act on a revision without an invoice and cannot auto-approve paid edits', async () => {
  const server = await createServer({server:{middlewareMode:true,watch:null,ws:false},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}})
  const dom = new JSDOM('<div id="app"></div>',{url:'https://test.invalid/'})
  const {window}=dom
  globalThis.window=window;globalThis.document=window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true
  const fetchBefore=globalThis.fetch
  const root=createRoot(document.querySelector('#app'))
  const session={access_token:'fixture'}
  const client={auth:{getSession:async()=>({data:{session}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}}
  let order, view, forecast=0, calls=[]
  const makeOrder=(status, payment_status, retailInvoice=null, advance_payment_amount=0)=>({
    id:'test-order',order_code:'RD-TEST',status,payment_status,retailInvoice,advance_payment_amount,
    fulfillment_type:'pickup',scheduled_at:'2027-01-11T10:00:00+08:00',
    items:[{product_id:'a',product_name:'Original',quantity:1,line_total:100}],subtotal:100,total:100,
    messages:[],history:[],statusHistory:[],cartEdit:{revision:{id:'test-revision',state:'pending',subtotal:200,items:[{id:'b',name:'Revised',quantity:2}]}}
  })
  globalThis.fetch=async(url,{body})=>{
    assert.equal(url,'https://fixture.invalid/functions/v1/public-ordering')
    const {action,...args}=JSON.parse(body)
    if(action==='staff-cart-review'){
      calls.push(args)
      if(args.decision==='approve'){order.items=[{product_id:'b',product_name:'Revised',quantity:2,line_total:200}];order.total=200}
      order.cartEdit.revision.state=args.decision==='approve'?'approved':'declined'
    } else assert.ok(['staff-get','staff-list'].includes(action),action)
    return {ok:true,json:async()=>({ok:true,orders:[structuredClone(order)],order:structuredClone(order),accessLevel:view?'view':'full'})}
  }
  const button=label=>Array.from(document.querySelectorAll('button')).find(x=>x.textContent===label)
  try{
    const {default:Queue}=await server.ssrLoadModule('/src/customerOrders/StaffOrderQueue.jsx')
    const render=async(orderFixture,readOnly=false)=>{
      order=orderFixture;view=readOnly
      await act(async()=>root.render(createElement(Queue,{key:Math.random(),client,serviceUrl:'https://fixture.invalid',publishableKey:'fixture',focusOrderId:order.id,embedded:true,onForecastChanged:()=>forecast++})))
      await act(async()=>{})
    }
    await render(makeOrder('pending_confirmation','unpaid'))
    assert.match(document.querySelector('.order-cart-review').textContent,/2 × Revised/)
    assert.match(document.body.textContent,/1 × Original/)
    assert.ok(button('Approve revised cart'));assert.ok(button('Decline revision'));assert.equal(button('View invoice'),undefined)
    await act(async()=>button('Approve revised cart').click())
    assert.deepEqual(calls,[{orderId:'test-order',revisionId:'test-revision',decision:'approve'}])
    assert.equal(forecast,1);assert.equal(document.querySelector('.order-cart-review'),null)
    assert.match(document.body.textContent,/2 × Revised/)
    await render(makeOrder('accepted','unpaid',{status:'active',invoice_number:'INV-FIXTURE'}))
    assert.ok(button('View invoice'));assert.ok(button('Approve revised cart'))
    await act(async()=>button('Decline revision').click())
    assert.equal(calls.at(-1).decision,'decline');assert.equal(forecast,1)
    assert.match(document.body.textContent,/1 × Original/)
    for (const [payment,advance] of [['paid',0],['unpaid',50]]) {
      await render(makeOrder('accepted',payment,null,advance))
      assert.equal(button('Approve revised cart'),undefined)
      assert.ok(button('Decline revision'));assert.match(document.body.textContent,/Payment is recorded/)
    }
    await render(makeOrder('pending_confirmation','unpaid'),true)
    assert.ok(document.querySelector('.order-cart-review'))
    assert.equal(button('Approve revised cart'),undefined);assert.equal(button('Decline revision'),undefined)
  } finally {
    await act(async()=>root.unmount())
    globalThis.fetch=fetchBefore;dom.window.close();delete globalThis.window;delete globalThis.document;delete globalThis.IS_REACT_ACT_ENVIRONMENT
    await server.close()
  }
})
