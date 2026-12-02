import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogSearchArgs, createLatestRequest, filterCustomers } from '../src/lib/catalogSearch.js';

test('query, scope and specifications identify different searches', () => {
  const retail = catalogSearchArgs({ query: 'kingstn 256gb' });
  const wholesale = catalogSearchArgs({ query: 'kingstn 256gb', scope: 'wholesale' });
  assert.notDeepEqual(retail, wholesale);
  assert.notDeepEqual(retail, catalogSearchArgs({ query: 'kingstn 512gb' }));
  assert.deepEqual(catalogSearchArgs({ categoryIds: ['b','a'] }).p_category_ids, ['a','b']);
});

test('older response cannot replace current search and cancellation invalidates in-flight work', async () => {
  const requests = createLatestRequest();
  const earlier = requests.start();
  const latest = requests.start();
  assert.equal(earlier.signal.aborted, true);
  assert.equal(earlier.isCurrent(), false);
  assert.equal(latest.isCurrent(), true);
  requests.cancel();
  assert.equal(latest.isCurrent(), false);
  const fresh = requests.start();
  assert.equal(fresh.isCurrent(), true);
});

test('customer search filters names, phone formatting, address and codes', () => {
  const rows = [
    { id: 'a', name: 'Imran Ali', phone: '077 123 4567', party_code: 'IM123', address: 'Colombo' },
    { id: 'b', name: 'Imran Ahmed', phone: '071 999 1111', party_code: 'IM456', address: 'Kandy' }
  ];
  assert.deepEqual(filterCustomers(rows, 'imran ali').map(row => row.id), ['a']);
  assert.deepEqual(filterCustomers(rows, '077123').map(row => row.id), ['a']);
  assert.deepEqual(filterCustomers(rows, 'IM456').map(row => row.id), ['b']);
  assert.deepEqual(filterCustomers(rows, 'kandy').map(row => row.id), ['b']);
  assert.equal(filterCustomers(rows, 'missing').length, 0);
});
