'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const A=require('../assets-api.js');
const account=(key,total,extra={})=>({key,total,krStock:total,usStock:0,sgovVal:0,krwDep:0,fxDepKrw:0,isInvest:true,...extra});
const aliasKey='meritz-aaaaaaaaaaaaaaaa';
const upload=()=>({date:'2026-01-01',accounts:[account('old-csv',900),account('old-ria',100),account('__manual__other',200,{isInvest:false})],holdings:[{acct:'old-csv',name:'이전 CSV',ev:900},{acct:'old-ria',name:'RIA 종목',ev:100},{acct:'__manual__other',name:'수동 종목',ev:200}]});
const api=()=>({source:'meritz-readonly',date:'2026-01-02',updated:'2026-01-02T09:00:00+09:00',accounts:[account(aliasKey,300,{alias:'테스트 메리츠'})],holdings:[{acct:aliasKey,name:'API 종목',ev:300}]});

test('all uploaded history accounts remain authoritative; newer API values cannot change the total',()=>{
  assert.equal(A.validateApiSnapshot(api()).source,'meritz-readonly');
  const original=upload(),combined=A.combineSources(original,api(),'old-ria');
  assert.equal(combined.totalAsset,1200);
  assert.equal(combined.investTotal,1000);
  assert.equal(combined.nonInvestTotal,200);
  assert.deepEqual(combined.accounts.map(a=>a.key),original.accounts.map(a=>a.key));
  assert.deepEqual(combined.holdings,original.holdings);
  assert.equal(combined.accounts[1].alias,'RIA');
  assert.equal(combined.apiUpdated,null);
  assert.equal(combined.apiReferenceUpdated,api().updated);
  assert.equal(combined.uploadDate,original.date);
  assert.equal(original.accounts[1].alias,undefined);
});

test('API-only data cannot silently replace missing history or add the same accounts again',()=>{
  assert.equal(A.combineSources(null,api()),null);
  const old=upload(),first=A.combineSources(old,null),second=A.combineSources(old,api());
  assert.equal(first.totalAsset,1200);assert.equal(second.totalAsset,1200);
  const fresh={...api(),accounts:[account(aliasKey,9000)]};
  assert.equal(A.combineSources(old,fresh).totalAsset,1200);
  assert.equal(old.accounts.length,3);
  assert.equal(A.combineSources(old,fresh,'old-ria').totalAsset,1200);
});

test('RIA labels and source tags never change source account IDs or duplicate holdings',()=>{
  const old=upload();old.accounts[1].name='RIA';
  const combined=A.combineSources(old,api());
  assert.equal(combined.totalAsset,1200);assert.equal(combined.riaIncluded,true);
  assert.equal(combined.accounts[1].key,'old-ria');
  assert.equal(combined.holdings.length,3);
  assert.equal(combined.accounts[0].source,'history-upload');
});

test('누락되거나 원본 계좌 데이터가 포함된 요약본은 반영하지 않는다',()=>{
  const malformed=api();malformed.accounts[0].key='raw-key';assert.throws(()=>A.validateApiSnapshot(malformed),/계좌/);
  const noTotal=api();noTotal.accounts[0].total=null;assert.throws(()=>A.validateApiSnapshot(noTotal),/계좌/);
  const missing=api();missing.holdings[0].acct='unknown';assert.throws(()=>A.validateApiSnapshot(missing),/종목/);
  assert.throws(()=>A.validateApiSnapshot({status:'pending'}),/형식/);
});

test('verified purpose identities preserve old check IDs while actual asset values come only from history',()=>{
 const old=upload();old.holdings[0].name='sample';old.holdings[0].code='—';
 const combined=A.combineSources(old,api(),null,{'old-csv':{key:aliasKey,holdings:{SAMPLE:'EXAMPLE'}}});
 assert.equal(combined.accounts[0].key,'old-csv');assert.equal(combined.accounts[0].purposeKey,aliasKey);
 assert.equal(combined.holdings[0].purposeCode,'EXAMPLE');assert.equal(combined.totalAsset,1200);
 assert.equal(old.holdings[0].purposeCode,undefined);
});
