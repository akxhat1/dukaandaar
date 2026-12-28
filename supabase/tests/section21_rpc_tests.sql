-- section21_rpc_tests.sql
-- Verifies database functions, shared inventory, cancellation/expiry, pickup security, and RLS permissions
-- inside a single transaction that rolls back cleanly.

begin;

do $$
declare
  v_sk1 uuid := '11111111-1111-4111-8111-111111111101'; -- Gupta Kirana owner
  v_sk2 uuid := '11111111-1111-4111-8111-111111111102'; -- Shuddha Dairy owner
  v_cu1 uuid := '22222222-2222-4222-8222-222222222201'; -- Customer 1
  v_cu2 uuid := '22222222-2222-4222-8222-222222222202'; -- Customer 2

  v_shop1 uuid := '33333333-3333-4333-8333-333333333301';
  v_shop2 uuid := '33333333-3333-4333-8333-333333333302';
  v_slot1 uuid := '55555555-5555-4555-8555-555555555501';

  v_atta_5kg uuid := '66666666-6666-4666-8666-666666666601'; -- Starts at physical 20, reserved 0
  v_milk_1l  uuid := '66666666-6666-4666-8666-666666666613'; -- Shop 2 product

  v_res jsonb;
  v_order1_id uuid;
  v_token1 text;
  v_pin1 text;

  v_order2_id uuid;
  v_order3_id uuid;
  v_token3 text;

  v_phys numeric;
  v_resv numeric;
  v_cnt integer;
  v_err text;
