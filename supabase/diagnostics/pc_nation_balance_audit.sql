-- READ ONLY. Run in Retail Supabase SQL Editor and review the one result.
-- Run after migration 095 and registration of the verified opening balances.
-- This does not correct any balance.
with profile as (
  select id,name,party_code,due_balance,store_credit_balance from public.customers where party_code='PC-8A5109'
), details as (
  select d.id,d.document_no,d.document_type,d.status,d.document_date,d.created_at,
    d.total_amount,d.paid_amount,d.balance_amount,d.notes,d.party_balance_applied,d.party_balance_delta,
    d.party_balance_customer_id,
    coalesce(sum(cf.amount) filter(where cf.entry_type='cash_in'),0) money_in,
    coalesce(sum(cf.amount) filter(where cf.entry_type='cash_out'),0) money_out,
    coalesce(jsonb_agg(jsonb_build_object('id',cf.id,'entry_type',cf.entry_type,'amount',cf.amount,
      'method',coalesce(pm.name,cf.account_name),'created_at',cf.created_at) order by cf.created_at,cf.id)
      filter(where cf.id is not null),'[]'::jsonb) payment_entries
  from public.documents d join profile p on d.customer_id=p.id or d.party_balance_customer_id=p.id
  left join public.cashflow_entries cf on cf.document_id=d.id
  left join public.payment_methods pm on pm.id=cf.payment_method_id
  group by d.id
), movements as (
  select d.*,case
    when document_type='reservation' and party_balance_applied then coalesce(party_balance_delta,0)
    when status in ('cancelled','void','voided','draft') then 0
    when party_balance_applied then coalesce(party_balance_delta,0)
    when document_type in ('invoice','refund') then coalesce(total_amount,0)-money_in+money_out
    when document_type in ('customer_payment','supplier_payment') then money_out-money_in
    else 0 end balance_change
  from details d
)
select jsonb_build_object('profile',to_jsonb(p),
  'stored_balance',p.due_balance-p.store_credit_balance,
  'opening_balance',coalesce(o.amount,0),'opening_effective_date',o.effective_date,
  'document_movement',coalesce((select sum(balance_change) from movements),0),
  'consignment_movement',coalesce((select sum(balance_delta) from public.consignment_sale_ledger where owner_id=p.id),0),
  'difference',p.due_balance-p.store_credit_balance-coalesce(o.amount,0)-coalesce((select sum(balance_change) from movements),0)
    -coalesce((select sum(balance_delta) from public.consignment_sale_ledger where owner_id=p.id),0),
  'documents',coalesce((select jsonb_agg(to_jsonb(m) order by document_date,created_at,id) from movements m),'[]'::jsonb)) audit
from profile p left join public.party_opening_balances o on o.profile_id=p.id;
