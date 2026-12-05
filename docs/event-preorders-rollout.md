# Events Pre-Orders | staged rollout
- Same public entry: /order. The new Event Pre-Orders button opens a quote form, not the checkout cart.
- The owner's main sidebar has an Events Pre-Orders planning area. Inbox and alerts use VITE_EVENT_PREORDERS_ENABLED; existing ordering does not depend on event config.
- Kids' Birthday P1 is the owner-selected recipe, not an approved final selling price. Other catalog mixes are internal recommendations. The two kids' themes share one recipe. The two baptism themes share one recipe. All other event recipes remain unpublished.
- Reference for Kids' Birthday P1 is P1,635.00. Customized Design applies 8% once to the approved base; optional extras and delivery are added afterward. No customer-facing final price, deposit collection, payments, receipts, production or inventory effects occur automatically.
- Use the already-approved road routing and verified dispatch branch. Rate is P80 through 3 km, plus P10 per started km beyond 3 km. An unavailable route is unresolved, never P0. Owner may record a verified manual road distance.
- Public request and chat are isolated from regular orders. Customer access requires the original request link (UUID and 256-bit token; only the hash is kept on the server). Do not share that link. Owner notes never appear in customer reads.
- Match the exact customer greeting/theme, dates, venue, capacity and add-ons in the final quote. No booking or payment automation. The new request count stays until explicit review. Read status for chat is separate.

## Enable in this order
1. Keep both EVENT_PREORDERS_ENABLED and VITE_EVENT_PREORDERS_ENABLED unset/false in production until a staging round-trip passes. Do not publish draft package designs/prices as confirmed offers.
2. Apply migration 20261206080000_event_preorders.sql to the staging Supabase project. Deploy public-ordering edge function there with existing ordering allowed-origin, rate-limit RPC, Turnstile and routing configuration. The function adds event actions without changing regular action contracts.
3. Enable EVENT_PREORDERS_ENABLED and VITE_EVENT_PREORDERS_ENABLED only in staging. Use synthetic customer details. Test intake retries, a private link on a fresh session, bad token, new request count, staff-only note isolation, chat/unread, pickup, valid driving route, unavailable route, reviewed quote, and unchanged regular checkout.
4. After separate authorization for production DB and edge changes, deploy production DB migration and edge function while flags are off. Enable server flag, then frontend and rebuild. Keep regular ordering enabled as before; do not change its rate, rate-limit or payment settings.
5. To pause public intake, disable the build/server feature. Already created order and message data is retained. Use the owner workflow to follow up on open requests before permanently disabling tracking. Never drop live tables as a rollback shortcut.

## Verification
- Run node --test tests/event-preorders.test.mjs plus the established customer-ordering tests and npm run build.
- SQL is tested in an isolated embedded Postgres instance. That test does not replace the staging round-trip.
