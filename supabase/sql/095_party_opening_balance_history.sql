-- Opening rows for previously applied customer/supplier starting balances.
-- Run after 094, then register the verified openings with the separate owner
-- import script and deploy the frontend. This never applies a balance twice.
begin;

create table if not exists public.party_opening_balances (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null unique references public.customers(id) on delete cascade,
  effective_date date,
  amount numeric(12,2) not null check(amount<>0),
  source_note text not null check(length(trim(source_note))>0),
  created_at timestamptz not null default now()
);
comment on table public.party_opening_balances is
  'History of already-applied pre-system balances. Recording an opening here does not change any customer balance, document, stock, cashflow or accounting.';
comment on column public.party_opening_balances.effective_date is
  'Original effective date when known; NULL means the source did not specify a date. Opening rows always precede document movements.';

alter table public.party_opening_balances enable row level security;
revoke all on public.party_opening_balances from public, anon, authenticated;
grant select on public.party_opening_balances to authenticated;
grant all on public.party_opening_balances to service_role;
drop policy if exists "Visible profile opening balances" on public.party_opening_balances;
create policy "Visible profile opening balances" on public.party_opening_balances
  for select to authenticated using (
    exists(select 1 from public.customers c where c.id=profile_id)
  );

-- Core restore recreates customers before it marks a snapshot restored.
create or replace function public.augment_party_openings_backup_v95()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  new.snapshot:=coalesce(new.snapshot,'{}'::jsonb)||jsonb_build_object(
    'party_opening_balances',coalesce((select jsonb_agg(to_jsonb(o) order by o.profile_id) from public.party_opening_balances o),'[]'::jsonb));
  new.row_counts:=coalesce(new.row_counts,'{}'::jsonb)||jsonb_build_object('party_opening_balances',(select count(*) from public.party_opening_balances));
  new.schema_version:=greatest(coalesce(new.schema_version,31),95);
  new.snapshot_size_bytes:=pg_column_size(new.snapshot);
  return new;
end;
$$;
drop trigger if exists augment_party_openings_backup_v95_trigger on public.app_backups;
create trigger augment_party_openings_backup_v95_trigger before insert or update of snapshot on public.app_backups
  for each row execute function public.augment_party_openings_backup_v95();

create or replace function public.restore_party_openings_backup_v95()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.status<>'restored' or current_setting('shop_pos.restore_mode',true) is distinct from 'on' then return new; end if;
  delete from public.party_opening_balances;
  -- Older snapshots have no opening metadata; never infer it from a balance gap.
  insert into public.party_opening_balances
    select * from jsonb_populate_recordset(null::public.party_opening_balances,coalesce(new.snapshot->'party_opening_balances','[]'::jsonb));
  return new;
end;
$$;
drop trigger if exists restore_party_openings_backup_v95_trigger on public.app_backups;
create trigger restore_party_openings_backup_v95_trigger after update of status on public.app_backups
  for each row execute function public.restore_party_openings_backup_v95();
revoke all on function public.augment_party_openings_backup_v95() from public;
revoke all on function public.restore_party_openings_backup_v95() from public;

