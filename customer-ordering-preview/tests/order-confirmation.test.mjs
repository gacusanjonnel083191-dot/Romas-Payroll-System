import test from 'node:test';
import assert from 'node:assert/strict';
import {isConfirmedCustomerOrder} from '../customer-order-display.mjs';

test('only successful fulfillment states display confirmation',()=>{
  for (const status of ['accepted','preparing','ready','out_for_delivery','completed']){
    assert.equal(isConfirmedCustomerOrder(status),true,status);
  }
  for (const status of ['pending_confirmation','declined','cancelled','paid',null,undefined]){
    assert.equal(isConfirmedCustomerOrder(status),false,String(status));
  }
});
