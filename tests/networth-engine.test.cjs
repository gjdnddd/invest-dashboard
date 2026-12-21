'use strict';
// 총자산 지도 계산 테스트. 숫자는 모두 지어낸 값이다.
const {test}=require('node:test'),assert=require('node:assert/strict');
const N=require('../networth-engine.js');

const snap = () => ({
  date:'2026-12-01', totalAsset:1000,
  accounts:[
    // 투자 계좌: 미국주식 300, SGOV 100, 원화예수금 150(이 중 단기통안채 40·미국초단기국채 10), 달러예수금 50
    {key:'A',isInvest:true,krStock:0,usStock:300,sgovVal:100,krwDep:150,fxDepKrw:50,fxDepUsd:0.05,total:600,usStockBuyUsd:0.25,krStockBuyKrw:0},
    // 수동 투자 계좌(코인): 합계만 있음
    {key:'B',name:'업비트',isInvest:true,krStock:0,usStock:0,sgovVal:0,krwDep:0,fxDepKrw:0,total:200,usStockBuyUsd:null,krStockBuyKrw:null},
    // 비투자 계좌(은행)
    {key:'C',name:'신한은행',isInvest:false,krStock:0,usStock:0,sgovVal:0,krwDep:200,fxDepKrw:0,total:200,usStockBuyUsd:null,krStockBuyKrw:null}
  ],
  holdings:[{acct:'A',name:N.TONGAN,ev:40},{acct:'A',name:N.USBOND,ev:10}]
});

test('계좌 분류: 달러예수금·원화현금은 현금, 채권 ETF·SGOV·수동 투자 계좌는 투자, 비투자 계좌는 현금',()=>{
  const r=N.actualLayer({snapshot:snap()});
  // A: 현금 = (150-40-10) + 50 = 150, 투자 = 600-150 = 450 / B: 투자 200 / C: 현금 200
  assert.equal(r.invest,650); assert.equal(r.cash,350); assert.equal(r.residence,0);
  assert.equal(r.total,1000); assert.equal(r.netWorth,1000); assert.equal(r.snapDiff,0);
});

test('순자산 = 금융 + 퇴직연금 + 부동산 − 대출, 실제 막대 합계와 같다',()=>{
  const r=N.actualLayer({snapshot:snap(),pensionValue:100,
    realEstate:[{id:'h',kind:'home',value:5000},{id:'i',kind:'invest',value:2000}],
    loans:[{id:'l1',linkId:'h',balance:3000},{id:'l2',linkId:'i',balance:500},{id:'l3',linkId:'',balance:100}]});
  assert.equal(r.realEstateTotal,7000); assert.equal(r.loanTotal,3600);
  assert.equal(r.residence,2000);            // 5000 − 3000
  assert.equal(r.invest,650+100+2000-500);   // 금융 투자 + 퇴직연금 + 투자 부동산 − 연결 대출
  assert.equal(r.cash,350-100);              // 연결 없는 대출은 현금에서
  assert.equal(r.netWorth,1000+100+7000-3600);
  assert.equal(r.total,r.netWorth);
});

test('투자 부동산의 전세보증금과 여러 연결 대출을 순자산에서 한 번씩 차감한다',()=>{
  const property = {id:'i',kind:'invest',value:4000,tenantDeposit:1200,saleCost:50};
  const loans = [{id:'a',linkId:'i',balance:600},{id:'b',linkId:'i',balance:200},{id:'c',linkId:'',balance:100}];
  const amounts = N.propertyAmounts(property, loans);
  assert.deepEqual(amounts,{value:4000,tenantDeposit:1200,linkedLoans:800,saleCost:50,equity:2000,proceeds:1950});
  const result = N.actualLayer({snapshot:snap(),realEstate:[property],loans});
  assert.equal(result.realEstateTotal,4000);
  assert.equal(result.tenantDepositTotal,1200);
  assert.equal(result.loanTotal,900);
  assert.equal(result.invest,650+2000);
  assert.equal(result.cash,350-100);
  assert.equal(result.netWorth,2900);
  assert.equal(result.total,result.netWorth);
});

