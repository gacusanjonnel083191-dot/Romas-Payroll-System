import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import XLSX from 'xlsx/dist/xlsx.full.min.js'
import {unzipSync} from 'fflate'
import {writeRCBCGenerator} from '../src/rcbcGenerator.js'

test('all workbook package members match the original Bank Disbursement generator',()=>{
 const original=readFileSync(new URL('./fixtures/rcbc-bank-disbursement-baseline.xlsx',import.meta.url))
 const period='2026-01-01 to 2026-01-15'
 const rows=[{employeeName:'Fixture A',bankAccount:'0012-345678',bankAccountName:'Fixture Holder',netPay:123.45},
  {employeeName:'Fixture B',bankAccount:'0000000000000002',netPay:2}]
 let generated
 const writer={...XLSX,writeFile:(book,name,options)=>{
  book.Props.CreatedDate=new Date('2026-01-01T00:00:00Z')
  generated=XLSX.write(book,{...options,type:'buffer'})
 }}
 writeRCBCGenerator(writer,rows,period,'fixture.xlsx')
 assert.deepEqual(unzipSync(generated),unzipSync(original))
 const book=XLSX.read(generated,{cellNF:true})
 assert.deepEqual(book.SheetNames,['RCBC Generator Input'])
 const sheet=book.Sheets[book.SheetNames[0]]
 assert.equal(sheet.A2.v,'0012345678')
 assert.equal(sheet.A3.t,'s')
 assert.equal(sheet.B2.t,'n')
 assert.equal(sheet.B2.z,'#,##0.00')
})
