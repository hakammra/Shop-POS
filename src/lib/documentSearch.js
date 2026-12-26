export const DOCUMENT_PAGE_SIZE = 250;

const DOCUMENT_COLUMNS = 'id, document_no, job_no, job_status, device_type, device_specs, job_problem, job_accessories, estimated_days, job_ready_at, job_completed_at, external_document_no, document_type, status, total_amount, paid_amount, balance_amount, currency, document_date, created_at, shipping_method, expected_arrival_date, linked_document_id, supplier_id, customer_id, payment_method_id, notes, order_source, order_taken_by, created_by_staff_id, updated_by_staff_id, recipient_name, delivery_phone, delivery_address, delivery_service, tracking_number, delivery_charge, delivery_charge_paid, delivery_fee_mode, cod_collect_amount, cod_received_amount, cod_stock_reserved, reservation_stock_reserved, dispatched_at, delivered_at, settled_at, returned_at, return_reason, unconfirmed_payments, unconfirmed_header, confirmed_at';

// ilike is a contains search, with user-entered SQL wildcards treated literally.
function containsPattern(value) {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}

// Raw PostgREST OR values need quoting, including names containing commas,
// parentheses or quotes. Values passed through .ilike() are encoded by the SDK.
function quoted(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

async function matchingPartyIds(client, table, pattern, signal) {
  const ids = [];
  for (let offset = 0; ; ) {
    signal?.throwIfAborted();
    let query = client.from(table).select('id').ilike('name', pattern)
      .order('id', { ascending: true }).range(offset, offset + DOCUMENT_PAGE_SIZE - 1);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw error;
    const rows = data || [];
    ids.push(...rows.map((row) => row.id));
    if (rows.length < DOCUMENT_PAGE_SIZE) return ids;
    offset += rows.length;
  }
}

export async function loadDocumentPage(client, {
  filters, matchingDocumentIds = null, offset = 0, periodStart, periodEnd, signal
}) {
  signal?.throwIfAborted();
  let partyFilter = '';
  const partyName = filters.customer.trim();
  if (partyName) {
    const pattern = containsPattern(partyName);
    const [customerIds, supplierIds] = await Promise.all([
      matchingPartyIds(client, 'customers', pattern, signal),
      matchingPartyIds(client, 'suppliers', pattern, signal)
    ]);
    const clauses = [];
    if (customerIds.length) clauses.push(`customer_id.in.(${customerIds.map(quoted).join(',')})`);
    if (supplierIds.length) clauses.push(`supplier_id.in.(${supplierIds.map(quoted).join(',')})`);
    // Unlinked documents can have a recipient name instead of a party profile.
    clauses.push(`and(customer_id.is.null,supplier_id.is.null,recipient_name.ilike.${quoted(pattern)})`);
    partyFilter = clauses.join(',');
  }

  signal?.throwIfAborted();
  let query = client.from('documents').select(DOCUMENT_COLUMNS)
    .neq('document_type', 'cod_order')
    .order('created_at', { ascending: false }).order('id', { ascending: false });
  // Apply party/type/date scope before pagination, never after a global limit.
  if (partyFilter) query = query.or(partyFilter);
  if (matchingDocumentIds) query = query.in('id', matchingDocumentIds);
  if (filters.type) query = query.eq('document_type', filters.type);
  if (filters.number) {
    const pattern = quoted(containsPattern(filters.number.trim()));
    query = query.or(`document_no.ilike.${pattern},job_no.ilike.${pattern}`);
  }
  if (periodStart) query = query.gte('document_date', periodStart);
  if (periodEnd) query = query.lt('document_date', periodEnd);
  query = query.range(offset, offset + DOCUMENT_PAGE_SIZE - 1);
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error) throw error;
  const rows = data || [];
  return { rows, nextOffset: offset + rows.length, hasMore: rows.length === DOCUMENT_PAGE_SIZE };
}
