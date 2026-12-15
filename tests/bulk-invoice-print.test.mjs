import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {unzipSync,strFromU8} from 'fflate'
import {fetchOnlineInvoicePrintPages} from '../src/customerOrders/bulkInvoicePrint.mjs'

const day='2026-12-15'
const row=(id,status='accepted',payment_status='unpaid')=>({
 id,order_id:'order-'+id,scheduled_at:'2026-12-14T16:00:00Z',customer_orders:{status,payment_status},
})
const detail=v=>({order:{id:v.order_id,...v.customer_orders,retailInvoice:{...v,status:'active'}}})

test('bulk uses the selected Philippine day and prints eligible online paid/unpaid invoices only',async()=>{
 const paid=row('paid','completed','paid'), unpaid=row('pickup')
 const rows=[paid,unpaid,row('refund','completed','refunded'),row('cancelled','cancelled'),row('pending','pending_confirmation')]
 const requested=[]
 const pages=await fetchOnlineInvoicePrintPages(async (action,payload)=>{
  if(action==='staff-retail-invoices'){
   assert.deepEqual(payload,{day,register:'active',offset:0})
   return {retailInvoices:rows,hasMore:false}
  }
  assert.equal(action,'staff-get')
  requested.push(payload.orderId)
  return detail(rows.find(v=>v.order_id===payload.orderId))
 },day)
 assert.deepEqual(requested,[paid.order_id,unpaid.order_id])
 assert.deepEqual(pages.map(v=>[v.invoice.id,v.order.payment_status]),[['paid','paid'],['pickup','unpaid']])
})

test('bulk paginates, rejects incomplete results, and stops if a listed invoice was voided',async()=>{
 const rows=Array.from({length:101},(_,i)=>row(String(i),i===100?'accepted':'cancelled'))
 const read=async (action,payload)=>action==='staff-retail-invoices'
  ? {retailInvoices:rows.slice(payload.offset,payload.offset+100),hasMore:payload.offset===0}
  : detail(rows[100])
 assert.equal((await fetchOnlineInvoicePrintPages(read,day))[0].invoice.id,'100')
 await assert.rejects(fetchOnlineInvoicePrintPages(async()=>({retailInvoices:[],hasMore:true}),day),/incomplete/)
 await assert.rejects(fetchOnlineInvoicePrintPages(async (action,payload)=>action==='staff-get'
  ? {order:{...detail(rows[100]).order,retailInvoice:{...rows[100],status:'voided'}}} : read(action,payload),day),/changed/)
})

test('the Word download actually combines both invoice layouts page by page, including online-only runs',async()=>{
 const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
 const exportSource=app.slice(app.indexOf(' async function downloadDeliveryInvoiceWordImageFile'),app.indexOf('function buildPayslipDocxTable'))
 const buildZip=app.slice(app.indexOf(' function createStoredZipBlob'),app.indexOf(' function createStoredZipBlob')+200)
 assert.ok(buildZip.includes('createStoredZipBlob'))
 const {zipSync}=await import('fflate')
 let output
 const download=new Function('renderDeliveryInvoicePageCanvas','cropDeliveryInvoiceCanvasToPrintableArea','invoiceCanvasToBlob','retailInvoicePngPage','buildDeliveryInvoiceWordImageDrawing','createStoredZipBlob','downloadGeneratedInvoiceFile','DELIVERY_INVOICE_PAGE_WIDTH_MM','DELIVERY_INVOICE_PAGE_HEIGHT_MM','DELIVERY_INVOICE_SAFE_MARGIN_MM',exportSource+'\nreturn downloadDeliveryInvoiceWordImageFile;')(
  async()=>Uint8Array.of(1),x=>x,async x=>new Blob([x]),async (invoice,order)=>Uint8Array.of(order.payment_status==='paid'?2:3),
  rel=>'<drawing rel="'+rel+'"/>',
  (files,type)=>new Blob([zipSync(Object.fromEntries(files.map(f=>[f.name,typeof f.data==='string'?new TextEncoder().encode(f.data):f.data])))],{type}),
  (name,blob)=>{output={name,blob}},110,165,5
 )
 const pages=[{invoice:{id:'web'},order:{payment_status:'paid'}}]
 await download('mixed',[{id:'local'}],pages)
 const entries=unzipSync(new Uint8Array(await output.blob.arrayBuffer()))
 assert.equal(output.name,'mixed.docx')
 assert.deepEqual(entries['word/media/invoice-1.png'],Uint8Array.of(1))
 assert.deepEqual(entries['word/media/invoice-2.png'],Uint8Array.of(2))
 assert.equal((strFromU8(entries['word/document.xml']).match(/w:pageBreakBefore/g)||[]).length,1)
 await download('web-only',[],pages)
 const onlineOnly=unzipSync(new Uint8Array(await output.blob.arrayBuffer()))
 assert.deepEqual(onlineOnly['word/media/invoice-1.png'],Uint8Array.of(2))
 assert.equal(onlineOnly['word/media/invoice-2.png'],undefined)
 assert.match(app,/PRINT ALL INVOICES \(\{invoiceDayFilter\}\)/)
})
