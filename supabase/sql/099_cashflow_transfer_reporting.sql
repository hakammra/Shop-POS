-- Apply to Retail before deploying the updated Cashflow screens.
begin;

create index if not exists cashflow_entries_document_v99_idx
  on public.cashflow_entries (document_id, entry_type);

-- Use the transfer document's date while retaining the original posting time.
-- A transfer contributes only on the enabled side when its other side is excluded.
create or replace view public.cashflow_reporting_v99
with (security_invoker = true) as
select cf.id, cf.document_id, cf.entry_type, cf.account_name, cf.payment_method_id,
  cf.amount, cf.description, cf.created_at,
  case when d.document_type = 'account_transfer' then coalesce(d.document_date, cf.created_at)
    else cf.created_at end as transaction_at,
  case when pm.id is not null then jsonb_build_object('name', pm.name,
    'affects_cashflow', pm.affects_cashflow, 'account_kind', pm.account_kind) end as payment_methods,
  case when d.id is not null then jsonb_build_object('document_no', d.document_no,
    'document_type', d.document_type, 'document_date', d.document_date,
    'customer_id', d.customer_id, 'supplier_id', d.supplier_id) end as documents,
  case
    when cf.entry_type is distinct from 'cash_in' and cf.entry_type is distinct from 'cash_out' then false
    when d.document_type = 'account_transfer' then
      pm.affects_cashflow is true and exists (
        select 1
        from public.cashflow_entries counterpart
        join public.payment_methods other_method on other_method.id = counterpart.payment_method_id
        where counterpart.document_id = cf.document_id
          and counterpart.entry_type = case cf.entry_type when 'cash_in' then 'cash_out' else 'cash_in' end
          and counterpart.amount = cf.amount
          and other_method.affects_cashflow is false
      )
    else pm.affects_cashflow is distinct from false
  end as counts_in_cashflow
from public.cashflow_entries cf
left join public.documents d on d.id = cf.document_id
left join public.payment_methods pm on pm.id = cf.payment_method_id;

revoke all on public.cashflow_reporting_v99 from public, anon, authenticated;
grant select on public.cashflow_reporting_v99 to authenticated;

create or replace function public.update_cash_transfer_date_v99(p_document_id uuid, p_transfer_date date)
returns jsonb
language plpgsql
security invoker
set search_path = public
set timezone = 'Asia/Colombo'
as $$
declare updated_document public.documents%rowtype;
begin
  if public.current_pos_staff_id_v38() is null then
    raise exception 'POS is locked. Enter a staff PIN first';
  end if;
  if not coalesce(public.has_pos_permission_v38('manage_cashflow'), false) then
    raise exception 'Cashflow permission required';
  end if;
  if p_transfer_date is null or not isfinite(p_transfer_date) then
    raise exception 'Enter a valid transfer date';
  end if;
  update public.documents
     -- Midnight UTC falls on the selected Colombo day and retains the same
     -- calendar date when accounting journals are rebuilt in UTC.
     set document_date = p_transfer_date::timestamp at time zone 'UTC', updated_at = now()
   where id = p_document_id and document_type = 'account_transfer' and status = 'completed'
   returning * into updated_document;
  if not found then raise exception 'Completed account transfer not found'; end if;
  return jsonb_build_object('document_no', updated_document.document_no, 'document_date', updated_document.document_date);
end;
$$;

revoke all on function public.update_cash_transfer_date_v99(uuid, date) from public, anon, authenticated;
grant execute on function public.update_cash_transfer_date_v99(uuid, date) to authenticated;

notify pgrst, 'reload schema';
commit;
