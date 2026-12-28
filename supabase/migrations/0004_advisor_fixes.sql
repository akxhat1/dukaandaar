-- 0004_advisor_fixes.sql
-- Fix search_path on private.prevent_role_change and add covering indexes for remaining FKs.

create or replace function private.prevent_role_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.role is distinct from old.role then
    raise exception 'ROLE_IMMUTABLE: User role cannot be changed after registration';
  end if;
  return new;
end;
$$;

create index if not exists bills_created_by_idx on public.bills (created_by);
create index if not exists inventory_movements_actor_id_idx on public.inventory_movements (actor_id);
create index if not exists no_show_ledger_settled_by_order_idx on public.no_show_ledger (settled_by_order_id);
create index if not exists no_show_ledger_waived_by_idx on public.no_show_ledger (waived_by);
