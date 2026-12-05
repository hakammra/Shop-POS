export function isManualCashflowDocument(document) {
  return ['expense', 'other_income', 'account_transfer'].includes(document?.document_type);
}

export function cashflowMonth(date) {
  const value = new Date(date);
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit' }).formatToParts(value);
  return {
    key: `${parts.find((part) => part.type === 'year').value}-${parts.find((part) => part.type === 'month').value}`,
    label: value.toLocaleDateString('en-LK', { timeZone: 'Asia/Colombo', month: 'long', year: 'numeric' })
  };
}
