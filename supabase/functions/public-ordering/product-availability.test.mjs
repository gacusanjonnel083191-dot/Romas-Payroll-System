import test from 'node:test';
import assert from 'node:assert/strict';
import {isNewOrderProductAvailable,BITES_REOPEN_AT} from './product-availability.mjs';
import {PRODUCTS,catalogCards} from '../../../customer-ordering-preview/catalog.mjs';
const paused = ["assorted-bites-62","choco-balls","matcha-pops","strawberry-pops","taro-pops","choco-lollisticks"];
const visible = () => [...catalogCards('piece').map(p=>p.id),...catalogCards('box').flatMap(g=>g.variants.map(p=>p.id))];
test('only the six exact SKUs pause; all other products stay available',()=>{
 for (const p of PRODUCTS) assert.equal(isNewOrderProductAvailable(p.id,BITES_REOPEN_AT-1),!paused.includes(p.id));
 for (const id of paused) assert.equal(isNewOrderProductAvailable(id,BITES_REOPEN_AT),true);
 assert.equal(new Date(BITES_REOPEN_AT).toISOString(),'2027-01-03T16:00:00.000Z');
});
test('catalog hides unavailable SKUs but preserves historical metadata and restores on January 4',()=>{
 const original = Date.now;
 try {
   Date.now=()=>BITES_REOPEN_AT-1;
   assert.deepEqual(visible().filter(id=>paused.includes(id)),[]);
   for (const p of PRODUCTS) assert.equal(visible().includes(p.id),!paused.includes(p.id));
   Date.now=()=>BITES_REOPEN_AT;
   for (const id of paused) assert.ok(visible().includes(id));
 } finally {Date.now=original;}
});
