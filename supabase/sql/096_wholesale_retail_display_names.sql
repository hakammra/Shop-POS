-- Retail-only names for linked Wholesale Catalog products. Run after 095.
-- Product UUIDs, source catalog names, transfers, stock and prices are unchanged.
begin;

alter table public.products add column if not exists retail_display_name text;

create or replace function public.apply_retail_display_name_v96()
returns trigger language plpgsql security definer set search_path = public as $$
declare source_name text;
begin
  -- Restores insert products before their links and must retain the snapshot.
  if current_setting('shop_pos.restore_mode', true) = 'on' then return new; end if;
  new.retail_display_name := nullif(btrim(new.retail_display_name), '');
  select wholesale_name into source_name from public.retail_wholesale_product_links
  where retail_product_id = new.id;
  if not found then
    if new.retail_display_name is not null then
      raise exception 'Retail display names are only available for linked Wholesale Catalog products';
    end if;
    return new;
  end if;

  if new.retail_display_name is not null then
    -- Includes catalog sync: its upstream name must not replace the local name.
    new.name := new.retail_display_name;
  elsif tg_op = 'UPDATE' then
    if old.retail_display_name is not null then
      -- Clearing the override follows the latest source, not a stale form value.
      new.name := coalesce(nullif(btrim(source_name), ''), new.name);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.apply_retail_display_name_v96() from public, anon, authenticated;

drop trigger if exists apply_retail_display_name_v96 on public.products;
create trigger apply_retail_display_name_v96 before insert or update of name, retail_display_name
on public.products for each row execute function public.apply_retail_display_name_v96();

-- Alias-only edits must refresh search too. Keep the existing index function,
-- ranking, scopes and permissions, and include the new input in its trigger.
drop trigger if exists sync_product_search_v90 on public.products;
create trigger sync_product_search_v90 after insert or update of name, item_code, barcode,
  model_number, brand_id, category_id, retail_display_name
on public.products for each row execute function public.sync_product_search_index_v90();

-- Append metadata to existing invoker views. Their existing name column uses
-- products.name, so Retail pickers, new sale lines and labels agree automatically.
create or replace view public.pos_product_catalog_v76 with (security_invoker = true) as
select
  p.id as product_id, p.item_code, p.name, p.category_id, p.barcode, p.selling_price, p.avg_cost,
  case when coalesce(p.avg_cost,0) <= 0 then 0 else round(((coalesce(p.selling_price,0)-coalesce(p.avg_cost,0))/nullif(p.avg_cost,0))*100,2) end as markup_percent,
  p.min_stock_level, p.online_visible, p.is_active, p.status,
  c.name as category_name, c.path as category_path, c.parent_id as category_parent_id, b.name as brand_name,
  coalesce(s.sellable_qty,0) as sellable_qty, coalesce(s.sellable_qty,0) as quantity,
  coalesce(s.reserved_qty,0) as reserved_qty, coalesce(s.damaged_qty,0) as damaged_qty,
  coalesce(s.checking_qty,0) as checking_qty,
  case when l.id is not null and l.is_enabled
    then greatest(coalesce(l.last_wholesale_available_qty,0),0)
    else coalesce(s.sellable_qty,0)-coalesce(s.reserved_qty,0)
  end as available_qty,
  coalesce(s.sellable_qty,0)-coalesce(s.reserved_qty,0) as retail_available_qty,
  coalesce(s.in_transit_qty,0) as in_transit_qty,
  coalesce(s.sellable_qty,0)*coalesce(p.avg_cost,0) as total_cost_value,
  coalesce(s.sellable_qty,0)*coalesce(p.selling_price,0) as total_sale_value,
  coalesce(s.in_transit_qty,0)*coalesce(p.avg_cost,0) as in_transit_value,
  (coalesce(p.track_inventory,true) and coalesce(s.sellable_qty,0) <= coalesce(p.min_stock_level,1)) as is_low_stock,
  p.warranty_months, p.serial_required, p.track_inventory,
  p.inventory_ownership, p.consignment_owner_id, p.consignment_unit_payout,
  owner.name as consignment_owner_name,
  l.wholesale_product_id,
  l.last_wholesale_available_qty as wholesale_available_qty,
  l.last_transfer_price,
  (l.id is not null) as is_wholesale_linked,
  coalesce(l.is_enabled,false) as wholesale_link_enabled,
  l.last_synced_at as wholesale_last_synced_at,
  p.retail_display_name, l.wholesale_name
from public.products p
left join public.categories c on c.id = p.category_id
left join public.brands b on b.id = p.brand_id
left join public.stock_balances s on s.product_id = p.id
left join public.customers owner on owner.id = p.consignment_owner_id
left join public.retail_wholesale_product_links l on l.retail_product_id = p.id;

create or replace view public.product_stock_view with (security_invoker = true) as
select
  p.id as product_id, p.item_code, p.name, p.category_id, p.barcode, p.selling_price, p.avg_cost,
  case when coalesce(p.avg_cost,0) <= 0 then 0 else round(((coalesce(p.selling_price,0)-coalesce(p.avg_cost,0))/nullif(p.avg_cost,0))*100,2) end as markup_percent,
  p.min_stock_level, p.online_visible, p.is_active, p.status,
  c.name as category_name, c.path as category_path, c.parent_id as category_parent_id, b.name as brand_name,
  coalesce(s.sellable_qty,0) as sellable_qty, coalesce(s.sellable_qty,0) as quantity,
  coalesce(s.reserved_qty,0) as reserved_qty, coalesce(s.damaged_qty,0) as damaged_qty,
  coalesce(s.checking_qty,0) as checking_qty, coalesce(s.sellable_qty,0)-coalesce(s.reserved_qty,0) as available_qty,
  coalesce(s.in_transit_qty,0) as in_transit_qty,
  coalesce(s.sellable_qty,0)*coalesce(p.avg_cost,0) as total_cost_value,
  coalesce(s.sellable_qty,0)*coalesce(p.selling_price,0) as total_sale_value,
  coalesce(s.in_transit_qty,0)*coalesce(p.avg_cost,0) as in_transit_value,
  (coalesce(p.track_inventory,true) and coalesce(s.sellable_qty,0) <= coalesce(p.min_stock_level,1)) as is_low_stock,
  p.warranty_months, p.serial_required, p.track_inventory,
  p.inventory_ownership, p.consignment_owner_id, p.consignment_unit_payout,
  owner.name as consignment_owner_name,
  (wholesale_link.id is not null) as is_wholesale_linked,
  coalesce(wholesale_link.is_enabled, false) as wholesale_link_enabled,
  wholesale_link.last_synced_at as wholesale_last_synced_at,
  p.retail_display_name, wholesale_link.wholesale_name
from public.products p
left join public.categories c on c.id = p.category_id
left join public.brands b on b.id = p.brand_id
left join public.stock_balances s on s.product_id = p.id
left join public.customers owner on owner.id = p.consignment_owner_id
left join public.retail_wholesale_product_links wholesale_link on wholesale_link.retail_product_id = p.id;

grant select on public.pos_product_catalog_v76, public.product_stock_view to authenticated;
notify pgrst, 'reload schema';
commit;
