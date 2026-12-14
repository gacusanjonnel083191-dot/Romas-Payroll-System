import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const app = readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
const finalCode = app.slice(app.indexOf(' async function computeFinalPay()'),app.indexOf(' const finalPayPreviewMatches ='))
const begin = app.indexOf(' const from = payrollStart',app.indexOf('{/* 13TH MONTH */}'))
const thirteenthCode = app.slice(begin,app.indexOf(' }}>{thirteenthLoading',begin))
const employee = {id:'synthetic-a',full_name:'Synthetic Employee',employee_code:'T1',daily_rate:500,sil_balance:2,hire_date:'2022-01-01'}
const data = rows => ({ data:rows,count:rows.length,error:null })
const failed = {data:null,error:{message:'Injected failure'},count:null}

function mockDb(overrides = {}) {
 const responses = {
  employee_access:[data([employee]),{data:employee,error:null}],
  attendance_logs:[data([{time_in:'09:00',attendance_date:'2026-12-12'}])],
  payroll_records:[data([{payroll_end:'2026-12-11',basic_pay:12000}]),data([{basic_pay:12000}])],
  sil_manual_releases:[data([])],
  cash_advances:[data([])],
  ...overrides,
 }
 return { from(table) {
  assert.ok(responses[table]?.length,`Unexpected read: ${table}`)
  const next = responses[table].shift()
  return {
   select(){return this},eq(){return this},lte(){return this},gte(){return this},order(){return this},limit(){return this},
   async maybeSingle(){return next},then(resolve){return Promise.resolve(next).then(resolve)}
  }
 } }
}

async function runFinal(overrides = {}) {
 const previews = [], notices = []
 await vm.runInNewContext(`${finalCode}\ncomputeFinalPay()`,{
  employees:[employee],finalPayEmployeeId:employee.id,finalPayLastDate:'2026-12-12',finalPayReason:'resigned',
  supabase:mockDb({employee_access:[{data:employee,error:null}],...overrides}),
  getCurrentSILCycle:()=>({start:'2026-01-01',end:'2026-12-31'}),hasOneYearService:()=>true,parseLocalDate:Date,
  moneyRound:n=>Math.round(n*100)/100,safeNum:(n,d)=>Number(n??d),isOutstandingCashAdvance:()=>false,
  setFinalPayResult:v=>previews.push(v),showToast:v=>notices.push(v)
 })
 return {previews,notices}
}

test('final-pay preview is read-only and binds the employee, date and reason', async () => {
 const {previews} = await runFinal()
 assert.equal(previews[0],null)
 assert.equal(previews[1].employeeId,employee.id)
 assert.equal(previews[1].lastDate,'2026-12-12')
 assert.equal(previews[1].reason,'resigned')
 assert.equal(previews[1].totalFinalPay,2500)
 assert.match(app,/finalPayResult\?\.employeeId === finalPayEmployeeId/)
 assert.match(app,/!finalPayResult \|\| finalPayResult.employeeId !== finalPayEmployeeId/)
})

test('final pay does not turn unreadable or truncated financial records into zero', async () => {
 for (const override of [
  {employee_access:[failed]}, {attendance_logs:[failed]}, {payroll_records:[failed]},
  {payroll_records:[data([]),failed]}, {sil_manual_releases:[failed]}, {cash_advances:[failed]},
  {attendance_logs:[{...data([{time_in:'09:00',attendance_date:'2026-12-12'}]),count:61}]}
 ]) {
  const {previews,notices} = await runFinal(override)
  assert.deepEqual(previews,[null])
  assert.equal(notices.length,1)
 }
})

test('13th-month preview preserves its source dates and discards the entire batch if any payroll read fails', async () => {
 const people = [employee,{...employee,id:'synthetic-b'}]
 for (const shouldFail of [false,true]) {
  const previews = [], flags = []
  await vm.runInNewContext(`(async()=>{${thirteenthCode}})()`,{
   payrollStart:'2026-01-01',payrollEnd:'2026-12-31', EMPLOYEE_SELECT_FIELDS:'id',
   supabase:mockDb({employee_access:[data(people)],payroll_records:[data([{basic_pay:12000}]),shouldFail?failed:data([{basic_pay:6000}])]}),
   setThirteenthPreview:v=>previews.push(v),setThirteenthLoading:v=>flags.push(v),showToast:()=>{}
  })
  assert.deepEqual(flags,[true,false])
  assert.equal(previews[0],null)
  if (shouldFail) assert.equal(previews.length,1)
  else {
   assert.equal(previews[1].from,'2026-01-01')
   assert.equal(previews[1].to,'2026-12-31')
   assert.equal(previews[1].rows.reduce((total,row)=>total+row.thirteenthMonth,0),1500)
  }
 }
})
