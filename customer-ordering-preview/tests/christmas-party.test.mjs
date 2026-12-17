import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {findProduct} from '../catalog.mjs';
import {pricedItems} from '../../supabase/functions/public-ordering/rules.mjs';
import {christmasPartyPrice, christmasPartyPriceChanged} from '../../supabase/functions/public-ordering/christmas-party-pricing.mjs';
import {summarizeAcceptedOnlineOrders} from '../../src/customerOrderForecast.js';
const catalog = JSON.parse(readFileSync(new URL('../../supabase/functions/public-ordering/catalog.json',import.meta.url)));
const items = [{id:'assorted-circlets-20',quantity:1,expectedUnitPrice:250},{id:'assorted-bites-62',quantity:2,expectedUnitPrice:350}];
const price = time => pricedItems(items,catalog.map(p=>({...p,price:christmasPartyPrice(p.id,p.price,Date.parse(time))})));
test('Manila midnight changes both box prices; checkout rejects an outdated quote', () => {
  const before = price('2026-12-15T23:59:59.999+08:00');
  const after = price('2026-12-16T00:00:00+08:00');
  assert.equal(before.subtotal,950);
  assert.equal(after.subtotal,1004);
  assert.equal(christmasPartyPriceChanged(items,before.lines),false);
  assert.equal(christmasPartyPriceChanged(items,after.lines),true);
  for (const line of after.lines) {
    assert.equal(line.piecesPerUnit, findProduct(line.id).piecesPerUnit);
    assert.equal(line.price, findProduct(line.id).regularPrice);
  }
  assert.equal(christmasPartyPrice('assorted-circlets-12',156,Date.parse('2026-12-15T12:00:00+08:00')),156);
});
test('two bites boxes and one circlets box carry the full piece count into production', () => {
  const date='2026-12-17';
  const p={ok:true,date,orders:[{id:'test',status:'accepted',scheduled_at:'2026-12-17T09:00:00+08:00'}],items:price('2026-12-15T21:15:00+08:00').lines.map(l=>({order_id:'test',product_id:l.id,quantity:l.quantity,pieces_per_unit:l.piecesPerUnit}))};
  assert.deepEqual(summarizeAcceptedOnlineOrders(p,date),{orderCount:1,totalPieces:144,christmas20BoxCount:0,piecesByVariant:{'Glazed Circlets':20,'Assorted Bites':124},unallocatedPiecesByVariant:{'Glazed Circlets':20,'Assorted Bites':124}});
});
