import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {catalogCards} from '../catalog.mjs';
import {pricedItems} from '../../supabase/functions/public-ordering/rules.mjs';
import {productionVariantForProduct} from '../../src/customerOrderForecast.js';
const serverCatalog=JSON.parse(readFileSync(new URL('../../supabase/functions/public-ordering/catalog.json',import.meta.url)));
const names=['Berry Crown','Choco Almonds','Choco Drizzle','Choco Mallow','Choco Sprinkles','Cookie Crumble','Double Choco','Green Tealiscious','Nuts and Kisses','Nutty Choco','Snow Sprinkles'];

test('the storefront shows exactly the 11 replacement circlet flavors at ₱13 with their own images',()=>{
  const circlets=catalogCards('piece').filter(p=>p.category==='Glaze Circlets');
  assert.deepEqual(circlets.map(p=>p.displayName),names);
  assert.ok(circlets.every(p=>p.id.startsWith('circlet-v2-')&&p.price===13&&p.piecesPerUnit===1));
  assert.ok(circlets.every(p=>existsSync(new URL(p.cleanImage,new URL('../',import.meta.url)))));
});
test('checkout prices and classifies every replacement without changing historical IDs',()=>{
  const circlets=catalogCards('piece').filter(p=>p.category==='Glaze Circlets');
  const priced=pricedItems(circlets.map(p=>({id:p.id,quantity:2,expectedUnitPrice:p.price})),serverCatalog);
  assert.equal(priced.subtotal,286);
  assert.deepEqual(priced.lines.map(p=>p.name),names.map(n=>n+' Circlet'));
  assert.ok(circlets.every(p=>productionVariantForProduct(p.id)==='Glazed Circlets'));
  assert.equal(serverCatalog.find(p=>p.id==='circlet-snow').name,'Snow Sprinkle Delight Circlet');
});
