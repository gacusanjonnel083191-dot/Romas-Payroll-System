import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { findProduct, catalogCards } from '../customer-ordering-preview/catalog.mjs'
import { pricedItems } from '../supabase/functions/public-ordering/rules.mjs'
import { NEW_YEAR_20_BOX, CHRISTMAS_20_BOX, SEASONAL_BOXES, isNewManualInvoiceVariant, assertWholeSeasonalBoxes, physicalDonutQuantity, expandSeasonalProductionItems } from '../src/seasonalBoxPolicy.js'
import { summarizeAcceptedOnlineOrders } from '../src/customerOrderForecast.js'

const catalog=JSON.parse(readFileSync(new URL('../supabase/functions/public-ordering/catalog.json',import.meta.url),'utf8'))
const sql=readFileSync(new URL('../supabase/data-changes/20261224_new_year_20_manual_invoice_catalog.sql',import.meta.url),'utf8')
const id=NEW_YEAR_20_BOX.code

test('public catalog and checkout agree on 20 donuts and ₱270 per box without replacing Christmas options',()=>{
  const card=findProduct(id)
  assert.deepEqual([card.name,card.price,card.piecesPerUnit],[NEW_YEAR_20_BOX.name,270,20])
  assert.equal(catalogCards('box',"new year's donuts")[0].variants[0].id,id)
  assert.match(card.photoDisclosure,/Actual donuts may vary/)
  assert(readFileSync(new URL(card.cleanImage,new URL('../customer-ordering-preview/',import.meta.url))).length > 10_000)
  const cart=pricedItems([{id,quantity:2}],catalog)
  assert.deepEqual(cart,{lines:[{id,name:NEW_YEAR_20_BOX.name,quantity:2,price:270,unitLabel:'box of 20',piecesPerUnit:20}],subtotal:540})
  assert.equal(pricedItems([{id,quantity:1.5}],catalog),null)
  for(const christmasId of ['christmas-donut-box-20','christmas-gift-box-6','christmas-family-box-12']){
    assert(findProduct(christmasId))
    assert(pricedItems([{id:christmasId,quantity:1}],catalog))
  }
})

test('All current Christmas and New Year boxes can be invoiced with their original forecasts',()=>{
  const row={variant_name:NEW_YEAR_20_BOX.name,quantity:2}
  const christmas={variant_name:CHRISTMAS_20_BOX.name,quantity:1}
  for (const box of SEASONAL_BOXES) {
    const item={variant_name:box.name,quantity:2}
    assert(isNewManualInvoiceVariant({...box,is_active:true}))
    assert(!isNewManualInvoiceVariant({...box,is_active:false}))
    assert(isNewManualInvoiceVariant(item))
    assert.equal(physicalDonutQuantity(item),box.pieces*2)
    assert.equal(expandSeasonalProductionItems([item]).reduce((sum,line)=>sum+line.quantity,0),box.pieces*2)
  }
  assert(isNewManualInvoiceVariant(row))
  assert(isNewManualInvoiceVariant({name:'Glazed Circlets'}))
  assert.equal(physicalDonutQuantity(row),40)
  assert.throws(()=>assertWholeSeasonalBoxes([{...row,quantity:1.5}]),/whole boxes/)
  const variants=[{name:'Glazed Circlets',id:'circlets'}]
  assert.deepEqual(expandSeasonalProductionItems([row],variants),[{variant_id:'circlets',variant_name:'Glazed Circlets',quantity:40,seasonal_pieces:40,seasonal_box_name:NEW_YEAR_20_BOX.name}])
  assert.deepEqual(expandSeasonalProductionItems([christmas],variants).map(x=>[x.variant_name,x.quantity]),CHRISTMAS_20_BOX.components)
})

test('accepted-online replenishment adds 20 Circlets per box once while legacy Christmas keeps its recipe',()=>{
  const date='2026-12-31', order_id='synthetic-online-order'
  const make=(items)=>({ok:true,date,orders:[{id:order_id,status:'accepted',scheduled_at:'2026-12-31T01:00:00Z'}],items:items.map(i=>({order_id,...i}))})
  const item={product_id:id,quantity:2,pieces_per_unit:20}
  const items=[item,{product_id:CHRISTMAS_20_BOX.code,quantity:1,pieces_per_unit:20}]
  const result=summarizeAcceptedOnlineOrders(make(items),date)
  assert.equal(result.newYear20BoxCount,2)
  assert.equal(result.totalPieces,60)
  assert.equal(result.piecesByVariant['Glazed Circlets'],51)
  assert.equal(result.piecesByVariant['Christmas Snowflakes'],2)
  assert.equal(result.christmas20BoxCount,1)
  assert.throws(()=>summarizeAcceptedOnlineOrders(make([{...item,pieces_per_unit:1}]),date),/20 pieces per box/)
})

test('the catalog seed can run twice without renaming or changing existing seasonal boxes',async()=>{
  const db=new PGlite()
  try {
    await db.exec("create table donut_variants(id uuid default gen_random_uuid(),name text,category text,selling_price numeric,pieces_per_batch numeric,is_active boolean); insert into donut_variants(name,category,selling_price,pieces_per_batch,is_active) values ('Christmas Donut Box · 20 pcs','Seasonal Boxes',270,1,true);")
    const before=(await db.query("select * from donut_variants")).rows[0]
    await db.exec(sql);await db.exec(sql)
    const rows=(await db.query('select * from donut_variants')).rows
    assert.equal(rows.length,2)
    assert.deepEqual(rows.find(x=>x.name===before.name),before)
    assert.equal(Number(rows.find(x=>x.name===NEW_YEAR_20_BOX.name).selling_price),270)
  } finally {await db.close()}
})
