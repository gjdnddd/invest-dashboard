'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const E=require('../networth-engine.js'),A=require('../asset-allocation.js'),R=require('../history-reconciliation.js');
const html=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
function between(start,end){return html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)));}
function setup(){
  const values={},card={innerHTML:'',contains:()=>false};
  const c={AssetPanels:require('../asset-panels.js'),NetworthEngine:E,AssetAllocation:A,HistoryReconciliation:R,window:{NetworthEngine:E},
    assetsSnapshot:{date:'2026-01-05',uploadDate:'2026-01-05',fxRate:1200,accounts:[],holdings:[]},
    localLedgerInputs:()=>({tcc_tcore:[],tcc_tcycle:[],sc_history:[],shard_history:[],thard_history:[]}),
    vrGistData:{vr_shares:0},mumaeGistData:{portfolios:[],kis_sheet:{version:1,records:[{asOf:'2026-01-05',quantity:0,average:0,cash:0}]}},
    currentStrategyDate:()=> '2026-01-06',getUsdKrwRate:()=>1400,
    nwGet:(k,d)=>values[k]??d,nwList:()=>[],sumKnown:a=>a.every(Number.isFinite)?a.reduce((s,v)=>s+v,0):null,
    nwStrategyRows:()=>[{id:'pension',name:'퇴직연금',currency:'KRW',evalValue:0,principal:0,ledgerCash:0}],
    document:{getElementById:()=>card,activeElement:null},nwInputsOpen:true,nwResidenceOpen:true,
    nwPending:false,NW_COLORS:{},NW_LABELS:{},nwW:v=>v==null?'자료 없음':String(v),nwShort:v=>v==null?'자료 없음':String(v),
    nwEsc:v=>String(v??'').replace(/</g,'&lt;'),nwUpdated:()=>'',nwBar:()=>'',nwHistoryMarkup:()=>''};
  vm.createContext(c);
  vm.runInContext(between('  function nwBuildModel(', '  function nwBuildHistoryRecord('),c);
  vm.runInContext(between('  function renderNetworth(', '  function nwList('),c);
  return {c,card,values};
}
test('history-based view renders without the removed cash splits or mapping UI',()=>{
  const {c,card}=setup();c.renderNetworth(true);
  assert.match(card.innerHTML,/히스토리 ↔ 전략 대조/);
  assert.match(card.innerHTML,/금융자산 계산 내역/);
  assert.match(card.innerHTML,/히스토리 0 \+ 퇴직연금 0 \+ 추가 입력 0 =/);
  assert.match(card.innerHTML,/히스토리 계좌별 금액 펼치기/);
  assert.match(card.innerHTML,/수량 일치/);
  assert.ok(!/전략 ↔ 계좌 연결|nwSetMap|계좌 미연결/.test(card.innerHTML));
  assert.equal(c.nwBuildModel().fx,1200);
  c.assetsSnapshot=null;c.renderNetworth(true);
  assert.match(card.innerHTML,/비교 불가/);
});
test('missing old purpose choices remain visible instead of silently lowering an allocation',()=>{
  const {c,card,values}=setup();values.networth_residence_alloc={map:{'account:old':{selected:true}}};
  const m=c.nwBuildModel();assert.equal(m.missingChoices.length,1);
  c.renderNetworth(true);assert.match(card.innerHTML,/이전 자료의 선택/);assert.match(card.innerHTML,/새 스냅샷은 기록하지 않습니다/);
});
test('retired manual asset checks cannot block a snapshot or add money back into the allocation',()=>{
  const {c,card,values}=setup(),before=c.nwBuildModel();
  values.networth_residence_alloc={map:{'bond:deleted':{selected:true,amount:500}},waiting:{'bond:deleted':{selected:true}}};
  const after=c.nwBuildModel();
  assert.equal(after.missingChoices.length,0);
  assert.equal(after.actual.netWorth,before.actual.netWorth);
  assert.equal(after.residenceAlloc.actual,before.residenceAlloc.actual);
  assert.equal(after.residenceAlloc.waitingTotal,before.residenceAlloc.waitingTotal);
  assert.equal(after.residenceAlloc.rows.some(r=>r.id==='bond:deleted'),false);
  assert.equal(values.networth_residence_alloc.map['bond:deleted'].selected,true);
  c.renderNetworth(true);assert.doesNotMatch(card.innerHTML,/새 스냅샷은 기록하지 않습니다/);
});

test('populated asset sections keep valid nested fold markup and mounted editor inputs',()=>{
 const {c,card,values}=setup();
 c.nwList=k=>values[k]?.items||[];
 values.networth_realestate={items:[{id:'p',name:'home',kind:'home',value:1000}]};
 values.networth_loans={items:[{id:'l',name:'loan',linkId:'p',balance:100},{id:'l2',name:'other',balance:50}]};
 values.networth_virtual={items:[{id:'v',name:'virtual',value:100}]};
 values.networth_bonds={items:[{id:'b',name:'external',value:100,sourceType:'external'}]};
 c.renderNetworth(true);
 const stack=[];
 for(const token of card.innerHTML.matchAll(/<\/?(?:details|summary|div)\b[^>]*>/g)){
  const name=token[0].match(/^<\/?(\w+)/)[1];
  if(token[0].startsWith('</'))assert.equal(stack.pop(),name,token[0]);else stack.push(name);
 }
 assert.equal(stack.length,0);
 assert.match(card.innerHTML,/data-asset-panel="manual-inputs"/);
 assert.match(card.innerHTML,/data-asset-panel="purposes"/);
 assert.match(card.innerHTML,/nwEdit\('networth_realestate'/);
 assert.match(card.innerHTML,/data-asset-panel="property:p"/);
});
