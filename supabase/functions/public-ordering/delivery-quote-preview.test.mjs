import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createPreviewRouteCache, GUEST_QUOTE_IP_LIMIT, GUEST_QUOTE_SHARED_LIMIT, GUEST_QUOTE_WINDOW_SECONDS} from './delivery-quote-preview.mjs'
const origin={latitude:16.01,longitude:120.34}
const dest={latitude:16.02,longitude:120.33}
test('only the guest connection cap doubles; shared hourly cap remains 100',()=>{
 assert.equal(GUEST_QUOTE_IP_LIMIT,60)
 assert.equal(GUEST_QUOTE_SHARED_LIMIT,100)
 assert.equal(GUEST_QUOTE_WINDOW_SECONDS,3600)
})
test('same pin reuses a successful route', async()=>{
 const cache=createPreviewRouteCache(); let calls=0
 const load=async()=>({km:3.004,fee:90,calls:++calls})
 const a=await cache(origin,dest,load)
 const b=await cache(origin,{...dest},load)
 assert.deepEqual(a,b);assert.equal(calls,1)
})
test('concurrent identical preview requests coalesce',async()=>{
 const cache=createPreviewRouteCache();let calls=0
 let resolve
 const load=()=>{calls++;return new Promise(r=>{resolve=r})}
 const a=cache(origin,dest,load), b=cache(origin,dest,load)
 await Promise.resolve();assert.equal(calls,1)
 resolve({km:2.9,fee:80});assert.deepEqual(await a,await b)
})
test('different pin or dispatch point requires a new route',async()=>{
 const cache=createPreviewRouteCache();let calls=0
 const load=()=>++calls
 await cache(origin,dest,load)
 await cache(origin,{...dest,longitude:120.3301},load)
 await cache({...origin,latitude:16.01001},dest,load)
 assert.equal(calls,3)
})
test('expired preview is recalculated',async()=>{
 let now=0,calls=0
 const cache=createPreviewRouteCache({now:()=>now,ttlMs:100})
 const load=()=>++calls
 assert.equal(await cache(origin,dest,load),1)
 now=99;assert.equal(await cache(origin,dest,load),1)
 now=100;assert.equal(await cache(origin,dest,load),2)
})
test('failed quote is not cached',async()=>{
 const cache=createPreviewRouteCache();let calls=0
 const load=()=>{if(++calls===1)throw new Error('provider unavailable');return 90}
 await assert.rejects(cache(origin,dest,load),/provider unavailable/)
 assert.equal(await cache(origin,dest,load),90)
})
test('cache size is bounded',async()=>{
 const cache=createPreviewRouteCache({maxEntries:1});let calls=0
 const load=()=>++calls
 await cache(origin,dest,load);await cache(origin,{...dest,longitude:120.3301},load)
 assert.equal(await cache(origin,dest,load),3)
})
test('entry point preserves order submission recheck and limits other than quote',()=>{
 const s=fs.readFileSync(new URL('./index.ts',import.meta.url),'utf8')
 assert.match(s,/guest-delivery-quote-ip',rawIp,GUEST_QUOTE_IP_LIMIT,GUEST_QUOTE_WINDOW_SECONDS/)
 assert.match(s,/guest-delivery-quote-global','all',GUEST_QUOTE_SHARED_LIMIT,GUEST_QUOTE_WINDOW_SECONDS/)
 assert.equal((s.match(/onlineDeliveryRoute\(admin,latitude,longitude,true\)/g)||[]).length,1)
 assert.match(s,/try \{ route = await onlineDeliveryRoute\(admin,latitude,longitude\) \}/)
 assert.match(s,/submit-phone-hour', phoneKey, 4, 3600/)
})
