'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const E=require('../strategy-engine.js');
test('unused seed earns nothing; 20 invested from 100 and 2 earned is 2%',()=>{
  const l=E.ledger([{type:'buy',shares:2,price:10}],11);
  const p=E.point('tcore','2026-11-27',100,l.profit);
  assert.equal(p.profit,2);assert.equal(p.assets,102);assert.equal(p.rate,2);
});
test('full liquidation keeps gains and fees; missing market price is safe when flat',()=>{
  const l=E.ledger([{type:'buy',shares:2,price:10,fee:1},{type:'sell',shares:2,price:15,fee:1}],null);
  assert.equal(l.profit,8);assert.equal(l.shares,0);
  assert.equal(E.ledger([{type:'buy',shares:2,price:10}],null).profit,null);
});
test('multiple buy and sell cycles preserve all profits',()=>{
  const l=E.ledger([{type:'buy',shares:10,price:10},{type:'sell',shares:10,price:12},{type:'buy',shares:5,price:20}],22);
  assert.equal(l.profit,30);
});
test('moomae reinvestment counted once, fixed initial seed, inactive balances retained',()=>{
  const [p]=E.build({date:'2026-11-27',moomae:{initial_totalSeed:99000,totalSeed:107879.06,portfolios:[{ended:true,acc_profit:8879.06},{symbol:'TQQQ',hold_qty:10,avg_price:50,seed:1000}]},prices:{TQQQ:55}});
  assert.ok(Math.abs(p.profit-8929.06)<1e-5);assert.equal(p.seed,99000);
});
test('mmNoti split principal replaces the fixed comparison without counting cycle profit twice', () => {
  const moomae = {
    initial_totalSeed: 101000, totalSeed: 109402.75,
    seed_flow: { initial_manual: 86000, initial_kis: 15000, deposits: [] },
    portfolios: [{ ended: true, acc_profit: 8879.06 }, { symbol: 'SOXL', hold_qty: 10, avg_price: 20, seed: 500 }]
  };
  const [p] = E.build({ date: '2026-12-19', moomae, prices: { SOXL: 22 } });
  assert.equal(p.seed, 101000);
  assert.equal(p.assets, 109422.75);
  assert.equal(p.profit, 8422.75);
  assert.equal(E.moomaeValuation(null, moomae, '2026-12-19').assets, null);
});
test('the separately stored KIS holding is marked to market once', () => {
  const moomae = { initial_totalSeed: 101000, totalSeed: 101000,
    seed_flow: { wash_snapshot: { date: '2026-12-15', kis: {
      symbol: 'SOXL', qty: 4, avg: 20, now_qty: 3, now_avg: 21, now_date: '2026-12-17'
    } } }, portfolios: [{ symbol: 'SOXL', hold_qty: 2, avg_price: 20 }] };
  const p = E.moomaeValuation(null, moomae, '2026-12-19', { SOXL: 25 });
  assert.deepEqual([p.equity, p.cash, p.assets, p.kisAsOf], [125, 100897, 101022, '2026-12-17']);
  assert.equal(E.moomaeValuation(null, moomae, '2026-12-16', { SOXL: 25 }).equity, 150);
});
test('separately dated mmNoti deposits change the seed and cash once', () => {
  const moomae = { initial_totalSeed: 101000, totalSeed: 104000,
    seed_flow: { deposits: [{ date: '2026-12-20', amount: 2000 }] }, portfolios: [] };
  const before = E.moomaeValuation(null, moomae, '2026-12-19');
  const after = E.moomaeValuation(null, moomae, '2026-12-20');
  assert.deepEqual([before.seed, before.cash, after.seed, after.cash], [101000, 102000, 103000, 104000]);
});
test('Moomae realized P/L counts closed cycles once and expenses each partial sale', () => {
  const data = { portfolios: [
    { ended: true, acc_profit: 100, cycles: [{ end: '2026-09-15', profit: 100 }] },
    { start_date: '2026-09-23', hold_qty: 6, avg_price: 20, trades: [
      { date: '9/23', type: '매수', qty: 10, price: 20, fee: 5 },
      { date: '9/24', type: '매도', qty: 4, price: 26, amount: 104, fee: 2 }
    ] }
  ] };
  const result = E.moomaeRealized(data, '2026-12-20');
  assert.equal(result.tracked, 120);
  assert.equal(result.completed, 100);
  assert.equal(result.partial, 20);
  assert.deepEqual(result.history, [{ date: '2026-09-15', realized: 100 }, { date: '2026-09-24', realized: 120 }]);
  assert.equal(result.kis.realized, null);
  assert.equal(result.total, null);
});

