import {useEffect,useRef,useState} from 'react'
import {deliveryDestinationMapUrl,requestDeliveryFee} from './deliveryFeeChecker.mjs'

const pesos = new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP',maximumFractionDigits:0})
const searchDelay = 650

function requestError(error,fallback) {
  return error?.name === 'TimeoutError' || error instanceof TypeError
    ? 'Could not reach the delivery fee checker. Try again.' : error?.message || fallback
}

export default function DeliveryFeeChecker({client,serviceUrl,publishableKey,request = requestDeliveryFee}) {
  const [open,setOpen] = useState(false)
  const [query,setQuery] = useState('')
  const [search,setSearch] = useState(null)
  const [destination,setDestination] = useState(null)
  const [quote,setQuote] = useState(null)
  const [message,setMessage] = useState('')
  const [calculating,setCalculating] = useState(false)
  const revision = useRef(0)
  const pending = useRef(false)
  const lookupCache = useRef(new Map())
  const firstMatch = useRef(null)
  const term = query.trim().replace(/\s+/g,' ')

  useEffect(() => {
    if (!open || destination || term.length < 3) return
    const controller = new AbortController()
    const cacheKey = term.toLowerCase()
    const requestedVersion = revision.current
    const isCurrent = () => !controller.signal.aborted && revision.current === requestedVersion
    const timer = setTimeout(async () => {
      if (!isCurrent()) return
      const cached = lookupCache.current.get(cacheKey)
      if (cached && Date.now() - cached.at < 300000) {
        setSearch({term,matches:cached.matches})
        return
      }
      setSearch({term,loading:true})
      try {
        const response = await request(client,serviceUrl,publishableKey,'search',{query:term},{signal:controller.signal})
        if (!isCurrent()) return
        const matches = Array.isArray(response.suggestions) ? response.suggestions : []
        if (lookupCache.current.size >= 20) lookupCache.current.delete(lookupCache.current.keys().next().value)
        lookupCache.current.set(cacheKey,{at:Date.now(),matches})
        setSearch({term,matches})
      } catch (error) {
        if (!isCurrent()) return
        setSearch({term,error:requestError(error,'Could not look up the address. Try again.')})
      }
    },searchDelay)
    return () => { clearTimeout(timer); controller.abort() }
  },[open,destination,term,client,serviceUrl,publishableKey,request])

  function resetResult() {
    revision.current++
    setSearch(null)
    setDestination(null)
    setMessage('')
    setQuote(null)
  }

  async function calculate() {
    if (pending.current || !destination) return
    const requestedVersion = revision.current
    setMessage('')
    setQuote(null)
    setCalculating(true)
    pending.current = true
    try {
      const {latitude,longitude} = destination
      const response = await request(client,serviceUrl,publishableKey,'calculate',{latitude,longitude})
      if (revision.current !== requestedVersion) return
      if (!Number.isFinite(response.roadKm) || !Number.isFinite(response.deliveryFee))
        throw new Error('No valid delivery fee was returned.')
      setQuote({km:response.roadKm,fee:response.deliveryFee})
    } catch (error) {
      if (revision.current === requestedVersion)
        setMessage(requestError(error,'Could not check the delivery fee. Try again.'))
    } finally {
      pending.current = false
      setCalculating(false)
    }
  }

  const activeSearch = !destination && search?.term === term ? search : null
  const matches = activeSearch?.matches || []
  const mapUrl = deliveryDestinationMapUrl(destination)
  return <section className="staff-panel staff-fee-checker" aria-labelledby="staff-fee-heading">
    <div className="staff-fee-heading">
      <div><h2 id="staff-fee-heading">Delivery Fee Checker</h2>
        <p>From Malued (Centrum Gas) to the delivery address</p></div>
      <button type="button" aria-expanded={open} aria-controls="staff-fee-checker" onClick={() => {
        if (open) { resetResult(); setQuery(''); lookupCache.current.clear() }
        setOpen(!open)
      }}>{open ? 'Close checker' : 'Check Delivery Fee'}</button>
    </div>
    <div id="staff-fee-checker" hidden={!open}>
      <div className="staff-fee-address-field">
        <label htmlFor="staff-fee-address">Delivery address</label>
        <input id="staff-fee-address" type="search" maxLength={100} autoComplete="off" value={query}
          aria-describedby="staff-fee-address-hint" aria-controls={matches.length ? 'staff-fee-address-matches' : undefined}
          placeholder="Barangay, city, or nearby landmark"
          onKeyDown={event => {
            if (event.key === 'ArrowDown' && firstMatch.current) {
              event.preventDefault()
              firstMatch.current.focus()
            }
          }}
          onChange={event => {
            const value = event.target.value
            if (value.trim().replace(/\s+/g,' ') !== term || destination) resetResult()
            setQuery(value)
          }} />
        <p id="staff-fee-address-hint">Type at least 3 characters to see suggestions.</p>
      </div>
      {activeSearch?.loading && <p role="status" className="staff-fee-note">Searching addresses…</p>}
      {activeSearch?.error && <p role="alert" className="staff-error">{activeSearch.error}</p>}
      {activeSearch?.matches?.length === 0 && <p role="status" className="staff-fee-note">No matches. Try the barangay, city, or a nearby landmark.</p>}
      {matches.length > 0 && <div id="staff-fee-address-matches" className="staff-fee-matches" role="group" aria-label="Address suggestions">
        <p>Address suggestions <span className="staff-fee-match-count" role="status">({matches.length})</span></p>
        {matches.map((match,index) => <button type="button" ref={index === 0 ? firstMatch : null}
          key={index + '|' + match.label + '|' + match.latitude + '|' + match.longitude} onClick={() => {
            setDestination(match); setSearch(null); setQuote(null); setMessage(''); revision.current++
          }}>{match.label}</button>)}
      </div>}
      {destination && <div className="staff-fee-selection">
        <p><strong>Selected:</strong> {destination.label}</p>
        <button type="button" disabled={calculating} onClick={() => void calculate()}>
          {calculating ? 'Calculating…' : 'Calculate Fee'}
        </button>
        {mapUrl && <a className="staff-fee-map-link" href={mapUrl} target="_blank" rel="noopener noreferrer">View on Map</a>}
      </div>}
      {message && <p role="alert" className="staff-error">{message}</p>}
      {quote && <p role="status" className="staff-fee-quote"><strong>{pesos.format(quote.fee)}</strong> delivery fee · {quote.km} km by road</p>}
      <p className="staff-fee-note">₱80 for the first 3 km, then ₱10 for each additional km or fraction. No order is created or changed.</p>
    </div>
  </section>
}
