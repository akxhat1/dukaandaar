# DukaanDaar

**Bol ke order karo. Bol ke dukaan chalao.**
*CodeSolstice 2026–27 — Wildcard Track — Team AVENGERZ*

DukaanDaar is a voice-powered local-commerce platform for neighbourhood kirana stores, grocers, and dairies. Customers discover trusted local shops, order ahead by voice, text, or handwritten list photo, and collect their packed order using a single-use pickup QR or 6-digit PIN. Shopkeepers manage a single shared inventory across walk-in counter billing (manual and voice) and online pickup orders.

---

## Features

- **Role-based Auth & Routing**: Customer and shopkeeper accounts with protected routes, onboarding shop setup (`/shopkeeper/setup`), and profile management (`/account`).
- **Shop Discovery & QR Storefronts**: Search by shop name, locality, and category with live Open/Closed status and downloadable storefront QR codes.
- **Voice, Text, & Photo Ordering**: Browser Web Speech API (`en-IN` and `hi-IN` with typed fallback), Gemini-powered draft parsing via Supabase Edge Functions (`parse-order`, `parse-image`), `"pichli baar wala order"` smart reorder, candidate disambiguation, and stock-aware alternative suggestions.
- **Atomic Shared Inventory**: All online reservations (`place_order`), counter sales (`counter_sale`), cancellations (`cancel_order`), pickup completions (`complete_pickup`), expiries (`expire_orders`), and stock adjustments (`adjust_inventory`) run inside PostgreSQL `SECURITY DEFINER` transactions with deterministic row locking and an append-only `inventory_movements` ledger.
- **Pickup Security & Auto-Expiry**: Cryptographically random 32-byte base64url pickup tokens and 6-digit CSPRNG PINs stored only as SHA-256 hashes, single-use verification with per-shop rate limiting (`verify_pickup`), and a 5-minute `pg_cron` job (`dukaandaar_expire_orders`) releasing expired stock and recording no-show ledger entries.
- **Counter Billing & PDF Receipts**: Manual and voice counter billing (`parse-order`), A5 counter PDF receipts, and A4 customer pickup PDF receipts (`jsPDF`, ASCII `Rs.` formatting).
- **Real-time Updates, Notifications & Analytics**: Supabase Realtime subscriptions on `orders`, `notifications`, `inventory`, and `bills`; in-app notification bell; clearly labelled `"Simulated. Not sent."` WhatsApp preview panel; clearly labelled `"DEMO PAYMENT"` flow; and SQL-computed shop analytics (`get_shop_analytics`).

---

## Tech Stack

- **Frontend**: React 19, Vite 6, TypeScript (strict), Tailwind CSS v4, React Router v7, Lucide React
- **Backend & Database**: Supabase (PostgreSQL 17, Auth, Row Level Security, Realtime, `pg_cron`, Deno Edge Functions)
- **AI**: Google Gemini API (called exclusively from Supabase Edge Functions)
- **Voice**: Browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition` + optional `speechSynthesis`) with typed fallback
- **QR & PDF**: `qrcode`, `html5-qrcode`, `jspdf`
- **Package Manager**: `pnpm` (Node.js 20+ LTS)

---

## Local Setup & Run Instructions

### 1. Clone and install

```bash
git clone https://github.com/akxhat1/dukaandaar.git
cd dukaandaar
pnpm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env.local` and set your hosted Supabase project values:

```bash
cp .env.example .env.local
```

Required variables in `.env.local`:
- `VITE_SUPABASE_URL` — `https://qjaaijblnknxcxynfctw.supabase.co`
- `VITE_SUPABASE_ANON_KEY` — Project anon key from Supabase Dashboard → Project Settings → API

> **Security**: Never place `GEMINI_API_KEY` or `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` or any `VITE_` variable.

### 3. Run the development server

```bash
pnpm dev
```

### 4. Typecheck and build

```bash
pnpm typecheck
pnpm build
```

---

## Supabase Database & Edge Functions Setup

Migrations and seed data have already been applied to the hosted Supabase project (`qjaaijblnknxcxynfctw`, `ap-south-1`):

- `supabase/migrations/0001_enums_and_tables.sql` — Extensions (`pgcrypto`, `pg_cron`), enums, tables, constraints, and indexes.
- `supabase/migrations/0002_views_and_rls.sql` — `inventory_available` and `pickup_slot_availability` views, RLS policies, auth user trigger, and Realtime publication.
- `supabase/migrations/0003_functions_and_cron.sql` — All transactional RPCs (`place_order`, `counter_sale`, `adjust_inventory`, `set_order_status`, `cancel_order`, `expire_orders`, `verify_pickup`, `complete_pickup`, `confirm_cash_payment`, `process_simulated_payment`, `get_shop_analytics`, etc.) and the 5-minute `pg_cron` schedule.
- `supabase/migrations/0004_advisor_fixes.sql` — Function `search_path` hardening and FK covering indexes.
- `supabase/seed.sql` — Seeds 3 shops, 30 products, inventory (including low stock, out-of-stock, and reserved stock), 3 shopkeepers, 2 customers, and 1 sample pending order.
- `supabase/tests/section21_rpc_tests.sql` — Transactional SQL verification test suite (runs and rolls back cleanly).

### Edge Functions & Secrets (Manual Deployment Step)

The connected Supabase MCP token in this build session did not grant permission for Edge Function deployment (`deploy_edge_function` / `list_edge_functions` returned `MCP error -32600`). The Edge Function source files are committed in `supabase/functions/`:

- `supabase/functions/_shared/aiContract.ts`
- `supabase/functions/parse-order/index.ts`
- `supabase/functions/parse-inventory/index.ts`
- `supabase/functions/parse-image/index.ts`

To deploy them to the hosted Supabase project and set secrets:

```bash
supabase login
supabase link --project-ref qjaaijblnknxcxynfctw
supabase secrets set GEMINI_API_KEY="your-gemini-api-key" GEMINI_MODEL="gemini-2.5-flash"
supabase functions deploy parse-order
supabase functions deploy parse-inventory
supabase functions deploy parse-image
```

*(Note: `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically by the Supabase Edge Function runtime.)*

---

## Seeded Demo Accounts

All seeded accounts share the test password **`DukaanTest@2026`**:

| Role | Name | Email | Shop |
|---|---|---|---|
| Customer | Ananya Sharma | `ananya.customer@dukaandaar.test` | — |
| Customer | Rohan Verma | `rohan.customer@dukaandaar.test` | — |
| Shopkeeper | Ramesh Gupta | `ramesh.kirana@dukaandaar.test` | Gupta Kirana & General Store (`gupta-kirana-store`) |
| Shopkeeper | Kavita Yadav | `kavita.dairy@dukaandaar.test` | Shuddha Dairy & Booth (`shuddha-dairy-booth`) |
| Shopkeeper | Arjun Nair | `arjun.grocer@dukaandaar.test` | Harit Fresh Grocer (`harit-fresh-grocer`) |

---

## Troubleshooting

- **AI parser shows "service is unavailable"**: Ensure `parse-order`, `parse-inventory`, and `parse-image` are deployed to Supabase and `GEMINI_API_KEY` + `GEMINI_MODEL` secrets are set. The manual product picker and manual stock/billing controls continue to work without Gemini.
- **Voice input button says unsupported or denied**: Use Chrome/Edge over `localhost` or HTTPS and allow microphone access in site permissions, or use the typed input box fallback.
- **Pickup QR camera unavailable**: Grant camera permissions or type the 6-digit pickup PIN directly in `/shopkeeper/pickup`.
