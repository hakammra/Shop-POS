// Disposable PostgreSQL tests; no connection to Supabase or production data.
// npm install --prefix tmp/cashflow-sql-check --no-save --package-lock=false @electric-sql/pglite
// node --test tests/cashflowSql.integration.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '../tmp/cashflow-sql-check/node_modules/@electric-sql/pglite/dist/index.js';
import { buildPeriodCashflowLedger, cashflowMonth, summarizeCashflow } from '../src/lib/cashflowLedger.js';

const sql = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const fn = (source, name) => source.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`, 'i'))[0];
const admin = '00000000-0000-0000-0000-000000000001';
const staff = '00000000-0000-0000-0000-000000000002';
let db;
const query = async (text, params = []) => (await db.query(text, params)).rows;
const useStaff = (id) => query("select set_config('test.staff_id', $1, false)", [id]);
const history = async (id, limit = 250, offset = 0) => (await query('select get_payment_account_history_v91($1, $2, $3) as data', [id, limit, offset]))[0].data;
async function addDocument(type = 'other_income', amount = 100, method = 'cash', date = '2026-11-01T09:00:00Z', extra = {}) {
  const methodId = (await query('select id from payment_methods where name=$1', [method]))[0].id;
  const document = (await query('insert into documents(document_no, document_type, payment_method_id, document_date, customer_id) values($1,$2,$3,$4,$5) returning *', [`TEST-${crypto.randomUUID()}`, type, methodId, extra.documentDate || date, extra.customerId || null]))[0];
  const flow = (await query('insert into cashflow_entries(document_id,entry_type,amount,payment_method_id,created_at,register_shift_id) values($1,$2,$3,$4,$5,$6) returning *', [document.id, extra.direction || (type === 'expense' ? 'cash_out' : 'cash_in'), amount, methodId, date, extra.registerId || null]))[0];
  return { document, flow, methodId };
}

test('cashflow backend permission, reversal and ledger integration', async (t) => {
  db = new PGlite();
  try {
    await db.exec(await sql('tests/fixtures/cashflowSchema.sql'));
    await db.exec(fn(await sql('supabase/sql/038_trusted_devices_staff_pins_permissions.sql'), 'has_pos_permission_v38'));
    const registerSql = await sql('supabase/sql/068_sales_invoice_deletion.sql');
    await db.exec(fn(registerSql, 'resync_closed_register_v68'));
    await db.exec(fn(registerSql, 'cashflow_resync_closed_register_v68'));
    await db.exec(fn(await sql('supabase/sql/042_double_entry_accounting_statements.sql'), 'accounting_document_trigger_v42'));
    const migration = await sql('supabase/sql/091_cashflow_deletion_and_account_ledger.sql');
    await db.exec(migration);
    await db.exec(`create trigger documents_operator_audit_v38 before insert or update or delete on documents for each row execute function audit_document_operator_v38();
      create trigger accounting_documents_sync_v42 after delete on documents for each row execute function accounting_document_trigger_v42();
      create trigger cashflow_resync_closed_register_v68_trigger after insert or update or delete on cashflow_entries for each row execute function cashflow_resync_closed_register_v68();`);
    await query("insert into staff(id,role,permissions) values($1,'admin','{}'),($2,'staff','{\"manage_cashflow\":true,\"delete_documents\":true}')", [admin, staff]);
    await db.exec("insert into payment_methods(name,account_kind,is_paid_method,affects_cashflow) values('cash','cash',true,true),('bank','bank',true,false),('credit','other',false,false);");
    await query("select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false)");
    await useStaff(admin);
    const original = await addDocument('expense');

    await t.test('ordinary staff and generic document-delete permission cannot delete cashflow', async () => {
      await useStaff(staff);
      await assert.rejects(query('select delete_manual_cashflow_document_v91($1)', [original.document.id]), /permission required/i);
      await assert.rejects(query('delete from documents where id=$1', [original.document.id]), /permission required/i);
      assert.equal((await query('select count(*)::int as n from cashflow_entries where document_id=$1', [original.document.id]))[0].n, 1);
    });
    await t.test('explicit cashflow permission works without broad document deletion', async () => {
      await query("update staff set permissions='{\"manage_cashflow\":true,\"delete_cashflow_documents\":true}' where id=$1", [staff]);
      await query('select delete_manual_cashflow_document_v91($1)', [original.document.id]);
      assert.equal((await query('select count(*)::int as n from cashflow_entries where document_id=$1', [original.document.id]))[0].n, 0);
      await query("update staff set permissions='{\"manage_cashflow\":false,\"delete_cashflow_documents\":true}' where id=$1", [staff]);
      await assert.rejects(history(original.methodId), /Cashflow permission required/);
      await useStaff('');
      await assert.rejects(history(original.methodId), /POS is locked/);
      await useStaff(admin);
    });
    await t.test('administrator deletion cascades accounting/cheques and recalculates closed register', async () => {
      const shift = (await query("insert into register_shifts(status,opening_cash,counted_cash) values('closed',100,125) returning id"))[0].id;
      const income = await addDocument('other_income', 50, 'cash', undefined, { registerId: shift });
      await addDocument('expense', 25, 'cash', undefined, { registerId: shift });
      const journal = (await query("insert into accounting_journal_entries(source_type,source_key) values('document',$1) returning id", [income.document.id]))[0].id;
      await query('insert into accounting_journal_lines(journal_entry_id) values($1)', [journal]);
      await query('insert into cheque_payments(document_id) values($1)', [income.document.id]);
      await query('select delete_manual_cashflow_document_v91($1)', [income.document.id]);
      const state = (await query('select expected_cash,variance from register_shifts where id=$1', [shift]))[0];
      assert.equal(Number(state.expected_cash), 75);
      assert.equal(Number(state.variance), 50);
      assert.equal((await query('select count(*)::int as n from accounting_journal_entries where id=$1', [journal]))[0].n, 0);
      assert.equal((await query('select count(*)::int as n from accounting_journal_lines where journal_entry_id=$1', [journal]))[0].n, 0);
      assert.equal((await query('select count(*)::int as n from cheque_payments where document_id=$1', [income.document.id]))[0].n, 0);
    });
    await t.test('deleting a transfer removes both account movements', async () => {
      const transfer = await addDocument('account_transfer', 40, 'cash', undefined, { direction: 'cash_out' });
      const bank = (await query("select id from payment_methods where name='bank'"))[0].id;
      await query("insert into cashflow_entries(document_id,entry_type,amount,payment_method_id) values($1,'cash_in',40,$2)", [transfer.document.id, bank]);
      const response = (await query('select delete_manual_cashflow_document_v91($1) as data', [transfer.document.id]))[0].data;
      assert.equal(response.deleted_movements, 2);
      assert.equal((await query('select count(*)::int as n from cashflow_entries where document_id=$1', [transfer.document.id]))[0].n, 0);
    });
    await t.test('source payments, dependent records and linked inventory are protected', async () => {
      for (const type of ['invoice', 'purchase', 'customer_payment', 'supplier_payment']) {
        // Seed non-cashflow source documents as the existing service role does.
        await query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',false)");
        const source = await addDocument(type);
        await query("select set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false)");
        await assert.rejects(query('select delete_manual_cashflow_document_v91($1)', [source.document.id]), /source document/i);
      }
      const linked = await addDocument();
      await query("insert into documents(document_type,linked_document_id) values('other_income',$1)", [linked.document.id]);
      await assert.rejects(query('select delete_manual_cashflow_document_v91($1)', [linked.document.id]), /linked business/);
      await assert.rejects(query('delete from documents where id=$1', [linked.document.id]), /linked business/);
      const inventory = await addDocument();
      await query('insert into document_items(document_id) values($1)', [inventory.document.id]);
      await assert.rejects(query('select delete_manual_cashflow_document_v91($1)', [inventory.document.id]), /linked business/);
    });
    await t.test('running balances span all history, tie timestamps and follow backdated transfer dates', async () => {
      const method = (await query("insert into payment_methods(name,account_kind,affects_cashflow) values('ledger','bank',false) returning id"))[0].id;
      await addDocument('other_income', 1000, 'ledger', '2026-10-31T18:29:00Z');
      await addDocument('expense', 125, 'ledger', '2026-10-31T18:31:00Z');
      await addDocument('account_transfer', 25, 'ledger', '2026-12-01T08:00:00Z', { direction: 'cash_out', documentDate: '2026-11-01T00:00:00Z' });
      await addDocument('other_income', 50, 'ledger', '2026-11-02T08:00:00Z');
      await addDocument('other_income', 0.1, 'ledger', '2026-11-02T08:00:00Z');
      await addDocument('other_income', 0.2, 'ledger', '2026-11-02T08:00:00Z');
      const full = await history(method);
      assert.equal(full.account.balance, 900.3);
      assert.equal(full.entries[0].balance_after, 900.3);
      const limited = await history(method, 2);
      assert.deepEqual(limited.entries, full.entries.slice(0, 2));
      assert.equal(limited.has_more, true);
      const older = await history(method, 2, 2);
      assert.deepEqual(older.entries, full.entries.slice(2, 4));
      assert.equal(full.entries.at(-1).balance_after, 1000);
      const transfer = full.entries.find((row) => row.documents.document_type === 'account_transfer');
      assert.equal(transfer.balance_after, 850);
      assert.equal(cashflowMonth(full.entries.at(-1).transaction_at).key, '2026-10');
      assert.equal(cashflowMonth(full.entries.at(-2).transaction_at).key, '2026-11');
      await assert.rejects(history(method, 501), /Invalid account history page/);
    });
    await t.test('credit activity does not become money; empty accounts return zero and no rows', async () => {
      await addDocument('other_income', 300, 'credit', undefined, { direction: 'non_cash' });
      await addDocument('other_income', 100, 'credit', undefined, { direction: 'cash_in' });
      const creditId = (await query("select id from payment_methods where name='credit'"))[0].id;
      const result = await history(creditId);
      assert.equal(result.account.balance, 0);
      assert.equal(result.account.non_cash_activity, 300);
      assert.equal(result.entries[0].balance_after, 300);
      const emptyId = (await query("insert into payment_methods(name) values('empty') returning id"))[0].id;
      assert.deepEqual((await history(emptyId)).entries, []);
      assert.equal((await history(emptyId)).account.balance, 0);
    });
    await t.test('backdated transfers cross the cashflow boundary on the enabled side only', async () => {
      const migration = await sql('supabase/sql/099_cashflow_transfer_reporting.sql');
      await db.exec(migration);
      await db.exec(migration);
      await db.exec(`insert into payment_methods(name, account_kind, affects_cashflow)
        values ('tracked bank', 'bank', true), ('holding', 'other', false);`);
      const postedAt = '2026-10-28T10:00:00Z';
      const transferDate = '2026-10-09T00:00:00Z';
      const addTransfer = async (amount, from, to) => {
        const { document, methodId } = await addDocument('account_transfer', amount, from, postedAt, { documentDate: transferDate, direction: 'cash_out' });
        const [destination] = await query(`insert into cashflow_entries(document_id, entry_type, amount, payment_method_id, created_at)
          select $1, 'cash_in', $2, id, $4 from payment_methods where name = $3 returning payment_method_id`, [document.id, amount, to, postedAt]);
        return { ...document, from: methodId, to: destination.payment_method_id };
      };
      const pocket = await addTransfer(500, 'cash', 'holding');
      await addTransfer(120, 'bank', 'cash');
      await addTransfer(80, 'cash', 'tracked bank');
      await addTransfer(90, 'bank', 'holding');
      const expense = await addDocument('expense', 20, 'cash', postedAt, { documentDate: transferDate });
      const reportDay = (day) => query(`select * from cashflow_reporting_v99
        where (transaction_at at time zone 'Asia/Colombo')::date = $1::date
        order by transaction_at desc, created_at desc, id desc`, [day]);
      const oldRows = await reportDay('2026-10-09');
      assert.equal(oldRows.length, 8);
      assert.deepEqual(summarizeCashflow(oldRows), { cashIn: 120, cashOut: 500, netCash: -380, creditActivity: 0 });
      assert.equal(buildPeriodCashflowLedger(oldRows)[0].period_balance_after, -380);
      assert.deepEqual(summarizeCashflow(await reportDay('2026-10-28')), { cashIn: 0, cashOut: 20, netCash: -20, creditActivity: 0 });

      const before = await query('select * from cashflow_entries where document_id = $1 order by id', [pocket.id]);
      await useStaff(staff);
      await assert.rejects(query('select update_cash_transfer_date_v99($1,$2)', [pocket.id, '2026-10-12']), /Cashflow permission required/i);
      await useStaff(admin);
      await assert.rejects(query('select update_cash_transfer_date_v99($1,$2)', [expense.document.id, '2026-10-12']), /transfer not found/i);
      await query('select update_cash_transfer_date_v99($1,$2)', [pocket.id, '2026-10-12']);
      assert.deepEqual(await query('select * from cashflow_entries where document_id = $1 order by id', [pocket.id]), before);
      assert.deepEqual(summarizeCashflow(await reportDay('2026-10-12')), { cashIn: 0, cashOut: 500, netCash: -500, creditActivity: 0 });
      assert.equal(summarizeCashflow(await reportDay('2026-10-09')).cashOut, 0);
      for (const account of [pocket.from, pocket.to]) {
        const entry = (await history(account)).entries.find((row) => row.document_id === pocket.id);
        assert.equal(new Date(entry.transaction_at).toISOString(), '2026-10-12T00:00:00.000Z');
      }
      assert.deepEqual(await query(`select has_table_privilege('authenticated', 'public.cashflow_reporting_v99', 'select') as authenticated,
        has_table_privilege('anon', 'public.cashflow_reporting_v99', 'select') as anon`), [{ authenticated: true, anon: false }]);
    });
    await t.test('migration is safe to rerun without deleting movements or granting staff access', async () => {
      const before = await query('select count(*)::int as n from cashflow_entries');
      const permissions = await query('select permissions from staff where id=$1', [staff]);
      await db.exec(migration);
      assert.deepEqual(await query('select count(*)::int as n from cashflow_entries'), before);
      assert.deepEqual(await query('select permissions from staff where id=$1', [staff]), permissions);
    });
    await t.test('authenticated RPC access is granted while the internal assertion stays private', async () => {
      const privileges = (await query("select has_function_privilege('authenticated','delete_manual_cashflow_document_v91(uuid)','EXECUTE') as deletion, has_function_privilege('authenticated','get_payment_account_history_v91(uuid,integer,integer)','EXECUTE') as history, has_function_privilege('authenticated','assert_cashflow_document_deletion_v91(uuid)','EXECUTE') as internal"))[0];
      assert.deepEqual(privileges, { deletion: true, history: true, internal: false });
      await db.exec('set role authenticated');
      try { assert.equal((await history(original.methodId)).account.payment_method_id, original.methodId); }
      finally { await db.exec('reset role'); }
    });
  } finally { await db.close(); }
});
