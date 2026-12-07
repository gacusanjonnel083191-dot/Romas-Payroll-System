import {test} from 'node:test'
import assert from 'node:assert/strict'
import {JSDOM} from 'jsdom'
import {handleEventPreorders} from '../supabase/functions/public-ordering/event-preorders.mjs'
import {eventMenuReference} from '../supabase/functions/public-ordering/event-preorder-policy.mjs'
import {mountEventPreorders} from '../customer-ordering-preview/event-preorder-ui.mjs'
import {readFileSync} from 'node:fs'

test('event verification uses dedicated keys and an explicit intake flag',()=>{
 const source=readFileSync(new URL('../supabase/functions/public-ordering/index.ts',import.meta.url),'utf8')
 assert.ok(source.includes("enabled:Deno.env.get('EVENT_PREORDERS_ENABLED') === 'true'"))
 assert.ok(source.includes("siteKey:Deno.env.get('EVENT_PREORDERS_TURNSTILE_SITE_KEY') || TURNSTILE_SITE_KEY"))
 assert.ok(source.includes("secretKey:Deno.env.get('EVENT_PREORDERS_TURNSTILE_SECRET_KEY') || TURNSTILE_SECRET_KEY"))
 assert.ok(source.includes('turnstileSiteKey:TURNSTILE_SITE_KEY'))
})

test('customer can inspect every approved package with matching quantities and estimate',async()=>{
 const config=await handleEventPreorders({enabled:true,siteKey:'test',secretKey:'test',body:{action:'event-config'},request:new Request('https://example.test'),reply:(status,body)=>body})
 assert.equal(config.packages.length,25)
 const dom=new JSDOM('<div id="root"></div>',{url:'https://example.test/order'})
 const prior={}
 for(const key of ['location','localStorage','sessionStorage']){prior[key]=globalThis[key];globalThis[key]=dom.window[key]}
 const root=dom.window.document.getElementById('root')
 const cleanup=mountEventPreorders(root,{config,call:async()=>({}),newCredential:()=>({}),loadTurnstile:async()=>({render:()=>1,remove:()=>{}})})
 try{
  const select=(name,value)=>{const field=root.querySelector(`[name="${name}"]`);field.value=value;field.dispatchEvent(new dom.window.Event('change',{bubbles:true}))}
  for(const p of config.packages){
   select('occasion',p.occasion);select('packageId',p.packageId)
   const inclusions=root.querySelector('[data-event-package]')
   assert.equal(inclusions.querySelectorAll('li').length,p.items.length)
   for(const item of p.items)assert.ok(inclusions.textContent.includes(`${item.qty} × ${item.name}`))
   const base=eventMenuReference(p.items)
   select('design','regular')
   assert.ok(root.querySelector('[data-event-price]').textContent.includes(new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(base/100)))
   select('design','customized')
   assert.ok(root.querySelector('[data-event-price]').textContent.includes(new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format((base+Math.round(base*8/100))/100)))
  }
  select('fulfillment','delivery')
  assert.equal(root.querySelector('[data-event-venue]').hidden,false)
  assert.ok(root.querySelector('[data-event-price]').textContent.includes('Delivery quote required'))
  select('fulfillment','pickup')
  assert.equal(root.querySelector('[data-event-venue]').hidden,true)
 }finally{cleanup();for(const key of Object.keys(prior)){if(prior[key]===undefined)delete globalThis[key];else globalThis[key]=prior[key]}dom.window.close()}
})
