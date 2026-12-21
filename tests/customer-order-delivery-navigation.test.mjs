import test from 'node:test'
import assert from 'node:assert/strict'
import {deliveryNavigationUrl} from '../src/customerOrders/deliveryNavigation.mjs'

test('staff turn-by-turn directions use only the exact saved delivery pin and device origin', () => {
  const url = new URL(deliveryNavigationUrl('16.02454810','120.3364346'))
  assert.equal(url.origin, 'https://www.google.com')
  assert.equal(url.pathname, '/maps/dir/')
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    api:'1', destination:'16.02454810,120.3364346', travelmode:'driving', dir_action:'navigate',
  })
  assert.equal(url.searchParams.has('origin'),false)
})

test('missing, malformed, out-of-range or placeholder pins never open navigation', () => {
  for (const [lat,lng] of [
    [null,120.33], [16.02,undefined], ['',120.33], [16.02,' '],
    ['16.02&origin=malicious',120.33], [Infinity,120.33], [90.01,120.33], [16.02,181], [0,0],
  ]) assert.equal(deliveryNavigationUrl(lat,lng),null)
})
