// Keep this isolated from App.jsx's regular payroll and payment flows.
export function thirteenthBankReviewPanel() {
  return {
    name:'romas-thirteenth-bank-review',
    enforce:'pre',
    transform(code,id) {
      if (!id.split('?')[0].endsWith('/src/App.jsx')) return null
      const heading=' <h2 style={h2s}> 13th Month Pay</h2>'
      if (code.split(heading).length!==2) throw new Error('Could not locate the 13th Month Pay panel.')
      const compute=' }}> COMPUTE 13TH MONTH</button>'
      if (code.split(compute).length!==2) throw new Error('Could not locate the 13th Month Compute button.')
      const myPayslips=" {myPayslips.length===0&&<p style=" + "{{ color:'#888', fontSize:'13px' }}>No payslips found.</p>}"
      if (code.split(myPayslips).length!==2) throw new Error('Could not locate employee My Payslips.')
      return {
        code:"import ThirteenthBankReview from './ThirteenthBankReview.jsx'\nimport EmployeeThirteenthStatement from './EmployeeThirteenthStatement.jsx'\nimport ThirteenthStatementDelivery, {MyThirteenthStatements} from './ThirteenthStatementDelivery.jsx'\n"+code.replace(heading,heading+'\n {isOwnerRole && <ThirteenthBankReview client={supabase} loadXLSX={ensureXLSXLibrary} />}').replace(compute,compute+'\n {isOwnerRole && <EmployeeThirteenthStatement client={supabase} from={payrollStart} to={payrollEnd} />}\n {isOwnerRole && <ThirteenthStatementDelivery client={supabase} from={payrollStart} to={payrollEnd} />}').replace(myPayslips,' <MyThirteenthStatements key={employee.id} client={supabase} sessionToken={employeeCashAdvanceSessionToken} />\n'+myPayslips),
        map:null,
      }
    },
  }
}