test('기존 부동산 입력과 빈 매도 비용은 그대로 계산하며 음수 순자산도 표시한다',()=>{
  assert.equal(N.propertyAmounts({id:'old',value:500},[]).proceeds,500);
  const property = {id:'i',kind:'invest',value:100,tenantDeposit:150,saleCost:''};
  const loans = [{id:'a',linkId:'i',balance:70},{id:'b',linkId:'other',balance:80}];
  assert.equal(N.propertyAmounts(property,loans).equity,-120);
  assert.equal(N.propertyAmounts(property,loans).proceeds,-120);
  const restored = JSON.parse(JSON.stringify({networth_realestate:{items:[property]},networth_loans:{items:loans}}));
  const result = N.actualLayer({snapshot:snap(),realEstate:restored.networth_realestate.items,loans:restored.networth_loans.items});
  assert.equal(result.netWorth,800);
  assert.equal(result.total,result.netWorth);
});

test('실제 순자산과 금융자산: 직접 입력한 채권과 돌려받을 보증금을 포함한다',()=>{
  const result = N.actualLayer({snapshot:snap(),pensionValue:100,manualBonds:[{value:50}],homeDeposit:200,
    realEstate:[{id:'i',kind:'invest',value:800,tenantDeposit:300}],loans:[{linkId:'i',balance:100}]});
  assert.equal(result.financial,1150);
  assert.equal(result.grossAssets,2150);
  assert.equal(result.netWorth,1750);
  assert.equal(result.total,1750);
  assert.equal(result.residence,200);
});

test('실거주 할당: 실거주 전체와 선택한 금융자산 일부, 퇴직연금 비용, 가상 대출을 더한다',()=>{
  const assets = [{id:'home',value:500,defaultSelected:true},{id:'bank',value:1000},{id:'pension',value:200,allowCosts:true},{id:'other',value:999}];
  const choices = {bank:{selected:true,amount:300},pension:{selected:true,amount:100,cost:20}};
  const alloc = N.residenceAllocation(assets,choices,[{value:400}]);
  assert.equal(alloc.actual,880);
  assert.equal(alloc.virtual,400);
  assert.equal(alloc.total,1280);
  assert.equal(alloc.rows.find(r=>r.id==='other').selected,false);
  const restored=JSON.parse(JSON.stringify(choices));
  assert.equal(N.residenceAllocation(assets,restored,[{value:400}]).total,1280);
});

test('실거주 할당 금액을 자산 현재 가용액으로 제한하고 미확인 값은 표시한다',()=>{
  const assets=[{id:'home',label:'집',value:50,defaultSelected:true},{id:'account',label:'계좌',value:null},{id:'debt',value:-20,defaultSelected:true}];
  const alloc=N.residenceAllocation(assets,{home:{amount:100},account:{selected:true}},[]);
  assert.equal(alloc.actual,30);
  assert.deepEqual(alloc.missing,['계좌']);
});

test('금융자산 추가 금액은 선택한 원금·퇴직연금 비용과 중복 없이 실거주 할당에 합산한다',()=>{
  const assets=[{id:'home',value:300,defaultSelected:true},{id:'bank',value:1000,financial:true},
    {id:'pension',value:300,financial:true,allowCosts:true},{id:'bond',value:200,financial:true}];
  const selections={bank:{selected:true,amount:200},pension:{selected:true,amount:100,cost:20}};
  const r=N.residenceAllocation(assets,selections,[{value:100}],500);
  assert.equal(r.financialRemaining,1200);
  assert.equal(r.financialUsed,500);
  assert.equal(r.actual,1080);
  assert.equal(r.total,1180);
  const capped=N.residenceAllocation(assets,selections,[],2000);
  assert.equal(capped.financialUsed,1200);
  assert.equal(capped.financialRequested,2000);
  assert.equal(capped.actual,1780);
});

test('금융자산 자료 없음과 빈 추가 금액을 처리하며 가용액이 바뀌면 다시 제한한다',()=>{
  const empty=N.residenceAllocation([{id:'pension',value:null,financial:true}],{},[],100);
  assert.equal(empty.financialRemaining,null);
  assert.equal(empty.financialUsed,0);
  const assets=[{id:'bank',value:500,financial:true},{id:'debt',value:-100,financial:true}];
  const selected={bank:{selected:true,amount:150}};
  const r=N.residenceAllocation(assets,selected,[],null);
  assert.equal(r.financialRemaining,250);assert.equal(r.financialUsed,0);
  assert.equal(N.residenceAllocation(assets,selected,[],300).financialUsed,250);
});

