import test from 'node:test'
import assert from 'node:assert/strict'
import { validateRCBCGeneratorRows, writeRCBCGenerator } from '../src/rcbcGenerator.js'

const base = { employeeName:'Synthetic Name', bankAccount:'0001-234567', netPay:0.10 }
const second = { employeeName:'Synthetic Second', bankAccount:'0000000000000002', netPay:'0.20' }

test('validates exact centavos without changing account identity or holder fallback', () => {
  assert.deepEqual(validateRCBCGeneratorRows([base, second]), {
    entries:[
      { account:'0001234567', cents:10, holder:'Synthetic Name' },
      { account:'0000000000000002', cents:20, holder:'Synthetic Second' },
    ],
    totalCentavos:30,
  })
  assert.equal(validateRCBCGeneratorRows([{ ...base, netPay:'999999999999.99' }]).totalCentavos, 99999999999999)
})

test('blocks the entire write on duplicate or invalid beneficiaries and inexact amounts', () => {
  const neverWrite = new Proxy({}, { get() { assert.fail('Workbook library touched before validation finished') } })
  for (const [rows, error] of [
    [ [], /No payable rows/ ],
    [ [base, { ...second, bankAccount:'0001234567' }], /Row 3: duplicate/ ],
    [ [base, { ...second, bankAccount:1234567890 }], /Row 3: invalid RCBC account/ ],
    [ [base, { ...second, bankAccount:'1234abc999' }], /Row 3: invalid RCBC account/ ],
    [ [base, { ...second, bankAccountName:' ' }], /Row 3: invalid or missing account holder/ ],
    [ [base, { ...second, bankAccountName:'Broken\nName' }], /Row 3: invalid or missing account holder/ ],
    ...[0, -1, NaN, Infinity, null, false, '1,500.00', '12.001', '1e2', '1000000000000.00'].map(netPay=>[
      [base, { ...second, netPay }], /Row 3: payment must be positive/,
    ]),
  ]) assert.throws(()=>writeRCBCGenerator(neverWrite, rows, 'fixture', 'not-written.xlsx'), error)
})

test('rejects totals that exceed exact centavo arithmetic', () => {
  const rows = Array.from({length:100}, (_,i)=>({
    ...base, bankAccount:String(i+100).padStart(10,'0'), netPay:'999999999999.99',
  }))
  assert.throws(()=>validateRCBCGeneratorRows(rows),/Batch total exceeds supported precision/)
})
