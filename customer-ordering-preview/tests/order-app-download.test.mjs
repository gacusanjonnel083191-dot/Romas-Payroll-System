import {readFileSync,existsSync} from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {JSDOM} from 'jsdom'
import {ORDERING_APP_APK,orderAppDownloadMarkup,orderAppFooterMarkup} from '../order-app-download.mjs'

test('shown after a real order is saved, not at checkout or in demo mode',()=>{
  assert.equal(orderAppDownloadMarkup({liveOrdering:true,hasSavedOrder:false}),'')
  assert.equal(orderAppDownloadMarkup({liveOrdering:false,hasSavedOrder:true}),'')
  const source=readFileSync(new URL('../main.js',import.meta.url),'utf8')
  const render=source.split('function renderOrders()')[1].split('function renderStaff()')[0]
  assert.match(render,/hasSavedOrder:liveReceipts.length>0/)
  assert.match(source,/liveReceipts.push\(receipt\)[\s\S]*?nav\('orders'\)/)
})
test('uses the published Android download with no order credentials and honest status copy',()=>{
  const doc=new JSDOM(orderAppDownloadMarkup({liveOrdering:true,hasSavedOrder:true})).window.document
  const link=doc.querySelector('a')
  assert.equal(link.getAttribute('href'),ORDERING_APP_APK)
  assert.equal(link.getAttribute('download'),'Romas-Ordering.apk')
  assert.equal(link.textContent, "For order updates, download Roma’s Donuts")
  assert.match(doc.body.textContent,/return to the browser you used to order/)
  assert.match(doc.body.textContent,/No push alerts/)
  assert(existsSync(new URL('../../public'+ORDERING_APP_APK,import.meta.url)))
})

test('bottom of My Orders repeats the exact same static download, only with a saved order',()=>{
  const shown={liveOrdering:true,hasSavedOrder:true}
  const top=new JSDOM(orderAppDownloadMarkup(shown)).window.document
  const bottom=new JSDOM(orderAppFooterMarkup(shown)).window.document
  assert.equal(bottom.querySelector('a').outerHTML,top.querySelector('a').outerHTML)
  assert.equal(bottom.querySelectorAll('a').length,1)
  assert.equal(orderAppFooterMarkup({liveOrdering:true,hasSavedOrder:false}),'')
  assert.equal(orderAppFooterMarkup({liveOrdering:false,hasSavedOrder:true}),'')
  const source=readFileSync(new URL('../main.js',import.meta.url),'utf8')
  assert.match(source,/customerOrderDetail\(selected\)[^\n]+orderAppFooterMarkup\([^\n]+<\/main>/)
})
