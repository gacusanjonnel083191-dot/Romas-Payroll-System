import test from 'node:test'
import assert from 'node:assert/strict'
import { canAccessDeliveryFeeChecker } from '../src/customerOrders/deliveryFeeChecker.mjs'
import { staffDeliveryFee, DELIVERY_ORIGIN } from '../supabase/functions/staff-delivery-fee/quote.mjs'
import { deliveryFeeForDistance } from '../supabase/functions/public-ordering/delivery-routing.mjs'

const ids = ['213df393-6ae8-4e39-bf2a-c767a42d6258', '93057d4b-c43f-4a0a-8e4a-82d6674617ce', 'ecb83890-f0de-4d21-91a0-3e4186db27e9']
test('the same three active linked accounts see the checker', () => {
  const user = {id:'test-session'}
  for (const id of ids) {
    const profile = {id,is_active:true,auth_user_id:user.id}
    assert.equal(canAccessDeliveryFeeChecker(user,profile),true)
    assert.equal(canAccessDeliveryFeeChecker(user,{...profile,is_active:false}),false)
    assert.equal(canAccessDeliveryFeeChecker({id:'other-session'},profile),false)
    assert.equal(canAccessDeliveryFeeChecker(null,profile),false)
  }
  assert.equal(canAccessDeliveryFeeChecker(user,{id:'other',is_active:true,auth_user_id:user.id,role:'owner'}),false)
})

function setup({id=ids[0],access='full',rate=true,metres=5200,routeKey='mock',available=true}={}) {
  const calls = []
  const origin = {latitude:16.02,longitude:120.33}
  const tables = {admin_users:{id},customer_order_staff_permissions:{access_level:access},customer_pickup_locations:origin}
  const admin = {from(table){
    assert.ok(Object.hasOwn(tables,table), 'no order, payment or customer table used')
    calls.push(['table',table])
    return {select(){return this},eq(key,value){calls.push(['eq',key,value]);return this},async maybeSingle(){return {data:tables[table]}}}
  },async rpc(name,params){
    assert.equal(name,'customer_order_consume_rate_limit')
    calls.push(['limit',params.p_limit,params.p_window_seconds])
    return {data:rate}
  }}
  const fetcher = async (url,options) => {
    calls.push(['fetch',String(url),options.body])
    if (!available) return new Response(null,{status:503})
    return Response.json(String(url).includes('autocomplete') ? {features:[
      {properties:{label:'Nearby public landmark'},geometry:{coordinates:[120.39,16.03]}},
      {properties:{label:'Far away'},geometry:{coordinates:[121.1,14.5]}},
    ]} : {routes:[{summary:{distance:metres}}]})
  }
  const handle = (body, authUserId='test-session') => staffDeliveryFee({admin,authUserId,body,routeKey,rateSecret:'test',fetcher})
  return {handle,calls}
}

test('search accepts only authenticated approved staff and limits address requests', async () => {
  const {handle,calls} = setup()
  const body = {action:'search',query:'Public landmark, Dagupan'}
  assert.equal((await handle(body,null)).status,401)
  assert.deepEqual(calls,[])
  const denied = setup({id:'other-owner'})
  assert.equal((await denied.handle(body)).status,403)
  assert.equal(denied.calls.some(([type])=>type==='limit'||type==='fetch'),false)
  assert.equal((await setup({access:'view'}).handle(body)).status,403)
  const response = await handle(body)
  assert.deepEqual(response.payload.suggestions,[{label:'Nearby public landmark',latitude:16.03,longitude:120.39}])
  assert.deepEqual(calls.find(([type])=>type==='limit'),['limit',40,86400])
  assert.match(calls.find(([type])=>type==='fetch')[1],/boundary.country=PH/)
})
test('quotes use the same base and fractional km rounding as online checkout', async () => {
  for (const [metres,fee] of [[3000,80],[3001,90],[4000,90],[4001,100],[5200,110]]) {
    const {handle,calls} = setup({metres})
    const response = await handle({action:'calculate',latitude:16.03,longitude:120.39,origin:'must not override'})
    assert.deepEqual(response,{status:200,payload:{ok:true,roadKm:metres/1000,deliveryFee:fee}})
    assert.equal(deliveryFeeForDistance(metres/1000),fee)
    assert.ok(calls.some(call=>call[0]==='eq'&&call[1]==='name'&&call[2]===DELIVERY_ORIGIN))
    assert.deepEqual(calls.find(([type])=>type==='limit'),['limit',25,86400])
    assert.deepEqual(JSON.parse(calls.find(([type])=>type==='fetch')[2]).coordinates,[[120.33,16.02],[120.39,16.03]])
  }
})
test('invalid addresses, exhausted quota and missing routes never return a fee', async () => {
  const {handle,calls} = setup()
  assert.equal((await handle({action:'calculate',latitude:null,longitude:null})).status,422)
  assert.equal((await handle({action:'search',query:'a'})).status,422)
  assert.equal((await handle({action:'other'})).status,400)
  assert.equal(calls.some(([type])=>type==='limit'||type==='fetch'),false)
  const body = {action:'calculate',latitude:16.03,longitude:120.39}
  const limited = setup({rate:false})
  assert.equal((await limited.handle(body)).status,429)
  assert.equal(limited.calls.some(([type])=>type==='fetch'),false)
  for (const opts of [{available:false},{metres:0},{routeKey:''}]) {
    const response = await setup(opts).handle(body)
    assert.equal(response.status,503)
    assert.equal(response.payload.deliveryFee,undefined)
  }
})
