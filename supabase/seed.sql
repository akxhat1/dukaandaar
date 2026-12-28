-- seed.sql
-- Seeds 3 shopkeepers, 2 customers, 3 shops, categories, settings, pickup slots, 30 products,
-- inventory (including low stock, unavailable, and reserved items), and 1 sample active order.
-- Test password for all seeded accounts: DukaanTest@2026

do $$
declare
  v_pass_hash text := extensions.crypt('DukaanTest@2026', extensions.gen_salt('bf'));

  v_sk1 uuid := '11111111-1111-4111-8111-111111111101';
  v_sk2 uuid := '11111111-1111-4111-8111-111111111102';
  v_sk3 uuid := '11111111-1111-4111-8111-111111111103';
  v_cu1 uuid := '22222222-2222-4222-8222-222222222201';
  v_cu2 uuid := '22222222-2222-4222-8222-222222222202';

  v_shop1 uuid := '33333333-3333-4333-8333-333333333301';
  v_shop2 uuid := '33333333-3333-4333-8333-333333333302';
  v_shop3 uuid := '33333333-3333-4333-8333-333333333303';

  v_cat1_staples uuid := '44444444-4444-4444-8444-444444444401';
  v_cat1_oils    uuid := '44444444-4444-4444-8444-444444444402';
  v_cat1_care    uuid := '44444444-4444-4444-8444-444444444403';
  v_cat1_snacks  uuid := '44444444-4444-4444-8444-444444444404';
  v_cat2_milk    uuid := '44444444-4444-4444-8444-444444444405';
  v_cat2_dairy   uuid := '44444444-4444-4444-8444-444444444406';
  v_cat3_veg     uuid := '44444444-4444-4444-8444-444444444407';
  v_cat3_fruit   uuid := '44444444-4444-4444-8444-444444444408';

  v_slot1 uuid := '55555555-5555-4555-8555-555555555501';
  v_biscuit_id uuid := '66666666-6666-4666-8666-666666666610';
  v_seed_order_id uuid := '77777777-7777-4777-8777-777777777701';

  v_u record;
  v_i integer;
  v_base_time timestamptz := date_trunc('hour', now()) + interval '1 hour';
