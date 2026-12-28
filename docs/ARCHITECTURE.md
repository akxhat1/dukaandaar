# System Architecture — DukaanDaar

## 1. High-Level Diagram

```text
+-------------------------------------------------------------------+
|  Browser Client (React 19 + Vite + TypeScript + Tailwind CSS)     |
|  - Web Speech API (en-IN / hi-IN) + Typed Fallback                |
|  - html5-qrcode (camera scan) & qrcode (QR display)               |
|  - jsPDF (A4 pickup & A5 counter receipts)                        |
+------------------------+-----------------------+------------------+
                         |                       |
       Supabase JS       |                       | Edge Function HTTP
   (Anon Key + User JWT) |                       | (User JWT)
                         v                       v
+----------------------------------+   +----------------------------+
| Hosted Supabase (PostgreSQL 17)  |   | Supabase Edge Functions    |
| - Auth & Profiles                |   | (Deno Runtime)             |
| - RLS Policies on all 19 tables  |   | - parse-order              |
| - Views: inventory_available,    |   | - parse-inventory          |
|          pickup_slot_availability|   | - parse-image              |
| - SECURITY DEFINER RPCs          |   | Secrets: GEMINI_API_KEY,   |
| - Realtime (orders, bills,       |   |          GEMINI_MODEL      |
|   inventory, notifications)      |   +-------------+--------------+
| - pg_cron (expire_orders / 5m)   |                 |
+----------------------------------+                 v
                                       +----------------------------+
                                       | Google Gemini API          |
                                       | (Draft JSON parsing only)  |
                                       +----------------------------+
```

## 2. Frontend Structure

- `src/app/` — App layouts (`CustomerLayout`, `ShopkeeperLayout`)
- `src/components/ui/` — Shared primitives (`Button`, `Card`, `Badge`, `States`, `QrCodeDisplay`)
- `src/features/auth/` — `AuthContext`, `ProtectedRoute`, `LoginPage`, `RegisterPage`, `AccountPage`
- `src/features/shops/` — `CustomerHomePage`, `ShopsDiscoveryPage`, `ShopDetailPage`, `ShopkeeperSetupPage`
- `src/features/ordering/` — `VoiceInputBar`, `OrderComposer`
- `src/features/cart/` — `CartContext`, `CartPage`
- `src/features/orders/` — `OrdersHistoryPage`, `OrderTrackingPage`
- `src/features/shopkeeper/` — `ShopkeeperDashboardPage`, `ShopkeeperOrdersPage`, `ShopkeeperInventoryPage`, `ShopkeeperSettingsPage`
- `src/features/billing/` — `CounterBillingPage`
- `src/features/pickup/` — `PickupVerifyPage`
- `src/features/payments/` — `PaymentProvider` interface & `SimulatedPaymentProvider`
- `src/features/notifications/` — `NotificationBell`, `WhatsAppSimulatedPanel`
- `src/features/analytics/` — `ShopkeeperAnalyticsPage`
- `src/features/storage/` — `pdf.ts`
- `src/lib/` — `supabase.ts`, `voice.ts`, `money.ts`, `errors.ts`, `shopHours.ts`

## 3. Database Tables, Views & Functions

### Tables (`public` schema)
- `profiles`, `shops`, `shop_members`, `shop_settings`, `categories`, `products`
- `inventory` (`physical_qty`, `reserved_qty`, constraint `reserved_qty <= physical_qty`)
- `inventory_movements` (append-only ledger, no client INSERT/UPDATE/DELETE)
- `pickup_slots`, `orders`, `order_items`, `pickup_tokens` (no client read/write policy)
- `bills`, `bill_items`, `payments`, `notifications`, `no_show_ledger`, `ai_requests`, `pickup_verify_attempts`

### Views
- `inventory_available`: Exposes `available_qty = physical_qty - reserved_qty`, `is_in_stock`, `is_low_stock` for active shops without exposing `physical_qty` or `reserved_qty`.
- `pickup_slot_availability`: Computes `booked_count` and `remaining_capacity` safely without exposing other customers' orders.

### RPC Functions (`SECURITY DEFINER`, `SET search_path = public`)
- `create_shop_with_setup`, `create_product_with_inventory`
- `place_order`: Validates shop/slot/products/quantities, locks inventory rows ordered by `product_id`, reserves stock, writes `reserve` movements, computes subtotal/tax/discount/fine/total, generates 32-byte base64url token + 6-digit PIN (returns raw values once, stores SHA-256 hashes), notifies customer and shopkeepers.
- `counter_sale`: Locks shop & inventory rows, deducts `physical_qty`, writes `sale_counter` movements, issues sequential shop `bill_number`.
- `adjust_inventory`: Applies shopkeeper delta, prevents dropping below `reserved_qty`, records `adjustment_add` / `adjustment_remove`.
- `set_order_status`: Enforces `pending_confirmation → accepted → preparing → ready_for_pickup → picked_up`.
- `cancel_order`: Releases reserved stock (`cancel_release`) and marks `online_simulated` paid orders as `refunded_demo`.
- `expire_orders`: Scheduled every 5 minutes via `pg_cron` (`dukaandaar_expire_orders`). Sends 30-minute pickup reminders, expires overdue orders, writes `expiry_release` movements, and inserts `no_show_ledger` rows.
- `verify_pickup`: Rate-limited per shop per minute (`pickup_verify_attempts`), hashes PIN or token with SHA-256, checks expiry/status/single-use, returns order summary without completing.
- `complete_pickup`: Marks `pickup_tokens.used_at`, reduces both `reserved_qty` and `physical_qty`, writes `sale_pickup` movements, creates `pickup` bill, marks order `picked_up` & `paid`.
- `confirm_cash_payment`, `process_simulated_payment`, `get_customer_fine_status`, `waive_customer_fine`, `get_shop_queue_estimate`, `get_shop_analytics`.

## 4. Inventory Flow

1. **Opening**: `physical = N, reserved = 0, available = N`.
2. **Online Order Placed**: `reserved += Q` (`available` decreases by `Q`, `physical` unchanged).
3. **Counter Sale**: `physical -= Q` (`available` decreases by `Q`, `reserved` unchanged).
4. **Pickup Completed**: `physical -= Q, reserved -= Q` (`available` unchanged).
5. **Cancelled / Expired**: `reserved -= Q` (`available` increases by `Q`).

## 5. Analytics Definitions (`get_shop_analytics`)

- **Daily / Weekly / Monthly Sales**: `SUM(bills.total_paise)` for completed bills (`source IN ('counter', 'pickup')`) within today (IST `Asia/Kolkata`), last 7 days, and last 30 days. Cancelled, expired, and uncollected orders are excluded.
- **Order Counts**: Counts across `orders` grouped by status (`picked_up`, `cancelled`, `expired`, `pending_confirmation`, `accepted`/`preparing`, `ready_for_pickup`).
- **Payment Collection**: Counted separately for `pay_at_shop` (`paid`) vs `online_simulated` (`paid`, labelled `"Demo"`).
- **Top-Selling Products**: Summed from `bill_items` joined with `bills` (completed sales only), ordered by `SUM(quantity)` descending.
- **7-Day Series**: Daily `SUM(bills.total_paise)` over the last 7 IST dates.

## 6. Edge Functions Deployment Note

The Edge Functions (`parse-order`, `parse-inventory`, `parse-image`) are authored in `supabase/functions/`. In this environment, the connected Supabase MCP token lacked Edge Function deployment permission (`MCP error -32600`), so deploying them and setting `GEMINI_API_KEY` / `GEMINI_MODEL` secrets is documented as a manual step in `README.md`.
