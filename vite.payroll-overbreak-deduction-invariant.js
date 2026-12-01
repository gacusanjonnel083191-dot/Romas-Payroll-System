const APP_MODULE_RE = /[\\/]src[\\/]App\.jsx(?:\?.*)?$/

function replaceExactlyOnce(source, from, to, label) {
  const firstIndex = source.indexOf(from)
  if (firstIndex < 0) throw new Error(`Payroll overbreak invariant failed: ${label} was not found.`)
  const secondIndex = source.indexOf(from, firstIndex + from.length)
  if (secondIndex >= 0) throw new Error(`Payroll overbreak invariant failed: ${label} matched more than once.`)
  return source.slice(0, firstIndex) + to + source.slice(firstIndex + from.length)
}

export function enforcePayrollOverbreakDeduction(source, id = '') {
  if (!APP_MODULE_RE.test(id)) return source
  if (source.includes('PAYROLL_OVERBREAK_DEDUCTION_V1')) return source

  let transformed = source

  transformed = replaceExactlyOnce(
    transformed,
    "import {\n getChargeableEarlyOutMinutes,",
    "import { getPayrollOverbreakDeduction } from './payrollOverbreakPolicy.js'\nimport {\n getChargeableEarlyOutMinutes,",
    'payroll overbreak policy import'
  )

  transformed = replaceExactlyOnce(
    transformed,
    "  const actualUndertimeCapacityByDate={}\n  const workDetailByDate={}",
    "  const actualUndertimeCapacityByDate={}\n  const actualOverbreakByDate={}\n  const workDetailByDate={}",
    'overbreak accumulator declaration'
  )

  transformed = replaceExactlyOnce(
    transformed,
    "   actualUndertimeCapacityByDate[logDateKey]=attendanceDeductionSplit.undertimeMinutes\n   const actualDayOvertimeMinutes",
    "   actualUndertimeCapacityByDate[logDateKey]=attendanceDeductionSplit.undertimeMinutes\n   actualOverbreakByDate[logDateKey]=Math.max(0, Math.round(safeNum(dayMetrics.overbreakMinutes, 0)))\n   const actualDayOvertimeMinutes",
    'daily overbreak accumulation'
  )

  transformed = replaceExactlyOnce(
    transformed,
    "  const undertimeDeduction=undertimeDeductionApplicable ? automaticUndertimeMinutes*minuteRate : 0\n\n  // Night differential premium",
    "  const undertimeDeduction=undertimeDeductionApplicable ? automaticUndertimeMinutes*minuteRate : 0\n  // PAYROLL_OVERBREAK_DEDUCTION_V1: Overbreak is a separate exact-minute deduction.\n  // It must not be rounded into UT or charged twice.\n  const rawOverbreakMinutes = Object.values(actualOverbreakByDate).reduce((sum, minutes) => sum + Math.max(0, safeNum(minutes, 0)), 0)\n  const { minutes:excessBreakMinutesInfo, amount:excessBreakDeduction } = getPayrollOverbreakDeduction({\n   overbreakMinutes:rawOverbreakMinutes,\n   minuteRate,\n   deductionApplicable:undertimeDeductionApplicable\n  })\n\n  // Night differential premium",
    'overbreak deduction calculation'
  )

  transformed = replaceExactlyOnce(
    transformed,
    "  const undertimeDeductionRounded=moneyRound(undertimeDeduction)\n  const absenceDeductionRounded=moneyRound(absenceDeduction)",
    "  const undertimeDeductionRounded=moneyRound(undertimeDeduction)\n  const excessBreakDeductionRounded=moneyRound(excessBreakDeduction)\n  const absenceDeductionRounded=moneyRound(absenceDeduction)",
    'rounded overbreak deduction'
  )

  const deductionPrefix = transformed.includes('  const mandatoryNonCADeductions=moneyRound(')
    ? '  const mandatoryNonCADeductions=moneyRound('
    : '  const nonCADeductions=moneyRound('
  transformed = replaceExactlyOnce(
    transformed,
    deductionPrefix + 'lateDeductionRounded+undertimeDeductionRounded+',
    deductionPrefix + 'lateDeductionRounded+undertimeDeductionRounded+excessBreakDeductionRounded+',
    'deduction total'
  )

  transformed = replaceExactlyOnce(
    transformed,
    "lateDeduction:lateDeductionRounded, undertimeDeduction:undertimeDeductionRounded, adjustmentDeductions:",
    "lateDeduction:lateDeductionRounded, undertimeDeduction:undertimeDeductionRounded, excessBreakDeduction:excessBreakDeductionRounded, excessBreakMinutes:excessBreakMinutesInfo, adjustmentDeductions:",
    'payroll result overbreak fields'
  )

  transformed = replaceExactlyOnce(
    transformed,
    "  late_deduction:moneyRound(pay.lateDeduction||0),\n  undertime_deduction:moneyRound(pay.undertimeDeduction||0),\n  cash_advance_deduction:",
    "  late_deduction:moneyRound(pay.lateDeduction||0),\n  undertime_deduction:moneyRound(pay.undertimeDeduction||0),\n  excess_break_deduction:moneyRound(pay.excessBreakDeduction||0),\n  cash_advance_deduction:",
    'payroll persistence field'
  )

  transformed = replaceExactlyOnce(
    transformed,
    "     late_deduction, undertime_deduction,\n     requested_cash_advance_deduction",
    "     late_deduction, undertime_deduction, excess_break_deduction,\n     requested_cash_advance_deduction",
    'compatibility fallback field'
  )

  transformed = replaceExactlyOnce(
    transformed,
    "  undertimeDeduction: safeNum(record.undertime_deduction, 0),\n  adjustmentDeductions:",
    "  undertimeDeduction: safeNum(record.undertime_deduction, 0),\n  excessBreakDeduction: safeNum(record.excess_break_deduction, 0),\n  adjustmentDeductions:",
    'saved payroll mapping'
  )

  transformed = replaceExactlyOnce(
    transformed,
    "  totalUndertimeDeduction: results.reduce((a,p)=>a+safeNum(p.undertimeDeduction,0),0),\n  totalCA:",
    "  totalUndertimeDeduction: results.reduce((a,p)=>a+safeNum(p.undertimeDeduction,0),0),\n  totalExcessBreakDeduction: results.reduce((a,p)=>a+safeNum(p.excessBreakDeduction,0),0),\n  totalCA:",
    'saved payroll summary total'
  )

  if (transformed.includes("totalUndertimeDeduction:results.reduce((a,p)=>a+(p.undertimeDeduction||0),0), totalCA:")) {
    transformed = replaceExactlyOnce(
      transformed,
      "totalUndertimeDeduction:results.reduce((a,p)=>a+(p.undertimeDeduction||0),0), totalCA:",
      "totalUndertimeDeduction:results.reduce((a,p)=>a+(p.undertimeDeduction||0),0), totalExcessBreakDeduction:results.reduce((a,p)=>a+(p.excessBreakDeduction||0),0), totalCA:",
      'computed payroll summary total'
    )
  }

  transformed = replaceExactlyOnce(
    transformed,
    "['Undertime Deduction',php(payrollSummary.totalUndertimeDeduction||0)],['SSS'",
    "['Undertime Deduction',php(payrollSummary.totalUndertimeDeduction||0)],['Excess Break',php(payrollSummary.totalExcessBreakDeduction||0)],['SSS'",
    'summary card'
  )

  transformed = replaceExactlyOnce(
    transformed,
    " {pay.undertimeDeduction>0&&<div style={{ display:'flex', justifyContent:'space-between' }}><span>Automatic Undertime Deduction</span><span>{php(pay.undertimeDeduction)}</span></div>}\n {pay.sssDeduction>0&&",
    " {pay.undertimeDeduction>0&&<div style={{ display:'flex', justifyContent:'space-between' }}><span>Automatic Undertime Deduction</span><span>{php(pay.undertimeDeduction)}</span></div>}\n {(pay.excessBreakDeduction||0)>0&&<div style={{ display:'flex', justifyContent:'space-between' }}><span>Excess Break Deduction ({pay.excessBreakMinutes||0}min)</span><span>{php(pay.excessBreakDeduction)}</span></div>}\n {pay.sssDeduction>0&&",
    'admin payslip overbreak row'
  )

  return transformed
}

