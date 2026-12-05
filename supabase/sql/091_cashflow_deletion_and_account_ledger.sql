-- Run in Retail Supabase after 090_intelligent_product_search.sql.
-- Administrators already receive every permission. Existing staff permissions
-- are unchanged; delete_cashflow_documents must be granted explicitly.
begin;

create index if not exists cashflow_entries_account_history_v91_idx
  on public.cashflow_entries(payment_method_id, created_at, id);

create or replace function public.assert_cashflow_document_deletion_v91(p_document_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare doc public.documents%rowtype;
begin
  if public.current_pos_staff_id_v38() is null then raise exception 'POS is locked. Enter a staff PIN first'; end if;
  if not coalesce(public.has_pos_permission_v38('manage_cashflow'), false)
     or not coalesce(public.has_pos_permission_v38('delete_cashflow_documents'), false) then
    raise exception 'Delete manual cashflow documents permission required';
  end if;
  select * into doc from public.documents where id = p_document_id;
  if not found then raise exception 'Cashflow document not found'; end if;
  if doc.document_type not in ('expense', 'other_income', 'account_transfer') then
    raise exception 'Delete or correct this payment through its source document';
  end if;
  if doc.customer_id is not null or doc.supplier_id is not null
     or doc.linked_document_id is not null
     or exists(select 1 from public.documents where linked_document_id = doc.id)
     or exists(select 1 from public.document_items where document_id = doc.id)
     or exists(select 1 from public.stock_movements where document_id = doc.id) then
    raise exception 'This movement has linked business records. Correct its source document instead';
  end if;
  if not exists(select 1 from public.cashflow_entries where document_id = doc.id)
     or exists(select 1 from public.cashflow_entries where document_id = doc.id and entry_type not in ('cash_in', 'cash_out')) then
    raise exception 'Only standalone manual inflows, outflows and account transfers can be deleted here';
  end if;
end;
$$;

-- Preserve the v76 attribution/Wholesale guards, with a separate permission
-- for manual cashflow deletion (including direct document API deletions).
create or replace function public.audit_document_operator_v38()
returns trigger language plpgsql security definer set search_path = public as $$
declare operator_id uuid; document_operator_id uuid; needed_permission text; bridge_checkout boolean;
begin
  if coalesce(auth.jwt() ->> 'role', '') = 'service_role'
     or nullif(current_setting('request.jwt.claims', true), '') is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if current_setting('shop_pos.restore_mode',true)='on' then
    return case when tg_op='DELETE' then old else new end;
  end if;
  operator_id := public.current_pos_staff_id_v38();
  if operator_id is null then raise exception 'POS is locked. Enter a staff PIN first'; end if;
  if tg_op = 'DELETE' then
    if exists(select 1 from public.retail_wholesale_transfers t
      where t.status='retail_posted' and (t.retail_invoice_document_id=old.id or t.retail_purchase_document_id=old.id)) then
      raise exception 'This document belongs to a completed Wholesale transfer and cannot be deleted independently';
    end if;
    if old.document_type = 'invoice' then
      if current_setting('shop_pos.sales_edit_cleanup_id', true) = old.id::text
         and public.has_pos_permission_v38('edit_sales_documents') then return old; end if;
      if not public.has_pos_permission_v38('delete_sales_documents') then raise exception 'Delete finalized sales documents permission required'; end if;
      return old;
    end if;
    if old.document_type in ('expense', 'other_income', 'account_transfer') then
      perform public.assert_cashflow_document_deletion_v91(old.id);
      return old;
    end if;
    if not public.has_pos_permission_v38('delete_documents') then raise exception 'You do not have permission to delete documents'; end if;
    return old;
  end if;
  if tg_op='UPDATE' and exists(
    select 1 from public.retail_wholesale_transfers t
    where t.status='retail_posted' and (t.retail_invoice_document_id=old.id or t.retail_purchase_document_id=old.id)
  ) and nullif(current_setting('shop_pos.retail_wholesale_transfer_id',true),'') is null then
    raise exception 'This document belongs to a completed Wholesale transfer and cannot be edited independently';
  end if;
  bridge_checkout := new.document_type='purchase' and nullif(current_setting('shop_pos.retail_wholesale_transfer_id',true),'') is not null;
  document_operator_id:=operator_id;
  if nullif(current_setting('shop_pos.retail_wholesale_operator_id',true),'') is not null then
    select id into document_operator_id from public.staff
    where id=current_setting('shop_pos.retail_wholesale_operator_id',true)::uuid limit 1;
    document_operator_id:=coalesce(document_operator_id,operator_id);
  end if;
  needed_permission := case
    when bridge_checkout then 'pos_sales'
    when new.document_type in ('invoice','unconfirmed_sale') then 'pos_sales'
    when new.document_type in ('reservation','quotation') then 'create_quotes'
    when new.document_type='cod_order' then 'manage_cod_orders'
    when new.document_type='online_order' then 'manage_online_orders'
    when new.document_type='job' then 'manage_jobs'
    when new.document_type in ('purchase','stock_in_transit','stock_receiving','stock_adjustment','stock_condition_transfer','consignment_intake','consignment_return','trade_in') then 'manage_inventory_documents'
    when new.document_type in ('customer_payment','supplier_payment') then 'manage_parties'
    when new.document_type in ('expense','other_income','account_transfer') then 'manage_cashflow'
    when new.document_type='refund' then 'process_returns'
    else 'view_documents' end;
  if not public.has_pos_permission_v38(needed_permission) then raise exception 'The active user does not have permission for this document action'; end if;
  if tg_op='INSERT' then
    new.created_by_staff_id:=document_operator_id;
    if new.document_type='cod_order' then new.order_taken_by:=document_operator_id; end if;
  else
    new.created_by_staff_id:=old.created_by_staff_id;
    if new.document_type='cod_order' then new.order_taken_by:=coalesce(old.order_taken_by,old.created_by_staff_id,operator_id); end if;
  end if;
  new.updated_by_staff_id:=document_operator_id;
  return new;
end;
$$;

create or replace function public.delete_manual_cashflow_document_v91(p_document_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare doc public.documents%rowtype; movement_count bigint;
begin
  -- Check permission before taking a document lock.
  perform public.assert_cashflow_document_deletion_v91(p_document_id);
  select * into doc from public.documents where id = p_document_id for update;
  if not found then raise exception 'Cashflow document not found'; end if;
  perform public.assert_cashflow_document_deletion_v91(p_document_id);
  select count(*) into movement_count from public.cashflow_entries where document_id = doc.id;
  -- Existing FK/trigger rules remove all movements (both sides of transfers),
  -- remove the journal and recalculate any closed register atomically.
  delete from public.documents where id = doc.id;
  return jsonb_build_object('deleted', true, 'document_no', doc.document_no,
    'document_type', doc.document_type, 'deleted_movements', movement_count);
end;
$$;

create or replace function public.get_payment_account_history_v91(
  p_payment_method_id uuid, p_limit integer default 250, p_offset integer default 0
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare result jsonb;
begin
  if public.current_pos_staff_id_v38() is null then raise exception 'POS is locked. Enter a staff PIN first'; end if;
  if not coalesce(public.has_pos_permission_v38('manage_cashflow'), false) then raise exception 'Cashflow permission required'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 500 or p_offset is null or p_offset < 0 then
    raise exception 'Invalid account history page';
  end if;
  if not exists(select 1 from public.payment_methods where id = p_payment_method_id) then raise exception 'Payment account not found'; end if;

  with movements as (
    select cf.id, cf.document_id, cf.entry_type, cf.amount, cf.description, cf.created_at,
      -- Preserve the transfer date entered in Cashflow; all other movements
      -- use their posting timestamp. Ordering and month headings use this date.
      case when d.document_type = 'account_transfer' then coalesce(d.document_date, cf.created_at) else cf.created_at end as transaction_at,
      jsonb_build_object('document_no', d.document_no, 'document_type', d.document_type,
        'status', d.status, 'document_date', d.document_date) as documents,
      case when not coalesce(pm.is_paid_method, true) then
        case when cf.entry_type = 'non_cash' then cf.amount else 0 end
      else case when cf.entry_type = 'cash_in' then cf.amount when cf.entry_type = 'cash_out' then -cf.amount else 0 end end as movement
    from public.cashflow_entries cf
    join public.payment_methods pm on pm.id = cf.payment_method_id
    left join public.documents d on d.id = cf.document_id
    where cf.payment_method_id = p_payment_method_id
  ), ledger as (
    select m.*, round(sum(m.movement) over (
      order by m.transaction_at, m.created_at, m.id rows between unbounded preceding and current row
    ), 2) as balance_after from movements m
  ), page as (
    select * from ledger order by transaction_at desc, created_at desc, id desc limit p_limit offset p_offset
  ), totals as (
    select count(*) as count, round(coalesce(sum(movement), 0), 2) as balance,
      round(coalesce(sum(case when entry_type = 'non_cash' then amount else 0 end), 0), 2) as non_cash_activity
    from movements
  )
  select jsonb_build_object(
    'account', jsonb_build_object('payment_method_id', pm.id, 'payment_method_name', pm.name,
      'account_kind', coalesce(pm.account_kind, 'other'), 'is_paid_method', coalesce(pm.is_paid_method, true),
      'affects_cashflow', coalesce(pm.affects_cashflow, false), 'is_active', pm.is_active,
      'balance', case when coalesce(pm.is_paid_method, true) then totals.balance else 0 end,
      'non_cash_activity', totals.non_cash_activity,
      'usage_count', greatest(totals.count, (select count(*) from public.documents d where d.payment_method_id = pm.id))),
    'entries', coalesce((select jsonb_agg(to_jsonb(page) - 'movement' order by transaction_at desc, created_at desc, id desc) from page), '[]'::jsonb),
    'total_count', totals.count, 'has_more', totals.count > p_offset + p_limit
  ) into result from public.payment_methods pm cross join totals where pm.id = p_payment_method_id;
  return result;
end;
$$;

revoke all on function public.assert_cashflow_document_deletion_v91(uuid) from public, authenticated;
revoke all on function public.delete_manual_cashflow_document_v91(uuid) from public;
revoke all on function public.get_payment_account_history_v91(uuid, integer, integer) from public;
grant execute on function public.delete_manual_cashflow_document_v91(uuid) to authenticated;
grant execute on function public.get_payment_account_history_v91(uuid, integer, integer) to authenticated;
notify pgrst, 'reload schema';
commit;
