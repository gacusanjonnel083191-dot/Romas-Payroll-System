import ExcelJS from 'exceljs'

const red = 'FFCA1B1B'
const ink = 'FF202638'
const gold = 'FFFDD412'
const inputBlue = 'FF155280'
const money = '"₱"#,##0.00'
const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const font = (size, color = ink, bold = false) => ({ name: 'Calibri', size, bold, color: { argb: color } })

export async function purchaseOrderExcel(details, logo) {
  const book = new ExcelJS.Workbook()
  book.creator = 'Roma’s Donuts'
  book.calcProperties.fullCalcOnLoad = true
  const sheet = book.addWorksheet('Purchase Order', {
    views: [{ state: 'frozen', ySplit: 8, showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.35, right: 0.35, top: 0.4, bottom: 0.45, header: 0.15, footer: 0.2 } },
  })
  sheet.columns = [39, 17, 14, 19, 21].map(width => ({ width }))
  function banner(range, text, size, color, bold = false) {
    sheet.mergeCells(range)
    const cell = sheet.getCell(range.split(':')[0])
    cell.value = text
    cell.font = font(size, color, bold)
    cell.alignment = { vertical: 'middle', wrapText: true }
    return cell
  }
  banner('A1:D1', 'ROMA’S DONUTS', 13, red, true)
  banner('A2:D2', 'Purchase Order', 23, ink, true)
  banner('A3:D3', details.number, 12, ink)
  ;[22, 31, 21].forEach((height, i) => { sheet.getRow(i + 1).height = height })
  const logoId = book.addImage({ buffer: logo, extension: 'png' })
  sheet.addImage(logoId, { tl: { nativeCol: 4, nativeColOff: 100000, nativeRow: 0, nativeRowOff: 20000 },
    br: { nativeCol: 4, nativeColOff: 881050, nativeRow: 2, nativeRowOff: 127950 }, editAs: 'oneCell' })
  const meta = Object.fromEntries(details.metadata)
  banner('A4:C4', 'Supplier: ' + meta.Supplier, 12, ink, true)
  banner('D4:E4', 'Date: ' + meta.Date, 11, ink)
  banner('A5:C5', 'Payment terms: ' + meta['Payment terms'], 11, ink)
  banner('D5:E5', 'Status: ' + meta.Status, 11, ink)
  sheet.getRow(4).height = 32
  sheet.getRow(5).height = 23
  banner('A7:E7', 'Edit the blue cells. Enter any missing unit prices before sending.', 10, inputBlue)
  sheet.getRow(7).height = 21
  const headers = sheet.getRow(8)
  headers.values = details.headings
  headers.height = 25
  headers.eachCell(cell => {
    cell.font = font(11, ink, true)
    cell.fill = fill(gold)
    cell.alignment = { vertical: 'middle', indent: 1 }
  })
  let totalCents = 0
  const first = 9
  details.calculationRows.forEach(({ name, unit, qty, rate }, index) => {
    const n = first + index
    const row = sheet.getRow(n)
    row.values = [name, unit, qty, rate]
    const cents = Math.round((qty * (rate ?? 0) + Number.EPSILON) * 100)
    totalCents += cents
    row.getCell(5).value = {
      formula: `IF(COUNT(C${n}:D${n})<2,"",ROUND(C${n}*D${n},2))`, result: rate === null ? '' : cents / 100,
    }
    row.height = Math.max(24, Math.ceil(name.length / 34) * 15 + 7)
    for (let col = 1; col <= 5; col++) {
      const cell = row.getCell(col)
      const editable = col === 3 || col === 4
      cell.font = font(11, editable ? inputBlue : ink)
      cell.fill = fill(editable ? 'FFEAF4FA' : index % 2 ? 'FFF6F7F9' : 'FFFFFFFF')
      cell.alignment = { vertical: 'middle', horizontal: col > 2 ? 'right' : 'left', wrapText: col === 1, indent: 1 }
      if (editable) cell.dataValidation = { type: 'decimal', operator: 'greaterThanOrEqual', formulae: [0], allowBlank: true,
        showErrorMessage: true, errorStyle: 'stop', error: 'Enter a number of zero or more.' }
    }
    row.getCell(4).numFmt = '"₱"#,##0.00##########'
    row.getCell(5).numFmt = money
  })
  const end = first + details.calculationRows.length - 1
  const totalRow = end + 1
  const label = banner(`A${totalRow}:D${totalRow}`, details.totalLabel, 12, 'FFFFFFFF', true)
  if (end >= first) label.value = { formula: `IF(COUNT(E${first}:E${end})<ROWS(E${first}:E${end}),"Total of priced items","Total amount")`, result: details.totalLabel }
  const total = sheet.getCell('E' + totalRow)
  total.value = { formula: end >= first ? `SUM(E${first}:E${end})` : '0', result: totalCents / 100 }
  total.numFmt = money
  total.font = font(12, 'FFFFFFFF', true)
  total.alignment = { horizontal: 'right', vertical: 'middle', indent: 1 }
  sheet.getRow(totalRow).height = 27
  label.fill = total.fill = fill(ink)
  if (details.notes) {
    banner(`A${totalRow + 2}:E${totalRow + 2}`, 'Notes: ' + details.notes, 10, ink)
    sheet.getRow(totalRow + 2).height = Math.max(22, Math.ceil(details.notes.length / 93) * 15 + 5)
  }
  sheet.pageSetup.printArea = 'A1:E' + sheet.rowCount
  sheet.pageSetup.printTitlesRow = '8:8'
  sheet.headerFooter.oddFooter = '&L' + details.number.replace(/&/g, '&&') + '&RPage &P of &N'
  return new Blob([await book.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}
