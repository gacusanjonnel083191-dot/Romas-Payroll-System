import { strToU8, zipSync } from 'fflate'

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

export function purchaseOrderWord(details, logo) {
  if (!logo || logo[0] !== 137 || logo[1] !== 80) throw new Error('Invalid purchase order logo')
  const widths = [3550, 1350, 1250, 1600, 1750]
  const row = (paragraphs, header = false) => '<w:tr>' + (header ? '<w:trPr><w:tblHeader/></w:trPr>' : '') +
    paragraphs.map((content, index) => '<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="' + widths[index] + '"/>' +
      (header ? '<w:shd w:val="clear" w:fill="FDD412"/>' : '') + '</w:tcPr>' + content + '</w:tc>').join('') + '</w:tr>'
  const numericFormat = '#,##0.############'
  const decimal = value => value.toLocaleString('en-PH', { maximumFractionDigits: 12 })
  const headings = [...details.headings.slice(0, 3), 'Unit price (₱)', 'Amount (₱)']
  let sum = 0
  const itemRows = details.rows.map((cells, index) => {
    const { qty, rate } = details.calculationRows[index]
    const n = index + 1
    const amount = qty * rate
    sum += amount
    return row([
      ...cells.slice(0, 2).map(cell => paragraph(cell)),
      formParagraph(n * 3, 'Qty' + n, decimal(qty), null, numericFormat),
      formParagraph(n * 3 + 1, 'Rate' + n, rate === null ? '' : decimal(rate), null, numericFormat),
      formParagraph(n * 3 + 2, 'Amount' + n, rate === null ? '' : decimal(amount), '=Qty' + n + '*Rate' + n, numericFormat),
    ])
  }).join('')
  const total = sum.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const totalFormula = details.rows.length ? '=SUM(E2:E' + (details.rows.length + 1) + ')' : '=0'
  const totalRow = row([paragraph(details.totalLabel + ' (₱)', true), ...Array(3).fill(paragraph('')),
    formParagraph(0, 'OrderTotal', total, totalFormula, '#,##0.00')])
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side =>
    '<w:' + side + ' w:val="single" w:sz="4" w:color="BBBBBB"/>').join('')
  const table = '<w:tbl><w:tblPr><w:tblW w:w="9500" w:type="dxa"/><w:tblBorders>' + borders +
    '</w:tblBorders></w:tblPr><w:tblGrid>' + widths.map(width => '<w:gridCol w:w="' + width + '"/>').join('') +
    '</w:tblGrid>' + row(headings.map(label => paragraph(label, true)), true) + itemRows + totalRow + '</w:tbl>'
  const brand = '<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
    '<wp:extent cx="685800" cy="685800"/><wp:docPr id="1" name="Roma’s Donuts logo"/>' +
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
    '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="Roma’s Donuts"/><pic:cNvPicPr/></pic:nvPicPr>' +
    '<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="685800" cy="685800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>' +
    '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
  const body = brand + '<w:p><w:r><w:rPr><w:b/><w:color w:val="CA1B1B"/><w:sz w:val="32"/></w:rPr><w:t>PURCHASE ORDER</w:t></w:r></w:p>' +
    paragraph(details.number, true) +
    details.metadata.map(([label, value]) => paragraph(label + ': ' + value)).join('') +
    paragraph('Edit the order quantity or unit price, then press Tab to update the amounts.') + (details.warning ? paragraph(details.warning, true) : '') + table +
    (details.notes ? paragraph('Notes: ' + details.notes) : '')
  const files = {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="png" ContentType="image/png"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/_rels/document.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/><Relationship Id="rSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>',
    'word/settings.xml': '<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:documentProtection w:edit="forms" w:enforcement="1"/></w:settings>',
    'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:bottom="1080" w:left="1080" w:right="1080"/></w:sectPr></w:body></w:document>',
  }
  return new Blob([zipSync({ ...Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])), 'word/media/logo.png': logo })], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
}
