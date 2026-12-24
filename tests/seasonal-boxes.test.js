import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { CHRISTMAS_20_BOX, NEW_YEAR_20_BOX, SEASONAL_BOXES, seasonalBoxFor, assertWholeSeasonalBoxes, physicalDonutQuantity, expandSeasonalProductionItems, seasonalPackingSummary } from '../src/seasonalBoxPolicy.js'
import { summarizeAcceptedOnlineOrders } from '../src/customerOrderForecast.js'
import { filterProductionForecastInvoices } from '../src/productionForecastPolicy.js'
import { formatProductionScreens } from '../src/productionScreenBreakdown.js'
const six = SEASONAL_BOXES[0], twelve = SEASONAL_BOXES[1]
const variants=[{id:'shell-id',name:'Shells'},{id:'ring-id',name:'Rings'}]
const ordered=[{variant_name:six.name,quantity:2,retail_price:160},{variant_name:twelve.name,quantity:1,retail_price:315}]
const source=fs.readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
test('two box sizes preserve retail and discount calculations',()=>{
 assert.deepEqual(SEASONAL_BOXES.slice(0,2).map(x=>x.name),['Christmas Donuts - 6-piece box','Christmas Donuts - 12-piece box'])
 assert.deepEqual(SEASONAL_BOXES.slice(0,2).map(x=>[x.pieces,x.shells,x.rings,x.price]),[[6,3,3,160],[12,5,7,315]])
 assert.equal(ordered.reduce((sum,r)=>sum+r.quantity*r.retail_price,0),635)
 assert.equal(ordered.reduce((sum,r)=>sum+r.quantity*r.retail_price*0.8,0),508)
 for(const discount of [0,5,10,20]) assert.equal(Math.round(635*(1-discount/100)*100)/100, [635,603.25,571.5,508][[0,5,10,20].indexOf(discount)])
})
test('boxes expand into 11 Shells and 13 Rings; original invoice and money remain untouched',()=>{
 const before=JSON.stringify(ordered)
 const expanded=expandSeasonalProductionItems(ordered,variants)
 assert.equal(expanded.filter(x=>x.variant_id==='shell-id').reduce((s,x)=>s+x.quantity,0),11)
 assert.equal(expanded.filter(x=>x.variant_id==='ring-id').reduce((s,x)=>s+x.quantity,0),13)
 assert.equal(expanded.reduce((s,x)=>s+x.quantity,0),24)
 assert.equal(expanded.reduce((s,x)=>s+x.quantity*27,0),648)
 assert.equal(JSON.stringify(ordered),before)
 assert(expanded.every(x=>!('total_price' in x)))
 assert.equal(expandSeasonalProductionItems(expanded,variants).reduce((s,x)=>s+x.quantity,0),24)
})
test('ordinary pieces plus boxes reconcile once, including packing totals',()=>{
 const items=[...ordered,{variant_name:'Rings',quantity:10}]
 assert.equal(expandSeasonalProductionItems(items,variants).reduce((s,x)=>s+x.quantity,0),34)
 assert.equal(items.reduce((s,x)=>s+physicalDonutQuantity(x),0),34)
 const packing=seasonalPackingSummary(items)
 assert.equal(packing.reduce((s,x)=>s+x.boxes,0),3)
 assert.equal(packing.reduce((s,x)=>s+x.totalPieces,0),24)
 assert.deepEqual(seasonalPackingSummary([]),[])
})
test('fractional, negative and nonnumeric box quantities are blocked; returns also use boxes',()=>{
 for(const quantity of [0.5,-1,NaN,'invalid',Infinity]) assert.throws(()=>assertWholeSeasonalBoxes([{variant_name:six.name,quantity}]))
 for(const quantity of [0,1,'2','']) assert.doesNotThrow(()=>assertWholeSeasonalBoxes([{variant_name:six.name,quantity}]))
 assert.throws(()=>assertWholeSeasonalBoxes([{variant_name:twelve.name,returned_qty:0.5}],'returned_qty'))
 assert.equal(seasonalBoxFor({product_name:six.name}).pieces,6)
 assert.equal(seasonalBoxFor('Spooky Donuts - 6-piece box').pieces,6)
 assert.equal(seasonalBoxFor('Spooky Donuts - 12-piece box').pieces,12)
 assert.equal(seasonalBoxFor('Shells'),null)
})
test('selected date, voids and deletion exclusions apply before box expansion',()=>{
 const invoices=[{id:'active',delivery_date:'2026-11-01',delivery_invoice_items:ordered},{id:'void',delivery_date:'2026-11-01',status:'voided',delivery_invoice_items:ordered},{id:'excluded',delivery_date:'2026-11-01',delivery_invoice_items:ordered},{id:'wrong-date',delivery_date:'2026-11-02',delivery_invoice_items:ordered}]
 const rows=filterProductionForecastInvoices(invoices,'2026-11-01',['excluded'])
 assert.equal(rows.length,1)
 assert.equal(rows.flatMap(x=>expandSeasonalProductionItems(x.delivery_invoice_items,variants)).reduce((s,x)=>s+x.quantity,0),24)
})
test('invoice print order recognizes Christmas names and historical Spooky names',()=>{
 const a=source.indexOf('  const DELIVERY_INVOICE_PRODUCT_ORDER ='),b=source.indexOf('  function sortDeliveryInvoiceItems',a)
 const ctx=vm.createContext({SEASONAL_BOXES})
 vm.runInContext(source.slice(a,b)+';this.rows=DELIVERY_INVOICE_PRODUCT_ORDER',ctx)
 for(const box of SEASONAL_BOXES) assert(ctx.rows.some(row=>row.label===box.printLabel && row.aliases.includes(box.name) && box.aliases.every(alias=>row.aliases.includes(alias))))
})
test('historical invoice reprints retain the original product name and amount',()=>{
 const a=source.indexOf('  const DELIVERY_INVOICE_PRODUCT_ORDER ='),b=source.indexOf('  function sortDeliveryInvoiceItems',a)
 const c=source.indexOf('  function getOrderedInvoicePrintLines('),d=source.indexOf(' function getDeliveryInvoicePrintData(',c)
 const ctx=vm.createContext({SEASONAL_BOXES,seasonalBoxFor,sortDeliveryInvoiceItems:items=>items,safeNum:(value,fallback=0)=>Number.isFinite(Number(value))?Number(value):fallback,getInvoiceItemUnsoldQuantity:()=>0,normalizeDonutVariantName:value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'')})
 vm.runInContext(source.slice(a,b)+source.slice(c,d)+';this.print=getOrderedInvoicePrintLines',ctx)
 const old=ctx.print({},[{variant_name:'Spooky Donuts - 6-piece box',quantity:2,reseller_price:128,total_price:256}])[0]
 const current=ctx.print({},[{variant_name:six.name,quantity:2,reseller_price:128,total_price:256}])[0]
 assert.equal(old.productLabel,'Spooky Donuts - 6-piece box')
 assert.equal(current.productLabel,six.name)
 assert.equal(old.amount,current.amount)
 const box=ctx.print({},[{variant_name:CHRISTMAS_20_BOX.name,quantity:2,reseller_price:270,total_price:540}])[0]
 assert.equal(box.productLabel,CHRISTMAS_20_BOX.name)
 assert.equal(box.qty,2)
 assert.equal(box.price,270)
 assert.equal(box.amount,540)
})
test('main forecast expands selected invoices and internal transfers; production screen totals reconcile',()=>{
 const a=source.indexOf(' function getProductionForecastInvoices('),b=source.indexOf(' function openInvoiceDeletionCenter',a)
 const invoice={id:'sample',delivery_date:'2026-11-01',delivery_invoice_items:[...ordered,{variant_name:'Rings',variant_id:'ring-id',quantity:10}]}
 const x=source.indexOf(' const BITE_SIZE_DRY_PREMIX_GRAMS ='),y=source.indexOf(' const printForecast =',x)
 const runForecast=(onlineEnabled,onlineSummary,deliveryInvoices=[invoice])=>{
  const ctx=vm.createContext({CHRISTMAS_20_BOX,NEW_YEAR_20_BOX,SEASONAL_BOXES,seasonalBoxFor,expandSeasonalProductionItems,seasonalPackingSummary,filterProductionForecastInvoices,formatProductionScreens,sagsTransfersAsForecastDeliveries:()=>[],sagsTransfers:[],resellers:[],donutVariants:[...variants,...SEASONAL_BOXES.map(box=>({id:box.code,name:box.name}))],productionForecastExcludedInvoiceIds:[],deliveryInvoices,forecastDate:'2026-11-01',safeNum:(n,d=0)=>Number.isFinite(Number(n))?Number(n):d,isInvoiceExcludedFromProductionForecast:()=>false,compareDonutVariantRowsByGuide:()=>0,ONLINE_FORECAST_ENABLED:onlineEnabled,onlineForecast:{status:'ready',date:'2026-11-01',summary:onlineSummary}})
  vm.runInContext(source.slice(a,b),ctx)
  vm.runInContext(source.slice(x,y)+';this.result={rows:forecastRows,totalPieces,totalDryPremixG,seasonalPacking,smallDonutPieces,onlinePieces,christmas20Packing,christmas20Premix,getDryPremixGramsPerPiece}',ctx)
  return ctx.result
 }
 const ctx={result:runForecast(false,null)}
 assert.equal(ctx.result.totalPieces,34)
 assert.equal(ctx.result.totalDryPremixG,918)
 assert.equal(ctx.result.rows.find(row=>row.variant_name==='Shells').total,11)
 assert.equal(ctx.result.rows.find(row=>row.variant_name==='Rings').total,23)
 assert.equal(ctx.result.seasonalPacking.reduce((s,row)=>s+row.totalPieces,0),24)
 assert(!ctx.result.rows.some(row=>seasonalBoxFor(row)))
 const withOnline=runForecast(true,{orderCount:1,totalPieces:6,piecesByVariant:{Shells:6}})
 assert.equal(withOnline.totalPieces,40)
 assert.equal(withOnline.onlinePieces,6)
 assert.equal(withOnline.rows.find(row=>row.variant_name==='Shells').total,17)
 assert.equal(withOnline.seasonalPacking.reduce((s,row)=>s+row.totalPieces,0),24)
 const assorted=runForecast(true,{orderCount:1,totalPieces:26,piecesByVariant:{Rings:6,'Glazed Circlets':20},unallocatedPiecesByVariant:{Rings:6,'Glazed Circlets':20}})
 assert.equal(assorted.rows.find(row=>row.variant_name==='Rings').total,29)
 assert.equal(assorted.rows.find(row=>row.variant_name==='Glazed Circlets').total,20)
 assert(!assorted.rows.some(row=>row.variant_name.includes('Assorted')))
 assert.equal(assorted.totalPieces,60)
 const manualItem = {variant_name:CHRISTMAS_20_BOX.name,quantity:2,retail_price:270,total_price:540}
 const date='2026-11-01'
 const onlineSummary=summarizeAcceptedOnlineOrders({ok:true,date,orders:[{id:'online',status:'accepted',scheduled_at:'2026-11-01T10:00:00+08:00'}],items:[{order_id:'online',product_id:CHRISTMAS_20_BOX.code,quantity:1,pieces_per_unit:20}]},date)
 const combined=runForecast(true,onlineSummary,[{...invoice,delivery_invoice_items:[...invoice.delivery_invoice_items,manualItem]}])
 const expected={'Glazed Circlets':11,'Christmas Snowflakes':2,'Christmas Candy Canes':2,'Christmas Snowman':1,'Christmas Gingerbread':1,'Christmas Small Shells':3}
 for (const [name,perBox] of Object.entries(expected)) {
   const row=combined.rows.find(row=>row.variant_name===name)
   assert.equal(row.total,3*perBox)
   assert.equal(row.invoicePieces,2*perBox)
   assert.equal(row.onlinePieces,perBox)
   assert.equal(combined.getDryPremixGramsPerPiece(name),11.7)
 }
 assert.equal(combined.rows.find(row=>row.variant_name==='Shells').total,11)
 assert.equal(combined.getDryPremixGramsPerPiece('Shells'),27)
 assert.equal(combined.christmas20Packing,3)
 assert.equal(combined.christmas20Premix,234)
 assert.equal(combined.totalPieces,94)
 assert.ok(Math.abs(combined.totalDryPremixG - 1620) < 1e-8)
 assert.equal(runForecast(false,null,[]).christmas20Packing,0)
 assert.equal(physicalDonutQuantity(manualItem),40)
 assert.throws(()=>assertWholeSeasonalBoxes([{...manualItem,quantity:1.5}]))
 assert.equal(manualItem.total_price,540)
})
