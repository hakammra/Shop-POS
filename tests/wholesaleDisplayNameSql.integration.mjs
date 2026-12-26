// Uses disposable local PostgreSQL; never connects to the shop or Wholesale.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '../tmp/cashflow-sql-check/node_modules/@electric-sql/pglite/dist/index.js';
import { pg_trgm } from '../tmp/cashflow-sql-check/node_modules/@electric-sql/pglite/dist/contrib/pg_trgm.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const fn = (source, name) => source.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`, 'i'))[0];

test('Retail display names survive the actual Wholesale sync without changing identity or history', async (t) => {
  const db = new PGlite({ extensions: { pg_trgm } });
  const query = async (text, params = []) => (await db.query(text, params)).rows;
  const sourceId = '00000000-0000-0000-0000-000000000001';
  const originalName = '500W power supply (4 month warranty)';
  const retailName = '500W power supply (3 month warranty)';
  const catalog = (name = originalName, extra = {}) => [{
    wholesale_product_id: sourceId, item_code: 'WHOLE-500W', product_name: name,
    category_name: 'Power Supplies', available_qty: 8, transfer_unit_price: 2000,
    barcode: '123456789', ...extra
  }];
  const sync = async (rows) => {
    await query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',false)");
    return query('select sync_retail_wholesale_catalog_v76($1)', [rows]);
  };
  const useStaff = async (allowed = true) => db.exec(`
    set role authenticated;
    select set_config('request.jwt.claims','{"role":"authenticated"}',false);
    select set_config('test.staff_id','00000000-0000-0000-0000-000000000099',false);
    select set_config('test.manage_products','${allowed ? 'on' : 'off'}',false);`);
  const search = async (text) => (await query("select search_catalog_v90($1,'wholesale') rows", [text]))[0].rows;
  let retailId, linkBefore, normalId;
  try {
    await db.exec(await read('tests/fixtures/wholesaleDisplayNameSchema.sql'));
    const bridge = await read('supabase/sql/076_retail_wholesale_bridge.sql');
    await db.exec(bridge.slice(bridge.indexOf('create table if not exists public.retail_wholesale_product_links'), bridge.indexOf('create table if not exists public.retail_wholesale_transfers')));
    await db.exec(`alter table retail_wholesale_product_links enable row level security;
      grant select on retail_wholesale_product_links to authenticated;
      create policy visible_links on retail_wholesale_product_links for select to authenticated using(true);`);
    await db.exec(fn(await read('supabase/sql/004_nested_categories_updates.sql'), 'get_or_create_category_path'));
    await db.exec(fn(await read('supabase/sql/038_trusted_devices_staff_pins_permissions.sql'), 'guard_product_write_v38'));
    await db.exec(`create trigger products_permission_v38 before insert or update or delete on products
      for each row execute function guard_product_write_v38();`);
    await db.exec(fn(bridge, 'sync_retail_wholesale_catalog_v76'));
    await db.exec(bridge.slice(bridge.indexOf('create or replace view public.pos_product_catalog_v76'), bridge.indexOf('-- Only the Retail Edge Function')));
    const picker = await read('supabase/sql/078_pos_payment_layout_walkin_refunds.sql');
    await db.exec(picker.slice(picker.indexOf('create or replace view public.product_stock_view'), picker.indexOf('-- Viewing fresh Wholesale availability')));
    await sync(catalog());
    [linkBefore] = await query('select * from retail_wholesale_product_links where wholesale_product_id=$1', [sourceId]);
    retailId = linkBefore.retail_product_id;
    normalId = (await query("insert into products(item_code,name) values('RETAIL','Retail keyboard') returning id"))[0].id;
    await query('update products set warranty_months=3,selling_price=3000,avg_cost=1750 where id=$1', [retailId]);
    await query('update stock_balances set sellable_qty=2,reserved_qty=1 where product_id=$1', [retailId]);
    await query('insert into document_items(product_id,description) values($1,$2)', [retailId, originalName]);
    await db.exec(await read('supabase/sql/090_intelligent_product_search.sql'));
    await db.exec(await read('supabase/sql/093_product_search_relevance.sql'));
    await db.exec('grant usage on schema extensions to authenticated');
    const migration = await read('supabase/sql/096_wholesale_retail_display_names.sql');
    await db.exec(migration);

    await t.test('new metadata does not rename existing products or change the link', async () => {
      const [product] = await query('select name,retail_display_name,warranty_months from products where id=$1', [retailId]);
      assert.deepEqual(product, { name: originalName, retail_display_name: null, warranty_months: 3 });
      assert.deepEqual((await query('select * from retail_wholesale_product_links where wholesale_product_id=$1', [sourceId]))[0], linkBefore);
    });

    await t.test('an alias-only edit updates Retail views and indexed search atomically', async () => {
      await useStaff();
      await query('update products set retail_display_name=$2 where id=$1', [retailId, `  ${retailName}  `]);
      const [product] = await query('select * from pos_product_catalog_v76 where product_id=$1', [retailId]);
      assert.equal(product.name, retailName);
      assert.equal(product.retail_display_name, retailName);
      assert.equal(product.wholesale_name, originalName);
      assert.equal(product.wholesale_product_id, sourceId);
      assert.equal(product.warranty_months, 3);
      assert.equal(Number(product.available_qty), 8);
      assert.equal((await query('select name from product_stock_view where product_id=$1', [retailId]))[0].name, retailName);
      assert.equal((await search('500w 3 month'))[0].name, retailName);
      assert.equal((await search('500w 4 month')).length, 0);
      await db.exec('reset role');
    });

    await t.test('catalog refresh follows changed upstream names/availability while preserving the override, price and warranty', async () => {
      await sync(catalog('Revised wholesale PSU (4 month warranty)', { available_qty: 11, transfer_unit_price: 2200 }));
      const [product] = await query('select * from pos_product_catalog_v76 where product_id=$1', [retailId]);
      assert.equal(product.name, retailName);
      assert.equal(product.wholesale_name, 'Revised wholesale PSU (4 month warranty)');
      assert.equal(product.wholesale_product_id, sourceId);
      assert.equal(product.product_id, retailId);
      assert.equal(Number(product.available_qty), 11);
      assert.equal(product.selling_price, '3000.00');
      assert.equal(product.avg_cost, '1750.00');
      assert.equal(product.warranty_months, 3);
      const [stock] = await query('select * from stock_balances where product_id=$1', [retailId]);
      assert.equal(stock.sellable_qty, '2');
      assert.equal(stock.reserved_qty, '1');
      const [link] = await query('select id,retail_product_id,wholesale_product_id from retail_wholesale_product_links where retail_product_id=$1', [retailId]);
      assert.deepEqual(link, { id: linkBefore.id, retail_product_id: retailId, wholesale_product_id: sourceId });
      assert.equal((await query('select description from document_items where product_id=$1', [retailId]))[0].description, originalName);
    });

    await t.test('clearing the override immediately uses the latest wholesale name and subsequent syncs follow it', async () => {
      await useStaff();
      await query('update products set retail_display_name=$2,name=$3 where id=$1', [retailId, '   ', originalName]);
      assert.equal((await query('select name from products where id=$1', [retailId]))[0].name, 'Revised wholesale PSU (4 month warranty)');
      await db.exec('reset role');
      await sync(catalog('Latest wholesale name'));
      assert.equal((await query('select name from products where id=$1', [retailId]))[0].name, 'Latest wholesale name');
    });

    await t.test('disable and re-enable retain the same override and UUID mapping', async () => {
      await useStaff();
      await query('update products set retail_display_name=$2 where id=$1', [retailId, retailName]);
      await db.exec('reset role');
      await sync([]);
      assert.equal((await query('select is_enabled from retail_wholesale_product_links where retail_product_id=$1', [retailId]))[0].is_enabled, false);
      await sync(catalog());
      const [product] = await query('select * from pos_product_catalog_v76 where product_id=$1', [retailId]);
      assert.equal(product.name, retailName);
      assert.equal(product.wholesale_link_enabled, true);
      assert.equal(product.wholesale_product_id, sourceId);
    });

    await t.test('normal products remain normal, while existing product permissions and lock checks still apply', async () => {
      await useStaff();
      await query('update products set name=$2 where id=$1', [normalId, 'Retail keyboard updated']);
      await assert.rejects(query('update products set retail_display_name=$2 where id=$1', [normalId, 'Alias']), /only available for linked/);
      await useStaff(false);
      await assert.rejects(query('update products set retail_display_name=$2 where id=$1', [retailId, 'Unauthorized']), /permission to change products/);
      await query("select set_config('test.staff_id','',false)");
      await assert.rejects(query('update products set retail_display_name=$2 where id=$1', [retailId, 'Locked']), /POS is locked/);
      await db.exec('reset role');
      const [grants] = await query("select has_function_privilege('authenticated','apply_retail_display_name_v96()','EXECUTE') allowed");
      assert.equal(grants.allowed, false);
      for (const row of await query("select reloptions from pg_class where relname in ('pos_product_catalog_v76','product_stock_view')")) {
        assert.ok(row.reloptions.includes('security_invoker=true'));
      }
    });

    await t.test('the product backup record keeps the alias when restored before links, and the migration is safe to rerun', async () => {
      await useStaff();
      await db.exec('reset role');
      const [backup] = await query('select to_jsonb(p) snapshot from products p where id=$1', [retailId]);
      assert.equal(backup.snapshot.retail_display_name, retailName);
      const restoredId = '00000000-0000-0000-0000-000000000002';
      await query("select set_config('shop_pos.restore_mode','on',false)");
      await query('insert into products select * from jsonb_populate_record(null::products,$1)', [{ ...backup.snapshot, id: restoredId, item_code: 'RESTORED' }]);
      await query("select set_config('shop_pos.restore_mode','off',false)");
      assert.equal((await query('select name,retail_display_name from products where id=$1', [restoredId]))[0].name, retailName);
      const before = await query('select to_jsonb(p) row from products p order by id');
      await db.exec(migration);
      assert.deepEqual(await query('select to_jsonb(p) row from products p order by id'), before);
    });
  } finally {
    await db.close();
  }
});
