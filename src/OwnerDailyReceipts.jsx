import { useCallback, useEffect, useRef, useState } from 'react'
import { buildOwnerDailyReceipts, ownerReceiptBreakdown, supportsReceiptBasis } from './ownerDailyReceipts'
import OwnerCashExpenses from './OwnerCashExpenses'
import SourceBreakdown from './SourceBreakdown.jsx'
import CashHandover from './CashHandover.jsx'

const peso = amount => '₱' + Number(amount || 0).toLocaleString('en-PH', { minimumFractionDigits:2, maximumFractionDigits:2 })
const card = { background:'#fff', border:'1px solid #e7e7e7', borderRadius:12, padding:'12px 14px' }
const th = { textAlign:'left', padding:'9px 10px', color:'#fff', fontSize:11, whiteSpace:'nowrap' }
const td = { textAlign:'left', padding:'9px 10px', borderBottom:'1px solid #eee', fontSize:12, verticalAlign:'top' }
const amountTh = { ...th, textAlign:'right' }
const amountTd = { ...td, textAlign:'right', fontWeight:700, whiteSpace:'nowrap' }
const timestamp = value => value ? new Date(value).toLocaleString('en-PH', { timeZone:'Asia/Manila', dateStyle:'medium', timeStyle:'short' }) : '—'

