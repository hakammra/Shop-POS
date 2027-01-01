import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { PGlite } from '../tmp/cashflow-sql-check/node_modules/@electric-sql/pglite/dist/index.js';

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const fn = (source, name) => source.match(new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\n\\$\\$;`, 'i'))[0];

test('party history reconciles actual invoice/payment writes without changing balances', async (t) => {
  const db = new PGlite();
  const query = async (text, params = []) => (await db.query(text, params)).rows;
  const history = async (id, limit = 250, offset = 0) => (await query('select get_party_history_v95($1,$2,$3) data', [id,limit,offset]))[0].data;
  const net = async (id) => Number((await query('select due_balance-store_credit_balance net from customers where id=$1',[id]))[0].net);
  const customer = async (name, extra = {}) => (await query('insert into customers(name,party_code,is_supplier) values($1,$2,$3) returning id',[name,extra.code || name,extra.supplier ?? false]))[0].id;
  const delta = (id, amount) => query('select apply_customer_outstanding_delta($1,$2)',[id,amount]);
  let product, cash, credit, bank;
  async function sale(id, no, date, total, pays) {
    const result = (await query("select save_pos_invoice($1,$2,$3) data", [
      {customer_id:id,document_no:no},
      [{product_id:product,qty:total < 0 ? -1 : 1,unit_price:Math.abs(total),unit_cost:1}],
      pays.map(([method,amount,direction='in'])=>({payment_method_id:method,amount,direction}))
    ]))[0].data;
    await query('update documents set document_date=$2,created_at=$2 where id=$1',[result.id,date]);
    await query('update cashflow_entries set created_at=$2 where document_id=$1',[result.id,date]);
    return result;
  }
  async function payment(id, amount, direction='in', type='customer_payment', date='2026-11-28T09:00:00Z') {
    const result = (await query('select save_party_payment_v29($1,$2,$3,$4,$5,null) data',[id,type,cash,amount,direction]))[0].data;
    await query('update documents set document_date=$2,created_at=$2 where id=$1',[result.document_id,date]);
    return result;
  }
  async function applied(id,type,amount,status='completed') {
    const [doc] = await query(`insert into documents(document_no,document_type,status,customer_id,party_balance_applied,
      party_balance_customer_id,party_balance_delta) values($1,$2,$3,$4,true,$4,$5) returning id`,[type,type,status,id,amount]);
    await delta(id,amount); return doc.id;
  }
  try {
    await db.exec(await read('tests/fixtures/partyHistorySchema.sql'));
    await db.exec(fn(await read('supabase/sql/015_pos_payment_popup_customer_balance.sql'),'apply_customer_outstanding_delta'));
    await db.exec(await read('supabase/sql/020_pos_existing_balance_settlement.sql'));
    await db.exec(fn(await read('supabase/sql/029_party_payments_cashflow_documents.sql'),'save_party_payment_v29'));
    await db.exec(await read('supabase/sql/094_party_history_balances.sql'));
    const migration = await read('supabase/sql/095_party_opening_balance_history.sql');
    await db.exec(migration);
    const openingFirstMigration = await read('supabase/sql/100_purchase_allocations_and_opening_history.sql');
    await db.exec(openingFirstMigration);
    product = (await query('insert into products default values returning id'))[0].id;
    await query('insert into stock_balances(product_id) values($1)',[product]);
    cash = (await query("insert into payment_methods(name) values('Cash') returning id"))[0].id;
    credit = (await query("insert into payment_methods(name,is_paid_method,affects_cashflow) values('Credit',false,false) returning id"))[0].id;
    bank = (await query("insert into payment_methods(name,affects_cashflow) values('Bank',false) returning id"))[0].id;
    const pc = await customer('pc nation',{code:'PC-8A5109'});
    await sale(pc,'2610000155','2026-10-10T09:00:00Z',15150,[[cash,15150]]);
    await sale(pc,'2610000156','2026-10-10T10:00:00Z',7150,[[cash,7150]]);
    await sale(pc,'2610000287','2026-11-15T09:00:00Z',2200,[[cash,2200]]);
    await sale(pc,'2610000310','2026-11-22T09:00:00Z',7900,[[credit,7900]]);
    await sale(pc,'2610000316','2026-11-22T10:00:00Z',5500,[[credit,5500]]);
    await payment(pc,13400);
    const split = await sale(pc,'2610000385','2026-12-07T09:00:00Z',9550,[[cash,5000],[credit,4550]]);
    await sale(pc,'2610000424','2026-12-16T08:00:00Z',12650,[[credit,12650]]);

    await t.test('9550 split into 5000 cash and 4550 credit changes stored balance by 4550 once', async () => {
      assert.equal(Number(split.resulting_outstanding),4550);
      assert.equal(Number(split.paid_amount),5000);
      assert.equal(Number(split.balance_amount),4550);
      const data = await history(pc);
      assert.equal(data.recorded_balance,17200);
      assert.equal(data.history_net,17200);
      assert.equal(data.reconciled,true);
      const row = data.rows.find((r)=>r.document_no==='2610000385');
      assert.equal(row.amount,9550);
      assert.equal(row.balance_delta,4550);
      assert.equal(row.balance_after,4550);
      assert.deepEqual(row.payments.map((p)=>[p.name,p.amount]).sort(),[['Cash',5000],['Credit',4550]]);
    });
    await t.test('separate customer payments settle earlier invoices without double counting credit', async () => {
      const data = await history(pc);
      assert.equal(data.total_count,8);
      assert.deepEqual(data.rows.map((r)=>r.balance_after),[17200,4550,0,13400,7900,0,0,0]);
      assert.equal(data.rows.find((r)=>r.document_type==='customer_payment').balance_delta,-13400);
    });
    await t.test('an unregistered balance difference is reported without inventing an opening', async () => {
      await delta(pc,9050);
      const data = await history(pc);
      assert.equal(data.history_net,17200);
      assert.equal(data.recorded_balance,26250);
      assert.equal(data.difference,9050);
      assert.equal(data.reconciled,false);
      assert.equal(await net(pc),26250);
      const [audit] = await query(await read('supabase/diagnostics/pc_nation_balance_audit.sql'));
      assert.equal(audit.audit.difference,9050);
      assert.equal(audit.audit.documents.find((r)=>r.document_no==='2610000385').money_in,5000);
      const globalAudit = await query(await read('supabase/diagnostics/party_balance_audit.sql'));
      assert.equal(globalAudit.find((r)=>r.id===pc).difference,'9050.00');
      if (process.env.PARTY_HISTORY_PREVIEW_PATH) await writeFile(process.env.PARTY_HISTORY_PREVIEW_PATH,JSON.stringify(data,null,2));
      await delta(pc,-9050);
    });
    await t.test('spending existing credit changes the balance even when document balance is zero', async () => {
      const id = await customer('Existing credit');
      await payment(id,500);
      await sale(id,'CREDIT-USED','2026-12-01T09:00:00Z',300,[]);
      const data = await history(id);
      assert.equal(await net(id),-200);
      assert.equal(data.history_net,-200);
      assert.equal(data.rows.find((r)=>r.document_no==='CREDIT-USED').balance_delta,300);
      assert.equal(data.reconciled,true);
    });
    await t.test('recording a previously applied opening adds a history row without applying the amount again', async () => {
      await delta(pc,9050);
      const before = await query('select * from customers where id=$1',[pc]);
      const docs = await query('select * from documents order by id');
      const flows = await query('select * from cashflow_entries order by id');
      await query("insert into party_opening_balances(profile_id,effective_date,amount,source_note) values($1,'2026-09-01',9050,'Original owner-supplied opening already applied')",[pc]);
      const data = await history(pc);
      assert.equal(data.recorded_balance,26250);
      assert.equal(data.opening_balance,9050);
      assert.equal(data.transaction_net,17200);
      assert.equal(data.history_net,26250);
      assert.equal(data.document_count,8);
      assert.equal(data.total_count,9);
      assert.equal(data.reconciled,true);
      assert.equal(data.difference,0);
      assert.equal(data.rows[1].balance_after,26250);
      assert.equal(data.rows.find((r)=>r.document_no==='2610000385').balance_after,13600);
      const opening=data.rows[0];
      assert.equal(opening.row_kind,'opening_balance');
      assert.equal(opening.balance_after,9050);
      assert.equal(opening.document_no,null);
      assert.deepEqual(opening.payments,[]);
      assert.deepEqual(await query('select * from customers where id=$1',[pc]),before);
      assert.deepEqual(await query('select * from documents order by id'),docs);
      assert.deepEqual(await query('select * from cashflow_entries order by id'),flows);
      assert.equal((await query(await read('supabase/diagnostics/party_balance_audit.sql'))).some((r)=>r.id===pc),false);
      await assert.rejects(query("insert into party_opening_balances(profile_id,amount,source_note) values($1,9050,'Duplicate')",[pc]),/unique constraint/);
      await query('delete from party_opening_balances where profile_id=$1',[pc]);
      await delta(pc,-9050);
    });
    await t.test('unknown opening dates stay unknown and negative starting credit remains signed', async () => {
      const id=await customer('Opening credit');
      await delta(id,-500);
      await query("insert into party_opening_balances(profile_id,amount,source_note) values($1,-500,'Verified earlier credit')",[id]);
      await sale(id,'USING-OPENING-CREDIT','2026-09-01T09:00:00Z',300,[]);
      const data=await history(id);
      assert.equal(data.history_net,-200);
      assert.equal(data.reconciled,true);
      assert.equal(data.rows[0].date,null);
      assert.equal(data.rows[0].balance_after,-500);
      assert.equal(data.rows[1].balance_after,-200);
    });
    await t.test('the opening appears first on the first page without duplicating it or changing running balances', async () => {
      const id=await customer('Paged opening');
      await delta(id,1000);
      await query("insert into party_opening_balances(profile_id,amount,source_note) values($1,1000,'Already-applied opening')",[id]);
      await query("insert into documents(customer_id,document_type,status) select $1,'job','completed' from generate_series(1,300)",[id]);
      const first=await history(id,250);
      const last=await history(id,250,250);
      assert.equal(first.total_count,301);
      assert.equal(first.document_count,300);
      assert.equal(first.rows[0].row_kind,'opening_balance');
      assert.equal(first.rows[0].balance_after,1000);
      assert.equal(first.rows[1].balance_after,1000);
      assert.equal(last.rows.some((row) => row.row_kind === 'opening_balance'),false);
      assert.equal(new Set([...first.rows,...last.rows].map((row) => row.id)).size,301);
      assert.match(first.snapshot_key,/^opening-first-v100:/);
      assert.equal(first.snapshot_key,last.snapshot_key);
    });

    await t.test('purchase credit and paid entries share a ceiling based on the final document amount', async () => {
      await db.exec(openingFirstMigration);
      const [purchase] = await query("insert into documents(document_type,total_amount) values('purchase',1000) returning id");
      const insertSplit = `insert into cashflow_entries(document_id,entry_type,payment_method_id,amount)
        values ($1,'non_cash',$2,$4),($1,'cash_out',$3,$5)`;
      await assert.rejects(query(insertSplit,[purchase.id,credit,bank,1000,1000]),/Payments and credit exceed the purchase total/);
      assert.deepEqual(await query('select id from cashflow_entries where document_id=$1',[purchase.id]), []);
      await query(insertSplit,[purchase.id,credit,bank,400,600]);
      await assert.rejects(query("update cashflow_entries set amount=700 where document_id=$1 and entry_type='cash_out'",[purchase.id]),/Payments and credit exceed the purchase total/);
      assert.deepEqual(await query('select sum(amount)::int as total from cashflow_entries where document_id=$1',[purchase.id]), [{total:1000}]);

      await db.transaction(async (tx) => {
        const { rows: [transit] } = await tx.query("insert into documents(document_type,total_amount) values('stock_in_transit',999.99) returning id");
        await tx.query(insertSplit,[transit.id,credit,bank,400,600]);
        await tx.query('update documents set total_amount=1000 where id=$1',[transit.id]);
      });

      // An already-recorded split can be restored, then have its timestamp repaired.
      const [legacy] = await query("insert into documents(document_type,total_amount) values('purchase',1000) returning id");
      await db.transaction(async (tx) => {
        await tx.exec("set local shop_pos.restore_mode='on'");
        await tx.query(insertSplit,[legacy.id,credit,bank,1000,1000]);
      });
      await query('update cashflow_entries set created_at=now() where document_id=$1',[legacy.id]);
      assert.deepEqual(await query('select sum(amount)::int as total from cashflow_entries where document_id=$1',[legacy.id]), [{total:2000}]);
    });
    await t.test('returns kept as credit reduce debt while cash refunds have no extra balance effect', async () => {
      const id = await customer('Returns');
      await sale(id,'RETURN-SOURCE','2026-10-01T09:00:00Z',1000,[[credit,1000]]);
      await sale(id,'CREDIT-RETURN','2026-10-02T09:00:00Z',-400,[[credit,400]]);
      await sale(id,'CASH-RETURN','2026-10-03T09:00:00Z',-200,[[cash,200,'out']]);
      const data = await history(id);
      assert.equal(data.recorded_balance,600);
      assert.equal(data.history_net,600);
      assert.equal(data.rows.find((r)=>r.document_no==='CASH-RETURN').balance_delta,0);
      assert.equal(data.rows.find((r)=>r.document_no==='CREDIT-RETURN').amount,-400);
      assert.equal(data.rows.find((r)=>r.document_no==='CASH-RETURN').amount,-200);
    });
    await t.test('paid methods excluded from cashflow totals still count as genuine customer payments', async () => {
      const id = await customer('Bank payments');
      await sale(id,'BANK','2026-12-01T09:00:00Z',1000,[[bank,1000]]);
      const data = await history(id);
      assert.equal(data.history_net,0);
      assert.equal(data.reconciled,true);
      assert.deepEqual(data.rows[0].payments.map((p)=>[p.name,p.entry_type,p.amount]),[['Bank','cash_in',1000]]);
    });
    await t.test('supplier purchases, payments and purchase returns use their actual applied deltas', async () => {
      const id = await customer('Supplier',{supplier:true});
      await applied(id,'purchase',-700);
      await payment(id,300,'out','supplier_payment');
      await applied(id,'purchase_return',100);
      const data = await history(id);
      assert.equal(data.history_net,-300);
      assert.equal(data.reconciled,true);
      assert.equal(data.total_count,3);
    });
    await t.test('cancelled reservation advances stay credited; quotations, jobs and drafts create no debt', async () => {
      const id = await customer('Reservation');
      await applied(id,'reservation',-100,'cancelled');
      for (const type of ['quotation','job','unconfirmed_sale']) await query("insert into documents(customer_id,document_type,status,total_amount) values($1,$2,'draft',9999)",[id,type]);
      const data = await history(id);
      assert.equal(data.total_count,4);
      assert.equal(data.history_net,-100);
      assert.equal(data.reconciled,true);
    });
    await t.test('consignment owner credits appear once even when the sale belongs to another buyer', async () => {
      const id = await customer('Consignment owner');
      const [doc] = await query("insert into documents(document_no,document_type,status,total_amount) values('OTHER-BUYER','invoice','completed',1000) returning id");
      await query('insert into consignment_sale_ledger(document_id,owner_id,balance_delta) values($1,$2,-600)',[doc.id,id]);
      await delta(id,-600);
      const data = await history(id);
      assert.equal(data.history_net,-600);
      assert.equal(data.rows[0].history_type,'consignment_sale');
      assert.equal(data.rows[0].amount,-600);
      assert.equal(data.reconciled,true);
    });
    await t.test('balances and reconciliation cover all rows beyond the old 300-document limit', async () => {
      await query(`insert into documents(customer_id,document_type,status,document_date,created_at)
        select $1,'job','completed','2026-12-16T10:00:00Z','2026-12-16T10:00:00Z' from generate_series(1,350)`,[pc]);
      const first = await history(pc,250);
      const last = await history(pc,250,250);
      assert.equal(first.total_count,358);
      assert.equal(first.rows.length,250);
      assert.equal(last.rows.length,108);
      assert.equal(first.rows[0].balance_after,17200);
      assert.equal(first.history_net,17200);
      assert.equal(first.snapshot_key,last.snapshot_key);
      assert.equal(new Set([...first.rows,...last.rows].map((r)=>r.id)).size,358);
    });
    await t.test('caller permissions and profile row security are retained', async () => {
      const hidden = await customer('Hidden profile');
      await delta(hidden,10);
      await query("insert into party_opening_balances(profile_id,amount,source_note) values($1,10,'Hidden opening')",[hidden]);
      const [p] = await query(`select prosecdef,has_function_privilege('anon',oid,'EXECUTE') anon,
        has_function_privilege('authenticated',oid,'EXECUTE') authenticated from pg_proc where proname='get_party_history_v95'`);
      assert.deepEqual(p,{prosecdef:false,anon:false,authenticated:true});
      await db.exec('set role authenticated');
      try {
        assert.equal((await history(pc)).recorded_balance,17200);
        await assert.rejects(history(hidden),/profile not found/);
        assert.deepEqual(await query('select * from party_opening_balances where profile_id=$1',[hidden]),[]);
        await assert.rejects(query("insert into party_opening_balances(profile_id,amount,source_note) values($1,10,'Unauthorized')",[pc]),/permission denied/);
        await query('select * from party_opening_balances');
      } finally { await db.exec('reset role'); }
      await query("select set_config('test.user_id','',false)");
      await assert.rejects(history(pc),/Sign in to view/);
      await query("select set_config('test.user_id','00000000-0000-0000-0000-000000000099',false)");
    });
    await t.test('opening history is captured and restored with logical backups', async () => {
      const [backup]=await query("insert into app_backups(snapshot) values('{}') returning *");
      const original=await query('select * from party_opening_balances order by profile_id');
      const balances=await query('select * from customers order by id');
      assert.equal(backup.row_counts.party_opening_balances,original.length);
      assert.equal(backup.snapshot.party_opening_balances.length,original.length);
      assert.equal(backup.schema_version,95);
      await query('update party_opening_balances set amount=amount+1');
      await db.exec("set shop_pos.restore_mode='on'");
      try {await query("update app_backups set status='restored' where id=$1",[backup.id]);}
      finally {await db.exec('reset shop_pos.restore_mode');}
      assert.deepEqual(await query('select * from party_opening_balances order by profile_id'),original);
      assert.deepEqual(await query('select * from customers order by id'),balances);
      assert.equal((await history(pc)).history_net,17200);
    });
    await t.test('opening metadata follows parent cleanup during a restore or reset', async () => {
      const id=await customer('Disposable restore profile');
      await query("insert into party_opening_balances(profile_id,amount,source_note) values($1,100,'Restore fixture')",[id]);
      await query('delete from customers where id=$1',[id]);
      assert.deepEqual(await query('select * from party_opening_balances where profile_id=$1',[id]),[]);
    });
    await t.test('safe reruns and read-only history do not rewrite balances or financial records', async () => {
      const tables=['customers','documents','cashflow_entries','party_opening_balances'];
      const snapshots=await Promise.all(tables.map((name)=>query(`select * from ${name} order by id`)));
      const first=await history(pc);
      await db.exec(migration);
      await db.exec(openingFirstMigration);
      assert.deepEqual(await history(pc),first);
      for(let i=0;i<tables.length;i++) assert.deepEqual(await query(`select * from ${tables[i]} order by id`),snapshots[i]);
    });
  } finally { await db.close(); }
});
