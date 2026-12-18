'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const A=require('../assets-api.js');
const account=(key,total,extra={})=>({key,total,krStock:total,usStock:0,sgovVal:0,krwDep:0,fxDepKrw:0,isInvest:true,...extra});
const aliasKey='meritz-aaaaaaaaaaaaaaaa';
const upload=()=>({date:'2026-01-01',accounts:[account('old-csv',900),account('old-ria',100),account('__manual__other',200,{isInvest:false})],holdings:[{acct:'old-csv',name:'이전 CSV',ev:900},{acct:'old-ria',name:'RIA 종목',ev:100},{acct:'__manual__other',name:'수동 종목',ev:200}]});
const api=()=>({source:'meritz-readonly',date:'2026-01-02',updated:'2026-01-02T09:00:00+09:00',accounts:[account(aliasKey,300,{alias:'테스트 메리츠'})],holdings:[{acct:aliasKey,name:'API 종목',ev:300}]});

test('메리츠 CSV는 무시하고 별칭 API와 업로드 수동 계좌, 선택 RIA만 합친다',()=>{
  assert.equal(A.validateApiSnapshot(api()).source,'meritz-readonly');
  const combined=A.combineSources(upload(),api(),'old-ria');
  assert.equal(combined.totalAsset,600);
  assert.equal(combined.investTotal,400);
  assert.equal(combined.nonInvestTotal,200);
  assert.deepEqual(combined.accounts.map(a=>a.key),['__manual__other',A.RIA_KEY,aliasKey]);
  assert.deepEqual(combined.holdings.map(h=>h.acct),['__manual__other',A.RIA_KEY,aliasKey]);
  assert.equal(combined.riaIncluded,true);
  assert.equal(combined.apiUpdated,api().updated);
  assert.equal(combined.uploadDate,upload().date);
});

test('원본 업로드와 API 요약본을 분리해 하나의 갱신이 다른 출처를 지우거나 더하지 않는다',()=>{
  const old=upload(), fresh=api();
  assert.equal(A.combineSources(old,null,'old-ria').totalAsset,300);
  assert.equal(A.combineSources(null,fresh,null).totalAsset,300);
  const first=A.combineSources(old,fresh,'old-ria');
  const second=A.combineSources(old,{...fresh,accounts:[account(aliasKey,400,{alias:'테스트 메리츠'})]},'old-ria');
  assert.equal(first.totalAsset,600);assert.equal(second.totalAsset,700);
  assert.equal(old.accounts.length,3);
  assert.equal(A.combineSources(old,fresh,null).riaIncluded,false);
  assert.equal(A.combineSources(old,fresh,null).totalAsset,500);
});

test('RIA 별칭이 이미 지정돼 있거나 수동 계좌인 경우 중복 없이 유지한다',()=>{
  const old=upload();old.accounts[1].name='RIA';assert.equal(A.findRia(old,null).key,'old-ria');
  assert.equal(A.combineSources(old,api(),null).totalAsset,600);
  old.accounts[1].key='__manual__ria-other';old.holdings[1].acct='__manual__ria-other';
  const combined=A.combineSources(old,api(),null);assert.equal(combined.totalAsset,600);assert.equal(combined.riaIncluded,true);
});

test('누락되거나 원본 계좌 데이터가 포함된 요약본은 반영하지 않는다',()=>{
  const malformed=api();malformed.accounts[0].key='raw-key';assert.throws(()=>A.validateApiSnapshot(malformed),/계좌/);
  const noTotal=api();noTotal.accounts[0].total=null;assert.throws(()=>A.validateApiSnapshot(noTotal),/계좌/);
  const missing=api();missing.holdings[0].acct='unknown';assert.throws(()=>A.validateApiSnapshot(missing),/종목/);
  assert.throws(()=>A.validateApiSnapshot({status:'pending'}),/형식/);
});