test('VR·무매 기록용 시드는 직접 입력, 자체 원금, 기존 기본값 순으로 선택한다',()=>{
  assert.deepEqual(N.seedChoice(null,800,700),{value:800,automatic:800,source:'gist'});
  assert.deepEqual(N.seedChoice(900,800,700),{value:900,automatic:800,source:'manual'});
  assert.equal(N.seedChoice(0,800,700).value,0);
  assert.equal(N.seedChoice('',null,700).value,700);
  assert.equal(N.seedChoice(null,null).value,null);
});

test('부동산 0건·대출 0건이면 금융자산만',()=>{
  const r=N.actualLayer({snapshot:snap(),realEstate:[],loans:[]});
  assert.equal(r.realEstateTotal,0); assert.equal(r.loanTotal,0); assert.equal(r.netWorth,1000);
});

test('스냅샷 없음·퇴직연금 값 없음이면 0으로 채우지 않고 자료 없음',()=>{
  assert.equal(N.actualLayer({snapshot:null}).ok,false);
  assert.equal(N.actualLayer({snapshot:snap(),pensionValue:null}).ok,false);
  assert.equal(N.snapshotReserves(null),null);
  assert.equal(N.snapshotPrincipal(null,1000),null);
});

test('스냅샷 총자산과 계좌 합계 차이는 따로 알린다',()=>{
  const s=snap(); s.totalAsset=1010;
  const r=N.actualLayer({snapshot:s});
  assert.equal(r.snapDiff,10); assert.equal(r.netWorth,1010); assert.equal(r.total,1000);
});

test('총원금: 매수금 null인 수동 계좌는 미확인, 합계는 null, 확인분만 knownTotal',()=>{
  const p=N.snapshotPrincipal(snap(),1000);
  assert.deepEqual(p.unknown,['업비트']); assert.equal(p.total,null);
  // A: 0 + 0.25×1000 + 100 + 150 + 50 = 550 / C: 200
  assert.equal(p.knownTotal,750);
  const s=snap(); s.accounts=s.accounts.filter(a=>a.key!=='B');
  assert.equal(N.snapshotPrincipal(s,1000).total,750);
  const noFx=N.snapshotPrincipal(s,0); assert.equal(noFx.total,null); assert.equal(noFx.noFx,true);
});

test('할당 층: 입력이 하나도 없으면 자료 없음, 빈 칸은 0',()=>{
  assert.equal(N.allocLayer({}).ok,false);
  const a=N.allocLayer({residence:100,invest:500});
  assert.equal(a.cash,0); assert.equal(a.total,600);
});

const rows=()=>[
  {id:'tcc',name:'TCC',currency:'USD',seed:110,evalValue:120,principal:100,ledgerCash:0.04},
  {id:'vr',name:'VR',currency:'USD',seed:50,evalValue:55,principal:50,ledgerCash:0.03},
  {id:'kstock',name:'국장',currency:'KRW',seed:80,evalValue:90,principal:85,ledgerCash:60},
  {id:'mumae',name:'무매',currency:'USD',seed:99,evalValue:null,principal:null,ledgerCash:null}
];

test('배정 층 = 원금 기준 합계(원화), 자료 없는 전략은 빼고 일부 미확인 표시, 대기자금 = 할당 투자 − 배정',()=>{
  const k=N.strategyRowsKrw(rows(),1000);
  assert.equal(k[0].principalKrw,100000); assert.equal(k[2].principalKrw,85);
  const a=N.assignedLayer(k,1000);
  assert.equal(a.invest,100000+50000+85); assert.equal(a.partial,true); assert.deepEqual(a.missing,['무매']);
  assert.equal(a.residence,0); assert.equal(a.cash,0);
  assert.equal(N.waitingFunds(N.allocLayer({invest:200000}),a),200000-150085);
  assert.equal(N.waitingFunds(N.allocLayer({}),a),null);
});

