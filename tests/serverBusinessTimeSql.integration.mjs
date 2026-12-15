// Uses the same optional disposable PGlite installation as cashflowSql.integration.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '../tmp/cashflow-sql-check/node_modules/@electric-sql/pglite/dist/index.js';
import { businessDateInput } from '../src/lib/businessClock.js';

const sql = (name) => readFile(new URL(`../supabase/sql/${name}`, import.meta.url), 'utf8');
const extract = (source, name) => source.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`, 'i'))[0];

test('server business time SQL and existing document rules', async (t) => {
  const db = new PGlite();
  const query = async (text, params = []) => (await db.query(text, params)).rows;
  const clock = async () => (await query('select get_business_time_v92() as clock'))[0].clock;
  const docId = '00000000-0000-0000-0000-000000000001';
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000002'::uuid$$;
      create table document_sequences(document_type text, document_year integer, last_no integer, primary key(document_type,document_year));
      create table documents(id uuid primary key, document_type text, document_date timestamptz, updated_at timestamptz);
      create table cashflow_entries(document_id uuid, created_at timestamptz, register_shift_id uuid);
      create function public.replace_retail_wholesale_invoice_v81(uuid,jsonb,jsonb,jsonb) returns jsonb language sql as $$select jsonb_build_object('id',$1,'document_no','SAMPLE')$$;`);
    await db.exec(extract(await sql('074_inventory_conditions_reservations_consignment_dashboard.sql'), 'next_document_no'));
    await db.exec(extract(await sql('083_sales_invoice_buyback_date_corrections.sql'), 'replace_retail_wholesale_invoice_v83'));
    await query("insert into documents values($1,'invoice','1999-01-01T00:00:00Z',null)", [docId]);
    const before = await query("select oid::regprocedure::text as name,prosrc from pg_proc where proname in ('next_document_no','replace_retail_wholesale_invoice_v83') order by proname");
    const migration = await sql('092_server_business_time.sql');
    await db.exec(migration);

    await t.test('anonymous requests get only server time and the Sri Lanka business date', async () => {
      await db.exec('set role anon');
      try {
        const result = await clock();
        assert.deepEqual(Object.keys(result).sort(), ['business_date', 'business_timezone', 'server_time']);
        assert.equal(result.business_timezone, 'Asia/Colombo');
        assert.equal(result.business_date, businessDateInput(result.server_time));
        assert.ok(Number.isFinite(Date.parse(result.server_time)));
      } finally { await db.exec('reset role'); }
    });
    await t.test('each request gets fresh server time', async () => {
      const first = await clock();
      const second = await clock();
      assert.ok(Date.parse(second.server_time) >= Date.parse(first.server_time));
    });
    await t.test('existing numbering and invoice mutation bodies are retained', async () => {
      assert.deepEqual(await query("select oid::regprocedure::text as name,prosrc from pg_proc where proname in ('next_document_no','replace_retail_wholesale_invoice_v83') order by proname"), before);
      const configs = await query("select proconfig from pg_proc where proname in ('next_document_no','replace_retail_wholesale_invoice_v83')");
      for (const row of configs) assert.ok(row.proconfig.some((value) => /^timezone=Asia\/Colombo$/i.test(value)));
      const year = (await clock()).business_date.slice(2, 4);
      assert.match((await query("select next_document_no('invoice') as number"))[0].number, new RegExp(`^${year}100`));
    });
    await t.test('authorized correction accepts Sri Lanka today independently of caller timezone', async () => {
      const today = (await clock()).business_date;
      await db.exec("set timezone='Etc/GMT+12'");
      const result = (await query("select replace_retail_wholesale_invoice_v83($1,$2,'[]','[]') as result", [docId, { document_date: today }]))[0].result;
      assert.equal(result.document_date, today);
      const document = (await query('select document_date from documents where id=$1', [docId]))[0];
      assert.equal(businessDateInput(document.document_date), today);
      await db.exec("set timezone='UTC'");
    });
    await t.test('intentional historical dates remain supported', async () => {
      const result = (await query("select replace_retail_wholesale_invoice_v83($1,$2,'[]','[]') as result", [docId, { document_date: '2024-02-29' }]))[0].result;
      assert.equal(result.document_date, '2024-02-29');
      assert.equal(businessDateInput((await query('select document_date from documents where id=$1', [docId]))[0].document_date), '2024-02-29');
    });
    await t.test('the existing prohibition on future invoice dates is preserved', async () => {
      const date = new Date(`${(await clock()).business_date}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() + 1);
      await assert.rejects(query("select replace_retail_wholesale_invoice_v83($1,$2,'[]','[]')", [docId, { document_date: date.toISOString().slice(0, 10) }]), /cannot be in the future/);
    });
    await t.test('rerunning the migration does not rewrite documents or sequences', async () => {
      const records = await query('select * from documents');
      const sequences = await query('select * from document_sequences');
      await db.exec(migration);
      assert.deepEqual(await query('select * from documents'), records);
      assert.deepEqual(await query('select * from document_sequences'), sequences);
    });
  } finally { await db.close(); }
});
