import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const source=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
const cut=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)+start.length))
const safeNum=(value,otherwise=0)=>Number.isFinite(+value)?+value:otherwise
const moneyRound=value=>Math.round(Number(value)*100)/100
const isMoneySettled=value=>moneyRound(value)<=.01
const render=new Function('safeNum','moneyRound','isMoneySettled',`
 ${cut('function getInvoiceBalance','function invoiceMatchesFilter')}
 ${cut('function buildDeliveryInvoicePrintPage','function escapeWordDocText')}
 const resellers=[],resellerAccounts=[]
 const getInvoiceProductionDispatchNote=()=>''; const getOrderedInvoicePrintLines=()=>[]
 return buildDeliveryInvoicePrintPage
`)(safeNum,moneyRound,isMoneySettled)

test('reseller print uses saved amounts for PAID and keeps the original total readable',()=>{
 const invoice={id:'saved',status:'delivered',total_amount:12345.67,paid_amount:12345.67,delivery_date:'2026-12-11'}
 const paid=render(invoice)
 assert.match(paid,/<strong class="invoice-paid-stamp">PAID<\/strong>/)
 assert.match(paid,/total-amount" colspan="2">₱12,345.67/)
 assert.match(paid,/Balance Due<\/td><td colspan="2" class="money-cell">₱0.00/)
 for(const inv of [{...invoice,status:'paid',paid_amount:0},{...invoice,paid_amount:30},
   {...invoice,status:'voided'},{...invoice,status:'cancelled'}]){
   assert.doesNotMatch(render(inv),/>PAID<|Balance Due/)
 }
})
