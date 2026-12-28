# Product Requirements Document (PRD) — DukaanDaar

## 1. Problem & Vision

Local kirana stores, dairies, and neighbourhood grocers operate on speed, trust, and spoken communication (Hindi, Hinglish, English). Customers want to send a quick voice or text list to a trusted shop and pick it up without waiting, while shopkeepers need walk-in counter billing and online pickup orders to share **one accurate inventory** without overselling or losing stock to uncollected orders.

**Vision**: *Bol ke order karo. Bol ke dukaan chalao.* — Voice-first local commerce where AI translates natural speech/text into structured drafts, while PostgreSQL enforces every price, stock reservation, payment record, and pickup verification atomically.

## 2. Users

1. **Customers**: Discover nearby shops, browse catalogues, order by voice/text/photo, pick a time slot, pay at shop or via simulated online checkout, track status live, and collect using QR/PIN.
2. **Shopkeepers**: Set up a store, manage products & shared stock (manually or by voice), process online queue transitions, verify customer pickup QR/PIN, issue walk-in counter bills with PDF receipts, and view SQL-backed analytics.

## 3. Functional Requirements

### Core (Implemented)
- **Authentication & Role Isolation**: Separate customer and shopkeeper registration/login, immutable role, shopkeeper onboarding setup (`/shopkeeper/setup`), role-protected routes.
- **Shop Discovery & Storefronts**: Search by name, locality, and category; paginated/limited results; Open/Closed status computed from opening hours; downloadable storefront QR.
- **Catalogue & Shared Availability**: Category filtering, Hindi/English product search, live `available_qty = physical_qty - reserved_qty` view without exposing internal physical/reserved counts to customers.
- **Voice & Text Ordering**: Web Speech API (`en-IN` / `hi-IN`) + typed input + Edge Function `parse-order` returning validated product IDs only; editable draft cart with candidate disambiguation and stock-aware alternatives; `"pichli baar wala order"` repeat resolution.
- **Atomic Checkout & Stock Reservation**: Slot capacity check, deterministic row locking, idempotency key deduplication, optional no-show fine consent checkbox, CSPRNG 32-byte pickup token + 6-digit PIN stored as SHA-256 hashes.
- **Order Lifecycle & Tracking**: Realtime status updates (`pending_confirmation` → `accepted` → `preparing` → `ready_for_pickup` → `picked_up`, plus `cancelled` / `expired`), estimated queue wait labelled `"estimate"`, deadline reminders, reorder button.
- **Shopkeeper Operations**: Live dashboard with clickable KPIs, one-tap queue status advancement, product CRUD & archiving, manual and voice (`parse-inventory`) stock adjustments with confirmation preview, manual and voice (`parse-order`) counter billing (`counter_sale`), A5 counter & A4 pickup PDF receipts (`jsPDF`).
- **Pickup Verification & Expiry**: Camera QR scan (`html5-qrcode`) and PIN verification (`verify_pickup`) with per-shop rate limiting, single-use `complete_pickup` converting reserved stock to sales, `pg_cron` 5-minute expiry (`expire_orders`) releasing stock and logging `no_show_ledger`, configurable no-show fine + shopkeeper waiver (`waive_customer_fine`).
- **Notifications & Simulated Flows**: In-app notification bell with unread count, clearly labelled `"Simulated. Not sent."` WhatsApp panel, clearly labelled `"DEMO PAYMENT"` online payment flow and `"Refund (demo)"` on cancellation.
- **Analytics**: SQL RPC `get_shop_analytics` computing completed-bill revenue (today, 7d, 30d), order status counts, separate cash vs demo payment totals, top products, low-stock items, and movement history.

### Stretch (Implemented in Codebase)
- **Handwritten-List Photo Parsing**: Image upload in `OrderComposer` backed by `supabase/functions/parse-image` (Gemini vision).
- **Advance-Payment Discount**: Shop-configurable `advance_discount_percent` applied by `place_order` for `online_simulated` orders and displayed in cart, tracking, and receipts.
- **7-Day Sales Chart**: SQL-computed `daily_series` rendered as a bar chart in `/shopkeeper/analytics`.

## 4. Non-Functional Requirements

- **Security**: RLS enabled on every table; no anonymous access; zero secrets (`GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) in client bundle.
- **Consistency**: No client-side authoritative math for stored totals or stock; all mutations run via `SECURITY DEFINER` RPCs with explicit `auth.uid()` and role checks.
- **Usability & Responsiveness**: Mobile-first customer layout (360 px+), desktop/tablet shopkeeper layout (768 px, 1280 px), clear loading/empty/error/disabled states.

## 5. Success Criteria

All 14 automated and journey checks in Section 21 of the specification pass against the hosted database, repository size stays under 20 MB without `node_modules`/`dist`/`.env.local`, and all source code is pushed to GitHub.
