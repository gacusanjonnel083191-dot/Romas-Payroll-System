import test from 'node:test';
import assert from 'node:assert/strict';
import {availableSlots, DELIVERY_HOURS, firstFulfillmentDate} from '../logic.mjs';
import {isOrderDateAllowed, validatePickupSchedule, validateSchedule} from '../../supabase/functions/public-ordering/rules.mjs';
import {handleEventPreorders} from '../../supabase/functions/public-ordering/event-preorders.mjs';
import {CHRISTMAS_CLOSURE_MESSAGE} from '../../supabase/functions/public-ordering/fulfillment-closure.mjs';

const closedDates = [
  '2026-12-23','2026-12-25','2026-12-26','2026-12-27',
  '2027-01-01','2027-01-02','2027-01-03'
];
test('Only the specified holiday dates are closed for pickups and deliveries', () => {
  const now = new Date('2026-12-16T12:00:00+08:00');
  const loc = 'Dagupan City - Bonuan Gueset';
  for (const d of [...closedDates, '2026-12-22', '2026-12-24', '2026-12-28', '2026-12-31', '2027-01-04', '2027-12-23']) {
    const open = !closedDates.includes(d);
    assert.equal(isOrderDateAllowed(d, now), open);
    assert.equal(Boolean(validateSchedule(d, '10:00', now)), open);
    assert.equal(Boolean(validatePickupSchedule(loc, d, '10:00', now)), open);
    assert.equal(availableSlots(d, now, DELIVERY_HOURS).length > 0, open);
  }
  assert.equal(firstFulfillmentDate(new Date('2026-12-22T16:59:59+08:00')), '2026-12-24');
  assert.equal(firstFulfillmentDate(new Date('2026-12-21T17:00:00+08:00')), '2026-12-24');
  assert.equal(firstFulfillmentDate(new Date('2026-12-24T12:00:00+08:00')), '2026-12-28');
  assert.equal(firstFulfillmentDate(new Date('2026-12-31T12:00:00+08:00')), '2027-01-04');
});

test('Event pre-orders on all closed dates stop before any database call', async () => {
  const admin = new Proxy({}, {get(){throw new Error('Unexpected database access');}});
  for (const date of closedDates) for (const fulfillment of ['pickup','delivery']) {
    const result = await handleEventPreorders({
      admin, request:new Request('https://example.com'), enabled:true, siteKey:'set', secretKey:'set',
      body:{action:'event-submit',date,fulfillment},
      reply:(status,body)=>({status,body}),
    });
    assert.deepEqual(result,{status:422,body:{ok:false,message:CHRISTMAS_CLOSURE_MESSAGE}});
  }
});
