import {manilaInvoiceDay, onlineInvoiceMatchesStatus} from './invoiceRegister.mjs'

const eligibleStatuses = new Set(['accepted','preparing','ready','out_for_delivery','completed'])
const eligible = (row, order) => eligibleStatuses.has(order?.status) &&
  ['paid','unpaid'].includes(order?.payment_status) &&
  onlineInvoiceMatchesStatus({...row, customer_orders:order},'all')

export async function fetchOnlineInvoicePrintPages(request, day) {
  const listed = new Map()
  for (let offset=0;;offset+=100) {
    const page = await request('staff-retail-invoices',{day,register:'active',offset})
    const rows = page?.retailInvoices
    if (!Array.isArray(rows) || rows.length>100 || typeof page.hasMore!=='boolean' ||
        (page.hasMore && rows.length!==100)) throw new Error('The online invoice list is incomplete. Reload the date and try again.')
    for (const row of rows) {
      if (!row?.id || !row.order_id || listed.has(row.id) || manilaInvoiceDay(row.scheduled_at)!==day)
        throw new Error('The online invoice list changed while loading. Reload the date and try again.')
      listed.set(row.id,row)
    }
    if (!page.hasMore) break
  }
  const pages = []
  for (const row of listed.values()) {
    if (!eligible(row,row.customer_orders)) continue
    const {order} = await request('staff-get',{orderId:row.order_id})
    const invoice = order?.retailInvoice
    if (order?.id!==row.order_id || invoice?.id!==row.id || invoice.status!=='active' ||
        manilaInvoiceDay(invoice.scheduled_at)!==day || !eligible(invoice,order))
      throw new Error('An online invoice changed while preparing the batch. Reload the date and try again.')
    pages.push({invoice,order})
  }
  return pages
}
