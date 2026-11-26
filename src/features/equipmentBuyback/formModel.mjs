import {allocateTemplate, calculateBuyback, centavos, planSettlement, resalePrice, usefulLives} from './calculator.mjs'
export const topLevel = Object.freeze({
  rolling_cart: Object.freeze(Object.keys(usefulLives.rolling_cart)),
  kiosk: Object.freeze(Object.keys(usefulLives.kiosk))
})
export const conditionLabels = Object.freeze({serviceable:'Serviceable',normal_wear:'Normal wear',damaged:'Damaged / repair required',missing:'Missing'})
export const pesoText = cents => `${cents < 0n ? '-' : ''}PHP ${(Number(cents < 0n ? -cents : cents)/100).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2})}`
export function serializeTemplate(raw) {
  if (!raw || raw.approved !== true || !raw.version || !topLevel[raw.type]) throw Error('Select a verified owner-approved costing template.')
  if (!Array.isArray(raw.components)) throw Error('Missing costing components.')
  const names=raw.components.map(x=>x.name)
  if(names.length!==topLevel[raw.type].length || topLevel[raw.type].some(n=>!names.includes(n))) throw Error('The approved template must include every required assembly.')
  const ids=new Set(); const parse=(r)=>{if(!r.id||ids.has(r.id))throw Error('Duplicate or missing component ID.');ids.add(r.id);if(!['actual','reference'].includes(r.cost_basis)||!r.evidence?.trim())throw Error('Each fabrication cost needs an actual or reference basis and supporting evidence.');return {...r,cost:centavos(r.cost),...(r.children?{children:r.children.map(parse)}:{})}}
  const template={...raw,components:raw.components.map(parse)}
  allocateTemplate(1n,template)
  return template
}
export function computePreview(form,rawTemplate,{allowPendingReplacement=false,allowMissingMarketEvidence=false}={}) {
  const template=serializeTemplate(rawTemplate)
  if(form.type!==template.type) throw Error('Equipment and costing template do not match.')
  if(!form.resellerId || !form.identifier?.trim() || !form.inspector?.trim()) throw Error('Enter the reseller, equipment identifier and inspector.')
  const inspection={};const leaves=allocateTemplate(centavos(form.price),template)
  for(const leaf of leaves){const row=form.inspection?.[leaf.id];if(!row)throw Error('Complete all inspection conditions.');
    if(['damaged','missing'].includes(row.condition)&&!row.remarks?.trim())throw Error(`Enter inspection remarks for ${leaf.name}.`)
    inspection[leaf.id]={condition:row.condition,remarks:row.remarks||'',defect:row.defect||'',repairEstimate:centavos(row.repairEstimate||'0')}
    if(row.replacement){const r=row.replacement;if(!allowPendingReplacement&&(r.approved!==true||!r.approvalReference?.trim()))throw Error(`Replacement for ${leaf.name} requires a verified owner approval reference.`)
      if(!r.evidence?.trim()||!r.installed)throw Error(`Replacement for ${leaf.name} requires date and evidence.`)
      const companyFunded=centavos(r.companyFunded||'0'),cost=centavos(r.cost)
      if((r.fundingSource==='company'&&companyFunded!==cost)||(r.fundingSource==='reseller'&&companyFunded!==0n))throw Error(`Replacement funding for ${leaf.name} does not reconcile.`)
      inspection[leaf.id].replacement={...r,approved:allowPendingReplacement||r.approved,approvalReference:allowPendingReplacement?'Pending owner approval':r.approvalReference,cost,companyFunded}
    }
  }
  const valuation=calculateBuyback({price:centavos(form.price),template,handover:form.handover,inspectionDate:form.inspectionDate,inspection,market:centavos(form.market),marketEvidence:allowMissingMarketEvidence&&!form.marketEvidence?.trim()?'Pending owner market review':form.marketEvidence,preparationCost:centavos(form.preparationCost||'0'),newEquivalentCost:form.newEquivalentCost?centavos(form.newEquivalentCost):null})
  const obligations=(form.obligations||[]).map(o=>({...o,balance:centavos(o.balance)}))
  const selections=(form.selections||[]).filter(s=>String(s.amount).trim()!==''&&centavos(s.amount)>0n).map(s=>({...s,amount:centavos(s.amount),expectedBalance:centavos(s.expectedBalance)}))
  const settlement=planSettlement({gross:valuation.recommended,obligations,selections})
  const pricing=resalePrice(valuation.recommended,[])
  return {valuation,settlement,pricing}
}
// Document models are intentionally distinct. Agreement drafts never include internal cost data.
export function documentModel(kind,form,preview,committed=null){
  const header=[['Equipment type',form.type==='kiosk'?'Kiosk cabinet':'Rolling cart'],['Equipment ID',form.identifier||'__________________'],['Reseller',form.resellerName||'__________________'],['Inspection date',form.inspectionDate||'__________________'],['Inspected by',form.inspector||'__________________']]
  if(kind==='blank')return {title:'Blank Equipment Inspection Form',subtitle:'For physical inspection only',header,columns:['Component','Condition','Remarks'],rows:topLevel[form.type].map(n=>[n,'________________','________________']),footer:['Inspector signature: __________________','Date: __________________']}
  if(kind==='approvedAgreement'){
    if(!committed?.id||!['approved','settled'].includes(committed.status)||!committed.approvedAt||!committed.expiresOn||!Array.isArray(committed.allocations))throw Error('Verified owner-approved terms are required for the final agreement.')
    return {title:'Equipment Buyback Agreement',subtitle:`DRAFT LEGAL WORDING · Owner-approved financial offer ${committed.id}`,header,
      columns:['Selected obligation','Agreed deduction','Balance before deduction'],
      rows:committed.allocations.map(a=>[a.label||`${a.kind} ${a.id}`,pesoText(centavos(a.amount)),pesoText(centavos(a.expectedBalance))]),
      notes:[`Approved on: ${committed.approvedAt}`,`Offer expires: ${committed.expiresOn}`,
        `Gross equipment buyback: ${pesoText(centavos(committed.gross))}`,
        `Verified refundable credits: ${pesoText(centavos(committed.credits))}`,
        `Agreed noncash deductions: ${pesoText(centavos(committed.offset))}`,
        `Net payable to reseller: ${pesoText(centavos(committed.netPayable))}`,
        `Remaining outstanding reseller debt: ${pesoText(centavos(committed.remainingDebt||'0'))}`,
        'The reseller voluntarily offers the identified equipment for buyback, subject to owner approval, ownership and financing verification, physical inspection and mutually accepted settlement terms.',
        'The reseller accepts the exact listed obligations and deduction amounts. Settlement takes effect only after signed acceptance and physical equipment turnover are recorded.',
        'This wording is a draft for owner review. It is not an executed agreement until signed by both parties.',
        'Equipment Buyback Offset is a noncash settlement and is not a new donut sale or cash collection.'],
      footer:['Owner signature: __________________','Reseller signature: __________________','Signed date: __________________']}
  }
  if(kind==='receipt'){
    if(!['settled','reversed'].includes(committed?.status)||!committed?.id||!committed?.settledAt||!committed?.approvedSnapshot||!Array.isArray(committed.allocations))throw Error('A final settlement receipt can only be generated from a verified committed server transaction.')
    const terms=committed.approvedSnapshot
    return {title:'Equipment Buyback Settlement Receipt',subtitle:`${committed.status==='reversed'?'REVERSED ORIGINAL':'FINAL'} · Settlement ${committed.id}`,header,
      columns:['Obligation','Noncash offset','Remaining balance'],
      rows:committed.allocations.map(a=>[a.label||a.id,pesoText(centavos(a.amount)),pesoText(centavos(a.remaining))]),
      notes:[`Settled: ${committed.settledAt}`,`Gross equipment acquisition: ${pesoText(centavos(terms.gross))}`,
        `Noncash obligation offsets: ${pesoText(centavos(terms.offset))}`,
        `Net payable to reseller: ${pesoText(centavos(terms.netPayable))}`,
        `Payout reference: ${committed.payoutReference||'No external payout recorded'}`,
        `Reseller acceptance: ${committed.acceptanceReference}`,
        `Physical turnover: ${committed.turnoverReference}`,
        'Equipment Buyback Offset is a noncash settlement. It is not a new donut sale or a cash collection.',
        ...(committed.status==='reversed'?[`REVERSED on ${committed.reversedAt}: ${committed.reversalReason}`]:[])],
      footer:['Owner acknowledgement: __________________','Reseller acknowledgement: __________________']}
  }
  if(!preview)throw Error('Complete the inspection and calculation first.')
  const {valuation:v,settlement:s}=preview
  if(kind==='internal')return {title:'Equipment Inspection & Valuation',subtitle:'INTERNAL - DRAFT / FOR OWNER REVIEW',header,columns:['Component','Condition','Allocated base','Eligible'],rows:v.rows.map(r=>[r.name,conditionLabels[r.condition],pesoText(r.originalAllocated),pesoText(r.eligible)]),notes:[...v.rows.map(r=>{const entry=form.inspection[r.id]||{};const replacement=entry.replacement;return `${r.name}: approved fabrication weight ${pesoText(r.fabricationWeight)} (${r.costBasis}; ${r.evidence}); ${r.life} months; original allocated ${pesoText(r.originalAllocated)}; effective basis ${pesoText(r.basis)}; remaining ${pesoText(r.remaining)}; eligible ${pesoText(r.eligible)}; defect ${entry.defect||'None'}; remarks ${entry.remarks||'None'}; repair estimate PHP ${entry.repairEstimate||'0'}${replacement?`; replacement ${replacement.installed}, cost PHP ${replacement.cost}, company funded PHP ${replacement.companyFunded||'0'}, source ${replacement.fundingSource}, evidence ${replacement.evidence}`:''}.`}),`Template version: ${v.templateVersion}`,`Original selling price: ${pesoText(v.originalPrice)}`,`Original depreciation: ${pesoText(v.originalDepreciation)}`,`Condition-adjusted value: ${pesoText(v.assessed)}`,`Market evidence: ${form.marketEvidence}`,`Preparation estimate: PHP ${form.preparationCost||'0'}`,`Economic cap: ${pesoText(v.cap)}`,`Recommended buyback: ${pesoText(v.recommended)}`,...(v.newEquipmentWarning?['WARNING: Estimated investment reaches at least 75% of equivalent new equipment cost.']:[])],footer:['Owner approval: __________________','Date: __________________']}
  if(kind==='agreement')return {title:'Proposed Equipment Buyback Agreement',subtitle:'DRAFT ONLY - NOT APPROVED OR SETTLED',header,columns:['Selected obligation','Proposed deduction','Remaining balance'],rows:s.allocations.map(a=>[(form.obligations||[]).find(o=>o.id===a.id)?.label||a.id,pesoText(a.amount),pesoText(a.remaining)]),notes:[`Proposed gross buyback: ${pesoText(s.gross)}`,`Proposed deductions: ${pesoText(s.offset)}`,`Proposed net payable: ${pesoText(s.netPayable)}`,`Remaining outstanding obligations: ${pesoText(s.remainingDebt)}`,'The reseller voluntarily offers the identified equipment for buyback, subject to owner approval, ownership verification, physical inspection and mutually accepted settlement terms.','If approved, this offer remains valid for 15 calendar days from the owner approval date. No obligation is deducted until both parties accept the exact terms and physical turnover is confirmed.','Draft wording for owner review. This unsigned preview is not an executed agreement.'],footer:['Owner: __________________','Reseller: __________________','Date: __________________']}
  throw Error('Unknown document type.')
}
