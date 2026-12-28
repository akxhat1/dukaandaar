-- 0001_enums_and_tables.sql
-- Core extensions, private schema, enums, tables, constraints, and indexes for DukaanDaar.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

create schema if not exists private;
revoke all on schema private from public;

-- Enums (Section 7.1)
create type public.user_role as enum ('customer', 'shopkeeper');

create type public.order_status as enum (
  'pending_confirmation',
  'accepted',
  'preparing',
  'ready_for_pickup',
  'picked_up',
  'cancelled',
  'expired'
);

create type public.payment_method as enum ('pay_at_shop', 'online_simulated');

create type public.payment_status as enum ('unpaid', 'paid', 'refunded_demo');

create type public.unit_type as enum ('kg', 'g', 'litre', 'ml', 'packet', 'piece', 'dozen');

create type public.movement_type as enum (
  'opening',
  'reserve',
  'release',
  'sale_counter',
  'sale_pickup',
  'adjustment_add',
  'adjustment_remove',
  'expiry_release',
  'cancel_release'
);

-- Tables (Section 7.2)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role public.user_role not null,
  full_name text not null check (length(trim(full_name)) >= 1),
  phone text,
  created_at timestamptz not null default now()
);

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete restrict,
  name text not null check (length(trim(name)) >= 2),
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  description text not null default '',
  category text not null check (length(trim(category)) >= 2),
  locality text not null check (length(trim(locality)) >= 2),
  address text not null check (length(trim(address)) >= 4),
  phone text not null check (length(trim(phone)) >= 6),
  logo_url text,
  opening_hours jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index shops_owner_id_idx on public.shops (owner_id);
create index shops_active_locality_idx on public.shops (is_active, locality);
create index shops_active_category_idx on public.shops (is_active, category);

create table public.shop_members (
  shop_id uuid not null references public.shops(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (shop_id, profile_id)
);

create index shop_members_profile_id_idx on public.shop_members (profile_id);

create table public.shop_settings (
  shop_id uuid primary key references public.shops(id) on delete cascade,
  avg_prep_minutes integer not null default 15 check (avg_prep_minutes between 1 and 240),
  max_orders_per_slot integer not null default 10 check (max_orders_per_slot between 1 and 500),
  pickup_deadline_minutes integer not null default 120 check (pickup_deadline_minutes between 15 and 1440),
  no_show_fine_enabled boolean not null default false,
  no_show_threshold integer not null default 3 check (no_show_threshold between 1 and 50),
  no_show_fine_amount_paise integer not null default 0 check (no_show_fine_amount_paise >= 0),
  advance_discount_percent numeric(5,2) not null default 0 check (advance_discount_percent >= 0 and advance_discount_percent <= 50),
  tax_percent numeric(5,2) not null default 0 check (tax_percent >= 0 and tax_percent <= 50),
  updated_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null check (length(trim(name)) >= 1),
  unique (shop_id, name)
);

create index categories_shop_id_idx on public.categories (shop_id);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  category_id uuid references public.categories(id) on delete set null,
  name text not null check (length(trim(name)) >= 1),
  name_hi text,
  variant text not null default '',
  unit public.unit_type not null,
  price_paise integer not null check (price_paise > 0),
  image_url text,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (shop_id, name, variant)
);

create index products_shop_active_idx on public.products (shop_id, is_archived);
create index products_category_id_idx on public.products (category_id);

create table public.inventory (
  product_id uuid primary key references public.products(id) on delete cascade,
  physical_qty numeric(12,3) not null default 0 check (physical_qty >= 0),
  reserved_qty numeric(12,3) not null default 0 check (reserved_qty >= 0),
  low_stock_threshold numeric(12,3) not null default 5 check (low_stock_threshold >= 0),
  updated_at timestamptz not null default now(),
  constraint inventory_reserved_lte_physical check (reserved_qty <= physical_qty)
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  type public.movement_type not null,
  qty_change_physical numeric(12,3) not null default 0,
  qty_change_reserved numeric(12,3) not null default 0,
  reference_type text not null,
  reference_id uuid,
  actor_id uuid references public.profiles(id) on delete set null,
  note text not null default '',
  created_at timestamptz not null default now()
);

create index inventory_movements_shop_created_idx on public.inventory_movements (shop_id, created_at desc);
create index inventory_movements_product_created_idx on public.inventory_movements (product_id, created_at desc);

create table public.pickup_slots (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  starts_at timestamptz not null,
  capacity integer not null default 10 check (capacity > 0),
  unique (shop_id, starts_at)
);

