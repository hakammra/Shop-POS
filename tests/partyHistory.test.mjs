import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPartyHistory,fetchCompletePartyHistory,partyHistoryPaymentLines,partyHistoryType,isOpeningHistoryRow } from '../src/lib/partyHistory.js';

const clientFor = (handler) => ({ rpc(name,args) { const response = Promise.resolve().then(()=>handler(name,args)); response.abortSignal=()=>response; return response; } });
const page = (rows,extra={}) => ({profile_id:'pc',rows,total_count:rows.length,snapshot_key:'same',...extra});

test('split payments retain actual amounts and distinguish cash from credit',()=>{
  const lines=partyHistoryPaymentLines({payments:[{id:'cash',name:'Cash',amount:5000,entry_type:'cash_in'},{id:'credit',name:'Credit',amount:4550,entry_type:'non_cash'}]});
  assert.deepEqual(lines.map((p)=>[p.label,p.amount,p.tone]),[['Cash',5000,'payment'],['Credit',4550,'credit']]);
  assert.equal(partyHistoryPaymentLines({payments:[{id:'refund',name:'Cash',amount:500,entry_type:'cash_out'}]})[0].label,'Cash (out)');
});
test('history requests preserve the exact profile and pagination scope',async()=>{
  const client=clientFor((name,args)=>{
    assert.equal(name,'get_party_history_v95');
    assert.deepEqual(args,{p_profile_id:'pc',p_limit:250,p_offset:250});
    return {data:page([{id:'a'}]),error:null};
  });
  assert.equal((await fetchPartyHistory(client,'pc',{offset:250})).rows[0].id,'a');
});
test('another profile’s response or malformed data cannot become the selected history',async()=>{
  for(const data of [null,{},page([],{profile_id:'other'}),page([],{rows:null})]) {
    await assert.rejects(fetchPartyHistory(clientFor(()=>({data,error:null})),'pc'),/Could not verify/);
  }
});
test('missing migration and real database failures stop history rather than fabricating a balance',async()=>{
  await assert.rejects(fetchPartyHistory(clientFor(()=>({error:{message:'Could not find get_party_history_v95 in the schema cache'}})),'pc'),/095_party_opening_balance_history/);
  await assert.rejects(fetchPartyHistory(clientFor(()=>({error:new Error('permission denied')})),'pc'),/permission denied/);
});
test('PDF history fetches every page and keeps server reconciliation metadata',async()=>{
  const client=clientFor((name,args)=>({data:page(args.p_offset?[{id:'last'}]:[{id:'first'},{id:'second'}],{total_count:3,reconciled:false,difference:9050}),error:null}));
  const result=await fetchCompletePartyHistory(client,'pc');
  assert.deepEqual(result.rows.map((r)=>r.id),['first','second','last']);
  assert.equal(result.difference,9050);
  assert.equal(result.reconciled,false);
});
test('PDF creation stops when transactions change or an incomplete page is returned',async()=>{
  for(const next of [page([{id:'changed'}],{snapshot_key:'changed',total_count:2}),page([],{total_count:2})]) {
    const client=clientFor((name,args)=>({data:args.p_offset?next:page([{id:'first'}],{total_count:2}),error:null}));
    await assert.rejects(fetchCompletePartyHistory(client,'pc'),/changed while preparing/);
  }
});

test('opening rows are identified without treating them as payment documents',()=>{
  const row={row_kind:'opening_balance',amount:9050,payments:[]};
  assert.equal(isOpeningHistoryRow(row),true);
  assert.equal(partyHistoryType(row),'Opening Balance');
  assert.deepEqual(partyHistoryPaymentLines(row),[]);
  assert.equal(isOpeningHistoryRow({row_kind:'document'}),false);
});
