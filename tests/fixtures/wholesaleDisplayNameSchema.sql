-- Disposable Retail schema for the real catalog sync, views and search functions.
create role authenticated;
create role anon;
create role service_role;
create schema auth;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select '00000000-0000-0000-0000-000000000099'::uuid
$$;
create function current_pos_staff_id_v38() returns uuid language sql stable as $$
  select nullif(current_setting('test.staff_id',true),'')::uuid
$$;
create function has_pos_permission_v38(text) returns boolean language sql stable as $$
  select coalesce(current_setting('test.manage_products',true),'')='on'
$$;
create table categories(id uuid primary key default gen_random_uuid(),name text,path text,parent_id uuid references categories);
create table brands(id uuid primary key default gen_random_uuid(),name text);
create table customers(id uuid primary key default gen_random_uuid(),name text,phone text,party_code text,address text);
create table products(
  id uuid primary key default gen_random_uuid(),item_code text unique,name text not null,
  category_id uuid references categories,brand_id uuid references brands,barcode text,model_number text,description text,
  selling_price numeric(12,2) default 0,avg_cost numeric(12,2) default 0,min_stock_level numeric default 0,
  online_visible boolean default false,is_active boolean default true,status text default 'active',
  warranty_months integer default 0,serial_required boolean default false,track_inventory boolean default true,
  inventory_ownership text default 'owned',consignment_owner_id uuid references customers,consignment_unit_payout numeric,
  created_at timestamptz default now(),updated_at timestamptz default now()
);
create table stock_balances(
  product_id uuid primary key references products(id) on delete cascade,sellable_qty numeric default 0,
  reserved_qty numeric default 0,damaged_qty numeric default 0,checking_qty numeric default 0,in_transit_qty numeric default 0
);
create table document_items(id uuid primary key default gen_random_uuid(),product_id uuid references products,description text);
alter table products enable row level security;
create policy visible_products on products for all to authenticated using(true) with check(true);
grant usage on schema public,auth to authenticated;
grant select on all tables in schema public to authenticated;
grant update on products to authenticated;
