import test from 'node:test'
import assert from 'node:assert/strict'
import { canAccessDeliveryFeeChecker, checkDeliveryFee } from '../src/customerOrders/deliveryFeeChecker.mjs'

test('delivery checker honors checkout rates and rounds a fraction up', () => {
  for (const [distance, fee] of [['0', 80], ['3', 80], ['3.001', 90], ['4', 90], ['4.001', 100], ['5.2', 110], ['100', 1050]]) {
    assert.equal(checkDeliveryFee(distance)?.fee, fee)
  }
  for (const distance of ['', null, '1.0001', '-1', '100.001', 'Infinity', '1e2', '3km']) {
    assert.equal(checkDeliveryFee(distance), null)
  }
})

test('only the three linked and active named staff profiles show the checker', () => {
  const user = { id: 'test-session' }
  for (const id of ['213df393-6ae8-4e39-bf2a-c767a42d6258', '93057d4b-c43f-4a0a-8e4a-82d6674617ce', 'ecb83890-f0de-4d21-91a0-3e4186db27e9']) {
    const profile = { id, is_active: true, auth_user_id: user.id }
    assert.equal(canAccessDeliveryFeeChecker(user, profile), true)
    assert.equal(canAccessDeliveryFeeChecker(user, { ...profile, is_active: false }), false)
    assert.equal(canAccessDeliveryFeeChecker({id:'different-session'}, profile), false)
    assert.equal(canAccessDeliveryFeeChecker(null, profile), false)
  }
  assert.equal(canAccessDeliveryFeeChecker(user, { id: 'other', is_active: true, auth_user_id: user.id, role: 'owner' }), false)
})
