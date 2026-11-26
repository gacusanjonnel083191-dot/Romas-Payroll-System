# Equipment Buyback production migration review

**Status: approved by the owner and applied to the existing Supabase project.** The migration is [`supabase/migrations/20261126104306_equipment_buyback_workflow.sql`](supabase/migrations/20261126104306_equipment_buyback_workflow.sql), matching the version registered by Supabase. No historical financial rows or credentials were changed.

## Requested decision

The owner reviewed and explicitly approved this migration before application. Production verification found all seven new tables RLS-enabled, no direct `anon` or `authenticated` grants on them, 24 public buyback RPCs, four protection triggers, and zero production buyback records immediately afterward.

## Schema changes

- Adds seven isolated tables for costing templates, buyback records, audit events, debt allocations, verified credits, actual expenses, and resales. Their RLS is enabled, and direct `anon`/`authenticated` table grants are revoked. Existing tables' RLS settings are unchanged.
- Extends two existing payment-method check constraints to allow the exact `Equipment Buyback Offset` method on cart and reseller-obligation payments. Existing values remain allowed.
- Adds verified-identity RPCs for preparation, owner approval, obligation/credit retrieval, atomic settlement, audited reversal, expenses, resale, and server-sourced PDF terms. Owner/Myra/Sheryl Auth UUIDs are checked against active `admin_users` accounts on each call.
- Adds guards that reject forged buyback payment methods, ordinary payments against invoices reserved by an approved offer, and invoice paid/status overwrites after a posted offset. Ordinary invoice-payment entry points move to one row-locking, idempotent RPC.
- Updates the existing private cash-handover calculation to classify buyback offsets as noncash and include confirmed equipment acquisition, expense, resale, and payout-recovery cash separately. Its POS logic matches the live Myra-confirmed cash-receipt version, not the older repository copy.

## Financial and operational impact

- The atomic settlement posts only owner-selected offsets. Invoice `paid_amount` and status change together, so fully settled invoices appear under Paid Invoices and partial invoices retain their balance. Cart-loan and other-obligation balances use their existing ledgers. No draft or PDF action posts money.
- An audited reversal posts a compensating invoice entry, an existing-style cart-loan reversal event, and a voided new buyback obligation payment; it restores applied credits. It requires evidence that any payout was fully recovered. It is blocked after any expense or resale activity, which requires a separate manual correction review.
- Refurbishment/transport costs remain equipment inventory costs in dedicated records, outside ordinary donut operating expenses. Owner receipts show cash effects separately; offset and resale amounts do not become donut sales.
- No background jobs, new services, paid projects, paid APIs, or subscriptions are introduced.
- Existing historical financial rows are not bulk-corrected. The known older invoice paid-versus-payment-ledger discrepancy remains ineligible for an offset until reconciled separately.

## Live compatibility checked read-only

- The production Supabase project is active. The three authorized Auth IDs were reverified against active admin accounts. The buyback migration is absent and no buyback tables exist yet.
- The existing invoice, reseller payment, cart-loan, reseller-obligation, mother-account, dispute, expense, and cash-handover structures were inspected. The existing method-constraint names and allowed values match the migration's targeted changes. Cart-loan reversal columns and obligation payment status values were confirmed.
- Production uses `entry_date_v2_myra_cash` for owner receipts. The migration's cash-handover change retains that version's confirmed POS cash behavior.
- Immediately before application, the three active Auth IDs, both target constraints and the existing cash-handover function signature were rechecked. The migration was applied only after that check.

## Local verification and remaining gates

- PGlite synthetic transaction tests cover identity denial, mother-account balances, invoice-ledger mismatch, disputes, owner template/market/replacement approval, JavaScript/SQL valuation parity, full and partial offsets, stale balances, rollback, competing queued settlement requests, duplicate requests, expenses, 20% gross-margin resale, and audited reversal. PGlite does not substitute for two independent PostgreSQL sessions under true lock contention.
- Local jsPDF tests produce A4 inspection/agreement documents; DOM tests show one staff calculator, owner-only controls, and denial for an unlisted identity. The free DOM test dependencies are pinned in the package lockfile. All 69 targeted buyback, invoice-payment, and receipts tests pass; targeted lint and the application build pass.
- The repository-wide run now passes **all 421 tests**. Stale test fixtures and paths were aligned with the current app and existing migration filenames; no ordering, payroll, invoice, or reseller business behavior was changed to make those tests pass.
- The existing production app was opened read-only in Chrome. A production end-to-end buyback transaction cannot run before deployment. The local DOM and PGlite tests are synthetic. Deployment verification is still required.

## Remaining deployment sequence

1. Push the tested commit to `main` after the migration verification above.
2. Verify the Vercel production deployment and the owner-facing feature without changing historical financial records.
