import { useState } from 'react'
import { checkDeliveryFee } from './deliveryFeeChecker.mjs'

const pesos = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 0 })

export default function DeliveryFeeChecker() {
  const [open, setOpen] = useState(false)
  const [distance, setDistance] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  return <section aria-label="Delivery fee checker" style={{ marginBottom: 12 }}>
    <button className="btn btn-o" type="button" aria-controls="staff-fee-checker" aria-expanded={open} onClick={() => setOpen(!open)}>
      Check Delivery Fee
    </button>
    {open && <form id="staff-fee-checker" className="card" style={{ marginTop: 8, padding: 12 }} onSubmit={event => {
      event.preventDefault()
      const quote = checkDeliveryFee(distance)
      setResult(quote)
      setError(quote ? '' : 'Enter a road distance from 0 to 100 km, with up to 3 decimal places.')
    }}>
      <label htmlFor="staff-fee-km">Verified driving distance from Malued (Centrum Gas), in km</label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
        <input id="staff-fee-km" className="inp" inputMode="decimal" placeholder="e.g. 5.2" value={distance}
          aria-describedby="staff-fee-note" aria-invalid={Boolean(error)}
          onChange={event => { setDistance(event.target.value); setResult(null); setError('') }} />
        <button className="btn btn-p" type="submit">Calculate Fee</button>
      </div>
      <p id="staff-fee-note" style={{ margin: '8px 0 0' }}>₱80 for the first 3 km, then ₱10 for each additional km or fraction. Uses the distance you enter; no order is created or updated.</p>
      {error && <p role="alert">{error}</p>}
      {result && <p role="status"><strong>Delivery fee: {pesos.format(result.fee)}</strong> for {result.km} road km.</p>}
    </form>}
  </section>
}
