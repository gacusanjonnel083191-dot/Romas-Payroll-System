import test from 'node:test';
import assert from 'node:assert/strict';
import {christmasLookActive} from '../christmas-look.mjs';
import {christmasPartyActive} from '../../supabase/functions/public-ordering/christmas-party-pricing.mjs';

test('the holiday look and sale price end on different dates in Manila',()=>{
  const at=(s)=>Date.parse(s);
  assert.equal(christmasPartyActive(at('2026-12-15T23:59:59+08:00')),true);
  assert.equal(christmasPartyActive(at('2026-12-16T00:00:00+08:00')),false);
  assert.equal(christmasLookActive(at('2026-12-16T00:00:00+08:00')),true);
  assert.equal(christmasLookActive(at('2027-01-03T23:59:59+08:00')),true);
  assert.equal(christmasLookActive(at('2027-01-04T00:00:00+08:00')),false);
});