test('KIS position and actual sales use their respective wash-adjusted basis', () => {
  const data = { initial_totalSeed: 99000, totalSeed: 105000, portfolios: [
    { ended:true, cycles:[{ end:'2026-10-10', profit:50 }] }
  ], seed_flow: { initial_manual: 86000, initial_kis: 13000, wash_snapshot:
    { date:'2026-12-15', kis: { symbol:'SOXL', qty:10, avg:20, now_date:'2026-12-17', now_qty:8, now_avg:24,
      sales_complete:true, sales:[
        { date:'2026-12-18', proceeds:58, adjusted_cost:48, fee:1 },
        { date:'2026-12-21', proceeds:62, adjusted_cost:48, fee:1 }
      ] } } } };
  const marks = { SOXL: 30 }, result = E.moomaeRealized(data, '2026-12-20', marks);
  assert.equal(result.kis.seed, 15000);
  assert.equal(result.kis.cost, 192);
  assert.equal(result.kis.unrealized, 48);
  assert.equal(result.kis.realized, 9);
  assert.equal(result.total, 59);
  assert.equal(E.moomaeValuation(null, data, '2026-12-20', marks).seed, 101000);
  assert.equal(E.moomaeValuation(null, data, '2026-12-16', marks).seed, 99000);
  delete data.seed_flow.wash_snapshot.kis.sales[0].adjusted_cost;
  assert.equal(E.moomaeRealized(data, '2026-12-20', marks).total, null);
});

test('Ambiguous trade years cannot produce a realized point', () => {
  const { tracked, history, warnings } = E.moomaeRealized({ portfolios: [{ start_date:'2024-09-23',
    trades:[{ date:'9/23', type:'매수', qty:1, price:10 }, { date:'9/25', type:'매도', qty:1, price:20 }] }] }, '2026-12-20');
  assert.equal(tracked, null);
  assert.deepEqual(history, []);
  assert.equal(warnings, true);
});

