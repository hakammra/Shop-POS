create role authenticated;
create role anon;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.user_id',true),'')::uuid$$;
select set_config('test.user_id','00000000-0000-0000-0000-000000000099',false);
create table customers(id uuid primary key default gen_random_uuid(),name text,phone text,address text,party_code text,
  is_customer boolean default true,is_supplier boolean default false,due_balance numeric(12,2) default 0,
  store_credit_balance numeric(12,2) default 0,updated_at timestamptz default now());
create table suppliers(id uuid primary key default gen_random_uuid(),name text,phone text,address text,
  party_profile_id uuid references customers(id),created_at timestamptz default now());
create table payment_methods(id uuid primary key default gen_random_uuid(),name text,is_paid_method boolean default true,
  affects_cashflow boolean default true,is_active boolean default true);
create table products(id uuid primary key default gen_random_uuid(),avg_cost numeric default 1,selling_price numeric default 20000);
create table stock_balances(product_id uuid primary key references products(id),sellable_qty numeric default 1000,
  damaged_qty numeric default 0,updated_at timestamptz default now());
create table documents(id uuid primary key default gen_random_uuid(),document_no text,document_type text,status text,
  customer_id uuid references customers(id),supplier_id uuid references suppliers(id),total_amount numeric(12,2) default 0,
  paid_amount numeric(12,2) default 0,balance_amount numeric(12,2) default 0,currency text,
  payment_method_id uuid references payment_methods(id),document_date timestamptz default now(),created_at timestamptz default now(),
  updated_at timestamptz default now(),notes text,party_balance_applied boolean default false,
  party_balance_delta numeric(12,2) default 0,party_balance_customer_id uuid references customers(id));
create table document_items(id uuid primary key default gen_random_uuid(),document_id uuid references documents(id),
  product_id uuid,item_code text,description text,qty numeric,unit_price numeric,unit_cost numeric,discount_type text,
  discount_value numeric,line_total numeric,return_condition text);
create table stock_movements(id uuid primary key default gen_random_uuid(),document_id uuid,product_id uuid,movement_type text,
  qty numeric,unit_cost numeric,notes text);
create table cashflow_entries(id uuid primary key default gen_random_uuid(),document_id uuid references documents(id),
  entry_type text,account_name text,payment_method_id uuid references payment_methods(id),amount numeric(12,2),description text,
  created_at timestamptz default now());
create table consignment_sale_ledger(id uuid primary key default gen_random_uuid(),document_id uuid references documents(id),
  owner_id uuid references customers(id),balance_delta numeric(12,2));
create table app_backups(id uuid primary key default gen_random_uuid(),status text default 'ready',snapshot jsonb default '{}',
  row_counts jsonb default '{}',schema_version integer default 31,snapshot_size_bytes bigint default 0);
create function next_document_no(text) returns text language sql as $$select $1||'-'||gen_random_uuid()::text$$;
grant usage on schema auth,public to authenticated;
grant select on all tables in schema public to authenticated;
alter table customers enable row level security;
create policy visible_profiles on customers for select to authenticated using(name <> 'Hidden profile');
