// History is chronological and available only through authenticated staff-get.
export function latestTeamNote(order) {
  return order?.events?.findLast(event => event.actor === 'staff' && event.new_status === 'team_note')
}

export function printedTeamNote(invoice, order) {
  if (!order?.id || invoice?.order_id !== order.id || invoice.id !== order.retailInvoice?.id) return ''
  return latestTeamNote(order)?.note || ''
}