create or replace function public.get_party_history_v95(
  p_profile_id uuid, p_limit integer default 250, p_offset integer default 0
)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare profile jsonb; recorded numeric; result jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to view customer or supplier history'; end if;
  select jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'address',c.address,
    'party_code',c.party_code,'is_customer',c.is_customer,'is_supplier',c.is_supplier,
    'due_balance',c.due_balance,'store_credit_balance',c.store_credit_balance),
    round(coalesce(c.due_balance,0)-coalesce(c.store_credit_balance,0),2)
  into profile,recorded from public.customers c where c.id=p_profile_id;
  if profile is null then raise exception 'Customer or supplier profile not found'; end if;

  with relevant as materialized (
    select d.* from public.documents d
    where d.customer_id=p_profile_id or d.party_balance_customer_id=p_profile_id
      or exists(select 1 from public.suppliers s where s.id=d.supplier_id and s.party_profile_id=p_profile_id)
      or exists(select 1 from public.consignment_sale_ledger l where l.document_id=d.id and l.owner_id=p_profile_id)
  ), flows as (
    select cf.document_id,
      coalesce(sum(cf.amount) filter(where cf.entry_type='cash_in'),0) cash_in,
      coalesce(sum(cf.amount) filter(where cf.entry_type='cash_out'),0) cash_out,
      jsonb_agg(jsonb_build_object('id',cf.id,'entry_type',cf.entry_type,
        'name',coalesce(pm.name,cf.account_name,'Unknown payment'),'amount',cf.amount)
        order by case when cf.entry_type='non_cash' then 1 else 0 end,cf.created_at,cf.id) payments
    from public.cashflow_entries cf join relevant d on d.id=cf.document_id
    left join public.payment_methods pm on pm.id=cf.payment_method_id
    group by cf.document_id
  ), consignments as (
    select l.document_id,sum(l.balance_delta) delta from public.consignment_sale_ledger l
    where l.owner_id=p_profile_id group by l.document_id
  ), effects as (
    select 'document'::text row_kind,d.id,d.document_no,d.document_type,d.status,d.total_amount,d.paid_amount,d.balance_amount,
      d.document_date,d.created_at,d.updated_at,d.notes,
      coalesce(d.document_date,d.created_at) date,
      case when d.customer_id is distinct from p_profile_id and c.document_id is not null
        then 'consignment_sale' else d.document_type end history_type,
      case when d.customer_id is distinct from p_profile_id and c.document_id is not null
        then c.delta else coalesce(nullif(d.total_amount,0),d.paid_amount,0) end amount,
      case when d.customer_id is distinct from p_profile_id and c.document_id is not null then
        jsonb_build_array(jsonb_build_object('id',d.id,'entry_type','non_cash','name','Consignment payable','amount',abs(c.delta)))
        else coalesce(f.payments,'[]'::jsonb) end payments,
      round((case
        -- Cancelling a reservation explicitly retains its advance as credit.
        when d.document_type='reservation' and d.party_balance_applied and d.party_balance_customer_id=p_profile_id
          then coalesce(d.party_balance_delta,0)
        when d.status in ('cancelled','void','voided','draft') then 0
        when d.party_balance_applied and d.party_balance_customer_id=p_profile_id
          then coalesce(d.party_balance_delta,0)
        when d.customer_id=p_profile_id and d.document_type in ('invoice','refund')
          then coalesce(d.total_amount,0)-coalesce(f.cash_in,0)+coalesce(f.cash_out,0)
        when d.customer_id=p_profile_id and d.document_type in ('customer_payment','supplier_payment')
          then coalesce(f.cash_out,0)-coalesce(f.cash_in,0)
        else 0 end)+coalesce(c.delta,0),2) balance_delta
    from relevant d left join flows f on f.document_id=d.id left join consignments c on c.document_id=d.id
  ), entries as (
    select * from effects
    union all
    select 'opening_balance'::text,o.id,null::text,'opening_balance'::text,'recorded'::text,
      o.amount,0::numeric,o.amount,o.effective_date::timestamp at time zone 'Asia/Colombo',
      o.created_at,o.created_at,o.source_note,o.effective_date::timestamp at time zone 'Asia/Colombo',
      'opening_balance'::text,o.amount,'[]'::jsonb,o.amount
    from public.party_opening_balances o where o.profile_id=p_profile_id
  ), running as materialized (
    select e.*,sum(balance_delta) over(order by (row_kind='opening_balance') desc,date,created_at,id rows unbounded preceding) balance_after
    from entries e
  ), summary as (
    select count(*) total_count,count(*) filter(where row_kind='document') document_count,
      coalesce(sum(balance_delta) filter(where row_kind='opening_balance'),0) opening_balance,
      coalesce(sum(balance_delta) filter(where row_kind='document'),0) transaction_net,
      coalesce(sum(balance_delta),0) history_net,
      md5(coalesce(string_agg(to_jsonb(r)::text,'' order by id),'')) snapshot_key from running r
  ), page as (
    select * from running order by (row_kind='opening_balance') asc,date desc,created_at desc,id desc
    limit greatest(1,least(coalesce(p_limit,250),1000)) offset greatest(coalesce(p_offset,0),0)
  )
  select jsonb_build_object('profile',profile,'profile_id',p_profile_id,'recorded_balance',recorded,
    'history_version',95,'opening_balance',s.opening_balance,'transaction_net',s.transaction_net,
    'document_count',s.document_count,'history_net',s.history_net,'difference',round(recorded-s.history_net,2),
    'reconciled',abs(recorded-s.history_net)<0.005,'total_count',s.total_count,'snapshot_key',s.snapshot_key,
    'rows',coalesce((select jsonb_agg(to_jsonb(p) order by (row_kind='opening_balance') asc,date desc,created_at desc,id desc) from page p),'[]'::jsonb))
  into result from summary s;
  return result;
end;
$$;

revoke all on function public.get_party_history_v95(uuid,integer,integer) from public;
grant execute on function public.get_party_history_v95(uuid,integer,integer) to authenticated;
notify pgrst,'reload schema';
commit;
