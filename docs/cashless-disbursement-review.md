# Employee disbursement development review

**Release status — partial implementation.** Production approval is pending. This branch implements bank-funded cash advances, cashless SIL recording controls, a shared workbook writer and two database access repairs. Other payment categories still use their existing workflows.

## Audit baseline

The review started from main at `8057250bbc87d59cb237f665d620c322ff16dce3`. The original `src/App.jsx` contained 52,251 lines and 3,212,068 bytes. Its SHA-256 was `10fc932bc9d808b9510dcffbf9747a369753e3a6e9c7aaa0d1fdd3f9d8844e5f`. The React/Vite client accesses Supabase tables, role-masked views and payroll RPCs. The build also applies source transforms. The production project reference matched the repository configuration. Live inspection used catalog metadata only.

| Area | Verified baseline and implications |
| --- | --- |
| Cash advances | `updateCashAdvanceStatus` inserted an unpaid ledger with full principal before updating the request. Payroll selected outstanding ledgers. A failed request update required a separate compensating delete. |
| Bank master | Employee bank fields live on `employees`. The master read active employees through `employee_access`. Direct client edits updated the employee record. The role-masked view has a broader full-access group than owner and payroll. Underlying column privileges and other consumers require a separate least-privilege review. |
| Regular payroll | Payroll computation, employee review, release and export already exist. `verifyPayrollExportAgainstSaved` checks saved payroll. Payroll expense recognition and cash-advance recovery already have independent protections. Historical release alone supplies insufficient bank-credit evidence. |
| RCBC | Two active exporters produce materially different sheets. Bank Disbursement writes `RCBC Generator Input` with `Account Number / Amount / Name`. Payroll and history write `Payroll` with `ACCOUNT NO. / AMOUNT / ACCOUNT NAME`. Their number formats and worksheet metadata also differ. The latter must remain available pending identification of the bank-tested workbook. |
| 13th month | The screen limited eligibility to active employees and summed `basic_pay` from a per-employee date-range query. There was no release-state filter or deduction for confirmed installments in this computation. The database column `thirteenth_month_basis` defaults to zero and is not generated. The payroll code can include paid leave in basic pay. A column name is insufficient evidence of a verified statutory basis. |
| Final pay | The calculator limits attendance history to 60 rows, uses the last saved period to infer unpaid days, and groups redundancy and retrenchment under one formula. The separation RPC saves final pay, applies authorized CA offsets and deactivates the employee in one transaction. It rejects an already inactive employee. Bank settlement requires a separate lifecycle and verified earnings, benefits and deductions. |
| SIL | The existing release RPC atomically records a release, an approved expense and associated benefit changes. Existing source/cycle protections must also apply when settling a bank batch. Posting a second expense at bank confirmation would overstate expenses. |
| Security | At inspection, `final_pay_records` and `payroll_periods` both had RLS disabled and the anonymous role held SELECT and UPDATE. This is a catalog finding. No employee rows or anonymous mutations were used to demonstrate it. The proposed repair is unapplied. |

## Implemented in the branch

- Owner approval captures amount, source, installments, bank fields and actor in a private obligation keyed to the request. An owner-approved request can exist with unresolved bank details. Historical requests are never enqueued by migration.
- The cash advance panel in Bank Disbursement exposes masked account details, approved principal, confirmed credits, unpaid obligations, collectible receivables, repayments and payment history. Each advance currently uses a single-beneficiary file.
- File generation validates employee identity, beneficiary fields, bank revision, remaining principal and duplicate accounts. An open attempt prevents competing attempts. An unsubmitted file may be downloaded again using its original attempt reference. A submitted attempt must be reconciled before another export.
- Submission receipts, failed bank outcomes and confirmed credits are stored independently. Manual verification requires a reference and evidence locator. The verifier records the final outcome of the attempt, including any uncredited remainder. The same bank credit reference cannot activate another receivable.
- Verified partial credits activate only the credited principal. Later verified credits extend the same ledger under a reviewed remaining installment plan. The existing payroll deduction cap applies. Verified inbound bank repayments reduce the receivable atomically and have unique references.
- Owner bank changes have a private before/after audit. The master includes separated employees. A change after file generation prevents repeat download with a different beneficiary. Actual external submissions can still be recorded against the original frozen file.
- The migration enables row-level controls on final-pay records and payroll periods. The authenticated role can read final-pay records only under the payroll/owner policy. Final-pay writes use the existing guarded separation RPC. Payroll-period writes require payroll or owner membership. New SIL payment records require online transfer. Historical cash releases retain their original values.
- The named Bank Disbursement generator and the new cash-advance path use one writer and the same pinned SheetJS runtime. The unrelated payroll-screen exporter retains its original workbook structure. The 13th-month preview no longer replaces the regular payroll screen's results.

