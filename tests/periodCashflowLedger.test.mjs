import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPeriodCashflowLedger } from '../src/lib/cashflowLedger.js';

const movement = (id, entry_type, amount, method = 'cash', affectsCashflow = true) => ({
  id, entry_type, amount, payment_method_id: method,
  payment_methods: { affects_cashflow: affectsCashflow }
});

test('today starts at zero and accumulates in time order while preserving newest-first display', () => {
  const rows = [movement('latest', 'cash_out', 200), movement('middle', 'cash_in', 500), movement('earliest', 'cash_out', 100)];
  const original = structuredClone(rows);
  const ledger = buildPeriodCashflowLedger(rows);
  assert.deepEqual(ledger.map((row) => [row.id, row.period_balance_after]), [['latest', 200], ['middle', 400], ['earliest', -100]]);
  assert.deepEqual(rows, original);
  assert.equal(buildPeriodCashflowLedger(rows.slice(0, 2))[0].period_balance_after, 300, 'a different selected period starts from zero again');
});

test('each selected payment account has its own zero-based period movement', () => {
  const rows = [movement('bank-out', 'cash_out', 50, 'bank'), movement('cash-in', 'cash_in', 400), movement('bank-in', 'cash_in', 200, 'bank')];
  assert.deepEqual(buildPeriodCashflowLedger(rows, 'bank').map((row) => row.period_balance_after), [150, 200]);
  assert.deepEqual(buildPeriodCashflowLedger(rows, 'cash').map((row) => row.period_balance_after), [400]);
  assert.equal(buildPeriodCashflowLedger(rows)[0].period_balance_after, 550);
});

test('credit activity leaves cash unchanged and opted-out account movements are excluded', () => {
  const rows = [movement('credit', 'non_cash', 9000, 'credit', false), movement('excluded', 'cash_in', 700, 'other', false), movement('cash', 'cash_in', 100)];
  assert.deepEqual(buildPeriodCashflowLedger(rows).map((row) => [row.id, row.period_balance_after]), [['credit', 100], ['cash', 100]]);
  assert.equal(buildPeriodCashflowLedger(rows, 'credit')[0].period_balance_after, 0);
});

test('both sides of an internal transfer cancel together but affect the selected account', () => {
  const rows = [movement('transfer-in', 'cash_in', 80, 'bank'), movement('transfer-out', 'cash_out', 80), movement('deposit', 'cash_in', 100)];
  assert.equal(buildPeriodCashflowLedger(rows)[0].period_balance_after, 100);
  assert.equal(buildPeriodCashflowLedger(rows, 'cash')[0].period_balance_after, 20);
  assert.equal(buildPeriodCashflowLedger(rows, 'bank')[0].period_balance_after, 80);
});

test('display-only search/type filters do not remove earlier balance effects', () => {
  const ledger = buildPeriodCashflowLedger([movement('expense', 'cash_out', 20), movement('income', 'cash_in', 100)]);
  assert.equal(ledger.filter((row) => row.entry_type === 'cash_out')[0].period_balance_after, 80);
});

test('money uses integer cents and same-timestamp query order is retained', () => {
  const rows = [movement('c', 'cash_in', '0.10'), movement('b', 'cash_in', '0.20'), movement('a', 'cash_out', '0.30')];
  assert.deepEqual(buildPeriodCashflowLedger(rows).map((row) => row.period_balance_after), [0, -0.1, -0.3]);
  assert.deepEqual(buildPeriodCashflowLedger([]), []);
});
