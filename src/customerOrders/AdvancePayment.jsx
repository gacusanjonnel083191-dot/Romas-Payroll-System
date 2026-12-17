import {useRef,useState} from 'react'
import {ONLINE_PAYMENT_METHODS} from './invoiceRegister.mjs'

export const paymentCentavos=value=>Math.round(Number(value || 0)*100)
export const advanceCentavos=order=>paymentCentavos(order?.advance_payment_amount)
export const balanceCentavos=order=>paymentCentavos(order?.total)-advanceCentavos(order)

export default function AdvancePayment({order,busy,setBusy,request,onSaved}) {
  const [open,setOpen]=useState(false)
  const [amount,setAmount]=useState('')
  const [method,setMethod]=useState('Cash')
  const [reference,setReference]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const [error,setError]=useState('')
  const locked=useRef(false)
  const returning=advanceCentavos(order)>0
  const amountCentavos=returning?advanceCentavos(order):paymentCentavos(amount)
  const valid=confirmed && Number.isSafeInteger(amountCentavos) && amountCentavos>0 &&
    (returning || (/^\d+(?:\.\d{1,2})?$/.test(amount) && amountCentavos<paymentCentavos(order.total))) &&
    (method==='Cash'||Boolean(reference.trim()))
  const label=returning?'Record advance returned':'Record advance payment'
  const version=order.advance_payment_version ?? 0
  async function save(event) {
    event.preventDefault()
    if (busy || locked.current || !valid) return
    locked.current=true
    setBusy(true);setError('');setConfirmed(false)
    try {
      const result=await request(returning?'staff-return-advance':'staff-advance',{
        orderId:order.id,amountCentavos,expectedAdvanceVersion:version,
        paymentMethod:method,referenceNumber:method==='Cash'?'':reference.trim(),
      })
      const {order:verified}=await request('staff-get',{orderId:order.id})
      if (verified?.id!==order.id || verified.advance_payment_version!==result.advanceVersion ||
          advanceCentavos(verified)!==(returning?0:amountCentavos)) {
        throw new Error('The update was submitted. Reopen the order to verify it before trying again.')
      }
      setOpen(false);onSaved(verified)
    } catch (reason) {setError(reason.message||'Could not verify the advance. Reopen the order before retrying.')}
    finally {locked.current=false;setBusy(false)}
  }
  if(!open) return <button type="button" disabled={busy} onClick={()=>setOpen(true)}>{label}</button>
  return <form className="staff-payment" aria-label={label} onSubmit={save}>
    <h3>{label}</h3>
    {returning
      ? <p className="staff-hint">Record this only after returning the entire ₱{(amountCentavos/100).toFixed(2)} advance. This does not send money.</p>
      : <label>Advance amount (₱)<input inputMode="decimal" value={amount} onChange={e=>{setAmount(e.target.value);setConfirmed(false)}} required /></label>}
    <label>Payment method<select value={method} onChange={e=>{setMethod(e.target.value);setReference('');setConfirmed(false)}}>
      {ONLINE_PAYMENT_METHODS.map(item=><option key={item}>{item}</option>)}
    </select></label>
    {method!=='Cash'&&<label>Reference number<input value={reference} maxLength={120} required onChange={e=>{setReference(e.target.value);setConfirmed(false)}} /></label>}
    <label className="staff-payment-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />
      {returning?'I verified the full advance was returned.':'I verified this advance was received.'}
    </label>
    <div className="staff-actions">
      <button type="submit" disabled={busy||!valid}>{busy?'Saving…':label}</button>
      <button type="button" disabled={busy} onClick={()=>{setOpen(false);setError('');setConfirmed(false)}}>Cancel</button>
    </div>
    {error&&<p role="alert">{error}</p>}
  </form>
}
