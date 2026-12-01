# Supervisor AI pilot: production migration review

Status: owner approved and applied to production on 2026-12-01 as migration supervisor_ai_pilot (20261201041420). Deployment verification remains separate.

## Pilot scope

- Access is tied to Arlyn Verano's active supervisor account and Jonnel Gacusan's active owner account, checked in the database on every request.
- Read-only: current stock lookup and low-stock supplier summaries.
- Draft then owner approval: one employee's schedule on one date, today's open time-in correction, and an editable supplier P.O.
- Document Center: tailored input prompts for the 28 cataloged production, food-safety, and inventory template entries. Approval saves a **draft document record only**. It does not certify inspection, release or hold goods, dispose of product, or move inventory.
- Existing P.O., stock-in, stock-adjustment, attendance, production-report, and release workflows remain separate. The AI pilot does not bypass them.

## Database changes

The migration adds supervisor_ai_requests for exact request, source snapshot, decision, and applied payload; supervisor_ai_model_usage for a five-model-interpretations-per-account-per-Manila-day limit; and narrow database functions for context, read-only stock, submission, review, access checks, and quota claims.

It adds a restrictive read policy and a write guard for Document Center records whose document number begins AI-DOC-. Existing records have no such prefix and keep their current access and behavior. It does not update historical rows.

## Approval behavior

- Arlyn can save only a pending request. Her account cannot approve it.
- The owner sees and may edit the exact time, shift, P.O. lines and prices, or document text before approval.
- The database applies the approved action in one transaction and rejects replay, changed stock, changed schedules or attendance, started shifts, existing payroll, and overlapping open purchase orders.
- An approved P.O. is saved with status draft and is never sent automatically.
- A generated Document Center record stays draft; only the owner can later change or issue that AI-created record.

## Cost limits

Common examples are interpreted locally with no model call. A model is used only for language the local classifier cannot resolve, with a 500-character input limit, 220-token output limit, and five model interpretations per account per day. There is no polling or scheduled request. The existing AI provider is reused; no new paid project or subscription is created.

## Verification and rollout

Local PostgreSQL simulation covers authorization, review replay, stale data, started shifts, payroll guard, document visibility and write guard, price validation, duplicate P.O. prevention, and the model quota. The repository build and targeted lint checks pass. Production schema fields and triggers were checked read-only.

After migration: verify its grants and policies in production, deploy the code, then run an Arlyn-to-owner walkthrough with nonfinancial test requests. Use a read-only stock lookup first. Do not create a real P.O. or alter an employee punch merely to test the deployment.
