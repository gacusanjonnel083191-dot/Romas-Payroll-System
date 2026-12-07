import assert from 'node:assert/strict'
import test from 'node:test'
import {JSDOM} from 'jsdom'
import {mountEventPreorders} from '../event-preorder-ui.mjs'

const good={lat:16.04,lng:120.33}
const moved={lat:16.05,lng:120.34}
function makeLeaflet(){
 const maps=[]
 const L={
  map(){const obj={listeners:{},setView(center,zoom){Object.assign(this,{center,zoom});return this},getZoom(){return this.zoom},
   on(name,fn){this.listeners[name]=fn;return this},invalidateSize(){this.resized=true},remove(){this.removed=true}}
   maps.push(obj);return obj},
  tileLayer:()=>({addTo(){}}),
  marker(point,options){return {point,options,listeners:{},addTo(map){map.marker=this;return this},
   on(name,fn){this.listeners[name]=fn},getLatLng(){return this.point},setLatLng(point){this.point=point},remove(){this.removed=true}}},
 }
 return {L,maps}
}
function fixture(t){
 const dom=new JSDOM('<div id="root"></div>',{url:'https://example.test/order'})
 const {window}=dom
 for(const key of ['window','document','location','localStorage','sessionStorage','navigator','FormData']){
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,key)
  Object.defineProperty(globalThis,key,{value:key==='window'?window:window[key],configurable:true})
  t.after(()=>descriptor?Object.defineProperty(globalThis,key,descriptor):delete globalThis[key])
 }
 const calls=[]
 const {L,maps}=makeLeaflet()
 window.L=L
 Object.defineProperty(window.navigator,'geolocation',{value:{getCurrentPosition(fn){fn({coords:{latitude:moved.lat,longitude:moved.lng}})}}})
 const config={coverage:['Dagupan City','Calasiao'],occasions:['Wedding'],tiers:[{id:'P1',number:1,min:20,max:40}],siteKey:'mock'}
 const cleanup=mountEventPreorders(document.querySelector('#root'),{config,addressSearchAvailable:true,
  async call(action,body){calls.push({action,body});if(action==='address-suggest')return {suggestions:[{label:'Test Venue',latitude:good.lat,longitude:good.lng}]};throw Error('Test fixture: stop before checkout')},
  newCredential:()=>({requestId:'not-a-live-request',accessToken:'mock'}),
  loadTurnstile:async()=>({render(_,opts){opts.callback('test-only');window.turnstile={reset(){opts.callback('test-only')}};return 0}}),
 })
 t.after(()=>{cleanup();dom.window.close()})
 const form=document.querySelector('[data-event-form]')
 const change=(name,value)=>{form.elements[name].value=value;form.elements[name].dispatchEvent(new window.Event('change',{bubbles:true}))}
 const submit=async()=>{await Promise.resolve();await form.onsubmit({preventDefault(){}});return calls.at(-1).body}
 return {form,change,maps,submit,cleanup,calls}
}
test('delivery map captures a tapped and dragged venue pin without resetting the venue field',async t=>{
 const {form,change,maps,submit,cleanup}=fixture(t)
 assert.equal(maps.length,0)
 change('fulfillment','delivery')
 form.elements.venue.value='Test hall, main entrance'
 const map=maps[0]
 map.listeners.click({latlng:good})
 assert.equal(map.marker.options.draggable,true)
 map.marker.setLatLng(moved);map.marker.listeners.dragend()
 const body=await submit()
 assert.deepEqual([body.latitude,body.longitude],[moved.lat,moved.lng])
 assert.equal(body.venue,'Test hall, main entrance')
 cleanup();assert.equal(map.removed,true)
})
test('event delivery can submit full address without GPS; pickup sends no delivery pin',async t=>{
 const {form,change,maps,submit}=fixture(t)
 change('fulfillment','delivery')
 form.elements.venue.value='Test hall'
 let body=await submit()
 assert.equal(body.venue,'Test hall');assert.equal('latitude' in body,false)
 maps[0].listeners.click({latlng:good})
 change('fulfillment','pickup')
 body=await submit()
 assert.equal(body.venue,'');assert.equal('latitude' in body,false)
})
test('address search and GPS place a pin; changing municipality clears it',async t=>{
 const {form,change,maps,calls}=fixture(t)
 change('fulfillment','delivery')
 form.elements.venue.value='Test'
 await form.querySelector('[data-event-find]').onclick()
 assert.equal(calls[0].action,'address-suggest')
 form.querySelector('[data-event-results] button').click()
 assert.deepEqual(maps[0].marker.point,good)
 form.querySelector('[data-event-locate]').click()
 assert.deepEqual(maps[0].marker.point,moved)
 const marker=maps[0].marker
 change('municipality','Calasiao')
 assert.equal(marker.removed,true)
 assert.deepEqual(maps[0].center,[16.012,120.361])
 assert.equal(form.elements.venue.value,'Test Venue')
})
test('out-of-area pin is ignored and no GPS dependency blocks manual delivery',async t=>{
 const {form,change,maps,submit}=fixture(t)
 change('fulfillment','delivery')
 form.elements.venue.value='Full address'
 maps[0].listeners.click({latlng:{lat:0,lng:0}})
 assert.match(form.querySelector('[data-event-pin-status]').textContent,/outside/)
 assert.equal('latitude' in await submit(),false)
})
