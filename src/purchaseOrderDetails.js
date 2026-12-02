export function purchaseOrderDetails(po, formatMoney, inventoryItems) {
  const items = po.purchase_order_items || []
  const date = new Date(po.created_at)
  const catalog = new Map(inventoryItems.map(item => [String(item.id), item]))
  const lines = items.map(item => {
    const inventory = catalog.get(String(item.item_id))
    const pack = inventory?.purchase_unit?.trim()
    const base = inventory?.base_unit || inventory?.unit || item.unit
    const unit = pack || base || 'Unspecified'
    const cost = Number(inventory?.cost_per_unit)
    const size = Number(inventory?.purchase_unit_size)
    const packCost = Number(inventory?.purchase_unit_cost)
    const rate = pack ? (packCost > 0 ? packCost : size > 0 ? size * cost : 0) : cost
    return { name: item.item_name || '—', unit, qty: 1, rate: Number.isFinite(rate) && rate > 0 ? rate : null }
  })
  const missing = lines.filter(line => line.rate === null).map(line => line.name)
  return {
    number: po.po_number || 'Purchase order',
    metadata: [
      ['Status', (po.status || 'draft').toUpperCase()],
      ['Supplier', po.supplier_name || '—'],
      ['Date', Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'long', day: 'numeric' })],
      ['Payment terms', po.payment_terms || '—'],
    ],
    headings: ['Item', 'Purchase unit', 'Order qty', 'Unit price', 'Amount'],
    calculationRows: lines,
    rows: lines.map(line => [
      line.name, line.unit, '1', line.rate === null ? 'Price needed' : formatMoney(line.rate),
      line.rate === null ? '—' : formatMoney(line.rate),
    ]),
    total: formatMoney(lines.reduce((sum, line) => sum + (line.rate || 0), 0)),
    totalLabel: missing.length ? 'Total of priced items' : 'Total amount',
    warning: missing.length ? 'Verify the purchasing unit and price before sending: ' + missing.join(', ') + '.' : '',
    notes: po.notes || '',
  }
}
