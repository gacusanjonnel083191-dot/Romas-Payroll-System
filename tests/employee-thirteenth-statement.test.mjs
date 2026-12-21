import test from 'node:test'
import assert from 'node:assert/strict'
import {makeEmployeeThirteenthStatement as make,statementCents,validStatementPeriod} from '../src/employeeThirteenthStatement.js'
const employee={id:'a',full_name:'Example Employee',employee_code:'EMP-01'}
const row=(start,end,basic,p,a,extra={})=>({employee_id:'a',payroll_start:start,payroll_end:end,basic_pay:basic,worked_days:p,absent_days:a,payroll_status:'released',payroll_released:true,...extra})
const log=(date,extra={})=>({employee_id:'a',attendance_date:date,status:'Present',time_in:'09:00',time_out:'17:00',...extra})
const a=row('2026-11-11','2026-11-25','1500.01',4,1)
const b=row('2026-11-26','2026-12-10','500.05',2,1)
const attendance=[log('2026-11-28'),log('2026-11-28'),log('2026-12-01',{status:'Absent',time_in:null,time_out:null}),log('2026-12-02'),log('2026-12-03',{time_out:null}),log('2026-12-05',{employee_id:'b'})]
const common={employee,from:'2026-11-11',to:'2026-12-31'}
test('Completed time-in and time-out dates split by calendar month; money only uses released basic pay',()=>{
 const r=make({...common,attendance,records:[a,b,row('2026-12-11','2026-12-25','9999.00',9,9,{payroll_status:'draft'}),row('2026-12-11','2026-12-25','9999.00',9,9,{employee_id:'b'})]})
 assert.deepEqual(r.monthly.map(m=>[m.month,m.completedDays]),[['2026-11',1],['2026-12',1]])
 assert.equal(r.computed,16667);assert.equal(r.total,200006);assert.equal(r.open,1)
})
test('Absence discrepancies do not block; only complete date-stamped shifts count, even for one-month cutoffs',()=>{
 const r=make({...common,attendance:[log('2026-11-12'),log('2026-11-13',{status:'Absent'}),log('2026-11-14',{time_in:null}),log('2026-12-12')],records:[a,b]})
 assert.deepEqual(r.monthly.map(m=>m.completedDays),[1,0])
 assert.equal(r.total,200006)
})
test('Reject cutoff overlaps and boundary truncation',()=>{
 assert.throws(()=>make({...common,attendance,records:[a,a]}),/overlap/)
 assert.throws(()=>make({...common,from:'2026-11-12',attendance,records:[a]}),/crosses/)
})
test('Never produce a zero-pay statement from drafts alone',()=>{
 assert.throws(()=>make({...common,attendance,records:[{...a,payroll_released:false}]}),/No released payroll/)
 assert.equal(statementCents('0'),0);assert.equal(statementCents('0.019'),null);assert.equal(statementCents(''),null)
 assert.equal(validStatementPeriod('2026-02-30','2026-12-01'),false)
})