create index pickup_slots_shop_starts_idx on public.pickup_slots (shop_id, starts_at);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete restrict,
  customer_id uuid not null references public.profiles(id) on delete restrict,
  status public.order_status not null default 'pending_confirmation',
  payment_method public.payment_method not null,
  payment_status public.payment_status not null default 'unpaid',
  pickup_slot_id uuid not null references public.pickup_slots(id) on delete restrict,
  pickup_deadline timestamptz not null,
  subtotal_paise integer not null check (subtotal_paise >= 0),
  tax_paise integer not null default 0 check (tax_paise >= 0),
  discount_paise integer not null default 0 check (discount_paise >= 0),
  fine_paise integer not null default 0 check (fine_paise >= 0),
  total_paise integer not null check (total_paise >= 0),
  idempotency_key text not null check (length(trim(idempotency_key)) >= 8),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (customer_id, idempotency_key)
);

create index orders_shop_status_created_idx on public.orders (shop_id, status, created_at desc);
create index orders_customer_created_idx on public.orders (customer_id, created_at desc);
create index orders_slot_idx on public.orders (pickup_slot_id);
create index orders_active_deadline_idx on public.orders (status, pickup_deadline);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity numeric(12,3) not null check (quantity > 0 and quantity <= 999),
  unit public.unit_type not null,
  unit_price_paise integer not null check (unit_price_paise > 0),
  line_total_paise integer not null check (line_total_paise >= 0),
  unique (order_id, product_id)
);

create index order_items_product_id_idx on public.order_items (product_id);

create table public.pickup_tokens (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  token_hash text not null,
  pin_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index pickup_tokens_token_hash_idx on public.pickup_tokens (token_hash);
create index pickup_tokens_pin_hash_idx on public.pickup_tokens (pin_hash);

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete restrict,
  bill_number integer not null,
  source text not null check (source in ('counter', 'pickup')),
  order_id uuid unique references public.orders(id) on delete restrict,
  subtotal_paise integer not null check (subtotal_paise >= 0),
  tax_paise integer not null default 0 check (tax_paise >= 0),
  discount_paise integer not null default 0 check (discount_paise >= 0),
  fine_paise integer not null default 0 check (fine_paise >= 0),
  total_paise integer not null check (total_paise >= 0),
  payment_method public.payment_method not null,
  payment_status public.payment_status not null,
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (shop_id, bill_number)
);

create index bills_shop_created_idx on public.bills (shop_id, created_at desc);

create table public.bill_items (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references public.bills(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity numeric(12,3) not null check (quantity > 0),
  unit public.unit_type not null,
  unit_price_paise integer not null check (unit_price_paise > 0),
  line_total_paise integer not null check (line_total_paise >= 0)
);

create index bill_items_bill_id_idx on public.bill_items (bill_id);
create index bill_items_product_id_idx on public.bill_items (product_id);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  provider text not null default 'simulated',
  reference text not null unique,
  amount_paise integer not null check (amount_paise >= 0),
  status text not null check (status in ('pending', 'succeeded', 'failed', 'refunded_demo')),
  is_demo boolean not null default true,
  created_at timestamptz not null default now()
);

create index payments_order_id_idx on public.payments (order_id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_profile_id uuid not null references public.profiles(id) on delete cascade,
  order_id uuid references public.orders(id) on delete cascade,
  channel text not null check (channel in ('in_app', 'whatsapp_simulated')),
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_recipient_created_idx on public.notifications (recipient_profile_id, created_at desc);
create index notifications_order_id_idx on public.notifications (order_id);

create table public.no_show_ledger (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete cascade,
  shop_id uuid not null references public.shops(id) on delete cascade,
  order_id uuid not null unique references public.orders(id) on delete cascade,
  is_waived boolean not null default false,
  waived_by uuid references public.profiles(id) on delete set null,
  waived_at timestamptz,
  settled_by_order_id uuid references public.orders(id) on delete set null,
  created_at timestamptz not null default now()
);

create index no_show_ledger_customer_shop_idx on public.no_show_ledger (customer_id, shop_id);
create index no_show_ledger_shop_created_idx on public.no_show_ledger (shop_id, created_at desc);

create table public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('parse-order', 'parse-inventory', 'parse-image')),
  input_chars integer not null check (input_chars >= 0),
  status text not null,
  created_at timestamptz not null default now()
);

create index ai_requests_actor_created_idx on public.ai_requests (actor_id, created_at desc);

create table public.pickup_verify_attempts (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index pickup_verify_attempts_shop_time_idx on public.pickup_verify_attempts (shop_id, attempted_at desc);
