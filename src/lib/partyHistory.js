export const PARTY_HISTORY_PAGE_SIZE = 250;

export async function fetchPartyHistory(client, profileId, { offset = 0, limit = PARTY_HISTORY_PAGE_SIZE, signal } = {}) {
  let request = client.rpc('get_party_history_v95', { p_profile_id: profileId, p_limit: limit, p_offset: offset });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) {
    if (/get_party_history_v95|schema cache|could not find the function/i.test(error.message || '')) {
      throw new Error('Run migration 095_party_opening_balance_history.sql in Retail Supabase, then refresh this profile.');
    }
    throw error;
  }
  if (!data || data.profile_id !== profileId || !Array.isArray(data.rows)) throw new Error('Could not verify this profile’s history. Refresh and try again.');
  return data;
}

export async function fetchCompletePartyHistory(client, profileId) {
  const first = await fetchPartyHistory(client, profileId, { limit: 1000 });
  const rows = [...first.rows];
  while (rows.length < first.total_count) {
    const next = await fetchPartyHistory(client, profileId, { offset: rows.length, limit: 1000 });
    if (next.snapshot_key !== first.snapshot_key || !next.rows.length) {
      throw new Error('This profile’s history changed while preparing the PDF. Try again to get a consistent statement.');
    }
    rows.push(...next.rows);
  }
  return { ...first, rows };
}

export function partyHistoryType(row) {
  if (isOpeningHistoryRow(row)) return 'Opening Balance';
  return row.history_type === 'consignment_sale' ? 'Consignment Payable' : null;
}

export function isOpeningHistoryRow(row) {
  return row.row_kind === 'opening_balance';
}

export function partyHistoryPaymentLines(row) {
  return (row.payments || []).map((line) => ({
    ...line,
    tone: line.entry_type === 'non_cash' ? 'credit' : 'payment',
    label: `${line.name}${line.entry_type === 'cash_out' ? ' (out)' : ''}`
  }));
}