begin
  -- 1. Create auth.users & auth.identities (on_auth_user_created trigger creates public.profiles)
  for v_u in
    select * from (values
      (v_sk1, 'ramesh.kirana@dukaandaar.test', 'Ramesh Gupta', 'shopkeeper', '+919810111223'),
      (v_sk2, 'kavita.dairy@dukaandaar.test',  'Kavita Yadav', 'shopkeeper', '+919810122334'),
      (v_sk3, 'arjun.grocer@dukaandaar.test',  'Arjun Nair',   'shopkeeper', '+919810133445'),
      (v_cu1, 'ananya.customer@dukaandaar.test', 'Ananya Sharma', 'customer', '+919820044556'),
      (v_cu2, 'rohan.customer@dukaandaar.test',  'Rohan Verma',   'customer', '+919820055667')
    ) as t(id, email, full_name, role, phone)
  loop
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_sso_user, is_anonymous
    ) values (
      '00000000-0000-0000-0000-000000000000',
      v_u.id,
      'authenticated',
      'authenticated',
      v_u.email,
      v_pass_hash,
      now(),
      '', '', '', '',
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('role', v_u.role, 'full_name', v_u.full_name, 'phone', v_u.phone),
      now(),
      now(),
      false,
      false
    )
    on conflict (id) do nothing;

    insert into auth.identities (
      id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
    ) values (
      gen_random_uuid(),
      v_u.id,
      jsonb_build_object('sub', v_u.id::text, 'email', v_u.email),
      'email',
      v_u.id::text,
      now(),
      now(),
      now()
    )
    on conflict do nothing;
  end loop;

  -- 2. Shops
  insert into public.shops (id, owner_id, name, slug, description, category, locality, address, phone, opening_hours, is_active)
  values
    (
      v_shop1, v_sk1,
      'Gupta Kirana & General Store', 'gupta-kirana-store',
      'Trusted neighbourhood kirana for grains, pulses, cooking oils, and daily essentials.',
      'Kirana', 'Indiranagar', '14, 12th Main Road, Indiranagar, Bengaluru 560038', '+91 98101 11223',
      '{"open":"07:00","close":"22:30","days":["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]}'::jsonb,
      true
    ),
    (
      v_shop2, v_sk2,
      'Shuddha Dairy & Booth', 'shuddha-dairy-booth',
      'Fresh morning milk packets, paneer, dahi, desi ghee, and farm eggs.',
      'Dairy', 'Koramangala', '88, 4th Block Cross, Koramangala, Bengaluru 560034', '+91 98101 22334',
      '{"open":"06:00","close":"21:30","days":["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]}'::jsonb,
      true
    ),
    (
      v_shop3, v_sk3,
      'Harit Fresh Grocer', 'harit-fresh-grocer',
      'Farm-fresh seasonal vegetables, fruits, and herbs weighed accurately.',
      'Grocer', 'Jayanagar', '22, 3rd Block East, Jayanagar, Bengaluru 560011', '+91 98101 33445',
      '{"open":"07:30","close":"22:00","days":["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]}'::jsonb,
      true
    )
  on conflict (id) do nothing;

  insert into public.shop_members (shop_id, profile_id, role)
  values
    (v_shop1, v_sk1, 'owner'),
    (v_shop2, v_sk2, 'owner'),
    (v_shop3, v_sk3, 'owner')
  on conflict (shop_id, profile_id) do nothing;

  insert into public.shop_settings (
    shop_id, avg_prep_minutes, max_orders_per_slot, pickup_deadline_minutes,
    no_show_fine_enabled, no_show_threshold, no_show_fine_amount_paise,
    advance_discount_percent, tax_percent
  ) values
    (v_shop1, 15, 10, 120, false, 3, 2500, 2, 0),
    (v_shop2, 10, 12, 90,  false, 3, 2000, 0, 0),
    (v_shop3, 15, 10, 120, false, 3, 2500, 3, 0)
  on conflict (shop_id) do nothing;

  -- 3. Categories
  insert into public.categories (id, shop_id, name) values
    (v_cat1_staples, v_shop1, 'Atta, Rice & Dal'),
    (v_cat1_oils,    v_shop1, 'Oils & Sugar'),
    (v_cat1_care,    v_shop1, 'Personal & Home Care'),
    (v_cat1_snacks,  v_shop1, 'Tea, Biscuits & Eggs'),
    (v_cat2_milk,    v_shop2, 'Milk & Curd'),
    (v_cat2_dairy,   v_shop2, 'Paneer, Butter & Ghee'),
    (v_cat3_veg,     v_shop3, 'Fresh Vegetables'),
    (v_cat3_fruit,   v_shop3, 'Fruits & Herbs')
  on conflict (id) do nothing;

  -- 4. Pickup slots (8 hourly slots per shop starting next hour)
  for v_i in 0..7 loop
    insert into public.pickup_slots (id, shop_id, starts_at, capacity)
    values (
      case when v_i = 0 then v_slot1 else gen_random_uuid() end,
      v_shop1, v_base_time + make_interval(hours => v_i), 10
    )
    on conflict (shop_id, starts_at) do nothing;

    insert into public.pickup_slots (shop_id, starts_at, capacity)
    values (v_shop2, v_base_time + make_interval(hours => v_i), 12)
    on conflict (shop_id, starts_at) do nothing;

    insert into public.pickup_slots (shop_id, starts_at, capacity)
    values (v_shop3, v_base_time + make_interval(hours => v_i), 10)
    on conflict (shop_id, starts_at) do nothing;
  end loop;

  -- 5. Products (30 total) + Inventory + Opening Movements
  -- Shop 1: Gupta Kirana (12 products)
  with prods as (
    select * from (values
      ('66666666-6666-4666-8666-666666666601'::uuid, v_shop1, v_cat1_staples, 'Atta', 'Gehu ka Atta', '5 kg', 'kg'::public.unit_type, 26500, 20::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666602'::uuid, v_shop1, v_cat1_staples, 'Atta', 'Gehu ka Atta', '10 kg', 'kg'::public.unit_type, 51000, 12::numeric, 4::numeric),
      ('66666666-6666-4666-8666-666666666603'::uuid, v_shop1, v_cat1_oils,    'Sugar', 'Chini', '1 kg', 'kg'::public.unit_type, 4800, 20::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666604'::uuid, v_shop1, v_cat1_oils,    'Cooking Oil', 'Tel', '1 litre', 'litre'::public.unit_type, 14500, 18::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666605'::uuid, v_shop1, v_cat1_oils,    'Cooking Oil', 'Tel', '5 litre', 'litre'::public.unit_type, 69000, 4::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666606'::uuid, v_shop1, v_cat1_care,    'Dettol Antiseptic', 'Dettol', '250 ml', 'ml'::public.unit_type, 13500, 15::numeric, 4::numeric),
      ('66666666-6666-4666-8666-666666666607'::uuid, v_shop1, v_cat1_staples, 'Toor Dal', 'Arhar Dal', '1 kg', 'kg'::public.unit_type, 16500, 14::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666608'::uuid, v_shop1, v_cat1_staples, 'Basmati Rice', 'Chawal', '5 kg', 'kg'::public.unit_type, 54000, 3::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666609'::uuid, v_shop1, v_cat1_snacks,  'Tea Leaves', 'Chai Patti', '250 g', 'g'::public.unit_type, 12500, 0::numeric, 4::numeric),
      (v_biscuit_id,                                 v_shop1, v_cat1_snacks,  'Marie Biscuits', 'Biscuit', '200 g', 'packet'::public.unit_type, 3000, 25::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666611'::uuid, v_shop1, v_cat1_care,    'Bath Soap', 'Sabun', '125 g', 'piece'::public.unit_type, 4200, 30::numeric, 6::numeric),
      ('66666666-6666-4666-8666-666666666612'::uuid, v_shop1, v_cat1_snacks,  'Farm Eggs', 'Ande', '1 dozen', 'dozen'::public.unit_type, 8400, 10::numeric, 3::numeric),

      -- Shop 2: Shuddha Dairy (9 products)
      ('66666666-6666-4666-8666-666666666613'::uuid, v_shop2, v_cat2_milk,  'Full Cream Milk', 'Doodh', '1 litre packet', 'packet'::public.unit_type, 6800, 40::numeric, 10::numeric),
      ('66666666-6666-4666-8666-666666666614'::uuid, v_shop2, v_cat2_milk,  'Toned Milk', 'Doodh', '500 ml packet', 'packet'::public.unit_type, 2900, 35::numeric, 8::numeric),
      ('66666666-6666-4666-8666-666666666615'::uuid, v_shop2, v_cat2_milk,  'Fresh Curd', 'Dahi', '500 g', 'g'::public.unit_type, 4500, 4::numeric, 6::numeric),
      ('66666666-6666-4666-8666-666666666616'::uuid, v_shop2, v_cat2_dairy, 'Malai Paneer', 'Paneer', '200 g', 'g'::public.unit_type, 9500, 16::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666617'::uuid, v_shop2, v_cat2_dairy, 'Desi Ghee', 'Ghee', '500 ml', 'ml'::public.unit_type, 34000, 12::numeric, 4::numeric),
      ('66666666-6666-4666-8666-666666666618'::uuid, v_shop2, v_cat2_dairy, 'Salted Butter', 'Makhan', '100 g', 'packet'::public.unit_type, 5800, 20::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666619'::uuid, v_shop2, v_cat2_dairy, 'Country Eggs', 'Ande', '1 dozen', 'dozen'::public.unit_type, 9000, 14::numeric, 4::numeric),
      ('66666666-6666-4666-8666-666666666620'::uuid, v_shop2, v_cat2_milk,  'Sweet Lassi', 'Lassi', '250 ml', 'packet'::public.unit_type, 2500, 22::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666621'::uuid, v_shop2, v_cat2_dairy, 'Fresh Khoya', 'Mawa', '250 g', 'g'::public.unit_type, 11000, 8::numeric, 3::numeric),

      -- Shop 3: Harit Fresh Grocer (9 products)
      ('66666666-6666-4666-8666-666666666622'::uuid, v_shop3, v_cat3_veg,   'Tomatoes', 'Tamatar', '1 kg', 'kg'::public.unit_type, 4000, 25::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666623'::uuid, v_shop3, v_cat3_veg,   'Onions', 'Pyaaz', '1 kg', 'kg'::public.unit_type, 3800, 30::numeric, 6::numeric),
      ('66666666-6666-4666-8666-666666666624'::uuid, v_shop3, v_cat3_veg,   'Potatoes', 'Aaloo', '1 kg', 'kg'::public.unit_type, 3200, 35::numeric, 6::numeric),
      ('66666666-6666-4666-8666-666666666625'::uuid, v_shop3, v_cat3_fruit, 'Fresh Coriander', 'Dhaniya', '100 g', 'g'::public.unit_type, 1500, 3::numeric, 5::numeric),
      ('66666666-6666-4666-8666-666666666626'::uuid, v_shop3, v_cat3_fruit, 'Robusta Bananas', 'Kela', '1 dozen', 'dozen'::public.unit_type, 6000, 15::numeric, 4::numeric),
      ('66666666-6666-4666-8666-666666666627'::uuid, v_shop3, v_cat3_fruit, 'Shimla Apples', 'Seb', '1 kg', 'kg'::public.unit_type, 18000, 12::numeric, 4::numeric),
      ('66666666-6666-4666-8666-666666666628'::uuid, v_shop3, v_cat3_veg,   'Green Chillies', 'Hari Mirch', '250 g', 'g'::public.unit_type, 2500, 18::numeric, 4::numeric),
      ('66666666-6666-4666-8666-666666666629'::uuid, v_shop3, v_cat3_veg,   'Fresh Ginger', 'Adrak', '250 g', 'g'::public.unit_type, 4500, 10::numeric, 3::numeric),
      ('66666666-6666-4666-8666-666666666630'::uuid, v_shop3, v_cat3_fruit, 'Fresh Lemon', 'Nimbu', '6 pieces', 'piece'::public.unit_type, 3000, 20::numeric, 5::numeric)
    ) as t(id, shop_id, category_id, name, name_hi, variant, unit, price_paise, qty, threshold)
  ),
  ins_prod as (
    insert into public.products (id, shop_id, category_id, name, name_hi, variant, unit, price_paise)
    select id, shop_id, category_id, name, name_hi, variant, unit, price_paise from prods
    on conflict (id) do nothing
    returning id
  ),
  ins_inv as (
    insert into public.inventory (product_id, physical_qty, reserved_qty, low_stock_threshold)
    select id, qty, 0, threshold from prods
    on conflict (product_id) do nothing
    returning product_id
  )
  insert into public.inventory_movements (shop_id, product_id, type, qty_change_physical, qty_change_reserved, reference_type, reference_id, actor_id, note)
  select
    p.shop_id, p.id, 'opening', p.qty, 0, 'seed', p.id,
    case p.shop_id
      when v_shop1 then v_sk1
      when v_shop2 then v_sk2
      else v_sk3
    end,
    'Seed opening stock'
  from prods p
  where exists (select 1 from ins_inv ii where ii.product_id = p.id);

  -- 6. Seed 1 active order reserving 2 packets of Marie Biscuits so reserved_qty > 0 is demonstrated
  if not exists (select 1 from public.orders where id = v_seed_order_id) then
    insert into public.orders (
      id, shop_id, customer_id, status, payment_method, payment_status,
      pickup_slot_id, pickup_deadline,
      subtotal_paise, tax_paise, discount_paise, fine_paise, total_paise,
      idempotency_key
    ) values (
      v_seed_order_id, v_shop1, v_cu1, 'pending_confirmation', 'pay_at_shop', 'unpaid',
      v_slot1, v_base_time + interval '120 minutes',
      6000, 0, 0, 0, 6000,
      'seed-order-biscuits-0001'
    );

    insert into public.order_items (order_id, product_id, quantity, unit, unit_price_paise, line_total_paise)
    values (v_seed_order_id, v_biscuit_id, 2, 'packet', 3000, 6000);

    update public.inventory
    set reserved_qty = reserved_qty + 2,
        updated_at = now()
    where product_id = v_biscuit_id;

    insert into public.inventory_movements (
      shop_id, product_id, type, qty_change_physical, qty_change_reserved,
      reference_type, reference_id, actor_id, note
    ) values (
      v_shop1, v_biscuit_id, 'reserve', 0, 2,
      'order', v_seed_order_id, v_cu1, 'Seeded pending order reservation'
    );

    insert into public.pickup_tokens (order_id, token_hash, pin_hash, expires_at)
    values (
      v_seed_order_id,
      encode(extensions.digest('seed-token-biscuits-0001', 'sha256'), 'hex'),
      encode(extensions.digest('482910', 'sha256'), 'hex'),
      v_base_time + interval '120 minutes'
    );
  end if;
end;
$$;