test('legacy moomae files without initial_totalSeed use the confirmed fixed 99000 seed',()=>{
  const [p]=E.build({date:'2026-04-28',moomae:{totalSeed:99000,portfolios:[{symbol:'SOXL',hold_qty:10,avg_price:100}]},prices:{SOXL:110}});
  assert.equal(p.seed,99000);assert.equal(p.profit,100);
});
test('VR historical seed follows dated deposits without adding deposit to profit',()=>{
  const vr={vr_seed:'69600',vr_pool:'5000',vr_shares:'1000',vr_v_history:JSON.stringify([{deposit:4600,depositDate:'2026-11-08',cycleWeek:34,startDate:'2026-11-09'}])};
  const a=E.build({date:'2026-11-07',vr,prices:{TQQQ:65}})[0],b=E.build({date:'2026-11-09',vr,prices:{TQQQ:65}})[0];
  assert.equal(a.seed,65000);assert.equal(b.seed,69600);assert.equal(a.profit,b.profit);assert.equal(b.profit,400);
});
test('hard seed is cumulative purchases, never reduced by sales',()=>{
  const rows=[{date:'2026-11-01',type:'buy',shares:10,price:10},{date:'2026-11-02',type:'sell',shares:10,price:12},{date:'2026-11-03',type:'buy',shares:5,price:20}];
  const [p]=E.build({date:'2026-11-27',invest:{thard_history:rows},prices:{TQQQ:22}});
  assert.equal(p.seed,200);assert.equal(p.profit,30);assert.equal(p.rate,15);
});
test('S hard stages keep independent purchase seeds, returns, and buy events',()=>{
  const invest={seed_ledger:{},shard_history:[{id:1,date:'2026-11-15',type:'buy',stage:1,shares:143,price:66.68},{id:2,date:'2026-11-20',type:'buy',stage:2,shares:285,price:30.88},{id:3,date:'2026-11-24',type:'buy',stage:2,shares:314,price:32.6}]};
  const rows=E.build({date:'2026-11-25',invest,prices:{SOXL:32.02}});
  assert.deepEqual(rows.map(p=>p.strategy),['shard1','shard2']);
  assert.equal(rows[0].seed,9535.24);assert.equal(rows[1].seed,19037.2);
  assert.ok(Math.abs(rows[0].profit+rows[1].profit+4813.6)<1e-5);
  assert.equal(E.hardEvents(invest).filter(e=>e.strategy==='shard1').length,1);
  assert.equal(E.hardEvents(invest).filter(e=>e.strategy==='shard2').length,2);
  const legacy=E.upsert(E.empty(),[E.point('shard','2026-11-25',28572.44,-4813.6)]);
  const migrated=E.migrateShard(legacy,invest);
  assert.equal(migrated.snapshots.length,2);assert.ok(!migrated.snapshots.some(p=>p.strategy==='shard'));
  assert.ok(Math.abs(E.aggregate(migrated.snapshots,'USD')[0].assets-(28572.44-4813.6))<1e-5);
  assert.deepEqual(E.migrateShard(migrated,invest),migrated);
});
test('S hard stage cannot be guessed for unlabelled trades',()=>{
  assert.throws(()=>E.build({date:'2026-11-25',invest:{shard_history:[{date:'2026-11-15',type:'buy',shares:1,price:10}]},prices:{SOXL:12}}));
});
test('current seed and recorded cash are used for strategy profit', () => {
  const invest = {
    seed_ledger: { tcore: { seed: 100 }, tcycle: { seed: 200 }, scycle: { seed: 75 } },
    tcc_tcore: [{ type: 'buy', shares: 2, price: 20 }],
    tcc_tcycle: [{ type: 'buy', shares: 4, price: 20 }],
    sc_history: [{ type: 'buy', shares: 3, price: 20 }],
    tcc_cash: 60, sc_cash: 10
  };
  const rows = E.build({ date: '2026-11-27', invest, prices: { TQQQ: 40, SOXL: 30 },
    changes: [{ strategy: 'tcore', date: '2026-11-27', amount: 20 }] });
  assert.deepEqual(rows.map(({ strategy, seed, assets, profit }) => [strategy, seed, assets, profit]), [
    ['tcore', 120, 80, -40], ['tcycle', 200, 220, 20], ['scycle', 75, 100, 25]
  ]);
  const vr = E.vrValuation({ vr_seed: 100, vr_shares: 0, vr_pool: 120 }, '2026-11-27');
  assert.equal(vr.assets, 120);
});
test('manual KR records prefer the seed ledger and calculate profit with the effective seed', () => {
  const invest = { seed_ledger: { pension: { seed: 100 }, kstock: { seed: 200 } },
    pension_seeds: [{ date: '2026-11-20', amount: 999 }],
    pension_cash: 50, pension_holdings: [{ ticker: 'A', shares: 2 }],
    kstock_history: [{ date: '2026-11-25', eval: 180, cash: 50 }] };
  const rows = E.build({ date: '2026-11-27', invest, prices: { pension: { A: 40 } }, includeManual: true,
    changes: [{ strategy: 'kstock', date: '2026-11-25', amount: 10 }] });
  assert.deepEqual(rows.map(({ seed, assets, profit }) => [seed, assets, profit]), [[100, 130, 30], [210, 230, 20]]);
});
test('current strategy points keep the same seed and cash as prices change', () => {
  const inputs = {
    date: '2026-12-19',
    invest: { seed_ledger: { tcore: { seed: 0 } } },
    moomae: { initial_totalSeed: 101000, totalSeed: 110000,
      portfolios: [{ symbol: 'SOXL', hold_qty: 100, avg_price: 55 }] },
    includeManual: true, includeEmpty: true
  };
  const values = price => {
    const rows = E.build({ ...inputs, prices: { SOXL: price } });
    const { seed, equity, cash, assets, profit, rate } = rows.find(p => p.strategy === 'moomae');
    assert.equal(rows.find(p => p.strategy === 'tcore').seed, 0);
    assert.equal(rows.find(p => p.strategy === 'vr').assets, null);
    return [seed, equity, cash, assets, profit, rate];
  };
  assert.deepEqual(values(55), [101000, 5500, 104500, 110000, 9000, 8.910891]);
  assert.deepEqual(values(65), [101000, 6500, 104500, 111000, 10000, 9.90099]);
  assert.deepEqual(values(null), [101000, null, 104500, null, null, null]);
});
test('duplicate writes rejected; deliberate correction preserves previous value',()=>{
  const p=E.point('vr','2026-11-27',100,20),db=E.upsert(E.empty(),[p]);
  assert.throws(()=>E.upsert(db,[p]));assert.equal(db.snapshots.length,1);
  const corrected=E.upsert(db,[{...p,profit:30,assets:130,rate:30}],true);
  assert.equal(corrected.snapshots[0].revisions[0].profit,20);assert.equal(db.snapshots[0].profit,20);
});
test('aggregate carries the latest prior observation with its original date',()=>{
  const a=E.point('pension','2026-11-20',100,10),b=E.point('kstock','2026-11-27',100,20);
  const rows=E.aggregate([a,b],'KRW');assert.equal(rows.length,2);assert.equal(rows[1].assets,230);assert.equal(rows[1].partial,false);
  assert.deepEqual(rows[1].sources,[{strategy:'pension',date:'2026-11-20',carried:true,ageDays:7},{strategy:'kstock',date:'2026-11-27',carried:false,ageDays:0}]);
  assert.equal(a.date,'2026-11-20');
});
test('a VR-only observation never drops other previously recorded dollar strategies',()=>{
  const points=[E.point('vr','2026-11-20',100,10),E.point('tcore','2026-11-20',100,20),E.point('vr','2026-11-23',100,5)];
  const rows=E.aggregate(points,'USD');assert.equal(rows[0].assets,230);assert.equal(rows[1].assets,225);
  assert.ok(rows[1].carried.includes('tcore'));
});
test('aggregation does not use future data or confuse pre-history with no records',()=>{
  const rows=E.aggregate([E.point('kstock','2026-11-27',100,20),E.point('pension','2026-11-20',100,10)],'KRW');
  assert.equal(rows[0].assets,110);assert.deepEqual(rows[0].beforeFirstRecord,['kstock']);assert.deepEqual(rows[0].unrecorded,[]);
  const usd=E.aggregate([E.point('vr','2026-11-20',100,10)],'USD')[0];
  assert.ok(usd.unrecorded.includes('thard'));assert.deepEqual(usd.beforeFirstRecord,[]);
});
test('an explicit unknown latest observation breaks the aggregate instead of hiding a strategy',()=>{
  const rows=E.aggregate([E.point('pension','2026-11-20',100,10),E.point('pension','2026-11-21',100,null),E.point('kstock','2026-11-22',100,20)],'KRW');
  assert.equal(rows[2].assets,null);assert.deepEqual(rows[2].unknown,['pension']);
});
test('invalid or oversold ledgers fail explicitly',()=>{
  assert.throws(()=>E.ledger([{type:'sell',shares:10,price:20}],20));
  assert.throws(()=>E.ledger([{type:'buy',shares:1,price:'oops'}],20));
});
test('total assets use each date’s rate and preserve gaps',()=>{
  const rows=[E.point('vr','2026-11-01',100,0),
    E.point('kstock','2026-11-01',50000,0),
    E.point('vr','2026-11-02',200,0),
    E.point('vr','2026-11-03',300,0)];
  const totals=E.totalAssets(rows,{
    '2026-11-01':{rate:1300,source:'test'},
    '2026-11-03':{rate:1500,source:'test'}
  });
  assert.deepEqual(totals.map(p=>p.total),[180000,null,500000]);
  assert.deepEqual(totals.map(p=>p.usd),[100,200,300]);
});

