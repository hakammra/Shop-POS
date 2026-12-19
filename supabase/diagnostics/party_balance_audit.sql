-- READ ONLY. Lists every profile whose stored balance differs from recorded
-- business movements. A difference requires investigation, not an automatic reset.
-- Run after migration 095 and registration of the verified opening balances.
-- Run in Retail Supabase SQL Editor; no POS session token is required.
with payments as (
  select document_id,
    coalesce(sum(amount) filter(where entry_type='cash_in'),0) money_in,
    coalesce(sum(amount) filter(where entry_type='cash_out'),0) money_out
  from public.cashflow_entries group by document_id
), events as (
  select d.customer_id profile_id,case
    when d.document_type='reservation' and d.party_balance_applied and d.party_balance_customer_id=d.customer_id then coalesce(d.party_balance_delta,0)
    when d.status in ('cancelled','void','voided','draft') then 0
    when d.party_balance_applied and d.party_balance_customer_id=d.customer_id then coalesce(d.party_balance_delta,0)
    when d.document_type in ('invoice','refund') then coalesce(d.total_amount,0)-coalesce(p.money_in,0)+coalesce(p.money_out,0)
    when d.document_type in ('customer_payment','supplier_payment') then coalesce(p.money_out,0)-coalesce(p.money_in,0)
    else 0 end delta
  from public.documents d left join payments p on p.document_id=d.id where d.customer_id is not null
  union all
  select d.party_balance_customer_id,coalesce(d.party_balance_delta,0)
  from public.documents d where d.party_balance_applied and d.party_balance_customer_id is not null
    and d.party_balance_customer_id is distinct from d.customer_id
    and (d.document_type='reservation' or coalesce(d.status,'') not in ('cancelled','void','voided','draft'))
  union all
  select owner_id,balance_delta from public.consignment_sale_ledger
), totals as (
  select profile_id,round(sum(delta),2) history_balance from events group by profile_id
), balances as (
  select c.id,c.party_code,c.name,round(c.due_balance-c.store_credit_balance,2) recorded_balance,
    coalesce(o.amount,0) opening_balance,coalesce(t.history_balance,0) transaction_movement,
    coalesce(o.amount,0)+coalesce(t.history_balance,0) history_balance,
    round(c.due_balance-c.store_credit_balance-coalesce(o.amount,0)-coalesce(t.history_balance,0),2) difference
  from public.customers c left join totals t on t.profile_id=c.id
  left join public.party_opening_balances o on o.profile_id=c.id
)
select * from balances where abs(difference)>0.005 order by abs(difference) desc,party_code,id;
