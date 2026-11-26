// Pure, deterministic calculator. No networking, credentials, or database access.
// All money is integer centavos; BigInt internally to avoid binary rounding.
const requireThat = (ok, msg) => { if (!ok) throw new Error(msg) }
export function centavos(value) {
  const s=String(value).trim(); requireThat(/^\d{1,10}(\.\d{1,2})?$/.test(s),'Enter a non-negative amount with at most two decimal places')
  const [whole,frac='']=s.split('.'); return BigInt(whole)*100n+BigInt(frac.padEnd(2,'0'))
}
const money = n => { requireThat(typeof n==='bigint' && n>=0n && n<=999999999999n,'Invalid centavo amount'); return n }
const date = s => { requireThat(typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s),'Invalid ISO date'); const d=new Date(s+'T00:00:00Z'); requireThat(Number.isFinite(+d)&&d.toISOString().slice(0,10)===s,'Invalid calendar date'); return d }
const day = d=>Math.floor(+d/86400000)
function anniversary(d,m) { const y=d.getUTCFullYear(), month=d.getUTCMonth()+m, last=new Date(Date.UTC(y,month+1,0)).getUTCDate(); const eom=d.getUTCDate()===new Date(Date.UTC(y,d.getUTCMonth()+1,0)).getUTCDate(); return new Date(Date.UTC(y,month,eom?last:Math.min(d.getUTCDate(),last))) }
export const usefulLives = Object.freeze({
 rolling_cart:Object.freeze({'Main structure':36,'Glass display cabinet':36,'Roof':16,'Flooring':12,'Tarpaulin':12,'Paint':12,'Tires':12,'Solar light':12,'Storage locks, handles and hinges':12,'Sliding door rollers':12,'Wheel bearings':12,'Wheel rims':36,'Storage shelves':36}),
 kiosk:Object.freeze({'Main structure':36,'Glass panels':36,'Shelves and internal supports':36,'Storage compartments':36,'Countertop':24,'Sliding doors':24,'Locks, handles and hinges':12,'Paint and exterior finish':24,'Tarpaulins and branding stickers':24,'Lighting':12,'Electrical wiring and switches':12,'Wheels and casters':36})
})
// Original month/day anchor restored after short months. Depreciation is zero on start date.
export function remainingValue(basis,start,asOf,life) {
  money(basis); requireThat(Number.isInteger(life)&&life>0&&life<=120,'Invalid useful life');const a=date(start), b=date(asOf);requireThat(b>=a,'Inspection precedes acquisition or replacement');if(b>=anniversary(a,life)) return 0n;
  let m=0;while(m<life&&anniversary(a,m+1)<=b)m++;
  const span=BigInt(day(anniversary(a,m+1))-day(anniversary(a,m))), elapsed=BigInt(day(b)-day(anniversary(a,m)));
  const den=BigInt(life)*span, num=basis*(BigInt(life-m)*span-elapsed);
  return (num+den/2n)/den;
}
// Proportional allocation with deterministic largest-remainder rounding.
export function allocate(total,parts) {
  money(total);requireThat(Array.isArray(parts)&&parts.length>0,'Missing approved costing components');const ids=new Set();let sum=0n;
  for(const p of parts){requireThat(typeof p.id==='string'&&p.id&&!ids.has(p.id),'Duplicate/missing component ID');ids.add(p.id);money(p.cost);requireThat(p.cost>0n,'Missing actual component cost');sum+=p.cost}
  const out=parts.map(p=>({...p,basis:total*p.cost/sum,remainder:total*p.cost%sum}));let left=total-out.reduce((s,p)=>s+p.basis,0n);
  for(const p of [...out].sort((a,b)=>a.remainder===b.remainder?a.id.localeCompare(b.id):a.remainder>b.remainder?-1:1)){if(left===0n)break;p.basis++;left--}
  return out.map(({remainder,...p})=>p)
}
// Allocate price to parent assemblies, then to mutually exclusive leaf parts.
// No parent AND child value is counted. Child cost weights can be approved reference estimates.
export function allocateTemplate(price,template) {
  requireThat(template?.approved===true && typeof template.version==='string' && template.version,'Approved versioned template required');
  requireThat(usefulLives[template.type],'Invalid equipment type');
  const parent=allocate(price,template.components); const seen=new Set();const leaves=[];
  for(const p of parent){const policy=usefulLives[template.type];const life=policy[p.name];requireThat(life===p.life,'Unapproved parent useful life');
    const group=p.children?.length?allocate(p.basis,p.children).map(c=>{const childLife=policy[c.name]??p.life;requireThat(c.life===undefined||c.life===childLife,'Unapproved subcomponent useful life');return {...c,life:childLife,parentId:p.id}}): [p];
    for(const c of group){requireThat(!seen.has(c.id),'Duplicate leaf component');seen.add(c.id);leaves.push(c)}
  }
  return leaves;
}
export function calculateBuyback({price,template,handover,inspectionDate,inspection,market,marketEvidence,preparationCost,newEquivalentCost=null,approvedException=0n,exceptionApproval=null}) {
  money(price);money(market);money(preparationCost);money(approvedException);requireThat(typeof marketEvidence==='string'&&marketEvidence.trim(),'Documented market evidence is required');requireThat(approvedException===0n||(exceptionApproval?.approved===true&&typeof exceptionApproval.reason==='string'&&exceptionApproval.reason.trim()),'Exceptional recovery value requires documented owner approval');date(handover);date(inspectionDate);requireThat(inspectionDate>=handover,'Invalid inspection date');
  const leaves=allocateTemplate(price,template);requireThat(Object.keys(inspection).length===leaves.length,'Inspection must include every leaf');
  let originalRemaining=0n,assessed=0n;
  const rows=leaves.map(p=>{const i=inspection[p.id];requireThat(i&&['serviceable','normal_wear','damaged','missing'].includes(i.condition),'Complete physical inspection before computation');let basis=p.basis,start=handover,life=p.life;originalRemaining+=remainingValue(basis,start,inspectionDate,life);
    if(i.replacement){const r=i.replacement;requireThat(r.approved===true&&typeof r.evidence==='string'&&r.evidence.trim(),'Replacement requires owner approval and evidence');money(r.cost);money(r.companyFunded);requireThat(r.companyFunded<=r.cost,'Invalid funding split');requireThat(r.installed>=handover&&r.installed<=inspectionDate,'Invalid replacement date');basis=r.cost-r.companyFunded;start=r.installed;}
    const remaining=remainingValue(basis,start,inspectionDate,life), eligible=['serviceable','normal_wear'].includes(i.condition)?remaining:0n;assessed+=eligible;
    return {id:p.id,name:p.name,life,basis,start,originalAllocated:p.basis,
      fabricationWeight:p.cost,costBasis:p.cost_basis,evidence:p.evidence,
      condition:i.condition,remaining,eligible};
  });
  const economic=market>preparationCost?market-preparationCost:0n, cap=economic*9n/10n;const total=assessed+approvedException;
  const recommended=total<cap?total:cap;
  if(newEquivalentCost!==null) { money(newEquivalentCost); requireThat(newEquivalentCost>0n,'Equivalent new equipment cost must be positive') }
  return {rows,originalPrice:price,originalRemaining,originalDepreciation:price-originalRemaining,assessed,total,cap,recommended,templateVersion:template.version,
    newEquipmentWarning:newEquivalentCost!==null && (recommended+preparationCost)*4n>=newEquivalentCost*3n};
}
// Explicit selection & priority. Only verified, undisputed obligations in owner-selected account scope.
export function planSettlement({gross,refundable=0n,obligations,selections}) {
  money(gross);money(refundable);const byId=new Map();for(const o of obligations){requireThat(o.id&&!byId.has(o.id),'Duplicate obligation');money(o.balance);byId.set(o.id,o)}
  let available=gross+refundable,offset=0n;const seen=new Set();const allocations=[];
  for(const s of selections){const o=byId.get(s.id);requireThat(o&&!seen.has(s.id),'Invalid or duplicate selection');seen.add(s.id);money(s.amount);requireThat(s.amount>0n&&o.verified===true&&o.disputed!==true,'Unverified or disputed obligation');requireThat(s.expectedBalance===o.balance,'Stale outstanding balance: refresh');requireThat(s.amount<=o.balance&&s.amount<=available,'Deduction exceeds balance or available funds');available-=s.amount;offset+=s.amount;allocations.push({id:o.id,kind:o.kind,amount:s.amount,remaining:o.balance-s.amount,status:o.balance===s.amount?'settled':'partial'});}
  return {gross,refundable,offset,netPayable:available,remainingDebt:obligations.reduce((s,o)=>s+o.balance,0n)-offset,allocations,cashCollection:0n,newDonutSales:0n};
}
export function resalePrice(gross,expenses,actualSale=null) {money(gross);const seen=new Set();let investment=gross;for(const e of expenses){requireThat(e.id&&!seen.has(e.id),'Duplicate expense');seen.add(e.id);money(e.amount);requireThat(['refurbishment','transportation'].includes(e.kind),'Unapproved expense type');if(e.approved===true)investment+=e.amount}const target=(investment*5n+3n)/4n;return {investment,target,targetProfit:target-investment,actualProfit:actualSale===null?null:money(actualSale)-investment,actualMargin:actualSale===null||actualSale===0n?null:Number(actualSale-investment)/Number(actualSale)} }
export const settlementMethod='Equipment Buyback Offset';
export function isNoncashBuybackOffset(method){return String(method??'').trim().toLowerCase()===settlementMethod.toLowerCase()}
