import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { loadDocumentPage } from '../src/lib/documentSearch.js';
import { createLatestRequest } from '../src/lib/catalogSearch.js';

const filters = { customer: 'Atlas Computers', type: '', number: '' };
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json' }
});

function sampleClient(documentRows = [], partyName = 'Atlas Computers') {
  const requests = [];
  const client = createClient('https://document-tests.invalid', 'sample-anon-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input) => {
      const url = new URL(input);
      requests.push(url);
      const table = url.pathname.split('/').at(-1);
      if (table === 'customers') return json(partyName ? [{ id: 'customer-atlas' }] : []);
      if (table === 'suppliers') return json(partyName ? [{ id: 'supplier-atlas' }] : []);
      assert.equal(table, 'documents');
      let rows = documentRows.filter((row) => row.document_type !== 'cod_order');
      const clauses = url.searchParams.getAll('or');
      // Simulate server filtering before its ordered, limited response. The SDK
      // serialization is real; no network request leaves this sample client.
      if (clauses.some((clause) => clause.includes('customer_id.in.'))) {
        rows = rows.filter((row) => row.customer_id === 'customer-atlas'
          || row.supplier_id === 'supplier-atlas'
          || (!row.customer_id && !row.supplier_id && row.recipient_name === partyName));
      }
      const type = url.searchParams.getAll('document_type').find((value) => value.startsWith('eq.'));
      if (type) rows = rows.filter((row) => row.document_type === type.slice(3));
      rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
      const offset = Number(url.searchParams.get('offset') || 0);
      const limit = Number(url.searchParams.get('limit') || rows.length);
      return json(rows.slice(offset, offset + limit));
    } }
  });
  return { client, requests };
}

const document = (id, fields = {}) => ({
  id, document_type: 'invoice', customer_id: 'customer-other', supplier_id: null,
  created_at: '2026-12-01T12:00:00Z', ...fields
});

test('All scopes customer and legacy supplier IDs before the newest-250 limit', async () => {
  const recentOther = Array.from({ length: 350 }, (_, i) => document(`other-${i}`));
  const older = [
    document('older-sale', { customer_id: 'customer-atlas', created_at: '2026-10-01T12:00:00Z' }),
    document('older-purchase', { document_type: 'purchase', customer_id: 'customer-atlas', created_at: '2026-10-02T12:00:00Z' }),
    document('legacy-supplier', { document_type: 'supplier_payment', customer_id: null, supplier_id: 'supplier-atlas', created_at: '2026-10-03T12:00:00Z' }),
    document('recipient', { customer_id: null, recipient_name: 'Atlas Computers', created_at: '2026-10-04T12:00:00Z' })
  ];
  const { client, requests } = sampleClient([...recentOther, ...older]);
  const all = await loadDocumentPage(client, { filters });
  assert.deepEqual(new Set(all.rows.map((row) => row.id)), new Set(older.map((row) => row.id)));
  assert.equal(all.hasMore, false);
  const scope = requests.find((url) => url.pathname.endsWith('/documents')).searchParams.get('or');
  assert.match(scope, /customer_id\.in\.\("customer-atlas"\)/);
  assert.match(scope, /supplier_id\.in\.\("supplier-atlas"\)/);
  const sales = await loadDocumentPage(client, { filters: { ...filters, type: 'invoice' } });
  assert.deepEqual(new Set(sales.rows.map((row) => row.id)), new Set(['older-sale', 'recipient']));
});

test('older matching documents remain available beyond the first party page, with stable ties', async () => {
  const rows = Array.from({ length: 527 }, (_, i) => document(`sale-${String(i).padStart(4, '0')}`, { customer_id: 'customer-atlas' }));
  const { client, requests } = sampleClient(rows);
  const collected = [];
  let offset = 0;
  for (;;) {
    const page = await loadDocumentPage(client, { filters, offset });
    collected.push(...page.rows);
    offset = page.nextOffset;
    if (!page.hasMore) break;
  }
  assert.equal(collected.length, 527);
  assert.equal(new Set(collected.map((row) => row.id)).size, 527);
  assert.equal(collected[0].id, 'sale-0526');
  assert.equal(collected.at(-1).id, 'sale-0000');
  assert.equal(requests.find((url) => url.pathname.endsWith('/documents')).searchParams.get('order'), 'created_at.desc,id.desc');
});

test('party names with punctuation and literal wildcards are safely encoded with number/date/product filters', async () => {
  const name = 'A, B ("PC") 50%_\\';
  const { client, requests } = sampleClient([], name);
  await loadDocumentPage(client, {
    filters: { ...filters, customer: name, number: 'INV,(10)%', type: 'purchase' },
    matchingDocumentIds: ['product-document'],
    periodStart: '2026-10-01T18:30:00Z', periodEnd: '2026-11-01T18:30:00Z'
  });
  assert.equal(requests[0].searchParams.get('name'), 'ilike.%A, B ("PC") 50\\%\\_\\\\%');
  const query = requests.find((url) => url.pathname.endsWith('/documents')).searchParams;
  const ors = query.getAll('or');
  assert.equal(ors.length, 2, 'party OR and document/job number OR are separate ANDed filters');
  assert.ok(ors[0].includes('recipient_name.ilike."%A, B (\\"PC\\") 50\\\\%\\\\_\\\\\\\\%"'));
  assert.equal(query.get('id'), 'in.(product-document)');
  assert.deepEqual(query.getAll('document_date'), ['gte.2026-10-01T18:30:00Z', 'lt.2026-11-01T18:30:00Z']);
});

test('clearing the party restores the unscoped list without looking up names', async () => {
  const { client, requests } = sampleClient([document('visible')]);
  const page = await loadDocumentPage(client, { filters: { ...filters, customer: '' } });
  assert.equal(page.rows[0].id, 'visible');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].searchParams.get('or'), null);
});

test('party lookup errors surface instead of silently showing an incomplete list', async () => {
  const client = createClient('https://document-tests.invalid', 'sample-anon-key', {
    auth: { persistSession: false }, global: { fetch: async () => json({ message: 'Lookup denied' }, 403) }
  });
  await assert.rejects(loadDocumentPage(client, { filters }), { message: 'Lookup denied' });
});

test('changing a filter aborts the old request and its result cannot remain current', async () => {
  const requests = createLatestRequest();
  const old = requests.start();
  const latest = requests.start();
  const { client } = sampleClient();
  await assert.rejects(loadDocumentPage(client, { filters, signal: old.signal }));
  assert.equal(old.isCurrent(), false);
  assert.equal(latest.isCurrent(), true);
});
