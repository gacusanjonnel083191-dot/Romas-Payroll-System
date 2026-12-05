import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

test('authenticated render computes event ownership without reaching an uninitialized role list',()=>{
 const app=readFileSync(process.env.EVENT_OWNER_TEST_SOURCE||new URL('../src/App.jsx',import.meta.url),'utf8')
 const roles=app.match(/^\s*const ADMIN_ROLE_VALUES\s*=.*$/m)
 const guard=app.match(/const canManageEventPreOrders = Boolean\([\s\S]*?getAdminAuthRoles\(adminAuthProfile\)\.includes\('owner'\)\)/)
 const normalize=app.match(/function normalizeAdminRole\(role\)\s*\{[\s\S]*?\n\s*\}/)
 const getRoles=app.match(/function getAdminAuthRoles\(profile\)\s*\{[\s\S]*?\n\s*\}/)
 assert.ok(roles&&guard&&normalize&&getRoles)
 const early=[roles,guard].sort((a,b)=>a.index-b.index)
 const js=[normalize[0],getRoles[0],...early.map(x=>x[0]),'canManageEventPreOrders'].join('\n')
 const authenticated=(adminRole,profile)=>runInNewContext(js,{adminRole,adminAuthUser:{id:'saved-owner'},adminAuthProfile:profile})
 const owner={auth_user_id:'saved-owner',is_active:true,role:'owner'}
 assert.equal(authenticated('owner',owner),true)
 assert.equal(authenticated('manager',owner),false)
 assert.equal(authenticated('owner',{...owner,is_active:false}),false)
 assert.equal(authenticated('owner',{...owner,auth_user_id:'other-account'}),false)
 assert.equal(authenticated('owner',{...owner,role:'manager'}),false)
 assert.equal(authenticated('owner',{...owner,role:'manager',extra_roles:'owner'}),true)
})

test('the owner startup loader can call its documents helper before entering the admin render',async()=>{
 const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
 const begin=app.indexOf(' async function loadCompanyDocumentRecords() {')
 const end=app.indexOf(' async function createEmployeeChargeFromDocument',begin)
 const owner=app.indexOf(' async function loadOwnerActionCenter()')
 const adminRender=app.indexOf(' // Admin Render')
 assert.ok(begin>0&&begin<owner&&owner<adminRender&&end>owner)
 let docs, charges=0
 await runInNewContext(app.slice(begin,end)+'\nloadOwnerActionCenter()',{
  supabase:{from:table=>{assert.equal(table,'company_document_records');return {select:()=>({order:()=>({limit:async()=>({data:[{id:'fixture'}]})})})}}},
  setCompanyDocumentRecordsLoading:()=>{},
  setCompanyDocumentRecords:data=>{docs=data},
  loadEmployeeCharges:()=>{charges++},
 })
 assert.equal(docs[0].id,'fixture')
 assert.equal(charges,1)
})
test('dashboard attendance queries use valid exclusive next-month bounds',async()=>{
 const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
 const begin=app.indexOf(' async function loadDashboardCharts()')
 const end=app.indexOf(' // Philippine Regular Holidays',begin)
 for(const day of ['2026-12-05','2027-01-31','2028-03-31']){
  const ranges=[]
  await runInNewContext(app.slice(begin,end)+'\nloadDashboardCharts()',{
   today:day, setAttendanceStats:()=>{}, setPayrollCostStats:()=>{},
   supabase:{from:table=>({select:()=>({gte:(_col,start)=>({
    lt:async(_col,end)=>{assert.equal(table,'attendance_logs');ranges.push([start,end]);return {data:[]}},
    order:async()=>({data:[]}),
   })})})},
  })
  assert.equal(ranges.length,6)
  assert.equal(ranges.at(-1)[0],day.slice(0,7)+'-01')
  for(let i=0;i<ranges.length;i++){
   assert.match(ranges[i][0],/^\d{4}-\d{2}-01$/)
   assert.match(ranges[i][1],/^\d{4}-\d{2}-01$/)
   if(i>0)assert.equal(ranges[i-1][1],ranges[i][0])
  }
  if(day.startsWith('2026-12'))assert.ok(ranges.some(([s,e])=>s==='2026-11-01'&&e==='2026-12-01'))
 }
})
