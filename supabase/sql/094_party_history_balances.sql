-- Read-only customer/supplier history with payment splits and running balances.
-- Run in Retail Supabase after 093, then deploy the frontend.
-- Does not modify customer balances, documents or payment records.
begin;

create or replace function public.get_party_history_v94(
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
    select d.id,d.document_no,d.document_type,d.status,d.total_amount,d.paid_amount,d.balance_amount,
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
  ), running as materialized (
    select e.*,sum(balance_delta) over(order by date,created_at,id rows unbounded preceding) balance_after
    from effects e
  ), summary as (
    select count(*) total_count,coalesce(sum(balance_delta),0) history_net,
      md5(coalesce(string_agg(to_jsonb(r)::text,'' order by id),'')) snapshot_key from running r
  ), page as (
    select * from running order by date desc,created_at desc,id desc
    limit greatest(1,least(coalesce(p_limit,250),1000)) offset greatest(coalesce(p_offset,0),0)
  )
  select jsonb_build_object('profile',profile,'profile_id',p_profile_id,'recorded_balance',recorded,
    'history_net',s.history_net,'difference',round(recorded-s.history_net,2),
    'reconciled',abs(recorded-s.history_net)<0.005,'total_count',s.total_count,'snapshot_key',s.snapshot_key,
    'rows',coalesce((select jsonb_agg(to_jsonb(p) order by date desc,created_at desc,id desc) from page p),'[]'::jsonb))
  into result from summary s;
  return result;
end;
$$;

revoke all on function public.get_party_history_v94(uuid,integer,integer) from public;
grant execute on function public.get_party_history_v94(uuid,integer,integer) to authenticated;
notify pgrst,'reload schema';
commit;
