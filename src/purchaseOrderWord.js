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
    calculationRows: items.map(item => ({
      qty: Number(item.order_qty || 0),
      rate: Number(item.unit_price || 0),
    })),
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

// Word recalculates protected legacy form fields when the user exits a numeric input.
function formParagraph(id, name, value, formula, format) {
  const type = formula ? 'calculated' : 'number'
  const bookmark = '<w:bookmarkStart w:id="' + id + '" w:name="' + name + '"/>'
  const field = '<w:ffData><w:name w:val="' + name + '"/><w:enabled/><w:calcOnExit w:val="' + (formula ? '0' : '1') +
    '"/><w:textInput><w:type w:val="' + type + '"/><w:default w:val="' + escapeText(formula || value) +
    '"/><w:format w:val="' + format + '"/></w:textInput></w:ffData>'
  return '<w:p>' + bookmark + '<w:r><w:fldChar w:fldCharType="begin">' + field + '</w:fldChar></w:r>' +
    '<w:r><w:instrText xml:space="preserve"> FORMTEXT </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
    '<w:r><w:t>' + escapeText(value) + '</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:bookmarkEnd w:id="' + id + '"/></w:p>'
}

export function purchaseOrderWord(details) {
  const widths = [2550, 650, 1300, 1450, 1550, 2000]
  const row = (paragraphs, header = false) => '<w:tr>' + (header ? '<w:trPr><w:tblHeader/></w:trPr>' : '') +
    paragraphs.map((content, index) => '<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="' + widths[index] + '"/></w:tcPr>' + content + '</w:tc>').join('') + '</w:tr>'
  const numericFormat = '#,##0.############'
  const decimal = value => value.toLocaleString('en-PH', { maximumFractionDigits: 12 })
  const headings = [...details.headings.slice(0, 4), 'Unit price (₱)', 'Amount (₱)']
  let sum = 0
  const itemRows = details.rows.map((cells, index) => {
    const { qty, rate } = details.calculationRows[index]
    const n = index + 1
    const amount = qty * rate
    sum += amount
    return row([
      ...cells.slice(0, 3).map(cell => paragraph(cell)),
      formParagraph(n * 3, 'Qty' + n, decimal(qty), null, numericFormat),
      formParagraph(n * 3 + 1, 'Rate' + n, decimal(rate), null, numericFormat),
      formParagraph(n * 3 + 2, 'Amount' + n, decimal(amount), '=Qty' + n + '*Rate' + n, numericFormat),
    ])
  }).join('')
  const total = sum.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const totalFormula = details.rows.length ? '=SUM(F2:F' + (details.rows.length + 1) + ')' : '=0'
  const totalRow = row([paragraph('Total (₱)', true), ...Array(4).fill(paragraph('')),
    formParagraph(0, 'OrderTotal', total, totalFormula, '#,##0.00')])
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side =>
    '<w:' + side + ' w:val="single" w:sz="4" w:color="BBBBBB"/>').join('')
  const table = '<w:tbl><w:tblPr><w:tblW w:w="9500" w:type="dxa"/><w:tblBorders>' + borders +
    '</w:tblBorders></w:tblPr><w:tblGrid>' + widths.map(width => '<w:gridCol w:w="' + width + '"/>').join('') +
    '</w:tblGrid>' + row(headings.map(label => paragraph(label, true)), true) + itemRows + totalRow + '</w:tbl>'
  const body = paragraph("Roma’s Donuts", true) + paragraph('PURCHASE ORDER · ' + details.number, true) +
    details.metadata.map(([label, value]) => paragraph(label + ': ' + value)).join('') +
    paragraph('Edit the order quantity or unit price, then press Tab to update the amounts.') + table +
    (details.notes ? paragraph('Notes: ' + details.notes) : '')
  const files = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/_rels/document.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>',
    'word/settings.xml': '<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:documentProtection w:edit="forms" w:enforcement="1"/></w:settings>',
    'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:bottom="1080" w:left="1080" w:right="1080"/></w:sectPr></w:body></w:document>',
  }
  return new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])))], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
}
