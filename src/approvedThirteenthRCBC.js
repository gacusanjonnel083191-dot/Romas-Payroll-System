import {validateRCBCGeneratorRows,writeRCBCGenerator} from './rcbcGenerator.js'

export const PERIOD_START='2026-05-26'
export const PERIOD_END='2026-12-10'
const APPROVED_SOURCE_HASH='4c041fd47278b72f8ee1a480e87a2215a586adf23b8a5b93fe40dbbf81124c95'
const APPROVED_COUNT=19
const amountCents=value=>{
  const match=/^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(String(value??''))
  if(!match)throw new Error('Invalid saved basic pay. No file was created.')
  return Number(match[1])*100+Number((match[2]??'').padEnd(2,'0'))
}
const sha=async str=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(str))),x=>x.toString(16).padStart(2,'0')).join('')
const accountOf=e=>typeof e.bank_account_number==='string'?e.bank_account_number.trim().replace(/[\s-]+/g,''):''
export async function verifyApprovedThirteenthBatch(profiles, payroll, expectedHash=APPROVED_SOURCE_HASH, expectedCount=APPROVED_COUNT) {
  if(!Array.isArray(profiles)||!Array.isArray(payroll))throw new Error('Could not read the saved batch.')
  const eligible=profiles.filter(e=>e.is_active===true&&String(e.position??'').trim().toUpperCase()!=='OWNER'&&/rcbc/i.test(e.bank_name??'')&&/^(?:\d{10}|\d{16})$/.test(accountOf(e)))
  if(eligible.length!==expectedCount||new Set(eligible.map(e=>e.employee_code)).size!==expectedCount)throw new Error('The eligible employee list changed. Review the batch before exporting.')
  const byId=new Map(eligible.map(e=>[e.id,{basic:0,cutoffs:new Set()}]))
  for(const r of payroll){
    const x=byId.get(r.employee_id), key=r.payroll_start+':'+r.payroll_end
    if(!x||r.payroll_released!==true||r.payroll_status!=='released'||r.payroll_start<PERIOD_START||r.payroll_end>PERIOD_END||x.cutoffs.has(key))
      throw new Error('Saved payroll is incomplete, changed, or duplicated. No file was created.')
    x.basic+=amountCents(r.basic_pay)
    if(!Number.isSafeInteger(x.basic))throw new Error('Invalid payroll total.')
    x.cutoffs.add(key)
  }
  const refs=[],rows=eligible.map(e=>{
    const x=byId.get(e.id)
    if(!x.cutoffs.size||!x.basic||!String(e.bank_account_name??'').trim())throw new Error('Missing basic pay or bank account holder. No file was created.')
    refs.push(e.employee_code+':'+x.basic+':'+x.cutoffs.size)
    const n=Math.floor(x.basic/12)+Number(x.basic%12>=6)
    return {employeeCode:e.employee_code,bankAccount:accountOf(e),bankAccountName:e.bank_account_name.trim(),netPay:Math.floor(n/100)+'.'+String(n%100).padStart(2,'0')}
  }).sort((a,b)=>a.employeeCode.localeCompare(b.employeeCode))
  if(await sha(refs.sort().join('|'))!==expectedHash)throw new Error('Saved amounts no longer match the reviewed batch. No file was created.')
  const checked=validateRCBCGeneratorRows(rows)
  return {rows,totalCentavos:checked.totalCentavos,bankFingerprint:await sha(JSON.stringify(rows))}
}
export async function loadApprovedThirteenthBatch(client){
  const {data:auth,error:authError}=await client.auth.getUser()
  if(authError||!auth?.user)throw new Error('Sign in as owner to review this batch.')
  const {data:profiles,error}=await client.from('employee_access').select('id,employee_code,position,is_active,bank_name,bank_account_number,bank_account_name').eq('is_active',true).ilike('bank_name','%RCBC%')
  if(error||!profiles)throw new Error('Bank account details could not be read.')
  const ids=profiles.filter(e=>String(e.position??'').trim().toUpperCase()!=='OWNER'&&/^(?:\d{10}|\d{16})$/.test(accountOf(e))).map(e=>e.id)
  if(ids.length!==APPROVED_COUNT)throw new Error('The eligible employee list changed. Review the batch before exporting.')
  const {data:payroll,error:sourceError}=await client.from('payroll_records').select('employee_id,payroll_start,payroll_end,payroll_released,payroll_status,basic_pay').in('employee_id',ids).gte('payroll_start',PERIOD_START).lte('payroll_end',PERIOD_END).order('id').limit(500)
  if(sourceError||!payroll||payroll.length>=500)throw new Error('Released payroll could not be verified.')
  return verifyApprovedThirteenthBatch(profiles,payroll)
}
export function downloadApprovedThirteenthBatch(XLSX,batch){
  return writeRCBCGenerator(XLSX,batch.rows,PERIOD_START+' to '+PERIOD_END,'RCBC_Generator_Input_13th_Month_2026_Partial_May26_Dec10.xlsx')
}
