-- Minimal disposable schema for the v91 PostgreSQL integration checks.
create role authenticated;
create role anon;
create schema auth;
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb$$;
create table staff(id uuid primary key, role text, permissions jsonb default '{}', is_active boolean default true);
create function current_pos_staff_id_v38() returns uuid language sql stable as $$
  select id from staff where id = nullif(current_setting('test.staff_id', true), '')::uuid and is_active
$$;
create table payment_methods(id uuid primary key default gen_random_uuid(), name text, account_kind text default 'other', is_paid_method boolean default true, affects_cashflow boolean default true, is_active boolean default true);
create table documents(id uuid primary key default gen_random_uuid(), document_no text, document_type text, status text default 'completed', customer_id uuid, supplier_id uuid, linked_document_id uuid references documents(id), payment_method_id uuid references payment_methods(id), document_date timestamptz default now(), updated_at timestamptz default now(), created_by_staff_id uuid, updated_by_staff_id uuid, order_taken_by uuid);
create table document_items(id uuid primary key default gen_random_uuid(), document_id uuid references documents(id) on delete cascade);
create table stock_movements(id uuid primary key default gen_random_uuid(), document_id uuid references documents(id));
create table retail_wholesale_transfers(id uuid primary key default gen_random_uuid(), status text, retail_invoice_document_id uuid, retail_purchase_document_id uuid);
create table register_shifts(id uuid primary key default gen_random_uuid(), status text, opening_cash numeric, counted_cash numeric, expected_cash numeric, variance numeric, updated_at timestamptz);
create table cashflow_entries(id uuid primary key default gen_random_uuid(), document_id uuid not null references documents(id) on delete cascade, entry_type text, account_name text, amount numeric(12,2), description text, created_at timestamptz default now(), payment_method_id uuid references payment_methods(id), register_shift_id uuid references register_shifts(id));
create table accounting_journal_entries(id uuid primary key default gen_random_uuid(), source_type text, source_key text);
create table accounting_journal_lines(id uuid primary key default gen_random_uuid(), journal_entry_id uuid references accounting_journal_entries(id) on delete cascade);
create table cheque_payments(id uuid primary key default gen_random_uuid(), document_id uuid references documents(id) on delete cascade);
-- For these deletion tests, exercise the real journal cleanup trigger, while
-- non-deletion accounting rebuilds are outside this fixture's scope.
create function sync_accounting_document_v42(uuid) returns void language sql as $$select$$;
