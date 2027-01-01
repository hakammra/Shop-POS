export const BALANCE_APPLIED_KEY = 'balance-applied';
export const UNPAID_BALANCE_KEY = 'unpaid-balance';

function amount(value) {
  return Number(value || 0);
}

function round(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function signedPaymentAmount(flow, documentType, documentTotal) {
  const value = amount(flow.amount);
  if (flow.entry_type === 'non_cash') return documentTotal < 0 ? -value : value;
  if (documentType === 'purchase') return flow.entry_type === 'cash_in' ? -value : value;
  return flow.entry_type === 'cash_out' ? -value : value;
}

// Allocate a document's value among its recorded payment methods, any earlier
// party balance consumed by it, and the balance still unpaid. The latter two
// are not cash movements and must never be added to the cashflow ledger.
export function buildPaymentAllocationRows({
  documents,
  flows,
  documentType = 'sales',
  partyKey,
  partyName,
  paymentMethodId = '',
  includeBalanceApplied = !paymentMethodId
}) {
  const byDocument = new Map();
  for (const flow of flows) {
    const current = byDocument.get(flow.document_id) || [];
    current.push(flow);
    byDocument.set(flow.document_id, current);
  }

  const methods = new Map();
  const parties = new Map();
  const balanceAppliedTotals = { entries: 0, amount: 0 };
  for (const document of documents) {
    const documentTotal = amount(document.total_amount);
    const direction = documentTotal < 0 ? -1 : 1;
    const signedFlows = (byDocument.get(document.id) || []).map((flow) => ({
      flow, signed: signedPaymentAmount(flow, documentType, documentTotal)
    }));
    const visibleFlows = paymentMethodId ? signedFlows.filter(({ flow }) => flow.payment_method_id === paymentMethodId) : signedFlows;
    let balanceApplied = 0;
    let unpaid = 0;
    if (includeBalanceApplied || !paymentMethodId) {
      // A filtered report still needs every payment on the bill to calculate applied credit.
      let recorded = 0;
      let paidTowardDocument = 0;
      for (const { flow, signed } of signedFlows) {
        recorded = round(recorded + signed);
        if (flow.entry_type !== 'non_cash' && signed * direction > 0) {
          paidTowardDocument = round(paidTowardDocument + Math.abs(signed));
        }
      }
      const gap = round(documentTotal - recorded);
      const possibleApplied = Math.max(amount(document.paid_amount) - paidTowardDocument, 0);
      if (includeBalanceApplied && gap * direction > 0) {
        balanceApplied = direction * Math.min(Math.abs(gap), possibleApplied);
      }
      unpaid = round(gap - balanceApplied);
    }
    if (paymentMethodId && !visibleFlows.length && !balanceApplied) continue;

    const key = partyKey(document);
    const current = parties.get(key) || { id: key, party: partyName(document), amounts: {}, total: 0, documentTotal: 0, documents: 0 };
    for (const { flow, signed } of visibleFlows) {
      const methodKey = flow.payment_method_id || `account:${flow.account_name || 'unknown'}`;
      if (!methods.has(methodKey)) methods.set(methodKey, { key: methodKey, name: flow.payment_methods?.name || flow.account_name || 'Unknown' });
      current.amounts[methodKey] = round(amount(current.amounts[methodKey]) + signed);
      current.total = round(current.total + signed);
    }

    if (includeBalanceApplied) {
      current.amounts[BALANCE_APPLIED_KEY] = round(amount(current.amounts[BALANCE_APPLIED_KEY]) + balanceApplied);
      current.total = round(current.total + balanceApplied);
      if (balanceApplied) {
        balanceAppliedTotals.entries += 1;
        balanceAppliedTotals.amount = round(balanceAppliedTotals.amount + balanceApplied);
      }
    }
    if (!paymentMethodId) {
      current.amounts[UNPAID_BALANCE_KEY] = round(amount(current.amounts[UNPAID_BALANCE_KEY]) + unpaid);
      current.total = round(current.total + unpaid);
    }

    current.documentTotal = round(current.documentTotal + documentTotal);
    current.documents += 1;
    parties.set(key, current);
  }

  return {
    methods: [...methods.values()].sort((a, b) => a.name.localeCompare(b.name)),
    rows: [...parties.values()].sort((a, b) => a.party.localeCompare(b.party)),
    balanceAppliedTotals
  };
}
