// Read-only statement from released payroll. Never modifies payroll or sends a file.
const dayPattern = /^\d{4}-\d{2}-\d{2}$/
const day = v => typeof v === 'string' && dayPattern.test(v) && Number.isFinite(Date.parse(v))
  && new Date(v).toISOString().slice(0,10) === v
export const validStatementPeriod = (from,to) => day(from) && day(to) && from <= to && from.slice(0,4) === to.slice(0,4)
export function statementCents(v) {
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(String(v ?? '').trim())
  if (!match) return null
  const cents = Number(match[1])*100 + Number((match[2]||'').padEnd(2,'0'))
  return Number.isSafeInteger(cents) ? cents : null
}
const count = v => v != null && v !== '' && Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null

export function makeEmployeeThirteenthStatement({from,to,employee,records,attendance}) {
  if (!validStatementPeriod(from,to) || !employee?.id) throw Error('Choose one employee and a valid date range within one calendar year.')
  const selected=records.filter(r=>r.employee_id===employee.id && r.payroll_end>=from && r.payroll_start<=to)
  const released=selected.filter(r=>r.payroll_released===true && r.payroll_status==='released').sort((a,b)=>a.payroll_start.localeCompare(b.payroll_start))
  if (!released.length) throw Error('No released payroll was found for this employee in those dates.')
  const open=selected.filter(r=>!released.includes(r)).length
  const monthly=new Map()
  for(let cursor=from.slice(0,7);cursor<=to.slice(0,7);){
    monthly.set(cursor,{month:cursor,present:0,absent:0,hasPayroll:false,attendanceNeedsReview:false})
    const d=new Date(cursor+'-01T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1);cursor=d.toISOString().slice(0,7)
  }
  const logs=attendance.filter(a=>a.employee_id===employee.id && day(a.attendance_date))
  const basis=[]
  let previousEnd='', total=0, gaps=false
  for(const row of released) {
    const start=row.payroll_start, end=row.payroll_end
    if (!day(start)||!day(end)||start>end||start<from||end>to) throw Error('A released cutoff crosses the chosen dates. Select dates that include the full cutoff; it can’t be split accurately here.')
    if (start<=previousEnd) throw Error('Released payroll records overlap. Resolve the overlap before preparing this statement.')
    if (previousEnd && Date.parse(start)-Date.parse(previousEnd)>86400000) gaps=true
    previousEnd=end
    const cents=statementCents(row.basic_pay)
    if (cents===null) throw Error('A released cutoff is missing a valid saved basic-pay amount.')
    total+=cents
    basis.push({start,end,cents})
    const months=[...monthly.values()].filter(m=>m.month>=start.slice(0,7)&&m.month<=end.slice(0,7))
    months.forEach(m=>{m.hasPayroll=true})
    const present=new Set(), absent=new Set()
    for(const a of logs){
      const d=a.attendance_date
      if(d<start || d>end) continue
      if(a.status==='Absent') absent.add(d)
      if(a.time_in && a.time_out && String(a.status||'').trim().toLowerCase()!=='absent') present.add(d)
    }
    const p=count(row.worked_days), a=count(row.absent_days)
    if (months.length===1 && p!==null && a!==null) {
      months[0].present+=p; months[0].absent+=a
    } else if (p===present.size && a===absent.size && ![...present].some(d=>absent.has(d))) {
      for (const d of present) monthly.get(d.slice(0,7)).present++
      for (const d of absent) monthly.get(d.slice(0,7)).absent++
    } else {
      months.forEach(m=>{m.attendanceNeedsReview=true})
    }
  }
  if (!Number.isSafeInteger(total)) throw Error('Basic pay total requires review.')
  return {employeeName:employee.full_name,employeeCode:employee.employee_code,from,to,basis,monthly:[...monthly.values()],total,
    computed:Math.round(total/12),open,gaps,first:basis[0].start,last:basis.at(-1).end}
}

export async function loadEmployeeThirteenthStatement(client,employeeId,from,to) {
  if (!validStatementPeriod(from,to)||!employeeId) throw Error('Choose an employee and valid dates within one calendar year.')
  async function all(query) {
    const rows=[]
    for(let start=0;start<5000;start+=250){
      const {data,error}=await query.order('id').range(start,start+249)
      if(error||!Array.isArray(data)) throw Error('Could not verify all source records. No statement was produced.')
      rows.push(...data)
      if(data.length<250) return rows
    }
    throw Error('Too many source records to verify safely.')
  }
  const [employeeResult,records,attendance]=await Promise.all([
    client.from('employee_access').select('id,full_name,employee_code').eq('id',employeeId).single(),
    all(client.from('payroll_records').select('id,employee_id,payroll_start,payroll_end,basic_pay,worked_days,absent_days,payroll_released,payroll_status').eq('employee_id',employeeId).lte('payroll_start',to).gte('payroll_end',from)),
    all(client.from('attendance_logs').select('id,employee_id,attendance_date,status,time_in,time_out').eq('employee_id',employeeId).gte('attendance_date',from).lte('attendance_date',to))
  ])
  if(employeeResult.error||employeeResult.data?.id!==employeeId) throw Error('Could not verify the selected employee.')
  return makeEmployeeThirteenthStatement({employee:employeeResult.data,from,to,records,attendance})
}
