import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {findProduct,catalogCards} from '../catalog.mjs';
import {cartSubtotal} from '../logic.mjs';
import {customerRetailInvoiceHtml} from "../customer-invoice.mjs";
import {pricedItems} from '../../supabase/functions/public-ordering/rules.mjs';
import {summarizeAcceptedOnlineOrders} from '../../src/customerOrderForecast.js';
const id='christmas-donut-box-20';
const menu=JSON.parse(readFileSync(new URL('../../supabase/functions/public-ordering/catalog.json',import.meta.url),'utf8'));
const p=findProduct(id);
test('Christmas box uses the same price and piece count in catalog, cart and server',()=>{
 assert.equal(p.price,270);assert.equal(p.piecesPerUnit,20);assert.equal(p.type,'box');
 assert.equal(catalogCards('box','Christmas').find(x=>x.name==='Christmas Donut Box').variants.length,1);
 assert.ok(existsSync(new URL('../'+p.cleanImage,import.meta.url)));
 assert.equal(cartSubtotal([p],{[id]:2}),540);
 const priced=pricedItems([{id,quantity:2,price:1}],menu);assert.equal(priced.subtotal,540);assert.equal(priced.lines[0].piecesPerUnit,20);
 const featured=readFileSync(new URL('../main.js',import.meta.url),'utf8');assert.match(featured,/\['christmas-donut-box-20','assorted-circlets-20','assorted-bites-62'\]/);
});
test('production expands each accepted Christmas box into exactly 20 specified pieces',()=>{
 const date='2026-12-20',base={ok:true,date,orders:[{id:'x',status:'accepted',scheduled_at:'2026-12-20T09:00:00+08:00'}]};
 const item={order_id:'x',product_id:id,product_name:p.name,quantity:2,pieces_per_unit:20};
 const result=summarizeAcceptedOnlineOrders({...base,items:[item]},date);
 assert.equal(result.totalPieces,40);assert.equal(result.christmas20BoxCount,2);
 assert.deepEqual(result.piecesByVariant,{'Glazed Circlets':22,'Christmas Snowflakes':4,'Christmas Candy Canes':4,'Christmas Snowman':2,'Christmas Gingerbread':2,'Christmas Small Shells':6});
 assert.deepEqual(result.unallocatedPiecesByVariant,{});
 assert.throws(()=>summarizeAcceptedOnlineOrders({...base,items:[{...item,pieces_per_unit:2}]},date),/20 pieces/);
});
test('online invoice shows box and physical piece counts without adjusting the amount',()=>{
 const invoice={status:'active',invoice_number:'RI-2026-ABCDEF123456', fulfillment_type:'pickup',
  scheduled_at:'2026-12-20T09:00:00+08:00',issued_at:'2026-12-17T10:00:00+08:00',
  subtotal:540,delivery_fee:0,total:540,
  items:[{product_id:id,product_name:p.name,quantity:2,unit_label:'box of 20',unit_price:270,line_total:540}]}
 const html=customerRetailInvoiceHtml(invoice)
 assert.match(html,/2 boxes · 40 donuts total/)
 assert.match(html,/₱540\.00/)
 assert.doesNotMatch(customerRetailInvoiceHtml({...invoice,items:[{...invoice.items[0],product_id:'assorted-circlets-20'}] }),/40 donuts total/)
});
