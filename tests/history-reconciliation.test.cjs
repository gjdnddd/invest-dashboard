'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../history-reconciliation.js'),E=require('../strategy-engine.js');
const date='2026-01-06';
const buy=(shares,stage)=>({date:'2026-01-02',type:'buy',shares,price:10,stage});
function fixture(){return {
  invest:{tcc_tcore:[buy(2)],tcc_tcycle:[buy(3)],sc_history:[buy(4)],shard_history:[buy(2,1),buy(3,2)],thard_history:[]},
  vr:{vr_shares:1},moomae:{portfolios:[{symbol:'TQQQ',hold_qty:2},{symbol:'SOXL',hold_qty:1}],
    kis_sheet:{version:1,records:[{asOf:'2026-01-05',quantity:2,average:10,cash:20}]}},
  snapshot:{date:'2026-01-05',holdings:[{name:'PROSHARES QQQ 3X',code:'—',qty:8,ev:800},
    {name:'DIREXION SEMICONDUCTOR DAILY 3X',code:'—',qty:9,ev:900},{name:'soxl',qty:3,ev:300},
    {name:'bond',qty:60000,ev:1000}]}};}
test('mixed accounts, stages and manual broker rows reconcile by symbol without any account assignment',()=>{
  const {snapshot,invest,vr,moomae}=fixture(),result=R.build(snapshot,invest,vr,moomae,date);
  assert.deepEqual(result.rows.map(r=>[r.symbol,r.historical,r.strategy,r.difference,r.status]),[['TQQQ',8,8,0,'일치'],['SOXL',12,12,0,'일치']]);
  assert.equal(result.rows[1].strategyValue,1200);
  assert.equal(result.otherHoldingCount,1);
  assert.equal(result.rows[1].parts.find(p=>p.id==='shard2').quantity,3);
});
test('stale KIS copies cannot hide a discrepancy and missing sheet data never becomes zero',()=>{
  const f=fixture();f.moomae.kis_sheet.records[0].quantity+=5;
  let r=R.build(f.snapshot,f.invest,f.vr,f.moomae,date).rows[1];
  assert.equal(r.difference,5);assert.equal(r.status,'차이 있음');
  f.moomae.seed_flow={wash_snapshot:{date:'2026-01-01',kis:{symbol:'SOXL',qty:2,avg:10}}};
  f.moomae.kis_sheet=null;
  r=R.build(f.snapshot,f.invest,f.vr,f.moomae,date).rows[1];
  assert.equal(r.strategy,null);assert.equal(r.status,'비교 불가');
});
test('missing history and unavailable holdings quantities are unknown; no false green matches',()=>{
  const f=fixture();assert.equal(R.build(null,f.invest,f.vr,f.moomae,date).rows[0].historical,null);
  delete f.snapshot.holdings[0].qty;
  assert.equal(R.build(f.snapshot,f.invest,f.vr,f.moomae,date).rows[0].status,'비교 불가');
  delete f.invest.tcc_tcore;
  assert.equal(R.build(f.snapshot,f.invest,f.vr,f.moomae,date).rows[0].strategy,null);
});
test('sheet contribution replaces its old book contribution once, using recorded cash',()=>{
  const f=fixture();f.moomae.totalSeed=1000;
  f.moomae.seed_flow={cur_kis:100,initial_manual:900,initial_kis:100};
  f.moomae.portfolios=[{symbol:'SOXL',hold_qty:3,avg_price:10}];
  const v=E.moomaeValuation(null,f.moomae,date,{SOXL:15});
  assert.equal(v.current,940); // 1000 - old KIS 100 + new cost 20 + cash 20
  assert.equal(v.cash,890);assert.equal(v.equity,75);assert.equal(v.assets,965);
  assert.equal(E.moomaeValuation(null,f.moomae,date,{SOXL:20}).cash,890);
  assert.equal(f.moomae.totalSeed,1000);
});
test('future sheet records do not leak into a historical weekly valuation',()=>{
  const f=fixture();f.moomae.kis_sheet.records.push({asOf:'2026-01-08',quantity:100,average:10,cash:1});
  assert.equal(E.kisMoomaePosition(f.moomae,date,{}).quantity,2);
  assert.equal(E.kisMoomaePosition(f.moomae,'2026-01-04',{}).quantity,null);
});

test('KST next-morning settlement belongs to the preceding US valuation date',()=>{
  const f=fixture();f.moomae.kis_sheet.records=[{asOf:'2026-01-07',recordedAt:'2026-01-07T10:30:00+09:00',valuationDate:'2026-01-06',quantity:5,average:10,cash:20}];
  assert.equal(E.kisMoomaePosition(f.moomae,'2026-01-06',{}).quantity,5);
  assert.equal(E.kisMoomaePosition(f.moomae,'2026-01-05',{}).quantity,null);
});

test('history display quantities containing thousands separators remain valid numbers',()=>{
 const f=fixture();f.snapshot.holdings[0].qty='1,008';
 const r=R.build(f.snapshot,f.invest,f.vr,f.moomae,date).rows[0];
 assert.equal(r.historical,1008);assert.equal(r.difference,-1000);
});
