import {useRef,useState} from 'react'
import {requestDeliveryFee} from './deliveryFeeChecker.mjs'

const pesos = new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP',maximumFractionDigits:0})

export default function DeliveryFeeChecker({client,serviceUrl,publishableKey,request = requestDeliveryFee}) {
  const [open,setOpen] = useState(false)
  const [query,setQuery] = useState('')
  const [matches,setMatches] = useState([])
  const [destination,setDestination] = useState(null)
  const [quote,setQuote] = useState(null)
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState('')
  const revision = useRef(0)
  const pending = useRef(false)

  function resetResult() {
    revision.current++
    setMatches([])
    setDestination(null)
    setMessage('')
    setQuote(null)
  }

  async function run(action) {
    if (pending.current || (action === 'calculate' && !destination)) return
    if (action === 'search' && query.trim().length < 3) return
    if (action === 'search') resetResult()
    const requestedVersion = revision.current
    setMessage('')
    setQuote(null)
    setBusy(action)
    pending.current = true
    try {
      const payload = action === 'search' ? {query:query.trim()} : {latitude:destination.latitude,longitude:destination.longitude}
      const response = await request(client,serviceUrl,publishableKey,action,payload)
      if (revision.current !== requestedVersion) return
      if (action === 'search') {
        const suggestions = response.suggestions || []
        setMatches(suggestions)
        if (!suggestions.length) setMessage('No matching addresses. Try adding the barangay, city, or a nearby landmark.')
      } else {
        if (!Number.isFinite(response.roadKm) || !Number.isFinite(response.deliveryFee))
          throw new Error('No valid delivery fee was returned.')
        setQuote({km:response.roadKm,fee:response.deliveryFee})
      }
    } catch (error) {
      if (revision.current !== requestedVersion) return
      const networkError = error?.name === 'TimeoutError' || error instanceof TypeError
      setMessage(networkError ? 'Could not reach the delivery fee checker. Try again.' : error?.message || 'Could not check the delivery fee. Try again.')
    } finally {
      pending.current = false
      setBusy('')
    }
  }

  return <section className="staff-panel staff-fee-checker" aria-labelledby="staff-fee-heading">
    <div className="staff-fee-heading">
      <div><h2 id="staff-fee-heading">Delivery Fee Checker</h2>
        <p>From Malued (Centrum Gas) to the delivery address</p></div>
      <button type="button" aria-expanded={open} aria-controls="staff-fee-checker" onClick={() => {
        if (open) { resetResult(); setQuery('') }
        setOpen(!open)
      }}>{open ? 'Close checker' : 'Check Delivery Fee'}</button>
    </div>
    <div id="staff-fee-checker" hidden={!open}>
      <form onSubmit={event => { event.preventDefault(); void run('search') }}>
        <label htmlFor="staff-fee-address">Delivery address</label>
        <div className="staff-fee-search">
          <input id="staff-fee-address" type="search" maxLength={100} autoComplete="off" value={query}
            placeholder="Barangay, city, or nearby landmark"
            onChange={event => { setQuery(event.target.value); resetResult() }} />
          <button type="submit" disabled={Boolean(busy) || query.trim().length < 3}>{busy === 'search' ? 'Searching…' : 'Search Address'}</button>
        </div>
      </form>
      {matches.length > 0 && <div className="staff-fee-matches" role="group" aria-label="Choose a matching address">
        <p>Choose the correct address:</p>
        {matches.map(match => <button type="button" key={match.label + '|' + match.latitude + '|' + match.longitude} onClick={() => {
          setDestination(match); setMatches([]); setQuote(null); setMessage(''); revision.current++
        }}>{match.label}</button>)}
      </div>}
      {destination && <div className="staff-fee-selection">
        <p><strong>Selected:</strong> {destination.label}</p>
        <button type="button" disabled={Boolean(busy)} onClick={() => void run('calculate')}>
          {busy === 'calculate' ? 'Calculating…' : 'Calculate Fee'}
        </button>
      </div>}
      {message && <p role="alert" className="staff-error">{message}</p>}
      {quote && <p role="status" className="staff-fee-quote"><strong>{pesos.format(quote.fee)}</strong> delivery fee · {quote.km} km by road</p>}
      <p className="staff-fee-note">₱80 for the first 3 km, then ₱10 for each additional km or fraction. No order is created or changed.</p>
    </div>
  </section>
}
