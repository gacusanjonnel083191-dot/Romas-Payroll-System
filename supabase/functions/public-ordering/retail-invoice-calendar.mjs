const DAY_MS = 86_400_000

// A delivery day is a calendar day in Manila, not the invoice issue day or UTC day.
export function retailInvoiceDayBounds(day) {
  if (day === 'all') return {start:null,end:null}
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const utcMidnight = Date.parse(day+'T00:00:00Z')
  if (!Number.isFinite(utcMidnight) || new Date(utcMidnight).toISOString().slice(0,10) !== day) return null
  const start = Date.parse(day+'T00:00:00+08:00')
  return {start:new Date(start).toISOString(),end:new Date(start + DAY_MS).toISOString()}
}
