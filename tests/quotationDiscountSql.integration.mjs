import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '../tmp/cashflow-sql-check/node_modules/@electric-sql/pglite/dist/index.js';
import { saleLineDiscountPayload } from '../src/lib/saleLineDiscount.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');

async function loadFunction(db, filename, name) {
  const source = await read(`supabase/sql/${filename}`);
  const definition = source.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`, 'i'))?.[0];
  assert.ok(definition, `Missing ${name}`);
  await db.exec(definition);
}

test('legacy quotation discounts apply to new invoices and corrections through the Retail invoice writer', async () => {
  const db = new PGlite();
  const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
  const one = async (...args) => (await rows(...args))[0];
  try {
    await db.exec(await read('tests/fixtures/partyHistorySchema.sql'));
    await db.exec(`
      alter table documents add external_document_no text, add created_by_staff_id uuid;
      alter table document_items add created_at timestamptz default now(), add source_document_item_id uuid;
      alter table products add track_inventory boolean default true;
      alter table cashflow_entries add register_shift_id uuid;
      create table warranty_records(sale_document_id uuid);
      create table cheque_payments(document_id uuid);
      create function public.has_pos_permission_v38(text) returns boolean language sql as $$select true$$;
      create function public.current_pos_staff_id_v38() returns uuid language sql as $$select auth.uid()$$;
    `);
    await loadFunction(db, '015_pos_payment_popup_customer_balance.sql', 'apply_customer_outstanding_delta');
    await db.exec(await read('supabase/sql/020_pos_existing_balance_settlement.sql'));
    await loadFunction(db, '024_cod_orders_and_save_time_numbering.sql', 'save_quotation_v24');
    await db.exec(`create function public.save_pos_invoice_v56(jsonb, jsonb, jsonb) returns jsonb
      language sql as $$select public.save_pos_invoice($1, $2, $3)$$`);
    await loadFunction(db, '067_sales_invoice_corrections.sql', 'replace_pos_invoice_v67');

    const { id: product } = await one('insert into products default values returning id');
    await rows('insert into stock_balances(product_id) values($1)', [product]);
    const { id: buyer } = await one("insert into customers(name) values('Sample buyer') returning id");
    const { id: bank } = await one("insert into payment_methods(name) values('Sample bank') returning id");
    const items = [
      ['1026', 1, 2450, 250, 'none'], ['1176', 1, 13500, 1000, 'none'], ['1206', 4, 1350, 400, 'amount'],
      ['1477', 1, 16500, 900, 'amount'], ['1147', 2, 4750, 500, 'amount'], ['1405', 1, 4200, 200, 'amount'],
      ['10028', 1, 7900, 350, 'amount'], ['1124', 1, 5850, 550, 'amount'], ['1210', 1, 2000, 150, 'none']
    ].map(([item_code, qty, unit_price, discount_value, discount_type]) => ({
      product_id: product, item_code, qty, unit_price, discount_type, discount_value,
      line_total: qty * unit_price - discount_value
    }));
    const { result: quote } = await one('select save_quotation_v24($1, $2) result', [{}, items]);
    assert.equal(quote.total_amount, 63000);
    const savedQuoteItems = await rows('select * from document_items where document_id = $1 order by item_code', [quote.id]);
    const header = { customer_id: buyer };
    const payments = [{ payment_method_id: bank, direction: 'in', amount: 63000 }];
    const post = async (lines) => (await one('select save_pos_invoice($1, $2, $3) result', [header, lines, payments])).result;
    const bad = await post(savedQuoteItems);
    assert.equal(bad.total_amount, 64400);
    assert.equal(bad.balance_amount, 1400);

    const patchDiscount = (item) => ({ ...item, ...saleLineDiscountPayload(item.discount_type, item.discount_value) });
    const oldStock = await one('select sellable_qty from stock_balances where product_id = $1', [product]);
    const oldInvoiceItems = await rows('select * from document_items where document_id = $1', [bad.id]);
    const { result: corrected } = await one('select replace_pos_invoice_v67($1, $2, $3, $4) result',
      [bad.id, header, oldInvoiceItems.map(patchDiscount), payments]);
    assert.equal(corrected.id, bad.id);
    assert.equal(corrected.total_amount, 63000);
    assert.equal(corrected.paid_amount, 63000);
    assert.equal(corrected.balance_amount, 0);
    assert.deepEqual(await one('select due_balance::int from customers where id = $1', [buyer]), { due_balance: 0 });
    assert.deepEqual(await rows('select amount::int from cashflow_entries where document_id = $1', [bad.id]), [{ amount: 63000 }]);
    assert.deepEqual(await one('select sellable_qty from stock_balances where product_id = $1', [product]), oldStock);
    assert.deepEqual(await rows(`select item_code, line_total::int from document_items where document_id = $1
      and item_code in ('1026', '1176', '1210') order by item_code`, [bad.id]),
    [{ item_code: '1026', line_total: 2200 }, { item_code: '1176', line_total: 12500 }, { item_code: '1210', line_total: 1850 }]);

    const fromQuote = await post(savedQuoteItems.map(patchDiscount));
    assert.equal(fromQuote.total_amount, quote.total_amount);
    assert.equal(fromQuote.balance_amount, 0);
  } finally { await db.close(); }
});
