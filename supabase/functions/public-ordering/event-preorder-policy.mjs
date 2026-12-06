import catalog from './event-package-catalog.json' with {type:'json'}

export const EVENT_OCCASIONS = catalog.occasions.map(x=>x.name)
export const EVENT_TIERS = catalog.tiers
export const eventOccasionLabel = name => name === 'Adult Party' ? 'Birthday' : name
export const EVENT_THEMES = catalog.themes
export const EVENT_VARIANTS = catalog.variants
export const EVENT_ADDONS = ['Extra donuts','Take-home packs','On-site styling']
function catalogPackage(occasion, packageId) {
 return catalog.occasions.find(x=>x.name===occasion)?.packages.find(x=>x.id===packageId)
}
export const eventRecipeIsApproved = (occasion, packageId) => catalogPackage(occasion,packageId)?.approvedRecipe===true
export const lookupEventDraftRecipe = (occasion, packageId) => structuredClone(catalogPackage(occasion,packageId)?.items||[])
export const lookupEventRecipe = (occasion, packageId) => eventRecipeIsApproved(occasion,packageId) ? lookupEventDraftRecipe(occasion,packageId) : []
export function eventMenuReference(recipe) {
 return recipe.length ? recipe.reduce((sum,r)=>sum+r.qty*r.unitCents,0):null
}
export function eventPrice(base, design, addons, delivery) {
 if (!Number.isSafeInteger(base)||base<=0||base>100000000||
 !['regular','customized'].includes(design)||![addons,delivery].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=100000000)) return null
 const surcharge=design==='customized'?Math.round(base*8/100):0
 return {base,surcharge,addons,delivery,total:base+surcharge+addons+delivery}
}
export function eventTiersForOccasion(occasion) {
 return EVENT_TIERS.map(t=>({...t,min:catalogPackage(occasion,t.id)?.minGuests??t.min}))
}
export function eventTierMatches(packageId,guests,occasion) {
 return eventTiersForOccasion(occasion).some(t=>t.id===packageId&&Number.isInteger(guests)&&guests>=t.min&&guests<=t.max)
}
export const eventCredentialsAreValid = (id,token) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(id)) && /^[a-f0-9]{64}$/.test(String(token))
