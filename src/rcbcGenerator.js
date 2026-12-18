export function normalizeBankAccountForExport(value = '') {
  return String(value || '').trim().replace(/[\s-]+/g, '')
 }

// Match the precision of the bank-funded obligations ledger (numeric(14,2)).
function amountToCentavos(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  const parts = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value).trim())
  if (!parts) return null
  const cents = Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2, '0'))
  return cents > 0 ? cents : null
}

export function validateRCBCGeneratorRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('No payable rows to export.')
  const accountNumbers = new Set()
  let totalCentavos = 0
  const entries = Array.from(rows, (row, index) => {
    const line = index + 2
    const account = typeof row?.bankAccount === 'string' ? normalizeBankAccountForExport(row.bankAccount) : ''
    if (!/^(?:[0-9]{10}|[0-9]{16})$/.test(account)) throw new Error(`Row ${line}: invalid RCBC account. Use the saved account number as text.`)
    if (accountNumbers.has(account)) throw new Error(`Row ${line}: duplicate bank account.`)
    const holder = row.bankAccountName || row.employeeName
    if (typeof holder !== 'string' || !holder.trim() || /[\x00-\x1f\x7f]/.test(holder)) {
      throw new Error(`Row ${line}: invalid or missing account holder.`)
    }
    const cents = amountToCentavos(row.netPay)
    if (cents === null) throw new Error(`Row ${line}: payment must be positive and exact to two decimal places.`)
    accountNumbers.add(account)
    totalCentavos += cents
    if (!Number.isSafeInteger(totalCentavos)) throw new Error('Batch total exceeds supported precision.')
    return { account, cents, holder }
  })
  return { entries, totalCentavos }
}

export function writeRCBCGenerator(XLSX, selectedRows, periodText, filename) {
   const { entries, totalCentavos } = validateRCBCGeneratorRows(selectedRows)
   // This Excel workbook is the INPUT for RCBC's Employee Payments Client
   // Program. Do not upload this XLSX directly to RCBC Online Corporate.
   // The RCBC program must convert it into the bank payroll/credit text file.
   const worksheetData = [
    ['Account Number', 'Amount', 'Name'],
    ...entries.map(({ account, cents, holder }) => [account, cents / 100, holder])
   ]

   const worksheet = XLSX.utils.aoa_to_sheet(worksheetData)

   // Force every account number cell to a true text/string cell so leading
   // zeroes remain intact when opened by Excel or RCBC's generator.
   for (let rowIndex = 2; rowIndex <= entries.length + 1; rowIndex += 1) {
    const cellAddress = `A${rowIndex}`
    const accountValue = entries[rowIndex - 2].account
    worksheet[cellAddress] = {
     t:'s',
     v:accountValue,
     z:'@'
    }
   }

   // Keep salary amounts numeric with two decimal places.
   for (let rowIndex = 2; rowIndex <= entries.length + 1; rowIndex += 1) {
    const cellAddress = `B${rowIndex}`
    if (worksheet[cellAddress]) worksheet[cellAddress].z = '#,##0.00'
   }

   worksheet['!cols'] = [
    { wch:22 },
    { wch:16 },
    { wch:34 }
   ]
   worksheet['!autofilter'] = { ref:`A1:C${entries.length + 1}` }
   worksheet['!freeze'] = { xSplit:0, ySplit:1, topLeftCell:'A2', activePane:'bottomLeft', state:'frozen' }

   const workbook = XLSX.utils.book_new()
   workbook.Props = {
    Title:`RCBC Generator Input ${periodText}`,
    Subject:'Excel input for the RCBC Employee Payments Client Program',
    Author:"Roma's Donuts",
    Company:"Roma's Donuts",
    CreatedDate:new Date()
   }
   XLSX.utils.book_append_sheet(workbook, worksheet, 'RCBC Generator Input')

   XLSX.writeFile(workbook, filename, {
    bookType:'xlsx',
    compression:true,
    cellStyles:true
   })
   return { rowCount:entries.length, totalCentavos }
}
