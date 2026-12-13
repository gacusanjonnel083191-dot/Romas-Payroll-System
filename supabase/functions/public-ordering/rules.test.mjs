import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from './catalog.json' with {type:'json'};
import {DELIVERY_COVERAGE, PICKUP_HOURS, earliestOrderDate, isOrderDateAllowed, isSundayFulfillmentDate, isSundayPreorderTooLate, validatePickupSchedule, pricedItems, validPhone, validRequestId, validAccessToken} from './rules.mjs';
import {PRODUCTS} from '../../../customer-ordering-preview/catalog.mjs';

test('server catalog matches every storefront SKU and price and retains the ten legacy Circlet IDs', () => {
  const active = new Set(PRODUCTS.map(p=>p.id));
  const legacy = ['circlet-snow','circlet-midnight','circlet-berry','circlet-matcha','circlet-zigzag',
    'circlet-choco-drizzle','circlet-almonds','circlet-nut','circlet-cookies','circlet-double'];
  assert.deepEqual(catalog.filter(p=>!active.has(p.id)).map(p=>p.id),legacy);
  assert.ok(catalog.filter(p=>legacy.includes(p.id)).every(p=>p.price===13));
  const sort = (a,b) => a.id.localeCompare(b.id);
  assert.deepEqual(catalog.filter(p=>active.has(p.id)).sort(sort),
    PRODUCTS.map(({id,name,price,regularPrice,unitLabel,piecesPerUnit,type}) =>
      ({id,name,price:regularPrice??price,unitLabel,piecesPerUnit,type})).sort(sort));
});

test('the server recalculates quantities and rejects altered prices', () => {
  const result = pricedItems([{id:'double-choco',quantity:2,price:1},{id:'shells-6',quantity:1,price:1}],catalog);
  assert.equal(result.subtotal,206);
  assert.equal(result.lines[0].price,25);
  assert.equal(pricedItems([{id:'unknown',quantity:1}],catalog),null);
  assert.equal(pricedItems([{id:'double-choco',quantity:1},{id:'double-choco',quantity:1}],catalog),null);
  assert.equal(pricedItems([{id:'double-choco',quantity:0}],catalog),null);
  assert.equal(pricedItems([{id:'double-choco',quantity:1000}],catalog),null);
});

test('server rejects same-day pickup and closes next-day orders at 5 PM Manila time', () => {
  const before = new Date('2026-10-15T16:59:59+08:00');
  const cutoff = new Date('2026-10-15T17:00:00+08:00');
  const gas = 'Dagupan City - Malued (Centrum Gas)';
  assert.equal(earliestOrderDate(before), '2026-10-16');
  assert.equal(earliestOrderDate(cutoff), '2026-10-17');
  assert.equal(earliestOrderDate(new Date('2026-10-15T15:30:00+08:00')), '2026-10-16');
  assert.equal(isOrderDateAllowed('2026-10-15', before), false);
  assert.equal(isOrderDateAllowed('2026-10-16', before), true);
  assert.equal(isOrderDateAllowed('2026-10-16', cutoff), false);
  assert.equal(validatePickupSchedule(gas, '2026-10-15', '20:00', before), null);
  assert(validatePickupSchedule(gas, '2026-10-16', '08:00', before));
  assert.equal(validatePickupSchedule(gas, '2026-10-16', '08:00', cutoff), null);
  assert(validatePickupSchedule(gas, '2026-10-17', '08:00', cutoff));
  assert.equal(earliestOrderDate(new Date('2026-12-31T17:00:00+08:00')), '2027-01-02');
});

test('server enforces each pickup point’s Manila days and hours', () => {
  const now = new Date('2026-10-15T08:00:00+08:00');
  const novo='Dagupan City - Arellano St. (Novo)';
  const bonuan='Dagupan City - Bonuan Gueset';
  const school='Dagupan City - Malued (St. Albert School)';
  const gas='Dagupan City - Malued (Centrum Gas)';
  assert.equal(Object.keys(PICKUP_HOURS).length,4);
  assert.equal(validatePickupSchedule(novo,'2026-10-16','09:00',now),'2026-10-16T01:00:00.000Z');
  assert.equal(validatePickupSchedule(novo,'2026-10-16','08:30',now),null);
  assert(validatePickupSchedule(novo,'2026-10-17','18:00',now)); // Saturday close
  assert.equal(validatePickupSchedule(novo,'2026-10-18','10:00',now),null); // Sunday
  assert(validatePickupSchedule(bonuan,'2026-10-17','09:00',now));
  assert(validatePickupSchedule(bonuan,'2026-10-17','18:00',now));
  assert.equal(validatePickupSchedule(bonuan,'2026-10-17','08:30',now),null);
  assert.equal(validatePickupSchedule(bonuan,'2026-10-17','18:30',now),null);
  assert.equal(validatePickupSchedule(bonuan,'2026-10-18','10:00',now),null);
  assert.equal(validatePickupSchedule('Dagupan City - Perez Blvd. (PAMMA)','2026-10-16','10:00',now),null);
  assert(validatePickupSchedule(school,'2026-10-17','18:00',now));
  assert.equal(validatePickupSchedule(school,'2026-10-18','10:00',now),null);
  assert(validatePickupSchedule(gas,'2026-10-18','20:00',now)); // This location is open Sunday
  assert.equal(validatePickupSchedule(gas,'2026-10-18','20:30',now),null);
  assert.equal(validatePickupSchedule(gas,'2026-02-30','10:00',now),null);
  assert.equal(validatePickupSchedule(gas,'2026-10-16','07:30',now),null);
  assert.equal(validatePickupSchedule('Dagupan City','2026-10-16','10:00',now),null);
});

test('Sunday orders close Friday at 4 PM Manila time', () => {
  assert.equal(isSundayFulfillmentDate('2026-11-22'), true);
  assert.equal(isSundayPreorderTooLate('2026-11-22', new Date('2026-11-20T07:59:59Z')), false);
  assert.equal(isOrderDateAllowed('2026-11-22', new Date('2026-11-20T07:59:59Z')), true);
  assert.equal(isSundayPreorderTooLate('2026-11-22', new Date('2026-11-20T08:00:00Z')), true);
  assert.equal(isOrderDateAllowed('2026-11-22', new Date('2026-11-20T08:00:00Z')), false);
  assert.equal(isOrderDateAllowed('2026-11-29', new Date('2026-11-20T08:00:00Z')), true);
  assert.equal(isOrderDateAllowed('2026-11-23', new Date('2026-11-20T09:00:00Z')), true);
});

test('request credentials and delivery coverage are constrained', () => {
  assert(validPhone('09123456789'));
  assert(!validPhone('123'));
  assert(validRequestId('6f21cd16-4b55-41cc-95e8-4fd76094b4bc'));
  assert(validAccessToken('a'.repeat(64)));
  assert(!DELIVERY_COVERAGE.includes('Mapandan'));
  assert(!DELIVERY_COVERAGE.includes('San Jacinto'));
});
