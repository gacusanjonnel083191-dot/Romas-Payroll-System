import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const app=readFileSync('src/App.jsx','utf8')
const cut=(start,end)=>{const i=app.indexOf(start);const j=app.indexOf(end,i+1);assert.ok(i>=0&&j>i);return app.slice(i,j)}
const save=cut(' async function saveManualInvoicePayment(',' async function recordPayment(invoice)')
const mark=cut(' async function markAsDelivered(inv)',' // Record Payment (with partial support)')
const event={preventDefault(){}}
const invoice={id:'id1',status:'unpaid',total_amount:270,paid_amount:0}
function setup({form={},blocked=false,authenticated=true,post}={}) {
 let draft={invoiceId:'id1',amount:'100',day:'2026-12-27',method:'GCash',reference:'123',...form},rows=[invoice],calls=[]
 const c=vm.createContext({adminAuthUser:authenticated?{id:'a'}:null,manualInvoicePayment:draft,manualInvoicePaymentSavingRef:{current:false},isInvoiceExcludedFromProductionForecast:()=>blocked,getPendingInvoiceDeletionRequest:()=>null,
 moneyRound:n=>Math.round(n*100)/100,php:n=>'₱'+n,getPHDateTimeParts:()=>({date:'2026-12-27'}), setManualInvoicePayment:n=>{draft=typeof n==='function'?n(draft):n},setManualInvoicePaymentSaving:()=>{},
 postResellerInvoicePayment:async (...a)=>{calls.push(a);return post?post(...a):{paid_amount:a[1],status:a[1]===270?'paid':'partial'}},
 setDeliveryInvoices:fn=>{rows=fn(rows)},showToast:()=>{},loadDeliveryInvoices:()=>{},loadOnlinePayments:()=>{},refreshFoundationAfterDataChange:()=>{}})
 vm.runInContext(save,c)
 return {run:()=>c.saveManualInvoicePayment(event,invoice),calls,draft:()=>draft,rows:()=>rows}
}
test('partial and full form payments preserve fulfillment and post receipt date and method',async()=>{for(const [amount,status] of [['100','partial'],['270','paid']]){
 const a=setup({form:{amount}});await a.run();assert.equal(a.calls.length,1);assert.equal(a.calls[0][1],Number(amount));assert.equal(a.calls[0][2],'2026-12-27');assert.equal(a.calls[0][3],'GCash');assert.equal(a.rows()[0].status,status);assert.equal(a.rows()[0].delivery_status,undefined);assert.equal(a.rows()[0].delivered_at,undefined);
}})
test('overpay, three decimals, pending deletion and missing authentication stay blocked',async()=>{for(const options of [{form:{amount:'270.01'}},{form:{amount:'1.005'}},{form:{day:'2026-12-28'}},{blocked:true},{authenticated:false}]){
 const a=setup(options);await a.run();assert.equal(a.calls.length,0);assert.ok(a.draft().error)
}})
test('fast repeated click posts only once; server errors remain visible',async()=>{
 let done;const a=setup({post:()=>new Promise(resolve=>{done=resolve})});let p=a.run();await a.run();assert.equal(a.calls.length,1);done({paid_amount:100,status:'partial'});await p;
 const b=setup({post:()=>{throw Error('Invoice changed; refresh before recording payment')}});await b.run();assert.match(b.draft().error,/Invoice changed/);assert.equal(b.rows()[0].paid_amount,0)
})
test('delivery action preserves paid/partial status and rejects stale status races',async()=>{
 for(const status of ['unpaid','partial','paid']) {
 let patch,conditions={};const builder={update:args=>{patch=args;return builder},eq:(k,v)=>{conditions[k]=v;return builder},is:(k,v)=>{conditions[k]=v;return builder},select:()=>builder,maybeSingle:async()=>({data:{id:'id1'}})};
 const c=vm.createContext({setMarkingDelivered:()=>{},supabase:{from:()=>builder},logAudit:async()=>{},showToast:()=>{},loadDeliveryInvoices:()=>{},adminRole:'owner'});
 vm.runInContext(mark,c);await c.markAsDelivered({...invoice,status});assert.equal(patch.status,status==='unpaid'?'delivered':undefined);assert.ok(patch.delivered_at);assert.equal(conditions.status,status);assert.equal(conditions.delivered_at,null)
 }
})
