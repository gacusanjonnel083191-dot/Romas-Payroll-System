// Display projections only. Never merge online invoices into reseller rows for sales,
// payment collection, forecasting, editing, or reseller batch printing.
export const manilaInvoiceDay = timestamp => {
  const time = Date.parse(timestamp)
  return Number.isFinite(time) ? new Date(time + 8*3600000).toISOString().slice(0,10) : ''
}

export function onlineInvoiceMatchesStatus(invoice, filter) {
  const order = invoice.customer_orders
  if (!order || ['cancelled','declined','pending_confirmation'].includes(order.status) || order.payment_status === 'refunded') return false
  if (filter === 'all') return true
  if (order.payment_status === 'paid') return filter === 'paid'
  if (order.payment_status !== 'unpaid') return false
  if (filter === 'delivered') return order.status === 'completed' && invoice.fulfillment_type === 'delivery'
  return filter === 'active' || filter === 'unpaid'
}

export function sharedInvoiceDays(existingDays, ...onlineLists) {
  return [...new Set([...existingDays,...onlineLists.flatMap(list=>list.map(row=>manilaInvoiceDay(row.scheduled_at)))])]
    .filter(Boolean).sort((a,b)=>b.localeCompare(a))
}

export function mergeInvoiceCards(local, online, localDate, localTime) {
  const cards = [
    ...local.map(row=>({source:'local', row, day:localDate(row), at:Date.parse(localTime(row))||0})),
    ...online.map(row=>({source:'online', row, day:manilaInvoiceDay(row.scheduled_at), at:Date.parse(row.scheduled_at)||0})),
  ]
  return cards.sort((a,b)=>b.day.localeCompare(a.day) || b.at-a.at ||
    String(b.row.invoice_number||'').localeCompare(String(a.row.invoice_number||'')))
}

export async function fetchInvoiceRegister(request) {
  async function fetchRegister(register) {
    const results=new Map()
    for (let offset=0;;offset+=100) {
      const result=await request({day:'all',register,offset})
      if (!Array.isArray(result.retailInvoices) || (result.hasMore && result.retailInvoices.length!==100))
        throw new Error('Online invoice list returned an incomplete page.')
      for (const row of result.retailInvoices) results.set(row.id,row)
      if (!result.hasMore) return [...results.values()]
    }
  }
  const [invoices,voided]=await Promise.all([fetchRegister('active'),fetchRegister('voided')])
  return {invoices,voided}
}
