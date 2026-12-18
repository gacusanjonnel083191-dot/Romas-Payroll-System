export function isDuplicatePaymentReference(error) {
  return error?.code === '23505' &&
    /"daily_sales_online_payments_order_transfer_ref_key"$/.test(error?.message ?? '')
}

export function staffPaymentFailure(error, invoiceNumber = '') {
  if (isDuplicatePaymentReference(error)) {
    const invoice = /^RI-[A-Z0-9-]{1,72}$/.test(invoiceNumber) ? ' on invoice ' + invoiceNumber : ''
    return 'This payment reference is already recorded' + invoice + '. No new payment was added. Check the receipt and use a different reference only if a separate payment was received.'
  }
  switch (error?.message) {
    case 'Balance changed; refresh the order':
      return 'The balance changed. Refresh the invoice and verify the amount before recording payment.'
    case 'Advance reference cannot be used for the remaining payment':
      return 'This reference was used for the advance. Use the reference for the separate balance payment.'
    case 'Order is already paid with different payment details':
      return 'This order is already paid. Refresh the invoice and check the recorded payment.'
    case 'Order has a sale but is unpaid':
    case 'Paid order has no active linked sale':
      return 'The invoice status and payment record do not match. Ask the owner to reconcile them before trying again.'
    case 'Order must be accepted before payment is recorded':
      return 'This order must be accepted before payment can be recorded.'
    case 'Order not found':
      return 'This order is no longer available. Refresh the order list.'
    default:
      return 'The payment could not be confirmed. Refresh the invoice and check for a receipt before trying again.'
  }
}
