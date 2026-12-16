import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {findProduct,catalogCards} from '../catalog.mjs';
import {cartSubtotal} from '../logic.mjs';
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
test('production reports accepted boxes as a separate line, with 20 pieces per box',()=>{
 const date='2026-12-20',base={ok:true,date,orders:[{id:'x',status:'accepted',scheduled_at:'2026-12-20T09:00:00+08:00'}]};
 const item={order_id:'x',product_id:id,product_name:p.name,quantity:2,pieces_per_unit:20};
 const result=summarizeAcceptedOnlineOrders({...base,items:[item]},date);
 assert.equal(result.totalPieces,40);assert.deepEqual(result.piecesByVariant,{'Christmas Donut Box (premix weighed separately)':40});
 assert.throws(()=>summarizeAcceptedOnlineOrders({...base,items:[{...item,pieces_per_unit:2}]},date),/20 pieces/);
});
