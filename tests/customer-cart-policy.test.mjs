import test from 'node:test';
import assert from 'node:assert/strict';
import {orderEditEligibility as edit} from '../supabase/functions/public-ordering/order-edit-policy.mjs';

const scheduled = '2027-01-06T10:00:00+08:00';
const order = {status:'pending_confirmation',payment_status:'unpaid',advance_payment_amount:0,fulfillment_type:'delivery',scheduled_at:scheduled};
const at = s => new Date(s + '+08:00');
test('direct changes stop at exactly 5 p.m. Philippine time', () => {
  assert.equal(edit(order,at('2027-01-05T16:59:59')), 'direct');
  assert.equal(edit(order,at('2027-01-05T17:00:00')), 'cutoff_passed');
  assert.equal(edit(order,at('2027-01-06T08:00:00')), 'cutoff_passed');
});
test('Sunday rule takes precedence', () => {
  const sun={...order,scheduled_at:'2027-01-10T11:00:00+08:00'};
  assert.equal(edit(sun,at('2027-01-08T15:59:59')), 'direct');
  assert.equal(edit(sun,at('2027-01-08T16:00:00')), 'cutoff_passed');
});
test('paid and accepted orders never update directly under the review draft', () => {
  const now = at('2027-01-05T16:00:00');
  for (const extra of [{status:'accepted'}, {payment_status:'paid'}, {advance_payment_amount:'100.00'}, {advance_payment_amount:null}, {paid_at:scheduled}]) {
    assert.equal(edit({...order,...extra},now), 'staff_review');
  }
  for (const status of ['preparing','out_for_delivery','cancelled','completed']) assert.equal(edit({...order,status},now),'locked');
});
test('missing dates, unknown order type, events, holidays and paid orders after cutoff cannot use self-service', () => {
  const now = at('2026-12-24T15:30:00');
  assert.equal(edit({...order,scheduled_at:'invalid'},now),'locked');
  assert.equal(edit({...order,event_preorder_id:'event-1'},now),'not_supported');
  assert.equal(edit({...order,scheduled_at:'2026-12-25T10:00:00+08:00'},now),'closed');
  assert.equal(edit({...order,payment_status:'paid'},at('2027-01-05T17:30:00')),'cutoff_passed');
});
