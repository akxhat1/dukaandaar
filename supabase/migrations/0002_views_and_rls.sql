-- 0002_views_and_rls.sql
-- Helper functions, inventory_available view, slot occupancy view, RLS policies, and Realtime publication.

-- Private helper to verify shop membership without exposing raw RLS internals
create or replace function private.is_shop_member(p_shop_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.shop_members sm
    where sm.shop_id = p_shop_id
      and sm.profile_id = (select auth.uid())
  );
$$;

revoke all on function private.is_shop_member(uuid) from public;
grant execute on function private.is_shop_member(uuid) to authenticated;

-- Private helper to check if user is a customer who has an order at a shop or vice versa
create or replace function private.can_view_customer_profile(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_profile_id = (select auth.uid())
    or exists (
      select 1
      from public.orders o
      join public.shop_members sm on sm.shop_id = o.shop_id
      where o.customer_id = p_profile_id
        and sm.profile_id = (select auth.uid())
    )
    or exists (
      select 1
      from public.no_show_ledger nsl
      join public.shop_members sm on sm.shop_id = nsl.shop_id
      where nsl.customer_id = p_profile_id
        and sm.profile_id = (select auth.uid())
    );
$$;

revoke all on function private.can_view_customer_profile(uuid) from public;
grant execute on function private.can_view_customer_profile(uuid) to authenticated;

-- Public availability view (Section 7.2 & 7.3)
-- Deliberately omits physical_qty and reserved_qty; computes available_qty = physical_qty - reserved_qty.
create or replace view public.inventory_available as
select
  i.product_id,
  p.shop_id,
  greatest(i.physical_qty - i.reserved_qty, 0)::numeric(12,3) as available_qty,
  (i.physical_qty - i.reserved_qty) > 0 as is_in_stock,
  (i.physical_qty - i.reserved_qty) <= i.low_stock_threshold as is_low_stock,
  i.updated_at
from public.inventory i
join public.products p on p.id = i.product_id
join public.shops s on s.id = p.shop_id
where (
  (s.is_active = true and p.is_archived = false)
  or private.is_shop_member(p.shop_id)
);

revoke all on public.inventory_available from anon, public;
grant select on public.inventory_available to authenticated;

-- Pickup slot availability view (computes remaining capacity without exposing other customers' orders)
create or replace view public.pickup_slot_availability as
select
  ps.id,
  ps.shop_id,
  ps.starts_at,
  least(ps.capacity, coalesce(ss.max_orders_per_slot, ps.capacity)) as effective_capacity,
  (
    select count(*)::integer
    from public.orders o
    where o.pickup_slot_id = ps.id
      and o.status not in ('cancelled', 'expired')
  ) as booked_count,
  greatest(
    least(ps.capacity, coalesce(ss.max_orders_per_slot, ps.capacity)) - (
      select count(*)::integer
      from public.orders o
      where o.pickup_slot_id = ps.id
        and o.status not in ('cancelled', 'expired')
    ),
    0
  ) as remaining_capacity
from public.pickup_slots ps
join public.shops s on s.id = ps.shop_id
left join public.shop_settings ss on ss.shop_id = ps.shop_id
where s.is_active = true or private.is_shop_member(ps.shop_id);

revoke all on public.pickup_slot_availability from anon, public;
grant select on public.pickup_slot_availability to authenticated;

-- Enable RLS on ALL tables (Section 7.3: Every table has RLS enabled. No table is open to anonymous users.)
alter table public.profiles enable row level security;
alter table public.shops enable row level security;
alter table public.shop_members enable row level security;
alter table public.shop_settings enable row level security;
alter table public.categories enable row level security;
alter table public.products enable row level security;
alter table public.inventory enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.pickup_slots enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.pickup_tokens enable row level security;
alter table public.bills enable row level security;
alter table public.bill_items enable row level security;
alter table public.payments enable row level security;
alter table public.notifications enable row level security;
alter table public.no_show_ledger enable row level security;
alter table public.ai_requests enable row level security;
alter table public.pickup_verify_attempts enable row level security;

-- Revoke anon privileges on all tables in public
revoke all on all tables in schema public from anon;

-- profiles policies
create policy profiles_select_self_or_shop_customer on public.profiles
  for select to authenticated
  using (private.can_view_customer_profile(id));

create policy profiles_insert_self on public.profiles
  for insert to authenticated
  with check (id = (select auth.uid()));

create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Prevent role tampering after profile creation
create or replace function private.prevent_role_change()
returns trigger
language plpgsql
as $$
begin
  if new.role is distinct from old.role then
    raise exception 'ROLE_IMMUTABLE: User role cannot be changed after registration';
  end if;
  return new;
end;
$$;

create trigger profiles_prevent_role_change
  before update on public.profiles
  for each row
  execute function private.prevent_role_change();

-- Automatically create profile on auth.users insert
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
  v_name text;
begin
  v_role := case
    when (new.raw_user_meta_data ->> 'role') = 'shopkeeper' then 'shopkeeper'::public.user_role
    else 'customer'::public.user_role
  end;
  v_name := coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(new.email, '@', 1), 'User');
  insert into public.profiles (id, role, full_name, phone)
  values (new.id, v_role, v_name, nullif(trim(new.raw_user_meta_data ->> 'phone'), ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function private.handle_new_user();

-- shops policies
create policy shops_select_active_or_member on public.shops
  for select to authenticated
  using (is_active = true or private.is_shop_member(id));

create policy shops_insert_shopkeeper on public.shops
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'shopkeeper'
    )
  );

create policy shops_update_member on public.shops
  for update to authenticated
  using (private.is_shop_member(id))
  with check (private.is_shop_member(id));

-- shop_members policies
create policy shop_members_select_member on public.shop_members
  for select to authenticated
  using (profile_id = (select auth.uid()) or private.is_shop_member(shop_id));

-- shop_settings policies
create policy shop_settings_select_active_or_member on public.shop_settings
  for select to authenticated
  using (
    private.is_shop_member(shop_id)
    or exists (select 1 from public.shops s where s.id = shop_id and s.is_active = true)
  );

create policy shop_settings_update_member on public.shop_settings
  for update to authenticated
  using (private.is_shop_member(shop_id))
  with check (private.is_shop_member(shop_id));

-- categories policies
create policy categories_select_active_or_member on public.categories
  for select to authenticated
  using (
    private.is_shop_member(shop_id)
    or exists (select 1 from public.shops s where s.id = shop_id and s.is_active = true)
  );

create policy categories_insert_member on public.categories
  for insert to authenticated
  with check (private.is_shop_member(shop_id));

create policy categories_update_member on public.categories
  for update to authenticated
  using (private.is_shop_member(shop_id))
  with check (private.is_shop_member(shop_id));

create policy categories_delete_member on public.categories
  for delete to authenticated
  using (private.is_shop_member(shop_id));

-- products policies
create policy products_select_active_or_member on public.products
  for select to authenticated
  using (
    private.is_shop_member(shop_id)
    or (
      is_archived = false
      and exists (select 1 from public.shops s where s.id = shop_id and s.is_active = true)
    )
  );

create policy products_insert_member on public.products
  for insert to authenticated
  with check (private.is_shop_member(shop_id));

create policy products_update_member on public.products
  for update to authenticated
  using (private.is_shop_member(shop_id))
  with check (private.is_shop_member(shop_id));

-- inventory policies (Shopkeepers ONLY — customers must use inventory_available view)
create policy inventory_select_member_only on public.inventory
  for select to authenticated
  using (
    exists (
      select 1 from public.products p
      where p.id = product_id and private.is_shop_member(p.shop_id)
    )
  );

-- inventory_movements policies (Shopkeepers SELECT only; append-only via DB functions)
create policy inventory_movements_select_member_only on public.inventory_movements
  for select to authenticated
  using (private.is_shop_member(shop_id));

-- pickup_slots policies
create policy pickup_slots_select_active_or_member on public.pickup_slots
  for select to authenticated
  using (
    private.is_shop_member(shop_id)
    or exists (select 1 from public.shops s where s.id = shop_id and s.is_active = true)
  );

create policy pickup_slots_insert_member on public.pickup_slots
  for insert to authenticated
  with check (private.is_shop_member(shop_id));

create policy pickup_slots_update_member on public.pickup_slots
  for update to authenticated
  using (private.is_shop_member(shop_id))
  with check (private.is_shop_member(shop_id));

-- orders policies (SELECT only; all writes via DB functions)
create policy orders_select_customer_or_member on public.orders
  for select to authenticated
  using (customer_id = (select auth.uid()) or private.is_shop_member(shop_id));

-- order_items policies (SELECT only)
create policy order_items_select_customer_or_member on public.order_items
  for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and (o.customer_id = (select auth.uid()) or private.is_shop_member(o.shop_id))
    )
  );

