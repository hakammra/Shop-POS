export function isManualCashflowDocument(document) {
  return ['expense', 'other_income', 'account_transfer'].includes(document?.document_type);
}

export function cashflowDirectionLabel(entry) {
  if (entry.entry_type === 'non_cash') return 'Credit / account';
  const direction = entry.entry_type === 'cash_out' ? 'out' : 'in';
  return entry.documents?.document_type === 'account_transfer' && !entry.counts_in_cashflow
    ? `Transfer ${direction}` : `Cash ${direction}`;
}

export function cashflowDateLabel(entry) {
  return new Date(entry.transaction_at).toLocaleString('en-LK', {
    timeZone: 'Asia/Colombo', day: '2-digit', month: 'short', year: 'numeric',
    ...(entry.documents?.document_type === 'account_transfer' ? {} : { hour: '2-digit', minute: '2-digit' })
  });
}

export function summarizeCashflow(entries) {
  let cashIn = 0;
  let cashOut = 0;
  let creditActivity = 0;
  for (const entry of entries) {
    const cents = Math.round(Number(entry.amount || 0) * 100);
    if (entry.entry_type === 'non_cash') creditActivity += cents;
    if (entry.counts_in_cashflow && entry.entry_type === 'cash_in') cashIn += cents;
    if (entry.counts_in_cashflow && entry.entry_type === 'cash_out') cashOut += cents;
  }
  return { cashIn: cashIn / 100, cashOut: cashOut / 100, netCash: (cashIn - cashOut) / 100, creditActivity: creditActivity / 100 };
}

export async function loadCashflowPeriod(client, from, to, signal) {
  const pageSize = 1000;
  const entries = [];
  let offset = 0;
  while (true) {
    let request = client.from('cashflow_reporting_v99').select('*')
      .order('transaction_at', { ascending: false }).order('created_at', { ascending: false })
      .order('id', { ascending: false }).range(offset, offset + pageSize - 1);
    if (from) request = request.gte('transaction_at', from);
    if (to) request = request.lt('transaction_at', to);
    if (signal) request = request.abortSignal(signal);
    const { data, error } = await request;
    if (error) return { data: [], error: /cashflow_reporting_v99/i.test(error.message)
      ? { message: 'Run migration 099_cashflow_transfer_reporting.sql in Retail Supabase to load Cashflow.' } : error };
    if (!data?.length) return { data: entries, error: null };
    entries.push(...data);
    offset += data.length;
  }
}

// The query supplies newest-first rows ordered by transaction date, posting time and ID. Walk
// backwards so each balance includes only earlier movements in this period.
export function buildPeriodCashflowLedger(entries, paymentMethodId = 'all') {
  let balanceCents = 0;
  return entries.filter((entry) => (entry.entry_type === 'non_cash' || entry.payment_methods?.affects_cashflow !== false)
    && (paymentMethodId === 'all' || entry.payment_method_id === paymentMethodId))
    .reverse().map((entry) => {
      const amountCents = Math.round(Number(entry.amount || 0) * 100);
      if (Number.isFinite(amountCents)) {
        if (entry.entry_type === 'cash_in') balanceCents += amountCents;
        else if (entry.entry_type === 'cash_out') balanceCents -= amountCents;
      }
      return { ...entry, period_balance_after: balanceCents / 100 };
    }).reverse();
}

export function cashflowMonth(date) {
  const value = new Date(date);
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit' }).formatToParts(value);
  return {
    key: `${parts.find((part) => part.type === 'year').value}-${parts.find((part) => part.type === 'month').value}`,
    label: value.toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo', month: 'long', year: 'numeric' })
  };
}
