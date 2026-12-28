import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
test('private attendance PDF and notification access',async()=>{
 const db=new PGlite()
 await db.exec(`
 create schema private; create schema auth; create schema storage;
 create role anon; create role authenticated;
 grant usage on schema auth,private,storage to authenticated,anon;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table public.admin_users(id uuid primary key,auth_user_id uuid,full_name text,role text,is_active bool);
 create table storage.buckets(id text primary key,name text,public bool,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
 alter table storage.objects enable row level security;
 grant select,insert,delete on storage.objects to authenticated,anon;
 `)
 const ids=Array.from({length:7},(_,i)=>'00000000-0000-0000-0000-00000000000'+(i+1))
 const [owner,arlyn,other,myra,sheryl,inactive,file]=ids
 for(const [i,role] of ['owner','supervisor','supervisor','hr','payroll','supervisor'].entries())
  await db.query('insert into admin_users values ($1,$1,$1::uuid::text,$2,$3)',[ids[i],role,i!==5])
 await db.exec(await readFile('supabase/migrations/20261228035120_confidential_hr_pdfs.sql','utf8'))
 const who=async(id,role='authenticated')=>{await db.exec('reset role; set role '+role);await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||''])}
 const see=async(n,note)=>{const {rows:[x]}=await db.query('select (select count(*) from confidential_hr_pdfs) as docs,(select count(*) from storage.objects) as files,has_confidential_hr_print_request() as note');assert.deepEqual([Number(x.docs),Number(x.files),x.note],[n,n,note])}
 await who(sheryl)
 await assert.rejects(db.query("insert into confidential_hr_pdfs(file_name) values ('bad.pdf')"),/row-level security/i)
 await who(owner)
 await db.query("insert into confidential_hr_pdfs(id,file_name,viewer_id,print_requested) values ($1,'test.pdf',$2,true)",[file,arlyn])
 await db.query("insert into storage.objects values ('confidential-hr-pdfs',$1)",[file+'.pdf'])
 await who(arlyn);await see(0,false)
 await who(owner);await see(1,false);await db.query('update confidential_hr_pdfs set ready=true where id=$1',[file])
 await who(arlyn);await see(1,true)
 assert.equal((await db.query('update confidential_hr_pdfs set viewer_id=$1 returning id',[other])).rows.length,0)
 for(const id of [other,myra,sheryl,inactive,null]){await who(id);await see(0,false)}
 await who(null,'anon');await assert.rejects(db.query('select * from confidential_hr_pdfs'),/permission denied/i)
 assert.equal(Number((await db.query('select count(*) n from storage.objects')).rows[0].n),0)
 await who(owner);await db.query('update confidential_hr_pdfs set viewer_id=null, print_requested=false where id=$1',[file])
 await who(arlyn);await see(0,false);await db.close()
})
