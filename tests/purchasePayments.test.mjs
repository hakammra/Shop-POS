import assert from 'node:assert/strict';
import test from 'node:test';
import { remainingPurchasePayment } from '../src/lib/purchasePayments.js';

test('credit and paid lines use the same purchase total in either order', () => {
  const credit = { id: 'credit', isPaidMethod: false, amount: 1000 };
  const bank = { id: 'bank', isPaidMethod: true, amount: 1000 };
  assert.equal(remainingPurchasePayment(1000, [credit]), 0);
  assert.equal(remainingPurchasePayment(1000, [bank]), 0);
  assert.equal(remainingPurchasePayment(1000, [credit, bank]), -1000);
});

test('a partial split leaves room and a line can be edited within its own share', () => {
  const lines = [{ id: 'credit', amount: '400.20' }, { id: 'bank', amount: 500.10 }];
  assert.equal(remainingPurchasePayment(1000, lines), 99.70);
  assert.equal(remainingPurchasePayment(1000, lines, 'credit'), 499.90);
  assert.equal(remainingPurchasePayment(850, lines), -50.30);
});
