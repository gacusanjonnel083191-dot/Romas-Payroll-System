import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
const migration=readFileSync(new URL('../supabase/migrations/20261201010000_owner_direct_overtime.sql',import.meta.url),'utf8')

test('overtime requires a specific free-text reason; unrelated meal-break form retained',()=>{
 assert.match(app,/Describe the actual work performed during overtime/)
 assert.match(app,/otRequestType==='overtime'\?\([\s\S]*?<textarea value=\{otRequestReason\}/)
 assert.match(app,/validateOvertimeReasonFields\(detailedOTReason, otRequestJustification\)/)
 assert.match(app,/otRequestReasonPreset==='Others'/)
 assert.doesNotMatch(app.slice(app.indexOf('Locked OT:'),app.indexOf("{otRequestType === 'meal_break' && (",app.indexOf('Locked OT:'))),/Operational requirements \/ volume of work/)
 assert.match(migration,/OT_SPECIFIC_REASON_REQUIRED/)
})

test('all pending OT goes to the owner without a supervisor prerequisite',()=>{
 assert.match(app,/const canReviewRequest=!isOvertimeRequest\|\|isOwnerRole/)
 assert.match(app,/isOvertimeRequest\?'AWAITING OWNER'/)
 assert.doesNotMatch(app,/forwardProductionOvertimeToOwner|reviewProofError/)
 assert.match(migration,/Only the owner may review overtime/)
 assert.doesNotMatch(migration,/e\.department/)
})

test('existing payroll calculation remains approved-status only',()=>{
 const start=app.indexOf('const { data:approvedOvertimeRequests, error:timeAdjError }')
 const end=app.indexOf('const payrollLogsByDate',start)
 assert.ok(start>0 && end>start)
 const query=app.slice(start,end)
 assert.match(query,/\.eq\('status', 'approved'\)/)
 assert.match(query,/\.eq\('request_type', 'overtime'\)/)
 assert.match(app,/Math\.min\(Math\.max\(0, approvedMinutes\), actualMinutes\)/)
})

test('existing approved payroll history is not rewritten by migration',()=>{
 assert.doesNotMatch(migration,/update\s+(?:public\.)?time_adjustment_requests\s+set/i)
 assert.doesNotMatch(migration,/delete\s+from\s+(?:public\.)?time_adjustment_requests/i)
})
