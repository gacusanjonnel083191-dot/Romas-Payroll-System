import test from 'node:test';
import assert from 'node:assert/strict';
import {isClosedFulfillmentDate,isNewYearOrderCutoffReached} from './fulfillment-closure.mjs';
import {availableSlots,firstFulfillmentDate,DELIVERY_HOURS} from '../../../customer-ordering-preview/logic.mjs';
const before = new Date('2026-12-30T14:59:59+08:00');
const at = new Date('2026-12-30T15:00:00+08:00');
test('December 31 cutoff occurs at exactly 3 PM Manila time',()=>{
  assert.equal(isNewYearOrderCutoffReached('2026-12-31',before),false);
  assert.equal(isNewYearOrderCutoffReached('2026-12-31',at),true);
  assert.equal(isClosedFulfillmentDate('2026-12-31'),false);
  assert.equal(isNewYearOrderCutoffReached('2027-12-31',at),false);
});
test('new pickup and delivery slots close, then next available date is January 4',()=>{
  for (const hours of [undefined,DELIVERY_HOURS]) {
    assert.ok(availableSlots('2026-12-31',before,hours).length>0);
    assert.deepEqual(availableSlots('2026-12-31',at,hours),[]);
    assert.ok(availableSlots('2027-01-04',at,hours).length>0);
  }
  assert.equal(firstFulfillmentDate(before),'2026-12-31');
  assert.equal(firstFulfillmentDate(at),'2027-01-04');
  for (const date of ['2027-01-01','2027-01-02','2027-01-03']) assert.equal(isClosedFulfillmentDate(date),true);
});
test('ordinary later cutoff stays 5 PM',()=>{
  assert.ok(availableSlots('2027-01-05',new Date('2027-01-04T16:59:59+08:00')).length>0);
  assert.deepEqual(availableSlots('2027-01-05',new Date('2027-01-04T17:00:00+08:00')),[]);
});
