const cents = (amount) => Math.round(Number(amount || 0) * 100);

export function remainingPurchasePayment(total, lines, excludingId) {
  const allocated = lines.reduce((sum, line) => (
    line.id === excludingId && excludingId != null ? sum : sum + cents(line.amount)
  ), 0);
  return (cents(total) - allocated) / 100;
}
