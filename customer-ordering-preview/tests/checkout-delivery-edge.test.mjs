import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';

test('edge quotes publicly with the fixed origin and saves only the displayed road fee',async t=>{
  const entry=new URL('../../supabase/functions/public-ordering/index.ts',import.meta.url);
  const source=readFileSync(entry,'utf8').replace(
    "import {createClient} from 'npm:@supabase/supabase-js@2.105.4'",
    'const createClient = globalThis.__checkoutTestClient');
  const hooks=registerHooks({load(url,context,next){
    if(url!==entry.href)return next(url,context);
    return {format:'module-typescript',shortCircuit:true,source};
  }});
  t.after(()=>hooks.deregister());
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-21T15:00:00+08:00')});
  let serve;
  const env={PUBLIC_ORDERING_SUBMISSIONS_ENABLED:'true',PUBLIC_ORDERING_DELIVERY_ENABLED:'true',
    OPENROUTESERVICE_API_KEY:'fixture',SUPABASE_URL:'https://fixture.example',SUPABASE_SERVICE_ROLE_KEY:'fixture'};
  globalThis.Deno={env:{get:k=>env[k]},serve:handler=>{serve=handler;}};
  t.after(()=>delete globalThis.Deno);
  const savedCalls=[];
  let priorOrder=null;
  let roadMetres=3600;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.match(url,/directions\/driving-car/);
    assert.deepEqual(JSON.parse(options.body).coordinates,[[120.33,16.02],[120.332,16.025]]);
    return Response.json({routes:[{summary:{distance:roadMetres}}]});
  });
  globalThis.__checkoutTestClient=()=>({
    from(table){
      const filter={};
      return {select(){return this;},eq(key,value){filter[key]=value;return this;},
        async single(){
          if(table==='customer_ordering_control')return {data:{enabled:true,version:1}};
          assert.equal(table,'customer_orders');
          return {data:{fulfillment_type:'delivery',subtotal:270,total:360,delivery_quoted_at:'tested'}};
        },
        async maybeSingle(){
          if(table==='customer_orders')return {data:priorOrder};
          assert.equal(table,'customer_pickup_locations');
          assert.equal(filter.name,'Dagupan City - Malued (Centrum Gas)');
          assert.equal(filter.is_active,true);
          return {data:{latitude:16.02,longitude:120.33}};
        }};
    },
    async rpc(name,args){
      if(name==='customer_order_consume_rate_limit')return {data:true};
      assert.equal(name,'customer_submit_quoted_delivery_order');
      savedCalls.push(args);
      return {data:[{id:'order-id',order_code:args.p_order_code,reused:false}]};
    },
  });
  t.after(()=>delete globalThis.__checkoutTestClient);
  await import(entry.href);
  const pin={municipality:'Dagupan City',latitude:16.025,longitude:120.332};
  const api=async body=>{
    const res=await serve(new Request('https://fixture.example',{method:'POST',body:JSON.stringify(body),
      headers:{'content-type':'application/json','x-forwarded-for':'192.0.2.1'}}));
    return {status:res.status,data:await res.json()};
  };
  const quote=await api({action:'delivery-quote',...pin});
  assert.deepEqual(quote,{status:200,data:{ok:true,roadKm:3.6,deliveryFee:90}});
  assert.equal((await api({action:'delivery-quote',...pin,latitude:null})).status,422);
  const order={action:'submit',...pin,requestId:'a27ab2de-e998-4095-ac78-059c1f82d194',accessToken:'f'.repeat(64),
    fulfillmentType:'delivery',name:'Test Customer',phone:'09171234567',date:'2026-12-22',time:'10:00',
    address:'Sample barangay, Sample street',landmark:'Sample gate',items:[{id:'christmas-box-20',quantity:1}],expectedDeliveryFee:90};
  const catalog=JSON.parse(readFileSync(new URL('../../supabase/functions/public-ordering/catalog.json',import.meta.url)));
  order.items[0].id=catalog.find(p=>p.price===270).id;
  roadMetres=4001;
  assert.equal((await api(order)).data.code,'delivery_quote_changed');
  assert.equal(savedCalls.length,0);
  roadMetres=3600;
  const result=await api(order);
  assert.equal(result.status,200,JSON.stringify(result));
  assert.equal(result.data.total,360);
  assert.equal(savedCalls[0].p_expected_fee,90);
  assert.equal(savedCalls[0].p_road_km,3.6);
  assert.equal(savedCalls[0].p_origin_location,'Dagupan City - Malued (Centrum Gas)');
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(order.accessToken));
  priorOrder={access_token_hash:Buffer.from(hash).toString('hex'),order_code:result.data.orderCode,fulfillment_type:'delivery',subtotal:270,total:360,delivery_quoted_at:'tested'};
  roadMetres=0;
  assert.equal((await api(order)).data.reused,true);
  assert.equal(savedCalls.length,1);
});