export default function OwnerDailyReceipts({ supabase, today, adminRole, onOpenExpenses, onOpenInvoice }) {
  const [selectedSource, setSelectedSource] = useState(null)
  const [date, setDate] = useState(today)
  const [raw, setRaw] = useState(null)
  const [loadedDate, setLoadedDate] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [handoverError, setHandoverError] = useState('')
  const requestRef = useRef(0)
  const expenseDetailsRef = useRef(null)
  const owner = String(adminRole || '').toLowerCase() === 'owner'
  const reviewExpenses = () => {
    if (!expenseDetailsRef.current) return
    expenseDetailsRef.current.open = true
    expenseDetailsRef.current.scrollIntoView({ behavior:'smooth', block:'center' })
  }

  const load = useCallback(async (selectedDate) => {
    if (!owner || !selectedDate) return
    const requestId = ++requestRef.current
    setLoading(true); setError('')
    try {
      const [receiptResult, expenseResult, handoverResult, buybackResult] = await Promise.all([
        supabase.rpc('owner_daily_receipts', { p_day:selectedDate }),
        supabase.rpc('owner_cash_expenses_for_day', { p_day:selectedDate }),
        supabase.from('cash_handover_events').select('*').eq('business_date', selectedDate).order('revision', { ascending:false }),
        supabase.rpc('equipment_buyback_cash_movements', { p_day:selectedDate })
      ])
      if (requestId !== requestRef.current) return
      const requestError = receiptResult.error || expenseResult.error || buybackResult.error || (!supportsReceiptBasis(receiptResult.data?.receipt_basis) ? { message:'The receipts report version is not supported by this app. Refresh the app or contact the administrator.' } : null)
      if (requestError) { setRaw(null); setError('Daily receipts could not be loaded: ' + requestError.message) }
      else {
        setHandoverError(handoverResult.error ? 'Cash handover history could not be loaded. Saving is unavailable: ' + handoverResult.error.message : '')
        setRaw({ ...(receiptResult.data || {}), cash_expenses:expenseResult.data || [], cash_handovers:handoverResult.error ? [] : handoverResult.data || [], buyback_cash_movements:buybackResult.data || {} }); setLoadedDate(selectedDate)
      }
    } catch (requestError) {
      if (requestId === requestRef.current) { setRaw(null); setError('Daily receipts could not be loaded: ' + (requestError?.message || requestError)) }
    } finally {
      if (requestId === requestRef.current) setLoading(false)
    }
  }, [owner, supabase])
  useEffect(() => { if (owner) queueMicrotask(() => void load(date)) }, [date, owner, load])
  if (!owner) return null
  const report = raw && loadedDate === date ? buildOwnerDailyReceipts(raw, date, raw.cash_expenses || []) : null
  const totals = report?.totals || {}
  const cards = [
    ['Cash payments recorded', 'cash', totals.cash, '#176b3a'],
    ['GCash payments recorded', 'gcash', totals.gcash, '#1459a5'],
    ['Other online payments recorded', 'otherOnline', totals.otherOnline, '#5d4aaf'],
    ['Total payments recorded', 'totalReceived', totals.totalReceived, '#1a1a2e'],
    ['From resellers', 'resellerReceived', totals.resellerReceived, '#aa5618'],
    ['Equipment offsets (noncash)', 'noncash', totals.noncash, '#6b4a89'],
    ['Equipment buyback cash paid', 'buybackCashPaid', report?.buybackCashPaid, '#a45b00'],
    ['Equipment resale/recovery cash', 'buybackResaleCash', report?.buybackResaleCash, '#176b3a'],
    ['Actual company cash counted', 'actualCashCount', report?.actualCashCount, '#1a1a2e'],
    ['Sales entered today', 'salesEntered', totals.salesEntered, '#ca1b1b'],
    ['Delivered, still unpaid', 'deliveredUnpaid', report?.deliveredUnpaid, '#a45b00']
  ]

  return <section style={{ background:'#f8f9fb', border:'2px solid #f5c518', borderRadius:16, padding:16, marginBottom:18 }}>
    <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:10, flexWrap:'wrap', marginBottom:12 }}>
      <div>
        <h3 style={{ margin:'0 0 4px', color:'#1a1a2e', fontSize:18 }}>Owner daily receipts</h3>
        <p style={{ margin:0, color:'#666', fontSize:12 }}>Payments and sales entries follow the date first recorded in Philippine time. {raw?.receipt_basis === 'entry_date_v2_myra_cash' ? 'POS cash uses the amount actually received by Myra; POS sales summaries are not cash receipts.' : 'POS totals use admin-recorded daily summaries, not cashier shift closings.'}</p>
      </div>
      <div style={{ display:'flex', gap:8, alignItems:'center' }}>
        <input aria-label="Daily receipts date" type="date" value={date} max={today} onChange={event=>setDate(event.target.value)} style={{ padding:8, minHeight:40, border:'1px solid #ccc', borderRadius:7 }} />
        <button type="button" onClick={()=>load(date)} disabled={loading} style={{ padding:'9px 14px', minHeight:40, border:0, borderRadius:7, background:'#1a1a2e', color:'#fff', fontWeight:700, cursor:'pointer' }}>{loading ? 'Loading…' : 'Refresh'}</button>
      </div>
    </div>
    {error && <p role="alert" style={{ background:'#fff2f2', color:'#a11', borderRadius:8, padding:10 }}>{error}</p>}
    {loading && !report && <p role="status">Loading daily receipts…</p>}
    {report && <>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(155px,1fr))', gap:9, marginBottom:12 }}>
        {cards.map(([label,key,value,color])=><button type="button" key={label} aria-expanded={selectedSource === key} disabled={loading || (key === 'actualCashCount' && Boolean(handoverError))} onClick={()=>setSelectedSource(selectedSource === key ? null : key)} style={{...card, textAlign:'left', cursor:'pointer', fontFamily:'inherit'}}>
          <div style={{ fontSize:11, color:'#666', marginBottom:5 }}>{label}</div>
          <strong style={{ color, fontSize:18 }}>{label === 'Actual company cash counted' && handoverError ? 'Unavailable' : value === null || value === undefined ? 'Not counted' : peso(value)}</strong>
          <div style={{fontSize:11, marginTop:5, color:'#555'}}>View source details →</div>
        </button>)}
      </div>
      {report.pendingPosReceipts.length > 0 && <p role="status" style={{ background:'#fff8e7', padding:10, borderRadius:8, fontSize:12 }}>
        {report.pendingPosReceipts.length} POS shift(s) for this date have no recorded cash receipt from Myra. Their cash is excluded from confirmed receipts until receipt is recorded.
      </p>}
      {selectedSource && <SourceBreakdown title={cards.find(row=>row[1] === selectedSource)?.[0] + ' · ' + date}
        rows={ownerReceiptBreakdown(report, selectedSource)} total={cards.find(row=>row[1] === selectedSource)?.[2]}
        explanation={selectedSource === 'noncash' ? 'Equipment buyback offsets settle debt without receiving cash or creating donut sales.' : selectedSource === 'salesEntered' ? 'Sales created on this Manila date, including backdated entries. Payment-only activity is excluded.' : selectedSource === 'deliveredUnpaid' ? 'Delivered invoices for this date: invoice amount minus payments, with balances below zero treated as zero.' : selectedSource === 'actualCashCount' ? 'Latest owner physical count for this date; legacy reconciliation is used only if no handover exists. No count is different from a counted zero.' : 'These are the exact source rows used above. Philippine entry dates determine inclusion; unconfirmed methods are excluded from total confirmed payments.'}
        onOpenInvoice={onOpenInvoice} onClose={()=>setSelectedSource(null)} />}
      <p style={{ background:'#eaf3ff', border:'1px solid #c9def6', borderRadius:8, padding:'10px 12px', margin:'0 0 12px', color:'#263b59', fontSize:12 }}>
        <strong>Why these totals can differ:</strong> Payments recorded today can settle sales from earlier dates. Sales entered today includes newly encoded invoices even if they are still unpaid, plus backdated sales encoded today. They are separate totals and are not expected to match.
      </p>
      <p style={{ fontSize:11, color:'#555', margin:'4px 0 12px' }}>
        Payment totals come from recorded tenders and collections; they do not prove cash was physically handed to the owner. Delivered but unpaid invoices are excluded. Actual company cash counted shows the latest reconciled owner physical count for this date, with legacy Cash Reconciliation counts used only when no handover exists. POS drawer counts are outlet-specific and include opening cash.
      </p>
      <div style={{ ...card, background:report.cashExpectedComplete ? '#edf8ef' : '#fff8e7', marginBottom:12 }}>
        <div style={{ display:'flex', justifyContent:'space-between', gap:12, flexWrap:'wrap', alignItems:'center' }}>
          <div>
            <strong style={{ color:'#1a1a2e', fontSize:14 }}>Cash expected from this day’s recorded activity</strong>
            <div style={{ color:'#555', fontSize:11, marginTop:4 }}>Cash payments and equipment resale cash − owner-confirmed cash expenses, equipment buyback cash paid and bank deposits. This is a daily movement, not the cash balance on hand.</div>
          </div>
          <strong style={{ color:report.cashExpectedComplete ? '#176b3a' : '#9a5b00', fontSize:20 }}>{report.cashExpectedComplete ? peso(report.netRecordedCash) : 'Pending expense review'}</strong>
        </div>
        <div style={{ display:'flex', gap:16, flexWrap:'wrap', fontSize:12, marginTop:10 }}>
          <span>Cash payments: <strong>{peso(totals.cash)}</strong></span>
          <span>Cash expenses paid: <strong>−{peso(report.cashExpensesPaid)}</strong></span>
          <span>Buyback acquisition and refurbishment cash paid: <strong>−{peso(report.buybackCashPaid)}</strong></span>
          <span>Equipment resale/recovery cash: <strong>+{peso(report.buybackResaleCash)}</strong></span>
          <span>Bank deposits: <strong>−{peso(report.bankDeposits)}</strong></span>
          <span>Current calculation: <strong>{peso(report.netRecordedCash)}</strong></span>
        </div>
        {!report.cashExpectedComplete && <p style={{ color:'#8a5300', fontSize:12, margin:'9px 0 0' }}>
          {report.expensesNeedingReview.length} approved daily expense{report.expensesNeedingReview.length === 1 ? '' : 's'} lack a confirmed payment method; {report.pendingBuybackCashExpenses.length} buyback cash expense{report.pendingBuybackCashExpenses.length === 1 ? '' : 's'} await owner review. Resolve these before treating the cash figure as final.
        </p>}
      </div>
      {handoverError ? <p role="alert" style={{ color:'#a11' }}>{handoverError}</p> : <CashHandover key={date} date={date} report={report} rows={raw.cash_handovers || []} supabase={supabase} onSaved={()=>load(date)} onReviewExpenses={reviewExpenses} disabled={loading || Boolean(error)} />}
      {(totals.unknown > 0 || totals.unpaid > 0 || totals.trackingOnly > 0) && <div style={{ ...card, background:'#fff8e7', marginBottom:12, fontSize:12 }}>
        <strong>Needs review:</strong> {peso(totals.unknown)} sales or payments with no confirmed payment method · {peso(totals.unpaid)} Daily Sales marked unpaid · {peso(totals.trackingOnly)} legacy online records without a duplicate-receipt choice. These are excluded from confirmed cash and online totals to avoid guessing or double-counting.
      </div>}
      {totals.duplicateTracked > 0 && <p style={{ fontSize:11, color:'#666' }}>{peso(totals.duplicateTracked)} online tracking entries are already included in a Daily Sales payment split and are not counted twice.</p>}
      <div style={{ display:'flex', flexWrap:'wrap', gap:12, marginBottom:12, fontSize:12 }}>
        <span>Bank deposits recorded: <strong>{peso(report.bankDeposits)}</strong></span>
        <span>Approved expenses dated this day: <strong>{peso(report.approvedExpenses)}</strong></span>
        {report.cashCountAt && <span>Cash count submitted: <strong>{timestamp(report.cashCountAt)}</strong></span>}
      </div>
      <OwnerCashExpenses detailsRef={expenseDetailsRef} rows={report.cashExpenseRows} date={date} today={today} supabase={supabase} onSaved={()=>load(date)} onOpenExpenses={onOpenExpenses} />
      <details open style={{ ...card, marginBottom:10 }}>
        <summary style={{ fontWeight:700, cursor:'pointer' }}>Payments and noncash settlements recorded on {date} ({report.receipts.length})</summary>
        <div style={{ overflowX:'auto', marginTop:10 }}>
          <table style={{ width:'100%', borderCollapse:'collapse', minWidth:690 }}>
            <thead style={{ background:'#1a1a2e' }}><tr><th scope="col" style={{ ...th, width:42, textAlign:'right' }}>No.</th>{['Source','Customer / outlet','Business date','Method','Amount','Recorded by','Entered'].map(label=><th key={label} style={label === 'Amount' ? amountTh : th}>{label}</th>)}</tr></thead>
            <tbody>{report.receipts.map((row,index)=><tr key={row.id}><td style={{ ...amountTd, color:'#475569', fontVariantNumeric:'tabular-nums' }}>{index + 1}</td><td style={td}>{row.source}</td><td style={td}>{row.description}</td><td style={td}>{row.businessDate || '—'}</td><td style={td}>{row.method}</td><td style={amountTd}>{peso(row.amount)}</td><td style={td}>{row.recordedBy || '—'}</td><td style={td}>{timestamp(row.enteredAt)}</td></tr>)}</tbody>
          </table>
          {report.receipts.length === 0 && <p style={{ fontSize:12, color:'#777', padding:8 }}>No receipts recorded for this date.</p>}
        </div>
      </details>
      <details style={card}>
        <summary style={{ fontWeight:700, cursor:'pointer' }}>Sales and payments entered on {date} ({report.entered.length})</summary>
        <p style={{ color:'#666', fontSize:11 }}>Includes backdated entries made on this date. This activity list is separate from the received-money totals.</p>
        <div style={{ overflowX:'auto' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', minWidth:620 }}>
            <thead style={{ background:'#1a1a2e' }}><tr>{['Entry','Customer / outlet','Business date','Amount','Entered'].map(label=><th key={label} style={label === 'Amount' ? amountTh : th}>{label}</th>)}</tr></thead>
            <tbody>{report.entered.map(row=><tr key={row.id}><td style={td}>{row.source}</td><td style={td}>{row.description}</td><td style={td}>{row.businessDate || '—'}</td><td style={amountTd}>{peso(row.amount)}</td><td style={td}>{timestamp(row.enteredAt)}</td></tr>)}</tbody>
          </table>
          {report.entered.length === 0 && <p style={{ fontSize:12, color:'#777', padding:8 }}>No sales or payment entries recorded on this date.</p>}
        </div>
      </details>
    </>}
  </section>
}
