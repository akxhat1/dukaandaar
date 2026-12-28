-- 0003_functions_and_cron.sql
-- Transactional SECURITY DEFINER RPCs, shop/product setup RPCs, analytics RPCs, and pg_cron schedule.

-- Internal helper: insert in_app + whatsapp_simulated notifications for customer
create or replace function private.notify_order_event(
  p_recipient_id uuid,
  p_order_id uuid,
  p_body text,
  p_include_whatsapp boolean default true
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (recipient_profile_id, order_id, channel, body)
  values (p_recipient_id, p_order_id, 'in_app', p_body);

  if p_include_whatsapp then
    insert into public.notifications (recipient_profile_id, order_id, channel, body)
    values (p_recipient_id, p_order_id, 'whatsapp_simulated', p_body);
  end if;
end;
$$;

revoke all on function private.notify_order_event(uuid, uuid, text, boolean) from public, anon, authenticated;

-- Internal helper: notify shop members on low stock
create or replace function private.notify_low_stock_if_needed(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prod record;
  v_member record;
  v_avail numeric(12,3);
begin
  select p.id, p.shop_id, p.name, p.variant, p.unit, i.physical_qty, i.reserved_qty, i.low_stock_threshold
  into v_prod
  from public.products p
  join public.inventory i on i.product_id = p.id
  where p.id = p_product_id;

  if not found then
    return;
  end if;

  v_avail := v_prod.physical_qty - v_prod.reserved_qty;
  if v_avail <= v_prod.low_stock_threshold then
    for v_member in
      select profile_id from public.shop_members where shop_id = v_prod.shop_id
    loop
      insert into public.notifications (recipient_profile_id, order_id, channel, body)
      values (
        v_member.profile_id,
        null,
        'in_app',
        format(
          'Low stock alert: %s%s has %s %s available (threshold %s).',
          v_prod.name,
          case when v_prod.variant <> '' then ' (' || v_prod.variant || ')' else '' end,
          trim(trailing '.' from trim(trailing '0' from v_avail::text)),
          v_prod.unit::text,
          trim(trailing '.' from trim(trailing '0' from v_prod.low_stock_threshold::text))
        )
      );
    end loop;
  end if;
end;
$$;

revoke all on function private.notify_low_stock_if_needed(uuid) from public, anon, authenticated;

-- 1. create_shop_with_setup: atomic onboarding for shopkeeper
create or replace function public.create_shop_with_setup(
  p_name text,
  p_slug text,
  p_description text,
  p_category text,
  p_locality text,
  p_address text,
  p_phone text,
  p_opening_hours jsonb default '{}'::jsonb,
  p_avg_prep_minutes integer default 15,
  p_max_orders_per_slot integer default 10,
  p_pickup_deadline_minutes integer default 120,
  p_tax_percent numeric default 0,
  p_no_show_fine_enabled boolean default false,
  p_no_show_threshold integer default 3,
  p_no_show_fine_amount_paise integer default 0,
  p_advance_discount_percent numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.user_role;
  v_shop public.shops;
  v_base_time timestamptz;
  v_i integer;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  select role into v_role from public.profiles where id = v_uid;
  if v_role is distinct from 'shopkeeper' then
    raise exception 'FORBIDDEN: Only shopkeeper accounts can create a shop';
  end if;

  insert into public.shops (
    owner_id, name, slug, description, category, locality, address, phone, opening_hours, is_active
  ) values (
    v_uid,
    trim(p_name),
    lower(trim(p_slug)),
    coalesce(trim(p_description), ''),
    trim(p_category),
    trim(p_locality),
    trim(p_address),
    trim(p_phone),
    coalesce(p_opening_hours, '{}'::jsonb),
    true
  )
  returning * into v_shop;

  insert into public.shop_members (shop_id, profile_id, role)
  values (v_shop.id, v_uid, 'owner');

  insert into public.shop_settings (
    shop_id, avg_prep_minutes, max_orders_per_slot, pickup_deadline_minutes,
    no_show_fine_enabled, no_show_threshold, no_show_fine_amount_paise,
    advance_discount_percent, tax_percent
  ) values (
    v_shop.id, p_avg_prep_minutes, p_max_orders_per_slot, p_pickup_deadline_minutes,
    p_no_show_fine_enabled, p_no_show_threshold, p_no_show_fine_amount_paise,
    p_advance_discount_percent, p_tax_percent
  );

  insert into public.categories (shop_id, name)
  values
    (v_shop.id, 'Staples'),
    (v_shop.id, 'Dairy & Eggs'),
    (v_shop.id, 'Personal Care'),
    (v_shop.id, 'Snacks & Beverages')
  on conflict (shop_id, name) do nothing;

  v_base_time := date_trunc('hour', now()) + interval '1 hour';
  for v_i in 0..7 loop
    insert into public.pickup_slots (shop_id, starts_at, capacity)
    values (v_shop.id, v_base_time + make_interval(hours => v_i), p_max_orders_per_slot)
    on conflict (shop_id, starts_at) do nothing;
  end loop;

  return jsonb_build_object('shop', to_jsonb(v_shop));
end;
$$;

-- 2. create_product_with_inventory: atomic product + inventory + opening movement
create or replace function public.create_product_with_inventory(
  p_shop_id uuid,
  p_category_id uuid,
  p_name text,
  p_name_hi text,
  p_variant text,
  p_unit public.unit_type,
  p_price_paise integer,
  p_initial_qty numeric,
  p_low_stock_threshold numeric default 5,
  p_image_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_product public.products;
  v_inv public.inventory;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  if not exists (
    select 1 from public.shop_members where shop_id = p_shop_id and profile_id = v_uid
  ) then
    raise exception 'FORBIDDEN: Not a member of this shop';
  end if;

  if p_price_paise is null or p_price_paise <= 0 then
    raise exception 'INVALID_PRICE: Price must be greater than zero';
  end if;

  if p_initial_qty is null or p_initial_qty < 0 then
    raise exception 'INVALID_QUANTITY: Initial stock cannot be negative';
  end if;

  insert into public.products (
    shop_id, category_id, name, name_hi, variant, unit, price_paise, image_url
  ) values (
    p_shop_id, p_category_id, trim(p_name), nullif(trim(coalesce(p_name_hi, '')), ''),
    coalesce(trim(p_variant), ''), p_unit, p_price_paise, nullif(trim(coalesce(p_image_url, '')), '')
  )
  returning * into v_product;

  insert into public.inventory (product_id, physical_qty, reserved_qty, low_stock_threshold)
  values (v_product.id, p_initial_qty, 0, coalesce(p_low_stock_threshold, 5))
  returning * into v_inv;

  insert into public.inventory_movements (
    shop_id, product_id, type, qty_change_physical, qty_change_reserved, reference_type, reference_id, actor_id, note
  ) values (
    p_shop_id, v_product.id, 'opening', p_initial_qty, 0, 'product_create', v_product.id, v_uid, 'Opening stock'
  );

  return jsonb_build_object('product', to_jsonb(v_product), 'inventory', to_jsonb(v_inv));
end;
$$;

-- 3. get_customer_fine_status: check if a no-show fine applies at checkout
create or replace function public.get_customer_fine_status(p_shop_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_settings public.shop_settings;
  v_count integer;
  v_applies boolean;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  select * into v_settings from public.shop_settings where shop_id = p_shop_id;
  if not found then
    return jsonb_build_object(
      'unwaived_count', 0,
      'fine_applies', false,
      'fine_amount_paise', 0,
      'threshold', 3
    );
  end if;

  select count(*)::integer into v_count
  from public.no_show_ledger
  where customer_id = v_uid
    and shop_id = p_shop_id
    and is_waived = false
    and settled_by_order_id is null;

  v_applies := v_settings.no_show_fine_enabled
    and v_settings.no_show_fine_amount_paise > 0
    and v_count >= v_settings.no_show_threshold;

  return jsonb_build_object(
    'unwaived_count', v_count,
    'fine_applies', v_applies,
    'fine_amount_paise', case when v_applies then v_settings.no_show_fine_amount_paise else 0 end,
    'threshold', v_settings.no_show_threshold
  );
end;
$$;

-- 4. waive_customer_fine: shopkeeper waives pending no-show fine for a customer
create or replace function public.waive_customer_fine(p_shop_id uuid, p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_updated integer;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  if not exists (
    select 1 from public.shop_members where shop_id = p_shop_id and profile_id = v_uid
  ) then
    raise exception 'FORBIDDEN: Not a member of this shop';
  end if;

  update public.no_show_ledger
  set is_waived = true,
      waived_by = v_uid,
      waived_at = now()
  where shop_id = p_shop_id
    and customer_id = p_customer_id
    and is_waived = false
    and settled_by_order_id is null;

  get diagnostics v_updated = row_count;
  return jsonb_build_object('waived_rows', v_updated);
end;
$$;

-- 5. place_order (Section 7.4)
create or replace function public.place_order(
  p_shop_id uuid,
  p_lines jsonb,
  p_pickup_slot_id uuid,
  p_payment_method public.payment_method,
  p_idempotency_key text,
  p_accept_fine boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.orders;
  v_existing_items jsonb;
  v_shop public.shops;
  v_settings public.shop_settings;
  v_slot public.pickup_slots;
  v_booked_count integer;
  v_order_id uuid := gen_random_uuid();
  v_line record;
  v_inv record;
  v_prod record;
  v_qty numeric(12,3);
  v_line_total integer;
  v_subtotal integer := 0;
  v_tax integer := 0;
  v_discount integer := 0;
  v_fine integer := 0;
  v_total integer := 0;
  v_unwaived_noshow integer := 0;
  v_deadline timestamptz;
  v_raw_token text;
  v_pin text;
  v_pin_bytes bytea;
  v_pin_num bigint;
  v_token_hash text;
  v_pin_hash text;
  v_order public.orders;
  v_member record;
  v_shortages jsonb := '[]'::jsonb;
  v_avail numeric(12,3);
  v_has_lines boolean := false;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  if p_idempotency_key is null or length(trim(p_idempotency_key)) < 8 then
    raise exception 'INVALID_IDEMPOTENCY_KEY: Idempotency key is required';
  end if;

  -- Idempotency check
  select * into v_existing
  from public.orders
  where customer_id = v_uid and idempotency_key = trim(p_idempotency_key);

  if found then
    select coalesce(jsonb_agg(to_jsonb(oi)), '[]'::jsonb) into v_existing_items
    from public.order_items oi where oi.order_id = v_existing.id;

    return jsonb_build_object(
      'idempotent', true,
      'order', to_jsonb(v_existing),
      'items', v_existing_items
    );
  end if;

  -- Validate shop
  select * into v_shop from public.shops where id = p_shop_id and is_active = true;
  if not found then
    raise exception 'SHOP_NOT_FOUND: Shop does not exist or is inactive';
  end if;

  select * into v_settings from public.shop_settings where shop_id = p_shop_id;
  if not found then
    raise exception 'SHOP_SETTINGS_MISSING: Shop settings missing';
  end if;

  -- Validate and lock slot
  select * into v_slot
  from public.pickup_slots
  where id = p_pickup_slot_id and shop_id = p_shop_id
  for update;

  if not found then
    raise exception 'INVALID_SLOT: Pickup slot does not belong to this shop';
  end if;

  select count(*)::integer into v_booked_count
  from public.orders
  where pickup_slot_id = p_pickup_slot_id
    and status not in ('cancelled', 'expired');

  if v_booked_count >= least(v_slot.capacity, v_settings.max_orders_per_slot) then
    raise exception 'SLOT_FULL: Selected pickup slot is full';
  end if;

  -- Validate p_lines shape
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'EMPTY_CART: At least one item is required';
  end if;

  -- Validate quantities and product_ids before locking
  for v_line in
    select
      (elem ->> 'product_id')::uuid as product_id,
      elem ->> 'quantity' as raw_qty
    from jsonb_array_elements(p_lines) as elem
  loop
    v_has_lines := true;
    if v_line.product_id is null then
      raise exception 'INVALID_PRODUCT: Product ID is required';
    end if;
    if v_line.raw_qty is null or v_line.raw_qty !~ '^\d+(\.\d{1,3})?$' then
      raise exception 'INVALID_QUANTITY: Quantity must be a positive number';
    end if;
    v_qty := v_line.raw_qty::numeric(12,3);
    if v_qty <= 0 or v_qty > 999 then
      raise exception 'INVALID_QUANTITY: Quantity must be greater than 0 and at most 999';
    end if;
  end loop;

  if not v_has_lines then
    raise exception 'EMPTY_CART: At least one item is required';
  end if;

  -- Reject duplicate product_ids in lines
  if (
    select count(*) <> count(distinct (elem ->> 'product_id'))
    from jsonb_array_elements(p_lines) as elem
  ) then
    raise exception 'DUPLICATE_PRODUCTS: Combine duplicate items before placing order';
  end if;

  -- Lock inventory rows in deterministic product_id order (prevents deadlocks)
  for v_line in
    select
      (elem ->> 'product_id')::uuid as product_id,
      (elem ->> 'quantity')::numeric(12,3) as quantity
    from jsonb_array_elements(p_lines) as elem
    order by (elem ->> 'product_id')::uuid
  loop
    select p.* into v_prod
    from public.products p
    where p.id = v_line.product_id and p.shop_id = p_shop_id;

    if not found or v_prod.is_archived then
      raise exception 'PRODUCT_UNAVAILABLE: Product % is unknown or archived in this shop', v_line.product_id;
    end if;

    select * into v_inv
    from public.inventory
    where product_id = v_line.product_id
    for update;

    if not found then
      raise exception 'INVENTORY_MISSING: Inventory record missing for %', v_prod.name;
    end if;

    v_avail := v_inv.physical_qty - v_inv.reserved_qty;
    if v_line.quantity > v_avail then
      v_shortages := v_shortages || jsonb_build_object(
        'product_id', v_prod.id,
        'name', v_prod.name,
        'requested', v_line.quantity,
        'available', v_avail
      );
    end if;
  end loop;

  if jsonb_array_length(v_shortages) > 0 then
    raise exception 'INSUFFICIENT_STOCK: %', v_shortages::text;
  end if;

  -- Compute totals from server products & shop_settings
  for v_line in
    select
      (elem ->> 'product_id')::uuid as product_id,
      (elem ->> 'quantity')::numeric(12,3) as quantity
    from jsonb_array_elements(p_lines) as elem
    order by (elem ->> 'product_id')::uuid
  loop
    select * into v_prod from public.products where id = v_line.product_id;
    v_line_total := round(v_prod.price_paise * v_line.quantity)::integer;
    v_subtotal := v_subtotal + v_line_total;
  end loop;

  v_tax := round(v_subtotal * (v_settings.tax_percent / 100.0))::integer;

  if p_payment_method = 'online_simulated' and v_settings.advance_discount_percent > 0 then
    v_discount := round(v_subtotal * (v_settings.advance_discount_percent / 100.0))::integer;
  end if;

  -- No-show fine check (Section 7.4 & 12)
  if v_settings.no_show_fine_enabled and v_settings.no_show_fine_amount_paise > 0 then
    select count(*)::integer into v_unwaived_noshow
    from public.no_show_ledger
    where customer_id = v_uid
      and shop_id = p_shop_id
      and is_waived = false
      and settled_by_order_id is null;

    if v_unwaived_noshow >= v_settings.no_show_threshold then
      if not coalesce(p_accept_fine, false) then
        raise exception 'FINE_ACCEPTANCE_REQUIRED: A no-show fine of % paise applies and must be confirmed', v_settings.no_show_fine_amount_paise;
      end if;
      v_fine := v_settings.no_show_fine_amount_paise;
    end if;
  end if;

  v_total := greatest(v_subtotal + v_tax + v_fine - v_discount, 0);
  v_deadline := greatest(v_slot.starts_at, now()) + make_interval(mins => v_settings.pickup_deadline_minutes);

  insert into public.orders (
    id, shop_id, customer_id, status, payment_method, payment_status,
    pickup_slot_id, pickup_deadline,
    subtotal_paise, tax_paise, discount_paise, fine_paise, total_paise,
    idempotency_key
  ) values (
    v_order_id, p_shop_id, v_uid, 'pending_confirmation', p_payment_method, 'unpaid',
    p_pickup_slot_id, v_deadline,
    v_subtotal, v_tax, v_discount, v_fine, v_total,
    trim(p_idempotency_key)
  )
  returning * into v_order;

  -- Insert order_items, reserve inventory, write movements
  for v_line in
    select
      (elem ->> 'product_id')::uuid as product_id,
      (elem ->> 'quantity')::numeric(12,3) as quantity
    from jsonb_array_elements(p_lines) as elem
    order by (elem ->> 'product_id')::uuid
  loop
    select * into v_prod from public.products where id = v_line.product_id;
    v_line_total := round(v_prod.price_paise * v_line.quantity)::integer;

    insert into public.order_items (order_id, product_id, quantity, unit, unit_price_paise, line_total_paise)
    values (v_order_id, v_prod.id, v_line.quantity, v_prod.unit, v_prod.price_paise, v_line_total);

    update public.inventory
    set reserved_qty = reserved_qty + v_line.quantity,
        updated_at = now()
    where product_id = v_prod.id;

    insert into public.inventory_movements (
      shop_id, product_id, type, qty_change_physical, qty_change_reserved,
      reference_type, reference_id, actor_id, note
    ) values (
      p_shop_id, v_prod.id, 'reserve', 0, v_line.quantity,
      'order', v_order_id, v_uid, 'Reserved for online pickup order'
    );

    perform private.notify_low_stock_if_needed(v_prod.id);
  end loop;

  if v_fine > 0 then
    update public.no_show_ledger
    set settled_by_order_id = v_order_id
    where customer_id = v_uid
      and shop_id = p_shop_id
      and is_waived = false
      and settled_by_order_id is null;
  end if;

  -- Generate pickup token (32 random bytes, base64url) and 6-digit PIN from CSPRNG (Section 13)
  v_raw_token := replace(replace(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+', '-'), '/', '_');
  v_pin_bytes := extensions.gen_random_bytes(4);
  v_pin_num := (
    (get_byte(v_pin_bytes, 0)::bigint << 24)
    + (get_byte(v_pin_bytes, 1)::bigint << 16)
    + (get_byte(v_pin_bytes, 2)::bigint << 8)
    + get_byte(v_pin_bytes, 3)::bigint
  ) % 1000000;
  v_pin := lpad(v_pin_num::text, 6, '0');

  v_token_hash := encode(extensions.digest(v_raw_token, 'sha256'), 'hex');
  v_pin_hash := encode(extensions.digest(v_pin, 'sha256'), 'hex');

  insert into public.pickup_tokens (order_id, token_hash, pin_hash, expires_at)
  values (v_order_id, v_token_hash, v_pin_hash, v_deadline);

  -- Notifications
  perform private.notify_order_event(
    v_uid,
    v_order_id,
    format('Order placed at %s. Waiting for shopkeeper confirmation. Pickup PIN: %s', v_shop.name, v_pin),
    true
  );

  for v_member in
    select profile_id from public.shop_members where shop_id = p_shop_id
  loop
    insert into public.notifications (recipient_profile_id, order_id, channel, body)
    values (
      v_member.profile_id,
      v_order_id,
      'in_app',
      format('New pickup order received (#%s) for Rs. %s.', left(v_order_id::text, 8), round(v_total / 100.0, 2)::text)
    );
  end loop;

  select coalesce(jsonb_agg(to_jsonb(oi)), '[]'::jsonb) into v_existing_items
  from public.order_items oi where oi.order_id = v_order_id;

  return jsonb_build_object(
    'idempotent', false,
    'order', to_jsonb(v_order),
    'items', v_existing_items,
    'pickup_token', v_raw_token,
    'pickup_pin', v_pin
  );
end;
$$;

-- 6. counter_sale (Section 7.4)
create or replace function public.counter_sale(
  p_shop_id uuid,
  p_lines jsonb,
  p_payment_method public.payment_method default 'pay_at_shop'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_settings public.shop_settings;
  v_bill_id uuid := gen_random_uuid();
  v_bill_number integer;
  v_line record;
  v_prod record;
  v_inv record;
  v_qty numeric(12,3);
  v_avail numeric(12,3);
  v_line_total integer;
  v_subtotal integer := 0;
  v_tax integer := 0;
  v_total integer := 0;
  v_bill public.bills;
  v_items jsonb;
  v_shortages jsonb := '[]'::jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  if not exists (
    select 1 from public.shop_members where shop_id = p_shop_id and profile_id = v_uid
  ) then
    raise exception 'FORBIDDEN: Not a member of this shop';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'EMPTY_BILL: At least one item is required';
  end if;

  for v_line in
    select
      (elem ->> 'product_id')::uuid as product_id,
      elem ->> 'quantity' as raw_qty
    from jsonb_array_elements(p_lines) as elem
  loop
    if v_line.product_id is null then
      raise exception 'INVALID_PRODUCT: Product ID is required';
    end if;
    if v_line.raw_qty is null or v_line.raw_qty !~ '^\d+(\.\d{1,3})?$' then
      raise exception 'INVALID_QUANTITY: Quantity must be a positive number';
    end if;
    v_qty := v_line.raw_qty::numeric(12,3);
    if v_qty <= 0 or v_qty > 999 then
      raise exception 'INVALID_QUANTITY: Quantity must be greater than 0 and at most 999';
    end if;
  end loop;

  if (
    select count(*) <> count(distinct (elem ->> 'product_id'))
    from jsonb_array_elements(p_lines) as elem
  ) then
    raise exception 'DUPLICATE_PRODUCTS: Combine duplicate items before billing';
  end if;

  -- Lock shop row for sequential bill_number
  perform 1 from public.shops where id = p_shop_id for update;
  select * into v_settings from public.shop_settings where shop_id = p_shop_id;

  -- Lock inventory in product_id order
  for v_line in
    select
      (elem ->> 'product_id')::uuid as product_id,
      (elem ->> 'quantity')::numeric(12,3) as quantity
    from jsonb_array_elements(p_lines) as elem
    order by (elem ->> 'product_id')::uuid
  loop
    select * into v_prod from public.products where id = v_line.product_id and shop_id = p_shop_id;
    if not found or v_prod.is_archived then
      raise exception 'PRODUCT_UNAVAILABLE: Product % is unknown or archived in this shop', v_line.product_id;
    end if;

    select * into v_inv from public.inventory where product_id = v_line.product_id for update;
    v_avail := v_inv.physical_qty - v_inv.reserved_qty;
    if v_line.quantity > v_avail then
      v_shortages := v_shortages || jsonb_build_object(
        'product_id', v_prod.id,
        'name', v_prod.name,
        'requested', v_line.quantity,
        'available', v_avail
      );
    end if;

    v_line_total := round(v_prod.price_paise * v_line.quantity)::integer;
    v_subtotal := v_subtotal + v_line_total;
  end loop;

  if jsonb_array_length(v_shortages) > 0 then
    raise exception 'INSUFFICIENT_STOCK: %', v_shortages::text;
  end if;

  v_tax := round(v_subtotal * (coalesce(v_settings.tax_percent, 0) / 100.0))::integer;
  v_total := v_subtotal + v_tax;

  select coalesce(max(bill_number), 0) + 1 into v_bill_number
  from public.bills
  where shop_id = p_shop_id;

  insert into public.bills (
    id, shop_id, bill_number, source, order_id,
    subtotal_paise, tax_paise, discount_paise, fine_paise, total_paise,
    payment_method, payment_status, created_by
  ) values (
    v_bill_id, p_shop_id, v_bill_number, 'counter', null,
    v_subtotal, v_tax, 0, 0, v_total,
    p_payment_method, 'paid', v_uid
  )
  returning * into v_bill;

  for v_line in
    select
      (elem ->> 'product_id')::uuid as product_id,
      (elem ->> 'quantity')::numeric(12,3) as quantity
    from jsonb_array_elements(p_lines) as elem
    order by (elem ->> 'product_id')::uuid
  loop
    select * into v_prod from public.products where id = v_line.product_id;
    v_line_total := round(v_prod.price_paise * v_line.quantity)::integer;

    insert into public.bill_items (bill_id, product_id, quantity, unit, unit_price_paise, line_total_paise)
    values (v_bill_id, v_prod.id, v_line.quantity, v_prod.unit, v_prod.price_paise, v_line_total);

    update public.inventory
    set physical_qty = physical_qty - v_line.quantity,
        updated_at = now()
    where product_id = v_prod.id;

    insert into public.inventory_movements (
      shop_id, product_id, type, qty_change_physical, qty_change_reserved,
      reference_type, reference_id, actor_id, note
    ) values (
      p_shop_id, v_prod.id, 'sale_counter', -v_line.quantity, 0,
      'bill', v_bill_id, v_uid, format('Counter bill #%s', v_bill_number)
    );

    perform private.notify_low_stock_if_needed(v_prod.id);
  end loop;

  select coalesce(jsonb_agg(to_jsonb(bi)), '[]'::jsonb) into v_items
  from public.bill_items bi where bi.bill_id = v_bill_id;

  return jsonb_build_object('bill', to_jsonb(v_bill), 'items', v_items);
end;
$$;

-- 7. adjust_inventory (Section 7.4)
create or replace function public.adjust_inventory(
  p_product_id uuid,
  p_delta numeric,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prod public.products;
  v_inv public.inventory;
  v_new_physical numeric(12,3);
  v_type public.movement_type;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  if p_delta is null or p_delta = 0 or abs(p_delta) > 99999 then
    raise exception 'INVALID_DELTA: Quantity adjustment must be non-zero and reasonable';
  end if;

  if p_reason is null or length(trim(p_reason)) < 2 then
    raise exception 'REASON_REQUIRED: Adjustment reason is required';
  end if;

  select * into v_prod from public.products where id = p_product_id;
  if not found then
    raise exception 'PRODUCT_NOT_FOUND: Product does not exist';
  end if;

  if not exists (
    select 1 from public.shop_members where shop_id = v_prod.shop_id and profile_id = v_uid
  ) then
    raise exception 'FORBIDDEN: Not a member of this shop';
  end if;

  select * into v_inv from public.inventory where product_id = p_product_id for update;
  if not found then
    raise exception 'INVENTORY_MISSING: Inventory record not found';
  end if;

  v_new_physical := v_inv.physical_qty + p_delta;
  if v_new_physical < 0 then
    raise exception 'NEGATIVE_STOCK: Physical stock cannot drop below zero';
  end if;

  if v_new_physical < v_inv.reserved_qty then
    raise exception 'BELOW_RESERVED_STOCK: Physical stock (%) cannot drop below reserved stock (%)', v_new_physical, v_inv.reserved_qty;
  end if;

  v_type := case when p_delta > 0 then 'adjustment_add'::public.movement_type else 'adjustment_remove'::public.movement_type end;

  update public.inventory
  set physical_qty = v_new_physical,
      updated_at = now()
  where product_id = p_product_id
  returning * into v_inv;

  insert into public.inventory_movements (
    shop_id, product_id, type, qty_change_physical, qty_change_reserved,
    reference_type, reference_id, actor_id, note
  ) values (
    v_prod.shop_id, p_product_id, v_type, p_delta, 0,
    'manual_adjustment', p_product_id, v_uid, trim(p_reason)
  );

  perform private.notify_low_stock_if_needed(p_product_id);

  return jsonb_build_object('inventory', to_jsonb(v_inv));
end;
$$;

-- 8. complete_pickup (Section 7.4)
create or replace function public.complete_pickup(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_token public.pickup_tokens;
  v_shop public.shops;
  v_item record;
  v_bill_id uuid := gen_random_uuid();
  v_bill_number integer;
  v_bill public.bills;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND: Order does not exist';
  end if;

  if not exists (
    select 1 from public.shop_members where shop_id = v_order.shop_id and profile_id = v_uid
  ) then
    raise exception 'FORBIDDEN: Not a member of this shop';
  end if;

  select * into v_token from public.pickup_tokens where order_id = p_order_id for update;
  if not found then
    raise exception 'TOKEN_MISSING: Pickup token missing for this order';
  end if;

  if v_token.used_at is not null or v_order.status = 'picked_up' then
    raise exception 'ALREADY_USED: Already used';
  end if;

  if v_order.status <> 'ready_for_pickup' then
    raise exception 'ORDER_NOT_READY: Order status is %, expected ready_for_pickup', v_order.status;
  end if;

  if v_order.pickup_deadline < now() then
    raise exception 'TOKEN_EXPIRED: Pickup deadline has passed';
  end if;

  select * into v_shop from public.shops where id = v_order.shop_id for update;

  update public.pickup_tokens
  set used_at = now()
  where id = v_token.id;

  -- Lock inventory in product_id order and convert reserved to physical sale
  for v_item in
    select * from public.order_items where order_id = p_order_id order by product_id
  loop
    perform 1 from public.inventory where product_id = v_item.product_id for update;

    update public.inventory
    set reserved_qty = reserved_qty - v_item.quantity,
        physical_qty = physical_qty - v_item.quantity,
        updated_at = now()
    where product_id = v_item.product_id;

    insert into public.inventory_movements (
      shop_id, product_id, type, qty_change_physical, qty_change_reserved,
      reference_type, reference_id, actor_id, note
    ) values (
      v_order.shop_id, v_item.product_id, 'sale_pickup', -v_item.quantity, -v_item.quantity,
      'order', p_order_id, v_uid, 'Completed pickup order'
    );
  end loop;

  select coalesce(max(bill_number), 0) + 1 into v_bill_number
  from public.bills where shop_id = v_order.shop_id;

  insert into public.bills (
    id, shop_id, bill_number, source, order_id,
    subtotal_paise, tax_paise, discount_paise, fine_paise, total_paise,
    payment_method, payment_status, created_by
  ) values (
    v_bill_id, v_order.shop_id, v_bill_number, 'pickup', p_order_id,
    v_order.subtotal_paise, v_order.tax_paise, v_order.discount_paise, v_order.fine_paise, v_order.total_paise,
    v_order.payment_method, 'paid', v_uid
  )
  returning * into v_bill;

  insert into public.bill_items (bill_id, product_id, quantity, unit, unit_price_paise, line_total_paise)
  select v_bill_id, oi.product_id, oi.quantity, oi.unit, oi.unit_price_paise, oi.line_total_paise
  from public.order_items oi
  where oi.order_id = p_order_id;

  update public.orders
  set status = 'picked_up',
      payment_status = 'paid',
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  perform private.notify_order_event(
    v_order.customer_id,
    p_order_id,
    format('Your order at %s has been picked up. Bill #%s generated. Thank you!', v_shop.name, v_bill_number),
    true
  );

  return jsonb_build_object('order', to_jsonb(v_order), 'bill', to_jsonb(v_bill));
end;
$$;

-- 9. set_order_status (Section 7.4)
create or replace function public.set_order_status(
  p_order_id uuid,
  p_status public.order_status
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_shop public.shops;
  v_valid boolean := false;
  v_msg text;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND: Order does not exist';
  end if;

  if not exists (
    select 1 from public.shop_members where shop_id = v_order.shop_id and profile_id = v_uid
  ) then
    raise exception 'FORBIDDEN: Not a member of this shop';
  end if;

  if v_order.status = 'pending_confirmation' and p_status = 'accepted' then
    v_valid := true;
  elsif v_order.status = 'accepted' and p_status = 'preparing' then
    v_valid := true;
  elsif v_order.status = 'preparing' and p_status = 'ready_for_pickup' then
    v_valid := true;
  elsif v_order.status = 'ready_for_pickup' and p_status = 'picked_up' then
    return public.complete_pickup(p_order_id);
  end if;

  if not v_valid then
    raise exception 'INVALID_STATUS_TRANSITION: Cannot transition from % to %', v_order.status, p_status;
  end if;

  update public.orders
  set status = p_status,
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  select * into v_shop from public.shops where id = v_order.shop_id;

  v_msg := case p_status
    when 'accepted' then format('%s accepted your order! Your pickup QR and PIN are ready.', v_shop.name)
    when 'preparing' then format('%s is packing your order now.', v_shop.name)
    when 'ready_for_pickup' then format('Your order at %s is ready for pickup! Show your QR or PIN at the counter.', v_shop.name)
    else format('Order status updated to %s.', p_status)
  end;

  perform private.notify_order_event(v_order.customer_id, p_order_id, v_msg, true);

  return jsonb_build_object('order', to_jsonb(v_order));
end;
$$;

-- 10. cancel_order (Section 7.4)
create or replace function public.cancel_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_shop public.shops;
  v_item record;
  v_member record;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND: Order does not exist';
  end if;

  if v_order.customer_id <> v_uid and not exists (
    select 1 from public.shop_members where shop_id = v_order.shop_id and profile_id = v_uid
  ) then
    raise exception 'FORBIDDEN: Not authorized to cancel this order';
  end if;

  if v_order.status in ('picked_up', 'cancelled', 'expired') then
    raise exception 'ORDER_FINALIZED: Cannot cancel order in % state', v_order.status;
  end if;

  for v_item in
    select * from public.order_items where order_id = p_order_id order by product_id
  loop
    perform 1 from public.inventory where product_id = v_item.product_id for update;

    update public.inventory
    set reserved_qty = reserved_qty - v_item.quantity,
        updated_at = now()
    where product_id = v_item.product_id;

    insert into public.inventory_movements (
      shop_id, product_id, type, qty_change_physical, qty_change_reserved,
      reference_type, reference_id, actor_id, note
    ) values (
      v_order.shop_id, v_item.product_id, 'cancel_release', 0, -v_item.quantity,
      'order', p_order_id, v_uid, 'Stock released on cancellation'
    );
  end loop;

  if v_order.payment_method = 'online_simulated' and v_order.payment_status = 'paid' then
    update public.payments
    set status = 'refunded_demo'
    where order_id = p_order_id and status = 'succeeded';

    update public.orders
    set status = 'cancelled',
        payment_status = 'refunded_demo',
        updated_at = now()
    where id = p_order_id
    returning * into v_order;
  else
    update public.orders
    set status = 'cancelled',
        updated_at = now()
    where id = p_order_id
    returning * into v_order;
  end if;

  select * into v_shop from public.shops where id = v_order.shop_id;

  perform private.notify_order_event(
    v_order.customer_id,
    p_order_id,
    format('Order #%s at %s was cancelled.%s',
      left(p_order_id::text, 8),
      v_shop.name,
      case when v_order.payment_status = 'refunded_demo' then ' Refund (demo) marked.' else '' end
    ),
    true
  );

  for v_member in
    select profile_id from public.shop_members where shop_id = v_order.shop_id
  loop
    insert into public.notifications (recipient_profile_id, order_id, channel, body)
    values (
      v_member.profile_id,
      p_order_id,
      'in_app',
      format('Order #%s was cancelled and reserved stock released.', left(p_order_id::text, 8))
    );
  end loop;

  return jsonb_build_object('order', to_jsonb(v_order));
end;
$$;

-- 11. expire_orders (Section 7.4 - called by pg_cron every 5 minutes)
create or replace function public.expire_orders()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order record;
  v_item record;
  v_shop_name text;
  v_expired_count integer := 0;
  v_remind record;
begin
  -- Send reminder for orders nearing pickup_deadline (within 30 mins) if not already sent
  for v_remind in
    select o.id, o.customer_id, s.name as shop_name, o.pickup_deadline
    from public.orders o
    join public.shops s on s.id = o.shop_id
    where o.status = 'ready_for_pickup'
      and o.pickup_deadline between now() and now() + interval '30 minutes'
      and not exists (
        select 1 from public.notifications n
        where n.order_id = o.id and n.body ilike 'Pickup reminder:%'
      )
  loop
    perform private.notify_order_event(
      v_remind.customer_id,
      v_remind.id,
      format('Pickup reminder: Collect your order from %s before deadline.', v_remind.shop_name),
      true
    );
  end loop;

  -- Expire orders past pickup_deadline
  for v_order in
    select *
    from public.orders
    where status in ('pending_confirmation', 'accepted', 'preparing', 'ready_for_pickup')
      and pickup_deadline < now()
    order by id
    for update skip locked
  loop
    for v_item in
      select * from public.order_items where order_id = v_order.id order by product_id
    loop
      perform 1 from public.inventory where product_id = v_item.product_id for update;

      update public.inventory
      set reserved_qty = reserved_qty - v_item.quantity,
          updated_at = now()
      where product_id = v_item.product_id;

      insert into public.inventory_movements (
        shop_id, product_id, type, qty_change_physical, qty_change_reserved,
        reference_type, reference_id, actor_id, note
      ) values (
        v_order.shop_id, v_item.product_id, 'expiry_release', 0, -v_item.quantity,
        'order', v_order.id, null, 'Stock released on pickup expiry'
      );
    end loop;

    update public.orders
    set status = 'expired',
        updated_at = now()
    where id = v_order.id;

    insert into public.no_show_ledger (customer_id, shop_id, order_id)
    values (v_order.customer_id, v_order.shop_id, v_order.id)
    on conflict (order_id) do nothing;

    select name into v_shop_name from public.shops where id = v_order.shop_id;

    perform private.notify_order_event(
      v_order.customer_id,
      v_order.id,
      format('Your order #%s at %s expired because pickup deadline passed. Reserved stock was released.', left(v_order.id::text, 8), v_shop_name),
      true
    );

    v_expired_count := v_expired_count + 1;
  end loop;

  return jsonb_build_object('expired_count', v_expired_count);
end;
$$;

-- 12. verify_pickup (Section 7.4 & 13)
create or replace function public.verify_pickup(
  p_shop_id uuid,
  p_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_recent_attempts integer;
  v_hash text;
  v_token public.pickup_tokens;
  v_order public.orders;
  v_customer public.profiles;
  v_items jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  if not exists (
    select 1 from public.shop_members where shop_id = p_shop_id and profile_id = v_uid
  ) then
    raise exception 'FORBIDDEN: Not a member of this shop';
  end if;

  -- Rate limit per shop per minute
  insert into public.pickup_verify_attempts (shop_id) values (p_shop_id);
  delete from public.pickup_verify_attempts where attempted_at < now() - interval '10 minutes';

  select count(*)::integer into v_recent_attempts
  from public.pickup_verify_attempts
  where shop_id = p_shop_id
    and attempted_at >= now() - interval '1 minute';

  if v_recent_attempts > 20 then
    raise exception 'RATE_LIMITED: Too many verification attempts. Please wait a minute.';
  end if;

  if p_code is null or length(trim(p_code)) = 0 then
    raise exception 'INVALID_CODE: Enter a pickup PIN or scan QR token';
  end if;

  v_hash := encode(extensions.digest(trim(p_code), 'sha256'), 'hex');

  select pt.* into v_token
  from public.pickup_tokens pt
  join public.orders o on o.id = pt.order_id
  where o.shop_id = p_shop_id
    and (pt.token_hash = v_hash or pt.pin_hash = v_hash)
  order by pt.created_at desc
  limit 1;

  if not found then
    raise exception 'INVALID_CODE: Code not found for this shop';
  end if;

  select * into v_order from public.orders where id = v_token.order_id;

  if v_token.used_at is not null or v_order.status = 'picked_up' then
    raise exception 'ALREADY_USED: Already used';
  end if;

  if v_token.expires_at < now() or v_order.status = 'expired' then
    raise exception 'TOKEN_EXPIRED: Pickup token has expired';
  end if;

  if v_order.status <> 'ready_for_pickup' then
    raise exception 'ORDER_NOT_READY: Order is currently %, not ready for pickup', v_order.status;
  end if;

  select * into v_customer from public.profiles where id = v_order.customer_id;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'product_id', oi.product_id,
      'name', p.name,
      'variant', p.variant,
      'quantity', oi.quantity,
      'unit', oi.unit,
      'unit_price_paise', oi.unit_price_paise,
      'line_total_paise', oi.line_total_paise
    )
  ), '[]'::jsonb) into v_items
  from public.order_items oi
  join public.products p on p.id = oi.product_id
  where oi.order_id = v_order.id;

  return jsonb_build_object(
    'order', to_jsonb(v_order),
    'customer', jsonb_build_object('id', v_customer.id, 'full_name', v_customer.full_name, 'phone', v_customer.phone),
    'items', v_items
  );
end;
$$;

-- 13. confirm_cash_payment (Section 7.4)
create or replace function public.confirm_cash_payment(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND: Order does not exist';
  end if;

  if not exists (
    select 1 from public.shop_members where shop_id = v_order.shop_id and profile_id = v_uid
  ) then
    raise exception 'FORBIDDEN: Not a member of this shop';
  end if;

  if v_order.payment_method <> 'pay_at_shop' then
    raise exception 'INVALID_PAYMENT_METHOD: Cash collection applies only to pay-at-shop orders';
  end if;

  if v_order.status in ('cancelled', 'expired') then
    raise exception 'ORDER_FINALIZED: Cannot record cash payment for % order', v_order.status;
  end if;

  if v_order.payment_status = 'paid' then
    return jsonb_build_object('order', to_jsonb(v_order), 'already_paid', true);
  end if;

  update public.orders
  set payment_status = 'paid',
      updated_at = now()
  where id = p_order_id
  returning * into v_order;

  update public.bills
  set payment_status = 'paid'
  where order_id = p_order_id;

  insert into public.payments (order_id, provider, reference, amount_paise, status, is_demo)
  values (
    p_order_id,
    'cash',
    'CASH-' || replace(gen_random_uuid()::text, '-', ''),
    v_order.total_paise,
    'succeeded',
    false
  );

  return jsonb_build_object('order', to_jsonb(v_order), 'already_paid', false);
end;
$$;

-- 14. process_simulated_payment (Section 9.6 & 12)
create or replace function public.process_simulated_payment(
  p_order_id uuid,
  p_outcome text default 'succeeded'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_order public.orders;
  v_payment public.payments;
  v_ref text;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  if p_outcome not in ('succeeded', 'failed') then
    raise exception 'INVALID_OUTCOME: Payment outcome must be succeeded or failed';
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND: Order does not exist';
  end if;

  if v_order.customer_id <> v_uid then
    raise exception 'FORBIDDEN: Only the customer can pay for this order';
  end if;

  if v_order.payment_method <> 'online_simulated' then
    raise exception 'INVALID_PAYMENT_METHOD: Order is pay_at_shop';
  end if;

  if v_order.status in ('cancelled', 'expired') then
    raise exception 'ORDER_FINALIZED: Cannot pay for % order', v_order.status;
  end if;

  if v_order.payment_status = 'paid' then
    raise exception 'ALREADY_PAID: Order is already marked paid';
  end if;

  v_ref := 'DEMO-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 12));

  insert into public.payments (order_id, provider, reference, amount_paise, status, is_demo)
  values (p_order_id, 'simulated', v_ref, v_order.total_paise, p_outcome, true)
  returning * into v_payment;

  if p_outcome = 'succeeded' then
    update public.orders
    set payment_status = 'paid',
        updated_at = now()
    where id = p_order_id
    returning * into v_order;
  end if;

  return jsonb_build_object('order', to_jsonb(v_order), 'payment', to_jsonb(v_payment));
end;
$$;

-- 15. get_shop_queue_estimate (Section 9.4)
create or replace function public.get_shop_queue_estimate(p_shop_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_active_count integer;
  v_avg_prep integer;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  select avg_prep_minutes into v_avg_prep from public.shop_settings where shop_id = p_shop_id;
  v_avg_prep := coalesce(v_avg_prep, 15);

  select count(*)::integer into v_active_count
  from public.orders
  where shop_id = p_shop_id
    and status in ('pending_confirmation', 'accepted', 'preparing');

  return jsonb_build_object(
    'active_queue_count', v_active_count,
    'avg_prep_minutes', v_avg_prep,
    'estimated_wait_minutes', greatest(v_avg_prep, v_active_count * greatest(round(v_avg_prep / 2.0)::integer, 5))
  );
end;
$$;

-- 16. get_shop_analytics (Section 15: completed sales only, every number from SQL)
create or replace function public.get_shop_analytics(p_shop_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_daily_paise bigint;
  v_weekly_paise bigint;
  v_monthly_paise bigint;
  v_total_orders integer;
  v_completed_orders integer;
  v_cancelled_orders integer;
  v_expired_orders integer;
  v_pending_orders integer;
  v_preparing_orders integer;
  v_ready_orders integer;
  v_demo_paid_count integer;
  v_demo_paid_paise bigint;
  v_cash_paid_count integer;
  v_cash_paid_paise bigint;
  v_low_stock_count integer;
  v_top_products jsonb;
  v_low_stock_items jsonb;
  v_daily_series jsonb;
begin
  if v_uid is null then
    raise exception 'UNAUTHORIZED: Sign in required';
  end if;

  if not exists (
    select 1 from public.shop_members where shop_id = p_shop_id and profile_id = v_uid
  ) then
    raise exception 'FORBIDDEN: Not a member of this shop';
  end if;

  -- Completed sales only (bills = counter sales + picked_up orders)
  select
    coalesce(sum(case when created_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' then total_paise else 0 end), 0)::bigint,
    coalesce(sum(case when created_at >= now() - interval '7 days' then total_paise else 0 end), 0)::bigint,
    coalesce(sum(case when created_at >= now() - interval '30 days' then total_paise else 0 end), 0)::bigint
  into v_daily_paise, v_weekly_paise, v_monthly_paise
  from public.bills
  where shop_id = p_shop_id;

  select
    count(*)::integer,
    count(*) filter (where status = 'picked_up')::integer,
    count(*) filter (where status = 'cancelled')::integer,
    count(*) filter (where status = 'expired')::integer,
    count(*) filter (where status = 'pending_confirmation')::integer,
    count(*) filter (where status in ('accepted', 'preparing'))::integer,
    count(*) filter (where status = 'ready_for_pickup')::integer
  into v_total_orders, v_completed_orders, v_cancelled_orders, v_expired_orders,
       v_pending_orders, v_preparing_orders, v_ready_orders
  from public.orders
  where shop_id = p_shop_id;

  -- Payment collection counted separately & demo labelled
  select
    count(*) filter (where payment_method = 'online_simulated' and payment_status = 'paid')::integer,
    coalesce(sum(total_paise) filter (where payment_method = 'online_simulated' and payment_status = 'paid'), 0)::bigint,
    count(*) filter (where payment_method = 'pay_at_shop' and payment_status = 'paid')::integer,
    coalesce(sum(total_paise) filter (where payment_method = 'pay_at_shop' and payment_status = 'paid'), 0)::bigint
  into v_demo_paid_count, v_demo_paid_paise, v_cash_paid_count, v_cash_paid_paise
  from public.bills
  where shop_id = p_shop_id;

  -- Top-selling products by quantity from completed sales (bill_items)
  select coalesce(jsonb_agg(t), '[]'::jsonb) into v_top_products
  from (
    select
      p.id as product_id,
      p.name,
      p.variant,
      p.unit,
      sum(bi.quantity)::numeric(12,3) as total_qty,
      sum(bi.line_total_paise)::bigint as total_paise
    from public.bill_items bi
    join public.bills b on b.id = bi.bill_id
    join public.products p on p.id = bi.product_id
    where b.shop_id = p_shop_id
    group by p.id, p.name, p.variant, p.unit
    order by total_qty desc
    limit 10
  ) t;

  -- Low stock products
  select count(*)::integer into v_low_stock_count
  from public.inventory i
  join public.products p on p.id = i.product_id
  where p.shop_id = p_shop_id
    and p.is_archived = false
    and (i.physical_qty - i.reserved_qty) <= i.low_stock_threshold;

  select coalesce(jsonb_agg(t), '[]'::jsonb) into v_low_stock_items
  from (
    select
      p.id as product_id,
      p.name,
      p.variant,
      p.unit,
      i.physical_qty,
      i.reserved_qty,
      (i.physical_qty - i.reserved_qty)::numeric(12,3) as available_qty,
      i.low_stock_threshold
    from public.inventory i
    join public.products p on p.id = i.product_id
    where p.shop_id = p_shop_id
      and p.is_archived = false
      and (i.physical_qty - i.reserved_qty) <= i.low_stock_threshold
    order by (i.physical_qty - i.reserved_qty) asc
    limit 20
  ) t;

  -- 7-day completed sales series for analytics chart (IST dates)
  select coalesce(jsonb_agg(d order by d.day), '[]'::jsonb) into v_daily_series
  from (
    select
      to_char(days.day, 'DD Mon') as label,
      days.day as day,
      coalesce(sum(b.total_paise), 0)::bigint as total_paise,
      count(b.id)::integer as bill_count
    from generate_series(
      (now() at time zone 'Asia/Kolkata')::date - interval '6 days',
      (now() at time zone 'Asia/Kolkata')::date,
      interval '1 day'
    ) as days(day)
    left join public.bills b
      on b.shop_id = p_shop_id
      and (b.created_at at time zone 'Asia/Kolkata')::date = days.day::date
    group by days.day
  ) d;

  return jsonb_build_object(
    'sales', jsonb_build_object(
      'daily_paise', v_daily_paise,
      'weekly_paise', v_weekly_paise,
      'monthly_paise', v_monthly_paise
    ),
    'orders', jsonb_build_object(
      'total', v_total_orders,
      'completed', v_completed_orders,
      'cancelled', v_cancelled_orders,
      'expired', v_expired_orders,
      'pending', v_pending_orders,
      'preparing', v_preparing_orders,
      'ready', v_ready_orders
    ),
    'payments', jsonb_build_object(
      'demo_online_count', v_demo_paid_count,
      'demo_online_paise', v_demo_paid_paise,
      'cash_count', v_cash_paid_count,
      'cash_paise', v_cash_paid_paise
    ),
    'low_stock_count', v_low_stock_count,
    'low_stock_items', v_low_stock_items,
    'top_products', v_top_products,
    'daily_series', v_daily_series
  );
end;
$$;

-- Explicit execute grants (least privilege)
revoke all on function public.create_shop_with_setup(text, text, text, text, text, text, text, jsonb, integer, integer, integer, numeric, boolean, integer, integer, numeric) from public, anon;
grant execute on function public.create_shop_with_setup(text, text, text, text, text, text, text, jsonb, integer, integer, integer, numeric, boolean, integer, integer, numeric) to authenticated;

revoke all on function public.create_product_with_inventory(uuid, uuid, text, text, text, public.unit_type, integer, numeric, numeric, text) from public, anon;
grant execute on function public.create_product_with_inventory(uuid, uuid, text, text, text, public.unit_type, integer, numeric, numeric, text) to authenticated;

revoke all on function public.get_customer_fine_status(uuid) from public, anon;
grant execute on function public.get_customer_fine_status(uuid) to authenticated;

revoke all on function public.waive_customer_fine(uuid, uuid) from public, anon;
grant execute on function public.waive_customer_fine(uuid, uuid) to authenticated;

revoke all on function public.place_order(uuid, jsonb, uuid, public.payment_method, text, boolean) from public, anon;
grant execute on function public.place_order(uuid, jsonb, uuid, public.payment_method, text, boolean) to authenticated;

revoke all on function public.counter_sale(uuid, jsonb, public.payment_method) from public, anon;
grant execute on function public.counter_sale(uuid, jsonb, public.payment_method) to authenticated;

revoke all on function public.adjust_inventory(uuid, numeric, text) from public, anon;
grant execute on function public.adjust_inventory(uuid, numeric, text) to authenticated;

revoke all on function public.complete_pickup(uuid) from public, anon;
grant execute on function public.complete_pickup(uuid) to authenticated;

revoke all on function public.set_order_status(uuid, public.order_status) from public, anon;
grant execute on function public.set_order_status(uuid, public.order_status) to authenticated;

revoke all on function public.cancel_order(uuid) from public, anon;
grant execute on function public.cancel_order(uuid) to authenticated;

revoke all on function public.expire_orders() from public, anon, authenticated;

revoke all on function public.verify_pickup(uuid, text) from public, anon;
grant execute on function public.verify_pickup(uuid, text) to authenticated;

revoke all on function public.confirm_cash_payment(uuid) from public, anon;
grant execute on function public.confirm_cash_payment(uuid) to authenticated;

revoke all on function public.process_simulated_payment(uuid, text) from public, anon;
grant execute on function public.process_simulated_payment(uuid, text) to authenticated;

revoke all on function public.get_shop_queue_estimate(uuid) from public, anon;
grant execute on function public.get_shop_queue_estimate(uuid) to authenticated;

revoke all on function public.get_shop_analytics(uuid) from public, anon;
grant execute on function public.get_shop_analytics(uuid) to authenticated;

-- Schedule pg_cron every 5 minutes (Section 7.6)
do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id from cron.job where jobname = 'dukaandaar_expire_orders';
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;
  perform cron.schedule('dukaandaar_expire_orders', '*/5 * * * *', 'select public.expire_orders();');
end;
$$;
