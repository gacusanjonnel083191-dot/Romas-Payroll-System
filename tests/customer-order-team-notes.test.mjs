import test from 'node:test'
import assert from 'node:assert/strict'
import {latestTeamNote,printedTeamNote} from '../src/customerOrders/teamNote.mjs'
import {customerRetailInvoiceHtml} from '../customer-ordering-preview/customer-invoice.mjs'
import {canPerformStaffAction} from '../supabase/functions/public-ordering/staff-access.mjs'

const invoice = {id:'i',order_id:'o',invoice_number:'RI-2026-ABCDEF123456',status:'active',
  issued_at:'2026-12-10T03:00:00Z',scheduled_at:'2026-12-11T03:00:00Z',fulfillment_type:'pickup',
  items:[{product_name:'Rings',quantity:2,unit_label:'piece',unit_price:25,line_total:50}],
  subtotal:50,delivery_fee:0,total:50}
const note = {actor:'staff',new_status:'team_note',note:'Box A\nBox B & <script>'}
const order = {id:'o',retailInvoice:invoice,events:[{...note,note:'obsolete'},note,
  {...note,actor:'customer',note:'untrusted'}, {...note,new_status:'ready',note:'review'}]}

test('only full ordering access can save a team note',()=>{
  for (const level of ['view',undefined,'full'])
    assert.equal(canPerformStaffAction(level,'staff-team-note'),level==='full')
})
test('staff print uses only the latest matching note, escaped, and the customer copy omits it',()=>{
  assert.equal(latestTeamNote(order),note)
  const html=customerRetailInvoiceHtml(invoice,order,printedTeamNote(invoice,order))
  assert.match(html,/TEAM NOTES/)
  assert.ok(html.includes('Box A\nBox B &amp; &lt;script&gt;'))
  assert.doesNotMatch(html,/obsolete|untrusted|>review</)
  assert.doesNotMatch(customerRetailInvoiceHtml(invoice,order),/TEAM NOTES|Box A/)
  assert.equal(printedTeamNote({...invoice,id:'other'},order),'')
  assert.equal(printedTeamNote({...invoice,order_id:'wrong'},order),'')
})
test('clearing a note does not reprint the previous version',()=>{
  const cleared={...order,events:[...order.events,{...note,note:''}]}
  assert.equal(printedTeamNote(invoice,cleared),'')
  assert.doesNotMatch(customerRetailInvoiceHtml(invoice,cleared,printedTeamNote(invoice,cleared)),/TEAM NOTES/)
})