## Verification and outstanding work

The repository tests exercise the migration against an isolated PostgreSQL-compatible engine and compare every uncompressed XLSX package member with a synthetic workbook generated from the original Bank Disbursement code. The workbook fixture covers a leading-zero 10-digit account, a 16-digit account, a holder-name fallback and numeric currency cells. Comparison normalizes the creation timestamp. An independent PostgreSQL run used two real connections to race approval, export and credit confirmation. A Chromium test mounted the payment component with the actual migration-backed RPC functions and checked download, submission, credit, reload, history, paid export prevention and mobile width. It used a local RPC adapter and synthetic records. Full application sign-in, hosted PostgREST and the bank client remain outside that test.

[Isolated interface screenshot](cashless-advance-isolated-preview.png)

The full release still requires source-linked obligations for payroll, 13th month, final pay, separate SIL, adjustments and reimbursements. Shared or partially settled benefit components need cross-module reservations. Employee review/disputes, multi-employee batches, accounting integration across all categories, benefit statements, deadline monitoring, alternative cashless exception resolution, controlled reversals, bank-result import where supported and staging sign-off remain open. No RCBC acceptance result has been obtained. Current official DOLE guidance must be checked before changing statutory rules. In this session the DOLE and BWC endpoints returned HTTP 403.

## History, recovery and cost

1. Before production, take a restorable schema-and-data backup covering employee banking, payroll, expenses, settlement, CA allocations and notification records. Rehearse restore and role checks on an isolated copy. Record existing grants, column privileges, policies, triggers and functions.
2. Reconcile historical obligations by employee ID, source and period against verified bank evidence. Keep each unknown result outside the payable queue. Preserve existing principal, installments and payroll deductions. Any adjustment requires an approved separate entry.
3. Apply the proposed migration first in payroll staging. Run owner, payroll, employee, unauthorized and anonymous role checks against hosted PostgREST. Confirm direct legacy ledger creation fails. Check the old payroll and employee-portal reads and verify both workbook routes with the authorized bank operator.
4. If the database migration fails before commit, PostgreSQL rolls the transaction back. If staging validation fails after commit, retire the staging build and restore the staged baseline. Before any production enablement, rehearse an application rollback with financial write access paused.
5. Once real payment attempts exist, preserve their evidence and replay barriers. Disable new exports and writes, reconcile every generated or submitted file with the bank, and restore service with a forward repair. A full database restore after a bank submission can lose evidence of a transfer. A database restore or ledger adjustment cannot reverse bank credit. Preserve restrictive grants through recovery.
6. The design uses the existing Supabase and Vercel infrastructure. New storage scales with approvals, attempts, verified repayments and audit events. Page reads are limited to 50 obligations, with on-demand aggregate totals and history. No scheduled polling, paid banking service or subscription was added. Production workload benchmarks are pending.

## Changed files

The application changes are in `src/App.jsx`, `src/CashlessPayments.jsx` and `src/rcbcGenerator.js`. The package manifest and lockfile pin the existing worksheet library. Database changes are in `supabase/migrations/20261214132219_employee_disbursement_controls.sql`. Automated coverage is in `tests/cashless-advance.test.js` and `tests/rcbc-generator.test.js`, with the synthetic workbook in `tests/fixtures/rcbc-bank-disbursement-baseline.xlsx`.

## Follow-up: protect preview and workbook inputs

- Final-pay calculations now read the saved leave balance instead of performing a leave sync from the preview. Missing or truncated source records stop the calculation; the preview cannot be used for a different employee, separation date or reason.
- The 13th-month estimate aborts the entire result on a missing or incomplete payroll read. A result is displayed only for its original date range. This does not confirm statutory eligibility, basic-pay classification, or what was already paid.
- The shared RCBC Generator workbook rejects invalid or duplicate accounts and invalid or fractional-cent payment amounts before writing. Calculations and the export audit total use integer centavos. The valid XLSX fixture still matches the original generator workbook package-member for package-member.
- This checkpoint does **not** add bank-ready 13th-month or final-pay exports. Before enabling either, reconcile prior payments and any overlap between the two, approved payroll cutoffs, employee eligibility, and the accepted bank template. Test the new obligation, approval and bank-confirmation path in an isolated environment before a production decision. A generated file, saved payroll record, or math check is not evidence of bank credit.