test('시드 원장: 시드 고정값, 매수금은 로트 원가, 필요시드/초과 분리', () => {
  const E=require('../strategy-engine.js');
  const invest={
    tcc_tcore:[{type:'buy',shares:550,price:29.8496},{type:'buy',shares:526,price:52.765}],
    sc_history:[{type:'buy',shares:527,price:101.9225}],
    shard_history:[{type:'buy',shares:143,price:66.68,stage:1},{type:'buy',shares:111,price:45.54,stage:2,account:'03'},{type:'buy',shares:285,price:30.88,stage:2},{type:'buy',shares:314,price:32.6,stage:2}],
    seed_ledger:{tcore:{seed:44171.72},scycle:{seed:53351.353},shard1:{seed:9535.24},shard2:{seed:21653.70,holdings:{'03':655,'02':55}}}
  };
  const L=E.seedLedger(invest);
  require('node:assert').strictEqual(L.tcore.seed,44171.72);
  require('node:assert').ok(Math.abs(L.tcore.buyCost-44171.67)<0.01);
  require('node:assert').strictEqual(L.shard1.excess,0);
  require('node:assert').ok(Math.abs(L.shard2.buyCost-24092.14)<0.01&&Math.abs(L.shard2.excess-2438.44)<0.01&&L.shard2.neededSeed===0);
  require('node:assert').ok(L.tcore.neededSeed>0&&L.tcore.neededSeed<0.1);
});

