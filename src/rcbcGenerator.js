export function normalizeBankAccountForExport(value = '') {
  return String(value || '').trim().replace(/[\s-]+/g, '')
 }

export function writeRCBCGenerator(XLSX, selectedRows, periodText, filename) {
   // This Excel workbook is the INPUT for RCBC's Employee Payments Client
   // Program. Do not upload this XLSX directly to RCBC Online Corporate.
   // The RCBC program must convert it into the bank payroll/credit text file.
   const worksheetData = [
    ['Account Number', 'Amount', 'Name'],
    ...selectedRows.map(row => [
     normalizeBankAccountForExport(row.bankAccount),
     Number(Number(row.netPay).toFixed(2)),
     row.bankAccountName || row.employeeName
    ])
   ]

   const worksheet = XLSX.utils.aoa_to_sheet(worksheetData)

   // Force every account number cell to a true text/string cell so leading
   // zeroes remain intact when opened by Excel or RCBC's generator.
   for (let rowIndex = 2; rowIndex <= selectedRows.length + 1; rowIndex += 1) {
    const cellAddress = `A${rowIndex}`
    const accountValue = normalizeBankAccountForExport(selectedRows[rowIndex - 2].bankAccount)
    worksheet[cellAddress] = {
     t:'s',
     v:accountValue,
     z:'@'
    }
   }

   // Keep salary amounts numeric with two decimal places.
   for (let rowIndex = 2; rowIndex <= selectedRows.length + 1; rowIndex += 1) {
    const cellAddress = `B${rowIndex}`
    if (worksheet[cellAddress]) worksheet[cellAddress].z = '#,##0.00'
   }

   worksheet['!cols'] = [
    { wch:22 },
    { wch:16 },
    { wch:34 }
   ]
   worksheet['!autofilter'] = { ref:`A1:C${selectedRows.length + 1}` }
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
}
