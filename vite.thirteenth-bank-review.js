// Keep this isolated from App.jsx's regular payroll and payment flows.
export function thirteenthBankReviewPanel() {
  return {
    name:'romas-thirteenth-bank-review',
    enforce:'pre',
    transform(code,id) {
      if (!id.split('?')[0].endsWith('/src/App.jsx')) return null
      const heading=' <h2 style={h2s}> 13th Month Pay</h2>'
      if (code.split(heading).length!==2) throw new Error('Could not locate the 13th Month Pay panel.')
      return {
        code:"import ThirteenthBankReview from './ThirteenthBankReview.jsx'\n"+code.replace(heading,heading+'\n {isOwnerRole && <ThirteenthBankReview client={supabase} loadXLSX={ensureXLSXLibrary} />}'),
        map:null,
      }
    },
  }
}