test('고정 가상 시드: 수익 = 평가금 - 시드, 자산 = 평가금',()=>{
  const invest={shard_history:[{id:1,date:'2026-11-15',type:'buy',stage:1,shares:143,price:66.68},{id:2,date:'2026-11-19',type:'buy',stage:2,shares:111,price:45.54},{id:3,date:'2026-11-20',type:'buy',stage:2,shares:285,price:30.88},{id:4,date:'2026-11-24',type:'buy',stage:2,shares:314,price:32.6}]};
  const r=E.build({date:'2026-11-27',invest,prices:{SOXL:30}});
  const s2=r.find(p=>p.strategy==='shard2');
  assert.equal(s2.seed,21653.7);
  assert.ok(Math.abs(s2.assets-710*30)<1e-4);
});

test('S사이클 02·이네 분할 로트: 매수금 53,713.17, 초과 361.82',()=>{
  const L=E.seedLedger({sc_history:[{type:'buy',shares:149,price:95.8109,account:'02'},{type:'buy',shares:378,price:104.3316,account:'이네'}]}).scycle;
  assert.ok(Math.abs(L.buyCost-53713.17)<0.01);assert.ok(Math.abs(L.excess-361.82)<0.01);assert.equal(L.neededSeed,0);
});

test('워시 후 참고는 시드·필요시드 계산에 쓰이지 않는다',()=>{
  const L=E.seedLedger({tcc_tcore:[{type:'buy',shares:10,price:10}],seed_ledger:{tcore:{seed:100,washRef:5,washNote:'근사'}}}).tcore;
  assert.equal(L.washRef,5);assert.equal(L.washNote,'근사');assert.equal(L.seed,100);assert.equal(L.buyCost,100);assert.equal(L.neededSeed,0);
});
test('기본 원장: 워시 후 참고 값 존재',()=>{
  assert.equal(E.DEFAULT_SEED_LEDGER.shard2.washRef,22414);assert.equal(E.DEFAULT_SEED_LEDGER.shard1.washRef,4515);
});

test('최초원금·추가입금 입력은 시드·매수금·필요시드에 영향이 없다',()=>{
  const mk=(i,a)=>E.seedLedger({tcc_tcore:[{type:'buy',shares:10,price:10}],seed_ledger:{tcore:{seed:100,initial:i,added:a}}}).tcore;
  const a=mk(null,null),b=mk(90,10);
  assert.equal(a.initial,null);assert.equal(b.initial,90);assert.equal(b.added,10);
  for(const k of ['seed','buyCost','neededSeed','excess'])assert.equal(a[k],b[k]);
});