begin
  -- Verify initial stock of Atta 5 kg is 20
  select physical_qty, reserved_qty into v_phys, v_resv
  from public.inventory where product_id = v_atta_5kg;
  assert v_phys = 20 and v_resv = 0, format('Expected 20/0, got %s/%s', v_phys, v_resv);

  -- === Scenario 5 & 6: Customer places order of 5 units ===
  perform set_config('request.jwt.claim.sub', v_cu1::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  execute 'set local role authenticated';

  v_res := public.place_order(
    v_shop1,
    jsonb_build_array(jsonb_build_object('product_id', v_atta_5kg, 'quantity', 5)),
    v_slot1,
    'pay_at_shop',
    'test-idem-scenario6-001',
    false
  );
  v_order1_id := (v_res -> 'order' ->> 'id')::uuid;
  v_token1 := v_res ->> 'pickup_token';
  v_pin1 := v_res ->> 'pickup_pin';
  assert length(v_token1) > 20 and length(v_pin1) = 6, 'Pickup token and 6-digit PIN must be returned';

  -- Check inventory as postgres: physical 20, reserved 5
  execute 'reset role';
  select physical_qty, reserved_qty into v_phys, v_resv
  from public.inventory where product_id = v_atta_5kg;
  assert v_phys = 20 and v_resv = 5, format('After online order expected 20/5, got %s/%s', v_phys, v_resv);

  -- === Scenario 6: Counter sale of 3 units as shopkeeper 1 ===
  perform set_config('request.jwt.claim.sub', v_sk1::text, true);
  execute 'set local role authenticated';

  perform public.counter_sale(
    v_shop1,
    jsonb_build_array(jsonb_build_object('product_id', v_atta_5kg, 'quantity', 3)),
    'pay_at_shop'
  );

  execute 'reset role';
  select physical_qty, reserved_qty into v_phys, v_resv
  from public.inventory where product_id = v_atta_5kg;
  assert v_phys = 17 and v_resv = 5, format('After counter sale expected 17/5, got %s/%s', v_phys, v_resv);

  -- Advance order 1 to ready_for_pickup, verify by QR & PIN, complete pickup
  perform set_config('request.jwt.claim.sub', v_sk1::text, true);
  execute 'set local role authenticated';

  perform public.set_order_status(v_order1_id, 'accepted');
  perform public.set_order_status(v_order1_id, 'preparing');
  perform public.set_order_status(v_order1_id, 'ready_for_pickup');

  -- Scenario 8: Verify by QR token AND by PIN
  v_res := public.verify_pickup(v_shop1, v_token1);
  assert (v_res -> 'order' ->> 'id')::uuid = v_order1_id, 'Token verification failed';
  v_res := public.verify_pickup(v_shop1, v_pin1);
  assert (v_res -> 'order' ->> 'id')::uuid = v_order1_id, 'PIN verification failed';

  -- Complete pickup -> physical 12, reserved 0
  perform public.complete_pickup(v_order1_id);

  execute 'reset role';
  select physical_qty, reserved_qty into v_phys, v_resv
  from public.inventory where product_id = v_atta_5kg;
  assert v_phys = 12 and v_resv = 0, format('After pickup expected 12/0, got %s/%s', v_phys, v_resv);

  -- Scenario 8: Reuse must reject with ALREADY_USED
  perform set_config('request.jwt.claim.sub', v_sk1::text, true);
  execute 'set local role authenticated';
  begin
    perform public.verify_pickup(v_shop1, v_token1);
    assert false, 'Reuse of token should have failed';
  exception when others then
    v_err := sqlerrm;
    assert position('ALREADY_USED' in v_err) > 0, format('Expected ALREADY_USED, got %s', v_err);
  end;

  -- === Scenario 7: Cancellation and Expiry ===
  perform set_config('request.jwt.claim.sub', v_cu1::text, true);
  v_res := public.place_order(
    v_shop1,
    jsonb_build_array(jsonb_build_object('product_id', v_atta_5kg, 'quantity', 2)),
    v_slot1,
    'pay_at_shop',
    'test-idem-cancel-002',
    false
  );
  v_order2_id := (v_res -> 'order' ->> 'id')::uuid;
  perform public.cancel_order(v_order2_id);

  execute 'reset role';
  select reserved_qty into v_resv from public.inventory where product_id = v_atta_5kg;
  assert v_resv = 0, format('After cancel expected reserved 0, got %s', v_resv);

  -- Order 3: set deadline in past and run expire_orders()
  perform set_config('request.jwt.claim.sub', v_cu1::text, true);
  execute 'set local role authenticated';
  v_res := public.place_order(
    v_shop1,
    jsonb_build_array(jsonb_build_object('product_id', v_atta_5kg, 'quantity', 2)),
    v_slot1,
    'pay_at_shop',
    'test-idem-expire-003',
    false
  );
  v_order3_id := (v_res -> 'order' ->> 'id')::uuid;
  v_token3 := v_res ->> 'pickup_token';

  execute 'reset role';
  update public.orders set pickup_deadline = now() - interval '10 minutes', status = 'ready_for_pickup' where id = v_order3_id;
  update public.pickup_tokens set expires_at = now() - interval '10 minutes' where order_id = v_order3_id;

  -- Scenario 8: Expired token rejected by verify_pickup
  perform set_config('request.jwt.claim.sub', v_sk1::text, true);
  execute 'set local role authenticated';
  begin
    perform public.verify_pickup(v_shop1, v_token3);
    assert false, 'Expired token should have failed';
  exception when others then
    v_err := sqlerrm;
    assert position('TOKEN_EXPIRED' in v_err) > 0, format('Expected TOKEN_EXPIRED, got %s', v_err);
  end;

  execute 'reset role';
  perform public.expire_orders();
  select reserved_qty into v_resv from public.inventory where product_id = v_atta_5kg;
  assert v_resv = 0, format('After expire expected reserved 0, got %s', v_resv);

  select count(*) into v_cnt from public.no_show_ledger where order_id = v_order3_id;
  assert v_cnt = 1, 'Expected no_show_ledger row after expiry';

  -- === Scenario 9: Permissions ===
  -- Shopkeeper A (v_sk1) cannot read or modify Shop B (v_shop2 / v_milk_1l)
  perform set_config('request.jwt.claim.sub', v_sk1::text, true);
  execute 'set local role authenticated';

  select count(*) into v_cnt from public.inventory where product_id = v_milk_1l;
  assert v_cnt = 0, 'Shopkeeper A must not read Shop B inventory';

  begin
    perform public.adjust_inventory(v_milk_1l, 5, 'Cross shop attack');
    assert false, 'Cross-shop adjust_inventory should fail';
  exception when others then
    v_err := sqlerrm;
    assert position('FORBIDDEN' in v_err) > 0, format('Expected FORBIDDEN, got %s', v_err);
  end;

  -- Customer 2 cannot read Customer 1 orders
  perform set_config('request.jwt.claim.sub', v_cu2::text, true);
  select count(*) into v_cnt from public.orders where id = v_order1_id;
  assert v_cnt = 0, 'Customer 2 must not read Customer 1 orders';

  -- Direct INSERT into orders must fail under RLS
  begin
    insert into public.orders (shop_id, customer_id, pickup_slot_id, pickup_deadline, subtotal_paise, total_paise, idempotency_key, payment_method)
    values (v_shop1, v_cu2, v_slot1, now() + interval '1 hour', 100, 100, 'direct-insert-attack', 'pay_at_shop');
    assert false, 'Direct insert into orders should be blocked by RLS';
  exception when others then
    null;
  end;

  execute 'reset role';
  raise notice 'ALL SECTION 21 SQL TESTS PASSED';
end;
$$;

rollback;
