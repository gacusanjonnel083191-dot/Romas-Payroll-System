import test from 'node:test'
import {Linter} from 'eslint'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {manilaInvoiceDay,onlineInvoiceMatchesStatus,sharedInvoiceDays,mergeInvoiceCards,fetchInvoiceRegister} from '../src/customerOrders/invoiceRegister.mjs'

const online=(day,status='accepted',payment_status='unpaid',fulfillment_type='delivery')=>({
 id:day,invoice_number:'RI-'+day,scheduled_at:day,fulfillment_type,customer_orders:{status,payment_status},
})

test('a single shared date picker includes dates that have only online invoices',()=>{
 const a=online('2026-12-10T16:00:00Z'),b=online('2026-12-21T09:00:00+08:00')
 assert.equal(manilaInvoiceDay(a.scheduled_at),'2026-12-11')
 assert.deepEqual(sharedInvoiceDays(new Set(['2026-12-09','2026-12-21']),[a,b],[]),['2026-12-21','2026-12-11','2026-12-09'])
 const reseller={id:a.id,delivery_date:'2026-12-11',created_at:'2026-12-11T10:00:00+08:00'}
 const mixed=mergeInvoiceCards([reseller],[a,b],x=>x.delivery_date,x=>x.created_at)
 assert.deepEqual(mixed.map(x=>[x.source,x.day]),[['online','2026-12-21'],['local','2026-12-11'],['online','2026-12-11']])
 assert.equal(reseller.source,undefined)
})

test('active and paid routing follows actual online payment state; cancelled and refunded stay out',()=>{
 const base='2026-12-11T08:00:00+08:00'
 const filters=['active','unpaid','partial','delivered','paid','all']
 const matching=(...args)=>filters.filter(f=>onlineInvoiceMatchesStatus(online(base,...args),f))
 assert.deepEqual(matching(),['active','unpaid','all'])
 assert.deepEqual(matching('completed'),['active','unpaid','delivered','all'])
 assert.deepEqual(matching('completed','unpaid','pickup'),['active','unpaid','all'])
 assert.deepEqual(matching('completed','paid'),['paid','all'])
 assert.deepEqual(matching('cancelled'),[])
 assert.deepEqual(matching('completed','refunded'),[])
})

test('shared search and date selection can reach beyond the first online page',async()=>{
 const calls=[]
 const rows=Array.from({length:123},(_,i)=>({id:'x'+i}))
 const archive=[{id:'audit',result_action:'deleted'}]
 const data=await fetchInvoiceRegister(async query=>{
  calls.push(query)
  const list=query.register==='voided'?archive:rows
  return {retailInvoices:list.slice(query.offset,query.offset+100),hasMore:query.offset+100<list.length}
 })
 assert.equal(data.invoices.length,123)
 assert.deepEqual(data.voided,archive)
 assert.ok(calls.some(x=>x.day==='all' && x.offset===100))
})

test('App uses the existing dropdown and routes online invoices before reseller actions',()=>{
 const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
 assert.match(app,/getInvoiceDayOptions\(\)\.map/)
 assert.match(app,/return sharedInvoiceDays\(dates,onlineInvoiceRegister.invoices,onlineInvoiceRegister.voided\)/)
 assert.match(app,/visibleInvoices\.map\(\(\{source,row:inv\}\)=>\{\s*if\(source==='online'\) return renderOnlineInvoiceCard\(inv\)/)
 assert.match(app,/records\.map\(\(\{source,row:request\}\) => \{\s*if\(source==='online'\) return renderOnlineInvoiceCard\(request,true\)/)
 assert.doesNotMatch(app,/RetailInvoicesForDeliveryDay|Pick any delivery or pickup date/)
})

test('selecting a day with online invoices can resolve the card renderer and chat handler',()=>{
 const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
 const messages=new Linter().verify(app,{
  languageOptions:{sourceType:'module',parserOptions:{ecmaFeatures:{jsx:true}}},
  rules:{'no-undef':'error'}
 })
 assert.deepEqual(messages.filter(m=>m.fatal || /'openChatAlert'|'renderOnlineInvoiceCard'/.test(m.message)),[])
})

test('financial dashboard breaks out website and event sales net of refunds without adding revenue twice',async()=>{
 const {isWebsiteOrderLedgerEntry}=await import('../src/customerOrders/invoiceRegister.mjs')
 const ledger=[
  {customer_order_id:'regular',amount:794,status:'active',count_as_revenue:true},
  {customer_order_id:'event',amount:1500,status:'active',count_as_revenue:true},
  {refund_of_payment_id:'regular-sale',sales_channel:'Website Order Refund',amount:-794,status:'active',count_as_revenue:true},
  {sales_channel:'Messenger',amount:200,status:'active',count_as_revenue:true},
  {customer_order_id:'void-sale',amount:999,status:'void',count_as_revenue:true},
 ]
 const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
 const helpers=app.slice(app.indexOf(' const isDailySalesOnlinePaymentRevenue'),app.indexOf(' const [arFilter,'))
 const sums=new Function('safeNum',helpers+'\nreturn {sumDailySalesOnlineRows,sumDailySalesOnlineByBucket};')((n,d=0)=>n==null?d:Number(n))
 const website=sums.sumDailySalesOnlineRows(ledger.filter(isWebsiteOrderLedgerEntry))
 const onlineBefore=sums.sumDailySalesOnlineByBucket(ledger,'messenger')
 assert.equal(website,1500)
 assert.equal(onlineBefore-website,200)
 assert.equal((onlineBefore-website)+website,onlineBefore)
 assert.match(app,/onPaymentRecorded=\{refreshAfterOnlinePayment\}/)
 assert.match(app,/function refreshAfterOnlinePayment\(\) \{[\s\S]{0,130}void loadFinancialData\(\)/)
 assert.match(app,/Website & Event Orders/)
})
