import { strToU8, zipSync } from 'fflate'

export function purchaseOrderDetails(po, formatMoney) {
  const items = po.purchase_order_items || []
  const date = new Date(po.created_at)
  const quantity = value => Number(value || 0).toLocaleString('en-PH', { maximumFractionDigits: 12 })
  return {
    number: po.po_number || 'Purchase order',
    metadata: [
      ['Status', (po.status || 'draft').toUpperCase()],
      ['Supplier', po.supplier_name || '—'],
      ['Date', Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'long', day: 'numeric' })],
      ['Payment terms', po.payment_terms || '—'],
    ],
    headings: ['Item', 'Unit', 'Current stock', 'Order qty', 'Unit price', 'Amount'],
    rows: items.map(item => [
      item.item_name || '—', item.unit || '—', quantity(item.current_stock), quantity(item.order_qty),
      formatMoney(item.unit_price || 0), formatMoney(item.total_price || 0),
    ]),
    total: formatMoney(items.reduce((sum, item) => sum + Number(item.total_price || 0), 0)),
    notes: po.notes || '',
  }
}

const escapeText = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const paragraph = (value, bold = false) => '<w:p><w:r>' + (bold ? '<w:rPr><w:b/></w:rPr>' : '') +
  String(value).split(/\r?\n/).map(line => '<w:t xml:space="preserve">' + escapeText(line) + '</w:t>').join('<w:br/>') + '</w:r></w:p>'

export function purchaseOrderWord(details) {
  const widths = [2750, 850, 1400, 1250, 1450, 1800]
  const row = (cells, header = false) => '<w:tr>' + (header ? '<w:trPr><w:tblHeader/></w:trPr>' : '') +
    cells.map((cell, index) => '<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="' + widths[index] + '"/></w:tcPr>' + paragraph(cell, header) + '</w:tc>').join('') + '</w:tr>'
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side =>
    '<w:' + side + ' w:val="single" w:sz="4" w:color="BBBBBB"/>').join('')
  const table = '<w:tbl><w:tblPr><w:tblW w:w="9500" w:type="dxa"/><w:tblBorders>' + borders +
    '</w:tblBorders></w:tblPr><w:tblGrid>' + widths.map(width => '<w:gridCol w:w="' + width + '"/>').join('') +
    '</w:tblGrid>' + row(details.headings, true) + details.rows.map(cells => row(cells)).join('') + '</w:tbl>'
  const body = paragraph("Roma’s Donuts", true) + paragraph('PURCHASE ORDER · ' + details.number, true) +
    details.metadata.map(([label, value]) => paragraph(label + ': ' + value)).join('') + table +
    paragraph('Total amount: ' + details.total, true) + (details.notes ? paragraph('Notes: ' + details.notes) : '')
  const files = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:bottom="1080" w:left="1080" w:right="1080"/></w:sectPr></w:body></w:document>',
  }
  return new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])))], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
}
