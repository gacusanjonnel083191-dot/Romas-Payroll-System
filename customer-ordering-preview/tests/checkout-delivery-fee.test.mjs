import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {JSDOM} from 'jsdom';
import {roadRoute} from '../../supabase/functions/public-ordering/delivery-routing.mjs';

test('guest checkout uses the same road-distance pricing bands as staff',async()=>{
  for(const [distance,fee] of [[2999.49,80],[3000,80],[3000.5,90],[4000,90],[4001,100]]){
    const route=await roadRoute({latitude:16.02,longitude:120.33},{latitude:16.07,longitude:120.33},'fixture-only',async()=>Response.json({routes:[{summary:{distance}}]}));
    assert.equal(route.fee,fee);
  }
});

test('guest checkout shows fee and total before submit and clears a stale fee',async t=>{
  const dom=new JSDOM('<!DOCTYPE html><div id="app"></div>',{url:'https://shop.example/order'});
  const {window}=dom;
  t.after(()=>window.close());
  for(const k of ['window','document','location','history','localStorage','sessionStorage','CSS','FormData']){
    const existing=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,writable:true,value:k==='window'?window:window[k]});
    t.after(()=>{if(existing)Object.defineProperty(globalThis,k,existing);else delete globalThis[k];});
  }
  globalThis.CSS={escape:value=>value};
  window.scrollTo=()=>{};
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  let nextQuote=90;
  const calls=[];
  t.mock.method(globalThis,'fetch',async (_url, options)=>{
    const body=JSON.parse(options.body);calls.push(body);
    if(body.action==='config')return Response.json({ok:true,orderingEnabled:true,deliveryAvailable:true,deliveryFeeAtCheckout:true,
      addressSearchAvailable:true,deliveryCoverage:['Dagupan City'],pickupLocations:[{name:'Dagupan City',hours:{}}]});
    if(body.action==='delivery-quote')return Response.json({ok:true,deliveryFee:nextQuote});
    if(body.action==='submit')return Response.json({ok:false,code:'delivery_quote_changed',message:'The delivery fee changed. Check the new fee before sending.'},{status:409});
    throw new Error(body.action);
  });
  const file=new URL('../live-client.mjs',import.meta.url).href;
  const hooks=registerHooks({load(url,context,next){
    if(url===new URL('../main.js',import.meta.url).href)return {format:'module',shortCircuit:true,source:readFileSync(new URL(url),'utf8').replace('import.meta.env.VITE_EVENT_PREORDERS_ENABLED','false')};
    if(url!==file)return next(url,context);
    return {format:'module',shortCircuit:true,source:readFileSync(new URL(url),'utf8').replace('import.meta.env || {}',
      JSON.stringify({VITE_SUPABASE_URL:'https://fixture.example',VITE_SUPABASE_ANON_KEY:'fixture',VITE_PUBLIC_ORDERING_ENABLED:'true'}))};
  }});
  t.after(()=>hooks.deregister());
  await import('../main.js');
  const settle=()=>new Promise(resolve=>setTimeout(resolve,30));
  const el=(selector)=>{const found=document.querySelector(selector);assert.ok(found,selector);return found;};
  const submit=()=>el('#order-form button[type=submit]');
  await settle();
  el('[data-action=add]').click();
  el('[data-open-cart]').click();
  el('[data-nav=checkout]').click();
  await settle();
  assert.equal(submit().disabled,false,'pickup has no fee gate');
  const shortcut='[data-action="focus-delivery-address"]';
  assert.equal(document.querySelector(shortcut),null,'pickup has no delivery shortcut');
  el('[data-type=delivery]').click();
  const shortcutButton=el(shortcut);
  assert.equal(shortcutButton.textContent,'Enter your exact address to check delivery fee');
  assert.equal(shortcutButton.closest('.panel').querySelector('h3').textContent,'1. Pickup or delivery');
  assert.equal(shortcutButton.closest('.panel').nextElementSibling.querySelector('h3').textContent,'2. Date and time');
  assert.equal(shortcutButton.type,'button');
  const callsBeforeShortcut=calls.length;
  shortcutButton.click();
  assert.equal(document.activeElement,el('#address-search'));
  assert.equal(calls.length,callsBeforeShortcut,'shortcut does not make an API request');
  el('[data-action="manual-address"]').click();
  el(shortcut).click();
  assert.equal(document.activeElement,el('#address'));
  assert.equal(submit().disabled,true);
  const feeButton=el('[data-check-delivery-fee]');
  assert.equal(feeButton.disabled,true);
  assert.equal(document.querySelectorAll('[data-check-delivery-fee]').length,1);
  const feeBox=feeButton.closest('.quote-box');
  assert.ok(el('#addressDetails').compareDocumentPosition(feeBox)&window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(feeBox.nextElementSibling,el('[data-action="manual-address"]'));
  assert.ok(feeBox.compareDocumentPosition(el('#location-map'))&window.Node.DOCUMENT_POSITION_FOLLOWING);
  const setPin=(lat,lng)=>{
    el('#lat').value=lat;el('#lng').value=lng;
    el('#lng').dispatchEvent(new window.Event('change',{bubbles:true}));
  };
  setPin('16.02','120.33');
  el('[data-check-delivery-fee]').click();
  await settle();
  assert.equal(el('[data-delivery-fee-amount]').textContent,'₱90.00');
  const total=el('[data-delivery-all-in]').textContent;
  assert.notEqual(total,'—');
  assert.equal(submit().disabled,false);
  nextQuote=100;
  setPin('16.03','120.33');
  assert.equal(el('[data-delivery-fee-amount]').textContent,'Not calculated');
  assert.equal(submit().disabled,true);
  el('[data-check-delivery-fee]').click();
  await settle();
  assert.equal(el('[data-delivery-fee-amount]').textContent,'₱100.00');
  assert.equal(Number(el('[data-delivery-all-in]').textContent.slice(1).replaceAll(',',''))-
    Number(total.slice(1).replaceAll(',','')),10);
  el('#name').value='Test Customer';el('#phone').value='09171234567';
  el('#address').value='Test delivery street';el('#landmark').value='Test landmark';
  el('#order-form').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
  await settle();
  assert.equal(calls.find(x=>x.action==='submit')?.expectedDeliveryFee,100);
  assert.equal(el('[role=alert]').textContent,'The delivery fee changed. Check the new fee before sending.');
  assert.equal(submit().disabled,true);
});
