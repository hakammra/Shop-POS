export function isManualCashflowDocument(document) {
  return ['expense', 'other_income', 'account_transfer'].includes(document?.document_type);
}

// The query supplies newest-first rows ordered by created_at, then id. Walk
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
