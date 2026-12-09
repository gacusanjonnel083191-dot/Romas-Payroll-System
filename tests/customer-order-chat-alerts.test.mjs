import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

test('chat alerts match invoices, skip answered and carried-over read messages, and preserve new messages on acknowledge',async()=>{
 const db=new PGlite()
 try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table customer_orders(id integer primary key,event_preorder_id integer,customer_name text,scheduled_at timestamptz,order_code text);
    create table customer_order_messages(id integer primary key,order_id integer,sender text,created_at timestamptz,body text);
    create table event_preorder_messages(preorder_id integer,sender text,created_at timestamptz,body text,read_by_staff_at timestamptz);
    create table customer_order_retail_invoices(order_id integer,status text,invoice_number text);
    insert into customer_orders values (1,null,'Regular','2026-12-09','RD-1'),(2,10,'Event','2026-12-16','RD-2'),(3,null,'No Invoice','2026-12-09','RD-3');
    insert into customer_order_retail_invoices values (1,'active','RI-1'),(2,'active','RI-2'),(3,'voided','RI-V');
    insert into customer_order_messages values
      (1,1,'customer','2026-12-07','old'),(2,1,'staff','2026-12-07','answered'),
      (3,1,'customer','2026-12-08','to acknowledge'),(4,1,'customer','2026-12-09','arrives after opening'),
      (5,2,'customer','2026-12-07','copied from event'),(6,2,'customer','2026-12-08','new event chat'),
      (7,3,'customer','2026-12-08','no invoice');
    insert into event_preorder_messages values (10,'customer','2026-12-07','copied from event','2026-12-08');
  `)
  const migration=await readFile(new URL('../supabase/migrations/20261209044000_customer_order_chat_alerts.sql',import.meta.url),'utf8')
  await db.exec(migration)
  await db.exec(migration)
  const snapshot=async()=> (await db.query('select customer_order_chat_alerts() as s')).rows[0].s
  const first=await snapshot()
  assert.equal(first.unreadCount,4)
  assert.equal(first.chats.find(x=>x.orderId===1).unreadCount,2)
  assert.equal(first.chats.find(x=>x.orderId===2).invoiceNumber,'RI-2')
  assert.equal(first.chats.find(x=>x.orderId===2).unreadCount,1)
  assert.equal(first.chats.find(x=>x.orderId===3).invoiceNumber,null)
  await db.exec("update customer_order_messages set read_by_staff_at=now() where order_id=1 and sender='customer' and read_by_staff_at is null and id<=3")
  assert.equal((await snapshot()).chats.find(x=>x.orderId===1).unreadCount,1)
  const permissions=(await db.query("select has_function_privilege('anon','customer_order_chat_alerts()','execute') as anon, has_function_privilege('authenticated','customer_order_chat_alerts()','execute') as signed, has_function_privilege('service_role','customer_order_chat_alerts()','execute') as staff")).rows[0]
  assert.deepEqual(permissions,{anon:false,signed:false,staff:true})
 }finally{await db.close()}
})

test('staff chat acknowledgement initializes its own order ID and updates only displayed customer messages', async()=>{
 const source=await readFile(new URL('../supabase/functions/public-ordering/index.ts',import.meta.url),'utf8')
 const branch=source.slice(source.indexOf("  if (action === 'staff-chat-badge' || action === 'staff-chat-read')"),source.indexOf("  if (action === 'staff-ordering-set')"))
 const calls=[]
 const query=new Proxy({maybeSingle:async()=>({data:{id:9}})}, {get(target,key){return target[key]??((...args)=>{calls.push([key,...args]);return key==='lte'?Promise.resolve({error:null}):query})}})
 const run=new Function('action','staff','body','admin','cleanText','validRequestId','reply',`return (async()=>{${branch}})()`)
 const reply=(status,body)=>({status,body})
 const args=['staff-chat-read',{isOwner:true},{orderId:'test-order',lastSeenMessageId:9},{from:()=>query},s=>s,x=>x==='test-order',reply]
 assert.deepEqual(await run(...args),{status:200,body:{ok:true}})
 assert.ok(calls.some(c=>c[0]==='eq'&&c[1]==='order_id'&&c[2]==='test-order'))
 assert.ok(calls.some(c=>c[0]==='lte'&&c[1]==='id'&&c[2]===9))
 const forbidden=await run(args[0],{isOwner:false},...args.slice(2))
 assert.equal(forbidden.status,403)
})
