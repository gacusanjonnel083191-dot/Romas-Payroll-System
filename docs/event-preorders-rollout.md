# Event package ordering — production activation

All 25 approved packages are exposed through the existing /order page under Event Pre-Orders. Each package shows its fixed quantities, total pieces and estimated price; customized design adds 8% to the package base only. Add-ons and delivery remain separate, and the owner confirms availability and the final quote.

Required database objects: event_preorders and event_preorder_messages from 20261206080000_event_preorders.sql. They are isolated from regular orders, production, inventory, invoices and payment ledgers. Public and authenticated database roles have no direct access; customer request access requires the private token, and staff actions require an authenticated owner.

Frontend activation: VITE_EVENT_PREORDERS_ENABLED=true and the existing online-ordering configuration. Backend activation defaults on for this approved release when Turnstile is configured; EVENT_PREORDERS_ENABLED=false pauses event intake and owner actions. Existing regular-order switches remain unchanged.

Rollback: set VITE_EVENT_PREORDERS_ENABLED=false and redeploy the previous production revision, or restore the previous public-ordering function bundle. Retain event records and both tables. Before disabling tracking, follow up on open requests. Do not roll back by deleting business data.

Validation: approved catalog reconciliation; all-package storefront selection and 8% calculations; private-token access and owner-only actions; SQL quote constraints and RLS grants; existing ordering rate limits, staff confirmation and road-delivery pricing. Staging and production browser checks are recorded in the release handoff.
