import { useState } from 'react'
import { purchaseOrderDetails, purchaseOrderWord } from './purchaseOrderWord.js'

export default function PurchaseOrderDraftActions({ po, formatMoney, download, buttonStyle, onError }) {
  const [open, setOpen] = useState(false)
  const details = purchaseOrderDetails(po, formatMoney)
  const cell = { padding: '6px 8px', borderBottom: '1px solid #d6e4dc', textAlign: 'left' }
  function downloadWord() {
    try {
      download(details.number + '.docx', purchaseOrderWord(details))
    } catch {
      onError('Could not download this purchase order. Please try again.', 'red')
    }
  }
  return <>
    <button type="button" style={buttonStyle} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'HIDE PO' : 'VIEW PO'}</button>
    <button type="button" style={buttonStyle} onClick={downloadWord}>DOWNLOAD WORD</button>
    {open && <section aria-label={'Purchase order ' + details.number} style={{ order: 1, flex: '0 0 100%', minWidth: 0, background: 'white', padding: 12, boxSizing: 'border-box', borderRadius: 8, color: '#25392e' }}>
      <strong>Purchase Order · {details.number}</strong>
      <p>{details.metadata.map(([label, value]) => label + ': ' + value).join(' · ')}</p>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead><tr>{details.headings.map(label => <th scope="col" key={label} style={cell}>{label}</th>)}</tr></thead>
          <tbody>{details.rows.map((row, i) => <tr key={i}>{row.map((value, j) => <td key={j} style={cell}>{value}</td>)}</tr>)}</tbody>
          <tfoot><tr><th scope="row" colSpan={5} style={cell}>Total amount</th><td style={cell}>{details.total}</td></tr></tfoot>
        </table>
      </div>
      {details.notes && <p style={{ whiteSpace: 'pre-wrap' }}>Notes: {details.notes}</p>}
    </section>}
  </>
}