-- pickup_tokens: NO client read or write policy at all (Section 7.3)
revoke all on public.pickup_tokens from authenticated;

-- bills & bill_items policies (SELECT for shopkeepers; customers can view pickup bill for their own order)
create policy bills_select_member_or_customer_order on public.bills
  for select to authenticated
  using (
    private.is_shop_member(shop_id)
    or exists (
      select 1 from public.orders o
      where o.id = order_id and o.customer_id = (select auth.uid())
    )
  );

create policy bill_items_select_member_or_customer_order on public.bill_items
  for select to authenticated
  using (
    exists (
      select 1 from public.bills b
      where b.id = bill_id
        and (
          private.is_shop_member(b.shop_id)
          or exists (
            select 1 from public.orders o
            where o.id = b.order_id and o.customer_id = (select auth.uid())
          )
        )
    )
  );

-- payments policies (SELECT only)
create policy payments_select_customer_or_member on public.payments
  for select to authenticated
  using (
    exists (
      select 1 from public.orders o
      where o.id = order_id
        and (o.customer_id = (select auth.uid()) or private.is_shop_member(o.shop_id))
    )
  );

-- notifications policies
create policy notifications_select_recipient on public.notifications
  for select to authenticated
  using (recipient_profile_id = (select auth.uid()));

create policy notifications_update_read_recipient on public.notifications
  for update to authenticated
  using (recipient_profile_id = (select auth.uid()))
  with check (recipient_profile_id = (select auth.uid()));

-- no_show_ledger policies (SELECT only)
create policy no_show_ledger_select_customer_or_member on public.no_show_ledger
  for select to authenticated
  using (customer_id = (select auth.uid()) or private.is_shop_member(shop_id));

-- ai_requests policies (SELECT own only)
create policy ai_requests_select_actor on public.ai_requests
  for select to authenticated
  using (actor_id = (select auth.uid()));

-- pickup_verify_attempts: internal rate-limiting table, no client policies
revoke all on public.pickup_verify_attempts from authenticated;

-- Realtime (Section 7.5: Enable Realtime on orders, notifications, inventory, and bills)
alter publication supabase_realtime add table public.orders;
alter publication supabase_realtime add table public.notifications;
alter publication supabase_realtime add table public.inventory;
alter publication supabase_realtime add table public.bills;
