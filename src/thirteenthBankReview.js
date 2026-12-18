// Only sums approved integer-cent balances. Payroll history is a reconciliation
// source, not authority to produce or release a bank payment.
const positiveMoney = value => /^\d+(?:\.\d{1,2})?$/.test(String(value ?? '')) && Number(value) > 0

export function summarizeThirteenthSources(year, payroll, finalPay) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Array.isArray(payroll) || !Array.isArray(finalPay))
    throw new Error('Payroll source records are incomplete.')
  const start = year + '-01-01', end = year + '-12-31'
  const released = payroll.filter(row => row.payroll_released === true && row.payroll_status === 'released')
  const boundaries = released.filter(row => row.payroll_start < start || row.payroll_end > end)
  const firstStart = released.map(row => row.payroll_start).sort()[0] || null
  const lastEnd = released.map(row => row.payroll_end).sort().at(-1) || null
  return {
    firstStart, lastEnd,
    cutoffCount:new Set(released.map(row => row.payroll_start + ':' + row.payroll_end)).size,
    unreleasedCount:payroll.length-released.length,
    crossYearCount:boundaries.length,
    missingBasisCount:released.filter(row => positiveMoney(row.basic_pay) && !positiveMoney(row.thirteenth_month_basis)).length,
    finalPayOverlapCount:finalPay.filter(row => positiveMoney(row.pro_rated_13th)).length,
    coversYear:!!firstStart && firstStart <= start && lastEnd >= end,
  }
}

export async function readThirteenthSources(client,year) {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error('Choose a valid payroll year.')
  const start = year + '-01-01', end = year + '-12-31'
  const batchSize=200
  async function readAll(build) {
    const rows=[]
    for(let offset=0;offset<10000;offset+=batchSize) {
      const {data,error}=await build().order('id').range(offset,offset+batchSize-1)
      if(error || !Array.isArray(data)) throw new Error('Could not read all payroll sources. Do not use partial results.')
      rows.push(...data)
      if(data.length<batchSize) return rows
    }
    throw new Error('Source records exceed the review limit. No result was produced.')
  }
  const [payroll,finalPay]=await Promise.all([
    readAll(()=>client.from('payroll_records').select('id,payroll_start,payroll_end,payroll_released,payroll_status,basic_pay,thirteenth_month_basis').lte('payroll_start',end).gte('payroll_end',start)),
    readAll(()=>client.from('final_pay_records').select('id,pro_rated_13th').gte('last_working_date',start).lte('last_working_date',end).gt('pro_rated_13th',0)),
  ])
  return summarizeThirteenthSources(year,payroll,finalPay)
}