export function enforceAdjustmentCarryForward(source, id = '') {
  if (!APP_MODULE_RE.test(id) || source.includes('function allocateAdjustmentCarryForward(')) return source
  let transformed = source
  // Employee deduction carry-forward: immutable source records and saved payroll snapshots.
  transformed = replaceExactlyOnce(transformed, "function buildPayrollAdjustmentSnapshot(rows = []) {", "function allocateAdjustmentCarryForward(current, previous, capacity) {\n const cents=(value)=>{const n=Number(value);if(!Number.isFinite(n)||n<0||Math.abs(n*100-Math.round(n*100))>0.000001)throw new Error('Invalid payroll carry-forward amount');return Math.round(n*100)}\n let remaining=cents(capacity)\n const pending=(previous||[]).filter(item=>(item?.adjustment_carry_forward===true||item?.owner_carry_forward===true)&&cents(item.deferred_amount)>0).map(item=>({...item,amount:item.deferred_amount}))\n const seen=new Set()\n return [...pending,...current].sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.id).localeCompare(String(b.id))).map(item=>{\n  if(!item.id||seen.has(item.id))throw new Error('Duplicate payroll carry-forward source: '+item.id)\n  seen.add(item.id)\n  if(item.type==='addition')return item\n  if(item.type!=='deduction')throw new Error('Invalid payroll carry-forward type')\n  const requested=cents(item.amount),applied=Math.min(requested,remaining)\n  remaining-=applied\n  return {...item,amount:applied/100,requested_amount:requested/100,deferred_amount:(requested-applied)/100,adjustment_carry_forward:true}\n })\n}\n\nfunction buildPayrollAdjustmentSnapshot(rows = []) {", 'adjustment carry-forward 1')
  transformed = replaceExactlyOnce(transformed, "  const payableAdjustmentBreakdown=adjustmentBreakdown\n  const adjDeductionsRounded=moneyRound(adjDeductions+absenceDeductionRounded)\n  const nonCADeductions=moneyRound(lateDeductionRounded+undertimeDeductionRounded+excessBreakDeductionRounded+sssDeductionRounded+pagibigDeductionRounded+philhealthDeductionRounded+adjDeductionsRounded)", "  // Carry forward authorized payroll adjustment balances for every employee.\n  // Keep source transactions immutable; prior released snapshots are authoritative.\n  const { data:priorPeriods, error:priorPeriodError } = await supabase.from('payroll_records')\n   .select('id,payroll_start,payroll_end,payroll_status,payroll_released,adjustment_breakdown')\n   .eq('employee_id',emp.id).order('payroll_end',{ascending:false}).limit(2)\n  if (priorPeriodError) throw priorPeriodError\n  const prior=(priorPeriods||[])[0]\n  if (prior && String(prior.payroll_end)>=payrollStart) throw new Error('Payroll must be computed in chronological order for '+emp.full_name+'. Review the later saved payroll first.')\n  if (prior && (priorPeriods||[])[1]?.payroll_end===prior.payroll_end) throw new Error('Duplicate prior payroll records for '+emp.full_name+'. Review before computing.')\n  const priorItems=prior ? parsePayslipBreakdownArray(prior.adjustment_breakdown) : []\n  const hasPending=priorItems.some(item=>(item.adjustment_carry_forward===true||item.owner_carry_forward===true)&&Number(item.deferred_amount)>0)\n  if (hasPending && !(prior.payroll_released===true || prior.payroll_status==='released')) throw new Error('Release the preceding payroll for '+emp.full_name+' before carrying its deductions forward.')\n  const mandatory=moneyRound(lateDeductionRounded+undertimeDeductionRounded+excessBreakDeductionRounded+sssDeductionRounded+pagibigDeductionRounded+philhealthDeductionRounded+absenceDeductionRounded)\n  const payableAdjustmentBreakdown=allocateAdjustmentCarryForward(adjustmentBreakdown,priorItems,moneyRound(Math.max(0,totalEarnings-mandatory)))\n  const adjDeductionsRounded=moneyRound(sumAdjustmentCents(payableAdjustmentBreakdown,'deduction')/100+absenceDeductionRounded)\n  const nonCADeductions=moneyRound(lateDeductionRounded+undertimeDeductionRounded+excessBreakDeductionRounded+sssDeductionRounded+pagibigDeductionRounded+philhealthDeductionRounded+adjDeductionsRounded)", 'adjustment carry-forward 2')
  transformed = replaceExactlyOnce(transformed, "  let adjustmentItems = getPayslipAdjustmentItems(record)\n  if (adjustmentItems.length === 0) {", "  let adjustmentItems = getPayslipAdjustmentItems(record)\n  const rawOwnerCarryItems=parsePayslipBreakdownArray(record.adjustment_breakdown).filter(item=>(item.adjustment_carry_forward===true||item.owner_carry_forward===true))\n  const deferredAdjustmentTotal=moneyRound(rawOwnerCarryItems.reduce((sum,item)=>sum+safeNum(item.deferred_amount,0),0))\n  if (adjustmentItems.length === 0 && rawOwnerCarryItems.length===0) {", 'adjustment carry-forward 3')
  transformed = replaceExactlyOnce(transformed, "   adjustment_breakdown:adjustmentItems,\n   adjustmentItems,", "   adjustment_breakdown:adjustmentItems,\n   deferredAdjustmentTotal,\n   adjustmentItems,", 'adjustment carry-forward 4')
  transformed = replaceExactlyOnce(transformed, "  adjustmentItems:getPayslipAdjustmentItems(record),\n  totalEarnings:", "  adjustmentItems:getPayslipAdjustmentItems(record),\n  deferredAdjustmentTotal:safeNum(record.deferredAdjustmentTotal,0),\n  totalEarnings:", 'adjustment carry-forward 5')
  transformed = replaceExactlyOnce(transformed, "  if (insertError && (isMissingPayrollCostColumnError(insertError) || isMissingPayrollWorkflowColumnError(insertError))) {", "  if (insertError && payrollPayload.some(row=>row.adjustment_breakdown.some(item=>(item.adjustment_carry_forward===true||item.owner_carry_forward===true)))) throw insertError\n  if (insertError && (isMissingPayrollCostColumnError(insertError) || isMissingPayrollWorkflowColumnError(insertError))) {", 'adjustment carry-forward 6')
  transformed = replaceExactlyOnce(transformed, " {getPayslipUnitemizedAdjustmentAmount(pay,'deduction')>0&&<div", " {(pay.deferredAdjustmentTotal||0)>0&&<div style={{ display:'flex', justifyContent:'space-between', color:'#7a5200', fontWeight:'bold' }}><span>Unpaid deductions carried forward (not deducted this cutoff)</span><span>{php(pay.deferredAdjustmentTotal)}</span></div>}\n {getPayslipUnitemizedAdjustmentAmount(pay,'deduction')>0&&<div", 'adjustment carry-forward 7')

  return transformed
}

export function payrollOverbreakDeductionInvariant() {
  return {
    name:'romas-payroll-overbreak-deduction-invariant',
    enforce:'pre',
    transform(code, id) {
      if (!APP_MODULE_RE.test(id)) return null
      return { code:enforceAdjustmentCarryForward(enforcePayrollOverbreakDeduction(code, id), id), map:null }
    }
  }
}
