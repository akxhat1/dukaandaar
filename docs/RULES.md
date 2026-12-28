# Engineering Rules & Invariants — DukaanDaar

## 1. AI & Backend Boundary Rules
- AI (Gemini) is called **only** from Supabase Edge Functions (`parse-order`, `parse-inventory`, `parse-image`).
- The frontend sends only user input, `shop_id`, and product catalogue summaries (`id`, `name`, `name_hi`, `variant`, `unit`). It never sends secrets.
- AI responses **never** contain prices, stock counts, or payment statuses. Every `matched_product_id` and `candidate_product_ids` entry is validated against the request's product IDs; unknown IDs trigger a single retry followed by `intent: "unknown"`.
- AI output is always a **draft**. Customers and shopkeepers must review and confirm before any database mutation executes.

## 2. Database Security Rules
- Row Level Security (RLS) is enabled on **every** table in `public`. `anon` has no table privileges.
- Customers can read only their own profile, orders, order items, payments, notifications, and no-show rows, plus active shops, categories, products, `inventory_available`, and `pickup_slot_availability`.
- Customers never read `inventory.physical_qty`, `inventory.reserved_qty`, or `inventory_movements`.
- `pickup_tokens` has **zero** client read or write policies; raw tokens and 6-digit PINs are returned once by `place_order` and stored only as SHA-256 hex digests.
- Direct `INSERT`/`UPDATE` on `orders`, `order_items`, `inventory`, `inventory_movements`, `bills`, `bill_items`, `pickup_tokens`, and `no_show_ledger` is blocked for clients; all state transitions run through `SECURITY DEFINER` RPCs that verify `auth.uid()` and membership first.

## 3. Inventory Consistency Rules
- Constraint `inventory_reserved_lte_physical` guarantees `0 <= reserved_qty <= physical_qty` at all times.
- Multi-item RPCs (`place_order`, `counter_sale`, `complete_pickup`, `cancel_order`, `expire_orders`) lock `inventory` rows in ascending `product_id` order (`SELECT ... FOR UPDATE`) to prevent deadlocks.
- `available_qty` is computed dynamically in `inventory_available` as `physical_qty - reserved_qty` and is never stored as a separate mutable column.
- Every stock change writes an immutable row in `inventory_movements`.

## 4. Payments & Messaging Honesty Rules
- Every simulated online payment carries `is_demo = true` and displays `"DEMO PAYMENT. No real money is moved."` and `"Paid (demo)"` / `"Refund (demo)"`.
- Every simulated WhatsApp message carries `"Simulated. Not sent."` and is stored under `channel = 'whatsapp_simulated'`.
- No-show fines are off by default, never retroactive, never charged silently, and require explicit customer checkbox acceptance (`p_accept_fine = true`) at checkout.

## 5. Coding & Testing Requirements
- Strict TypeScript (`noUnusedLocals`, `noUnusedParameters`, `strict: true`).
- `VITE_` env vars may contain only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
- `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` must never appear in `src/` or `dist/`.
- Database RPCs and RLS isolation must pass transactional verification (`supabase/tests/section21_rpc_tests.sql`) alongside `pnpm typecheck` and `pnpm build`.
