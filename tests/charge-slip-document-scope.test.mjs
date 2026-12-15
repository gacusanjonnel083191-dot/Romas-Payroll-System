import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@babel/parser'
import traversePackage from '@babel/traverse'

const code = readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
const ast = parse(code,{sourceType:'module',plugins:['jsx']})
const traverse = traversePackage.default
const targets = new Map()
const unbound = []
traverse(ast,{
 FunctionDeclaration(p){if(p.node.id)targets.set(p.node.id.name,p.node)},
 ReferencedIdentifier(p){
  if(p.node.name==='getSavedDocumentValues'&&!p.scope.getBinding(p.node.name))unbound.push(p.node.loc.start.line)
 },
})
const source = name => {
 const n = targets.get(name)
 assert.ok(n,`Function not found: ${name}`)
 return code.slice(n.start,n.end)
}

test('the saved document reader is visible to every caller, including Dashboard charge actions',()=>{
 assert.deepEqual(unbound,[])
})

test('Dashboard approval reads the stored arrangement and sends acknowledgment only',async()=>{
 const calls=[],toasts=[]
 const builder = table => ({
  insert:async payload=>{calls.push(['insert',table,payload]);return {error:null}},
  update:payload=>({eq:async(key,value)=>{calls.push(['update',table,payload,key,value]);return {error:null}}}),
 })
 const d={id:'test-doc',form_key:'FIN-CHARGE-SLIP',document_no:'TEST-001',employee_id:'test-employee',employee_name:'Test Employee',amount:480,deduction_per_cutoff:0,subject:'Company-Paid Expense',items:'Sample expense',details:'Sample note'}
 const run = (role,existing=[],confirm=true)=>new Function('deps',`
  const {supabase,adminRole,employeeCharges,window,showToast,createNotification,logAudit}=deps
  const today='2026-12-15',currentAdminLabel='Owner', normalizeAdminRole=String,moneyRound=x=>Math.round(x*100)/100,safeNum=(x,d)=>Number(x)||d,php=x=>'₱'+x
  const setOwnerDocumentActionBusy=()=>{},loadOwnerActionCenter=async()=>{}
  const DOCUMENT_FORM_DATA_PREFIX='__RD_FORM_DATA_V1__:'
  ${source('encodeCompanyDocumentFormData')}
  ${source('decodeCompanyDocumentFormData')}
  ${source('getSavedDocumentValues')}
  ${source('createEmployeeChargeFromDocument')}
  return {send:createEmployeeChargeFromDocument,encode:encodeCompanyDocumentFormData}
 `)({supabase:{from:builder},adminRole:role,employeeCharges:existing,window:{confirm:()=>confirm},showToast:x=>toasts.push(x),
  createNotification:async(...args)=>calls.push(['notify',...args]),logAudit:async(...args)=>calls.push(['audit',...args])})
 const owner=run('owner')
 d.remarks=owner.encode('FIN-CHARGE-SLIP',{customFields:{paymentMethod:'Payroll Deduction'}})
 await run('supervisor').send(d)
 await run('owner',[{company_document_record_id:d.id}]).send(d)
 await run('owner',[],false).send(d)
 assert.deepEqual(calls,[])
 await owner.send(d)
 assert.deepEqual(calls.map(call=>call.slice(0,2)),[['insert','employee_charges'],['update','company_document_records'],['notify','test-employee'],['audit','DOCUMENT CHARGE APPROVED']])
 assert.equal(calls[0][2].status,'pending_employee')
 assert.equal(calls[0][2].total_cost,480)
 assert.match(calls[0][2].notes,/Arrangement: Payroll Deduction/)
 assert.match(toasts.at(-1),/acknowledgment/)
})
