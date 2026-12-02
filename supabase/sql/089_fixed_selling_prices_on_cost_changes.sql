-- Keep shelf prices stable when stock costs change. Apply after 088.
-- Only raise a price when it falls below average cost plus the configured
-- minimum profit. Never automatically lower a price or preserve an old markup.
-- Price checks run at transaction end, after purchase reversals/reapplication.
-- No existing products, stock or documents are rewritten by this migration.

begin;

create or replace function public.fixed_selling_price_v89(
  p_current_price numeric,
  p_avg_cost numeric,
  p_minimum_profit_percent numeric default 5
)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case
    when coalesce(p_avg_cost, 0) <= 0 then coalesce(p_current_price, 0)
    when coalesce(p_current_price, 0) >=
      p_avg_cost * (1 + greatest(coalesce(p_minimum_profit_percent, 5), 0) / 100)
      then p_current_price
    else greatest(
      coalesce(p_current_price, 0),
      public.round_selling_price_up_v77(
        p_avg_cost * (1 + greatest(coalesce(p_minimum_profit_percent, 5), 0) / 100),
        50
      )
    )
  end;
$$;

create or replace function public.apply_stock_receiving(
  p_product_id uuid,
  p_qty numeric,
  p_unit_cost numeric,
  p_document_id uuid default null,
  p_notes text default null,
  p_movement_type text default 'purchase_receive'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  old_qty numeric(12,3);
  old_cost numeric(12,2);
  new_qty numeric(12,3);
  new_avg numeric(12,2);
begin
  if p_qty <= 0 then raise exception 'Received quantity must be greater than zero'; end if;

  insert into public.stock_balances(product_id) values(p_product_id)
  on conflict(product_id) do nothing;

  select coalesce(avg_cost, 0) into old_cost
  from public.products where id = p_product_id for update;
  if not found then raise exception 'Product not found: %', p_product_id; end if;

  select coalesce(sellable_qty, 0) into old_qty
  from public.stock_balances where product_id = p_product_id for update;
  new_qty := old_qty + p_qty;

  if new_qty <= 0 then new_avg := coalesce(p_unit_cost, old_cost, 0);
  elsif old_qty <= 0 then new_avg := coalesce(p_unit_cost, 0);
  else new_avg := round(((old_qty * old_cost) + (p_qty * coalesce(p_unit_cost, 0))) / new_qty, 2);
  end if;

  update public.stock_balances set sellable_qty = new_qty, updated_at = now()
  where product_id = p_product_id;
  -- Preserve the current shelf price here. The deferred trigger checks the
  -- minimum against the final cost and quantity once the whole operation ends.
  update public.products set avg_cost = new_avg, updated_at = now()
  where id = p_product_id;

  insert into public.stock_movements(product_id, document_id, movement_type, qty, unit_cost, notes)
  values(p_product_id, p_document_id, p_movement_type, p_qty, p_unit_cost, p_notes);
end;
$$;

create or replace function public.adjust_stock_moving_average(
  p_product_id uuid,
  p_delta_qty numeric,
  p_unit_cost numeric,
  p_document_id uuid default null,
  p_notes text default null,
  p_movement_type text default 'stock_adjustment'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  old_qty numeric(12,3);
  old_cost numeric(12,2);
  new_qty numeric(12,3);
  new_avg numeric(12,2);
  internal_reapply boolean := coalesce(current_setting('shop_pos.allow_negative_stock', true), '') = 'on';
begin
  if coalesce(p_delta_qty, 0) = 0 then return; end if;

  insert into public.stock_balances(product_id) values(p_product_id)
  on conflict(product_id) do nothing;
  select coalesce(avg_cost, 0) into old_cost
  from public.products where id = p_product_id for update;
  if not found then raise exception 'Product not found: %', p_product_id; end if;
  select coalesce(sellable_qty, 0) into old_qty
  from public.stock_balances where product_id = p_product_id for update;
  new_qty := old_qty + p_delta_qty;

  if new_qty < 0 and not internal_reapply then
    raise exception 'Cannot edit/reverse document because product stock would become negative. Product %, current qty %, change %', p_product_id, old_qty, p_delta_qty;
  end if;
  if new_qty = 0 then new_avg := 0;
  elsif old_qty <= 0 and p_delta_qty > 0 then new_avg := round(coalesce(p_unit_cost, old_cost, 0), 2);
  else new_avg := round(((old_qty * old_cost) + (p_delta_qty * coalesce(p_unit_cost, 0))) / new_qty, 2);
  end if;

  update public.stock_balances set sellable_qty = new_qty, updated_at = now()
  where product_id = p_product_id;
  update public.products set avg_cost = new_avg, updated_at = now()
  where id = p_product_id;
  insert into public.stock_movements(product_id, document_id, movement_type, qty, unit_cost, notes)
  values(p_product_id, p_document_id, p_movement_type, p_delta_qty, p_unit_cost, p_notes);
end;
$$;

create or replace function public.protect_fixed_selling_price_v89()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  product_row public.products%rowtype;
  minimum_percent numeric;
  next_price numeric;
begin
  -- Backups restore their saved prices exactly. Wholesale Catalog and
  -- consignment pricing retain their existing independent policies.
  if current_setting('shop_pos.restore_mode', true) = 'on' then return null; end if;

  -- Read the current row, not NEW: several cost updates can have occurred
  -- since this event was queued (including a temporary reversal cost).
  select * into product_row from public.products where id = new.id for update;
  if not found or coalesce(product_row.avg_cost, 0) <= 0
     or product_row.track_inventory = false
     or coalesce(product_row.inventory_ownership, 'owned') <> 'owned' then
    return null;
  end if;
  if exists(select 1 from public.retail_wholesale_product_links where retail_product_id = product_row.id) then
    return null;
  end if;
  if not exists(select 1 from public.stock_balances where product_id = product_row.id and sellable_qty > 0) then
    return null;
  end if;

  select minimum_profit_percent into minimum_percent from public.app_settings where id = true;
  next_price := public.fixed_selling_price_v89(product_row.selling_price, product_row.avg_cost, minimum_percent);
  if next_price > coalesce(product_row.selling_price, 0) then
    -- No avg_cost assignment here, so this cannot queue itself recursively.
    update public.products set selling_price = next_price, updated_at = now()
    where id = product_row.id;
  end if;
  return null;
end;
$$;

drop trigger if exists protect_fixed_selling_price_v89_trigger on public.products;
create constraint trigger protect_fixed_selling_price_v89_trigger
after update of avg_cost on public.products
deferrable initially deferred
for each row
-- An explicit price/markup edit keeps its existing manual behavior. Cost-only
-- writes (including restocking at the same cost) receive the floor check.
when (old.selling_price is not distinct from new.selling_price)
execute function public.protect_fixed_selling_price_v89();

revoke all on function public.fixed_selling_price_v89(numeric, numeric, numeric) from public;
revoke all on function public.protect_fixed_selling_price_v89() from public;
grant execute on function public.fixed_selling_price_v89(numeric, numeric, numeric) to authenticated;
grant execute on function public.apply_stock_receiving(uuid, numeric, numeric, uuid, text, text) to authenticated;
grant execute on function public.adjust_stock_moving_average(uuid, numeric, numeric, uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
commit;
