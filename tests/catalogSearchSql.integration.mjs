// Real pg_trgm/PostgreSQL search checks using the existing disposable PGlite setup.
// node --test tests/catalogSearchSql.integration.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '../tmp/cashflow-sql-check/node_modules/@electric-sql/pglite/dist/index.js';
import { pg_trgm } from '../tmp/cashflow-sql-check/node_modules/@electric-sql/pglite/dist/contrib/pg_trgm.js';

const sql = (name) => readFile(new URL(`../supabase/sql/${name}`, import.meta.url), 'utf8');
const category = '00000000-0000-0000-0000-000000000001';
const owner = '00000000-0000-0000-0000-000000000002';
const codes = (rows) => rows.map((row) => row.item_code);
const before = (rows, first, later) => {
  const order = codes(rows);
  assert.ok(order.includes(first) && order.includes(later), JSON.stringify(order));
  assert.ok(order.indexOf(first) < order.indexOf(later), `${first} must precede ${later}: ${JSON.stringify(order)}`);
};

test('catalog search relevance with the real v90 index and pg_trgm', async (t) => {
  const db = new PGlite({ extensions: { pg_trgm } });
  const query = async (text, params = []) => (await db.query(text, params)).rows;
  const search = async (term, options = {}) => (await query(
    'select search_catalog_v90($1,$2,$3,$4,$5,$6,$7,$8,$9) as rows',
    [term, options.scope || 'all', options.by || 'any', options.categories ?? null,
      options.uncategorized ?? false, options.activeOnly ?? true, options.trackInventory ?? null,
      options.owner ?? null, options.limit ?? 120]
  ))[0].rows;
  async function add(code, name, extra = {}) {
    await query(`insert into products(item_code,name,barcode,brand_id,category_id,is_active,track_inventory,
      inventory_ownership,consignment_owner_id,is_wholesale_linked,wholesale_link_enabled)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [code, name, extra.barcode ?? null, extra.brand ?? null, extra.category ?? null,
      extra.active ?? true, extra.tracked ?? true, extra.ownership ?? 'owned', extra.owner ?? null,
      extra.wholesale ?? false, extra.enabled ?? false]);
  }
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.user_id',true),'')::uuid$$;
      select set_config('test.user_id','00000000-0000-0000-0000-000000000099',false);
      create table brands(id uuid primary key, name text);
      create table categories(id uuid primary key, name text, path text);
      create table customers(id uuid primary key, name text, phone text, party_code text, address text);
      create table products(id uuid primary key default gen_random_uuid(), item_code text, name text,
        barcode text, model_number text, brand_id uuid references brands, category_id uuid references categories,
        is_active boolean, track_inventory boolean, inventory_ownership text, consignment_owner_id uuid,
        is_wholesale_linked boolean, wholesale_link_enabled boolean);
      create view pos_product_catalog_v76 with (security_invoker=true) as
        select p.id as product_id,p.item_code,p.name,p.barcode,p.category_id,p.is_active,p.track_inventory,
          p.inventory_ownership,p.consignment_owner_id,p.is_wholesale_linked,p.wholesale_link_enabled,
          b.name as brand_name,c.name as category_name,c.path as category_path
        from products p left join brands b on b.id=p.brand_id left join categories c on c.id=p.category_id;
      grant usage on schema auth,public to authenticated;
      grant select on products,brands,categories,customers,pos_product_catalog_v76 to authenticated;`);
    await query('insert into categories values($1,$2,$2)', [category, 'Power supplies']);
    await query('insert into brands values($1,$2)', [owner, 'Kingston']);
    await add('A-500GB', '500GB hard drive (3m warranty)');
    await add('Z-500W', '500W gaming power supply 6 pin (3m warranty)', { category });
    await add('Y-500-W', 'Gaming power supply 500 W 8 pin', { category });
    await add('B-SCATTERED', '500GB drive with a W adapter');
    await add('C-600W', '600W power supply (3m warranty)', { category });
    await add('A-PREFIX', 'Powerful supply adapter');
    await add('B-WORDS', 'Power cable and supply adapter');
    await add('Z-PHRASE', 'Compact power supply');
    await add('A-RAMAXEL', 'Ramaxel memory');
    await add('Z-RAM', 'Desktop RAM module');
    await add('A-KINGSTUN', 'Kingstun 256GB SSD');
    await add('B-KINGSTONPRO', 'KingstonPro 256GB SSD');
    await add('Y-KINGSTON', 'Kingston 256GB SSD');
    await add('Z-KINGSTON-512', 'Kingston 512GB SSD');
    await add('X-BRAND', 'Desktop 256GB SSD', { brand: owner });
    await add('X-2560', 'Kingston 2560GB SSD');
    await add('ABC123', 'Spare connector');
    await add('ID-BARCODE', 'Spare cable', { barcode: 'ABC123' });
    await add('ID-NAME', 'ABC123 spare adapter');
    await add('ABC123-PREFIX', 'Spare bracket');
    await add('FILTER-WHOLESALE', '500W Wholesale power supply', { category, wholesale: true, enabled: true });
    await add('FILTER-DISABLED', '500W Disabled Wholesale link', { wholesale: true });
    await add('FILTER-CONSIGNMENT', '500W Consignment power supply', { ownership: 'consignment', owner });
    await add('FILTER-INACTIVE', '500W Inactive power supply', { active: false });
    await add('FILTER-SERVICE', '500W power supply fitting service', { tracked: false });
    await db.exec(await sql('090_intelligent_product_search.sql'));
    // Supabase provides authenticated usage of its existing extensions schema.
    await db.exec('grant usage on schema extensions to authenticated');

    const oldOrder = await search('500w');
    before(oldOrder, 'A-500GB', 'Z-500W'); // Reproduce the owner's failure before the fix.
    const products = await query('select * from products order by id');
    const index = await query('select * from product_search_index_v90 order by product_id');
    const migration = await sql('093_product_search_relevance.sql');
    await db.exec(migration);

    await t.test('500W names precede 500GB warranty and separated-number matches', async () => {
      for (const term of ['500w', '500 W', '500-w', '500W']) {
        const rows = await search(term);
        for (const literal of ['Z-500W', 'Y-500-W']) {
          before(rows, literal, 'A-500GB');
          before(rows, literal, 'B-SCATTERED');
        }
        assert.ok(!codes(rows).includes('C-600W'));
      }
    });
    await t.test('whole name phrases precede scattered words and word prefixes', async () => {
      const rows = await search('power supply');
      before(rows, 'Z-PHRASE', 'B-WORDS');
      before(rows, 'B-WORDS', 'A-PREFIX');
      before(await search('ram'), 'Z-RAM', 'A-RAMAXEL');
    });
    await t.test('complete words precede prefixes and typo suggestions regardless of item code', async () => {
      const rows = await search('kingston');
      before(rows, 'Y-KINGSTON', 'B-KINGSTONPRO');
      before(rows, 'B-KINGSTONPRO', 'A-KINGSTUN');
      assert.equal(rows.find((row) => row.item_code === 'A-KINGSTUN')._search_match, 'similar');
    });
    await t.test('literal names precede metadata matches and reordered words still work', async () => {
      const rows = await search('kingston 256gb');
      before(rows, 'Y-KINGSTON', 'X-BRAND');
      before(await search('ssd 256gb kingston'), 'Y-KINGSTON', 'B-KINGSTONPRO');
    });
    await t.test('misspelled brands still work while numeric capacities stay strict', async () => {
      const rows = await search('kingstn 256gb');
      assert.ok(codes(rows).includes('Y-KINGSTON'));
      assert.equal(rows.find((row) => row.item_code === 'Y-KINGSTON')._search_match, 'similar');
      assert.ok(!codes(rows).includes('Z-KINGSTON-512'));
      assert.ok(!codes(rows).includes('X-2560'));
    });
    await t.test('exact barcodes and codes retain priority and field selection is respected', async () => {
      const rows = await search('ABC123');
      assert.deepEqual(codes(rows).slice(0, 3), ['ID-BARCODE', 'ABC123', 'ID-NAME']);
      assert.deepEqual(codes(await search('ABC123', { by: 'code' })), ['ABC123', 'ABC123-PREFIX']);
      assert.deepEqual(codes(await search('ABC123', { by: 'barcode' })), ['ID-BARCODE']);
      assert.deepEqual(codes(await search('ABC123', { by: 'name' })), ['ID-NAME']);
    });
    await t.test('category, uncategorized, active, inventory, owner and catalog scopes are retained', async () => {
      const rows = await search('500w', { categories: [category] });
      assert.ok(rows.length > 0 && rows.every((row) => row.category_id === category));
      assert.ok((await search('500w', { uncategorized: true })).every((row) => row.category_id === null));
      assert.ok(!codes(await search('500w')).includes('FILTER-INACTIVE'));
      assert.ok(codes(await search('500w', { activeOnly: false })).includes('FILTER-INACTIVE'));
      assert.deepEqual(codes(await search('500w', { trackInventory: false })), ['FILTER-SERVICE']);
      assert.deepEqual(codes(await search('500w', { scope: 'wholesale' })), ['FILTER-WHOLESALE']);
      assert.deepEqual(codes(await search('500w', { scope: 'consignment', owner })), ['FILTER-CONSIGNMENT']);
    });
    await t.test('relevance is applied before the result limit and empty browsing remains stable', async () => {
      const full = await search('500w');
      assert.deepEqual(await search('500w', { limit: 1 }), full.slice(0, 1));
      assert.ok(!['A-500GB', 'B-SCATTERED'].includes(full[0].item_code));
      const browse = await search('');
      assert.deepEqual(codes(browse), [...codes(browse)].sort());
      assert.deepEqual(await search('500w'), full);
      assert.deepEqual(await search('no matching catalog item xyzzy'), []);
    });
    await t.test('authenticated access stays required and the function keeps invoker permissions', async () => {
      const [permissions] = await query(`select p.prosecdef,
        has_function_privilege('anon',p.oid,'EXECUTE') as anon,
        has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated
        from pg_proc p where p.proname='search_catalog_v90'`);
      assert.deepEqual(permissions, { prosecdef: false, anon: false, authenticated: true });
      const [settings] = await query("select proconfig from pg_proc where proname='search_catalog_v90'");
      assert.ok(settings.proconfig.every((value) => !value.startsWith('pg_trgm.')));
      await db.exec('set role authenticated');
      try { assert.ok(codes(await search('500w')).includes('Z-500W')); }
      finally { await db.exec('reset role'); }
      await query("select set_config('test.user_id','',false)");
      await assert.rejects(search('500w'), /Sign in to search products/);
      await query("select set_config('test.user_id','00000000-0000-0000-0000-000000000099',false)");
    });
    await t.test('typo results do not depend on permission to change the session threshold', async () => {
      const rows = await search('kingstn 256gb');
      try {
        await db.exec("set pg_trgm.word_similarity_threshold='0.99'");
        assert.deepEqual(await search('kingstn 256gb'), rows);
      } finally { await db.exec('reset pg_trgm.word_similarity_threshold'); }
    });
    await t.test('rerunning the migration preserves results, products and index rows', async () => {
      const rows = await search('500w');
      await db.exec(migration);
      assert.deepEqual(await search('500w'), rows);
      assert.deepEqual(await query('select * from products order by id'), products);
      assert.deepEqual(await query('select * from product_search_index_v90 order by product_id'), index);
    });
  } finally { await db.close(); }
});