test('환율 없으면 배정 층 자료 없음',()=>{
  const k=N.strategyRowsKrw(rows(),0);
  assert.equal(k[0].principalKrw,null);
  assert.equal(N.assignedLayer(k,0).ok,false);
});

test('전략 예수금 나누기: 계좌 안 현금은 장부 예수금까지, 나머지는 외부 운용분, 공유 계좌는 순서대로',()=>{
  const r=rows();
  const sp=N.splitStrategyCash(r,snap(),{tcc:'A',vr:'A',kstock:'A'},1000);
  // A 달러예수금 0.05: TCC가 0.04 먼저, VR은 남은 0.01
  assert.ok(Math.abs(sp[0].inAccount-0.04)<1e-9); assert.ok(Math.abs(sp[0].outside)<1e-9);
  assert.ok(Math.abs(sp[1].inAccount-0.01)<1e-9); assert.ok(Math.abs(sp[1].outside-0.02)<1e-9);
  // 국장(원화): A 원화현금 = 150 − 40 − 10 = 100, 장부 60 → 계좌 안 60, 외부 0
  assert.equal(sp[2].inAccount,60); assert.equal(sp[2].outside,0);
  assert.equal(sp[3].status,'장부 예수금 없음');
  const none=N.splitStrategyCash(r,snap(),{},1000);
  assert.equal(none[0].status,'계좌 미연결'); assert.equal(none[0].outside,null);
  assert.equal(N.splitStrategyCash(r,null,{tcc:'A'},1000)[0].status,'스냅샷 없음');
});

test('퇴직연금처럼 스냅샷 밖 자기 계좌 예수금은 전부 계좌 안, 점검 비교·미연결 목록에서 빠진다',()=>{
  const r=[...rows(),{id:'pension',name:'퇴직연금',currency:'KRW',seed:10,evalValue:12,principal:11,ledgerCash:3,ownAccountCash:true}];
  const sp=N.splitStrategyCash(r,snap(),{},1000);
  const p=sp.find(s=>s.id==='pension');
  assert.equal(p.status,'own'); assert.equal(p.inAccount,3); assert.equal(p.outside,0);
  const c=N.reserveCheck({splits:sp,snapshot:snap()});
  assert.ok(!c.uncounted.includes('pension')); assert.ok(c.uncounted.includes('tcc'));
  assert.equal(c.outsideTotal,0);
});

test('대기자금 점검: 실제 잔액에서 계좌 안 달러예수금을 빼고 외부 운용분과 비교',()=>{
  const r=rows();
  const sp=N.splitStrategyCash(r,snap(),{tcc:'A',vr:'A',kstock:'A'},1000);
  const c=N.reserveCheck({splits:sp,snapshot:snap(),manualBonds:[{value:5}],tolerance:{abs:1,rel:0}});
  // 실제: SGOV 100 + 통안채 40 + 미국채 10 + 달러예수금 50 + 직접 5 − 계좌 안 달러(40+10) = 155
  assert.equal(c.actual,155);
  assert.ok(Math.abs(c.outsideTotal-20)<1e-6);   // VR 외부 0.02 × 1000
  assert.ok(Math.abs(c.diff-135)<1e-6); assert.equal(c.mismatch,true);
  const ok=N.reserveCheck({splits:sp,snapshot:snap(),manualBonds:[],tolerance:{abs:1000,rel:0}});
  assert.equal(ok.mismatch,false);
  assert.equal(N.reserveCheck({splits:sp,snapshot:null}).ok,false);
});

test('financial breakdown uses the exact history total plus pension and reviewed external assets',()=>{
 const history=snap();history.totalAsset=950;
 const r=N.actualLayer({snapshot:history,pensionValue:100,manualBonds:[{value:50}]});
 assert.deepEqual(r.financialBreakdown,{history:950,pension:100,external:50,accountsSum:1000});
 assert.equal(r.financial,1100);
 assert.equal(r.financial,r.financialBreakdown.history+r.financialBreakdown.pension+r.financialBreakdown.external);
 assert.equal(r.snapDiff,-50);
});
