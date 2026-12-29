import test from 'node:test';
import assert from 'node:assert/strict';
import { isReusableQuotation, printableDocumentNotes, quotationSaleHandoff } from '../src/lib/quotationSales.js';
import { lineDiscountMode, saleLineDiscountPayload } from '../src/lib/saleLineDiscount.js';

test('draft and historical converted quotations are reusable, while cancelled quotes and other documents are not', () => {
  const quote = { document_type: 'quotation' };
  assert.equal(isReusableQuotation({ ...quote, status: 'draft' }), true);
  assert.equal(isReusableQuotation({ ...quote, status: 'converted' }), true);
  assert.equal(isReusableQuotation({ ...quote, status: 'cancelled' }), false);
  assert.equal(isReusableQuotation({ document_type: 'reservation', status: 'converted' }), false);
  assert.equal(isReusableQuotation(null), false);
});

test('each POS handoff keeps the quoted lines and starts without the original customer, payment, or invoice link', () => {
  const quote = Object.freeze({
    id: 'quote-id', document_no: 'Q-01', document_type: 'quotation', status: 'converted',
    customer_id: 'previous-buyer', party_name: 'Previous buyer', payment_method_id: 'cash',
    linked_document_id: 'previous-invoice', notes: 'Converted to invoice INV-01'
  });
  const items = [{ product_id: 'ssd', qty: 2, unit_price: 7500, discount_type: 'percent', discount_value: 5 }];
  const first = quotationSaleHandoff(quote, items);
  const second = quotationSaleHandoff(quote, items);
  assert.notEqual(first, second);
  assert.deepEqual(second, {
    quoteId: 'quote-id', quoteNo: 'Q-01', customerId: '', customerName: '', notes: 'From quotation Q-01', items
  });
  assert.equal(quote.linked_document_id, 'previous-invoice');
});

test('printing historical quotations keeps their terms and hides the old invoice reference', () => {
  const quote = { document_type: 'quotation', status: 'converted', notes: 'Valid for 7 days.\r\nConverted to invoice INV-01' };
  assert.equal(printableDocumentNotes(quote), 'Valid for 7 days.');
  assert.equal(printableDocumentNotes({ ...quote, document_type: 'invoice' }), quote.notes);
  assert.equal(printableDocumentNotes({ ...quote, status: 'draft' }), quote.notes);
});

test('editing a previously undiscounted line posts a fixed discount unless percent is selected', () => {
  assert.equal(lineDiscountMode('none'), 'amount');
  assert.deepEqual(saleLineDiscountPayload('none', '250'), { discount_type: 'amount', discount_value: 250 });
  assert.deepEqual(saleLineDiscountPayload('percent', '5.5'), { discount_type: 'percent', discount_value: 5.5 });
  assert.deepEqual(saleLineDiscountPayload('amount', 0), { discount_type: 'none', discount_value: 0 });
});
