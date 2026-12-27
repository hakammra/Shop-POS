const cents = (amount) => Math.round(Number(amount) * 100);

export function offlineCashBasket({ bill, lines, cash, products, total }) {
  if (!cash || !bill.items.length || bill.items.length > 100 || bill.customerId || bill.documentNo || bill.notes
    || bill.editInvoiceId || bill.editUnconfirmedId || bill.unconfirmedMode || bill.sourceDocumentId || bill.sourceDocumentType
    || bill.sourceQuoteId || bill.sourceReservationId || Number(bill.cartDiscountValue || 0) !== 0
    || !Number.isSafeInteger(cents(total)) || cents(total) <= 0 || !lines.length) return null;
  if (lines.some((line) => line.paymentMethodId !== cash || line.direction !== 'in'
    || line.isPaidMethod === false || !(Number(line.amount) > 0) || line.chequeNumber)
    || cents(lines.reduce((sum, line) => sum + Number(line.amount), 0)) !== cents(total)) return null;

  const byId = new Map(products.map((product) => [product.id, product]));
  const basket = new Map();
  for (const item of bill.items) {
    const product = byId.get(item.product_id);
    const qty = Number(item.qty);
    if (!product || item.isReturn || item.isComponentCredit || item.assemblyGroupId || item.assemblyCode
      || item.isWholesaleLinked || item.trackInventory === false || item.inventoryOwnership === 'consignment'
      || Number(item.discountValue || 0) !== 0 || !Number.isInteger(qty) || qty < 1
      || cents(item.unitPrice) !== product.cents || Number(item.unitPrice) !== product.cents / 100) return null;
    const count = (basket.get(product.id)?.qty || 0) + qty;
    if (count > product.qty || count > 9999) return null;
    basket.set(product.id, { product_id: product.id, qty: count, cents: product.cents });
  }
  const items = [...basket.values()];
  return items.reduce((sum, item) => sum + item.qty * item.cents, 0) === cents(total) ? items : null;
}

export function localCashReceipt(sale, cashName = 'Cash') {
  const pending = !sale.invoice;
  return {
    document: {
      id: sale.invoice?.id, document_no: sale.invoice?.document_no || sale.reference,
      document_type: 'invoice', document_date: sale.sold_at, status: pending ? 'pending sync' : 'completed',
      total_amount: sale.total_cents / 100, paid_amount: sale.total_cents / 100, balance_amount: 0,
      payment_method_name: cashName, pending_offline_sync: pending,
      notes: pending ? 'Cash received. Saved on this PC. Retail invoice number will be assigned after sync.' : ''
    },
    items: sale.items.map((item) => ({
      product_id: item.product_id, item_code: item.code, description: item.name, qty: item.qty,
      unit_price: item.cents / 100, line_total: item.qty * item.cents / 100
    })),
    flows: []
  };
}
