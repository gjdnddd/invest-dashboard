const {test}=require('node:test'),assert=require('node:assert/strict');
const A=require('../asset-allocation.js'),N=require('../networth-engine.js');
// All values and account aliases in this file are synthetic.
const snapshot=()=>({date:'2026-01-02',apiUpdated:'2026-01-02T09:00:00Z',totalAsset:1000,accounts:[{key:'meritz-test',alias:'테스트 계좌',total:1000,krwDep:300,fxDepKrw:200,krStock:100,usStock:400,sgovVal:0,isInvest:true}],holdings:[{acct:'meritz-test',symbol:'AAA',name:'테스트 종목 A',ev:100},{acct:'meritz-test',symbol:'BBB',name:'테스트 종목 B',ev:400}]});
test('계좌 합계와 현금·개별 보유종목을 분리하고 원본을 바꾸지 않는다',()=>{
  const s=snapshot(),before=JSON.stringify(s),rows=A.accountAssets(s);
  assert.equal(rows[0].value,1000);assert.equal(rows.filter(r=>r.parentId).reduce((v,r)=>v+r.value,0),1000);
  assert.equal(rows.filter(r=>r.kind==='holding').length,2);assert.equal(JSON.stringify(s),before);
});
test('세부 합계가 계좌보다 많으면 세부 선택을 제공하지 않는다',()=>{
  const s=snapshot();s.accounts[0].krwDep=900;
  const rows=A.accountAssets(s);assert.equal(rows.length,1);assert.equal(rows[0].detailUnavailable,true);
});
test('보유 상세가 불완전하면 국내·미국 평가 합계로 대체해 두 번 세지 않는다',()=>{
  const s=snapshot();s.holdings.pop();const rows=A.accountAssets(s);
  assert.equal(rows.filter(r=>r.parentId).reduce((v,r)=>v+r.value,0),1000);
  assert.ok(rows.some(r=>r.label==='미국 보유종목 합계'));
});
test('확인된 기존 원화예수금 중복은 제외하되 달러채권·국장은 임의 삭제하지 않는다',()=>{
  const input=[{id:'duplicate',name:'메리츠 원화예수금',value:300},{id:'unknown',name:'달러채권',value:80},{id:'stocks',name:'국장평가',value:40}];
  const before=JSON.stringify(input),r=A.reconcileManual(input,snapshot());
  assert.equal(r.excludedTotal,300);assert.equal(r.excluded[0].sourceRef,'api:krwCash');
  assert.equal(r.unresolved.length,2);assert.equal(r.included.reduce((s,b)=>s+b.value,0),120);
  assert.equal(N.actualLayer({snapshot:snapshot(),manualBonds:r.included}).grossAssets,1120);
  assert.equal(JSON.stringify(input),before);
});
test('원천 연결과 외부 자산 확인은 직렬화 후에도 유지되고 사라진 연결은 재합산하지 않는다',()=>{
  const input=JSON.parse(JSON.stringify([{id:'a',name:'추가',value:80,sourceType:'included',sourceRef:'account:meritz-test:krw'},{id:'b',name:'외부 예금',value:90,sourceType:'external'}]));
  assert.equal(A.reconcileManual(input,snapshot()).included.length,1);
  const missing=A.reconcileManual(input,{accounts:[]});assert.equal(missing.excludedTotal,80);assert.equal(missing.unresolved.length,1);
});
test('계좌 전체와 세부 항목이 동시에 저장된 구형 선택도 중복 합산하지 않는다',()=>{
  const assets=A.accountAssets(snapshot()),parent=assets[0].id,child=assets[1].id;
  const r=A.allocate(assets,{[parent]:{selected:true},[child]:{selected:true}},{[child]:{selected:true}});
  assert.equal(r.actual,1000);assert.equal(r.waitingTotal,0);assert.equal(r.financialRemaining,0);
  assert.equal(r.rows.find(x=>x.id===child).blocked,true);
});
test('세부 선택은 양쪽 용도의 계좌 전체 체크를 해제하고 전체 선택은 자식 체크를 해제한다',()=>{
  const assets=A.accountAssets(snapshot()),parent=assets[0].id,child=assets[1].id;
  let s=A.select(assets,{[parent]:{selected:true}},{[parent]:{selected:true}},child,'waiting',true);
  assert.equal(s.home[parent].selected,false);assert.equal(s.waiting[parent].selected,false);assert.equal(s.waiting[child].selected,true);
  s=A.select(assets,s.home,s.waiting,parent,'home',true);assert.equal(s.waiting[child].selected,false);
});
test('실거주와 대기자금에 같은 세부 자산을 쓰면 잔액까지만 배정한다',()=>{
  const assets=A.accountAssets(snapshot()),id=assets[1].id;
  const r=A.allocate(assets,{[id]:{selected:true,amount:200}},{[id]:{selected:true,amount:300}});
  assert.equal(r.actual,200);assert.equal(r.waitingTotal,100);assert.equal(r.financialRemaining,800);
});
test('금융자산 추가 금액과 체크 대기자금도 전체 가용액 안에서 처리한다',()=>{
  const assets=A.accountAssets(snapshot()),id=assets[0].id;
  const r=A.allocate(assets,{[id]:{selected:true,amount:200}},{[id]:{selected:true}},[],700);
  assert.equal(r.actual,900);assert.equal(r.waitingTotal,100);assert.equal(r.actual+r.waitingTotal,1000);
});
test('용도 선택은 총자산을 바꾸지 않으며 기존 실거주 선택·가상 대출을 유지한다',()=>{
  const assets=[{id:'home',value:500,defaultSelected:true},...A.accountAssets(snapshot()),{id:'pension',value:200,financial:true,allowCosts:true}];
  const map={pension:{selected:true,amount:100,cost:20}};
  const r=A.allocate(assets,map,{},[{value:400}],null);
  assert.equal(r.actual,580);assert.equal(r.virtual,400);assert.equal(r.total,980);
  assert.equal(r.financialRemaining,1100);
  assert.equal(N.actualLayer({snapshot:snapshot(),pensionValue:200}).grossAssets,1200);
});
