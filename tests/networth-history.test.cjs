'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const H=require('../networth-history.js');
const record=(date,n,revision='09:00:00')=>({date,recordedAt:`${date}T${revision}+09:00`,totalAssets:n+100,netWorth:n,residence:{actual:n-50,virtual:50,total:n}});
const a=record('2026-01-01',200), b=record('2026-01-02',300), edited=record('2026-01-02',400,'10:00:00');

test('기록 날짜별 저장·덮어쓰기·직전 대비 계산',()=>{
  let state=H.queue(H.emptyState(),a.date,a);
  state=H.queue(state,b.date,b);
  state=H.queue(state,edited.date,edited);
  assert.deepEqual(state.records.map(r=>r.date),[b.date,a.date]);
  assert.equal(state.records[0].netWorth,400);
  assert.equal(state.pending.length,2);
  assert.deepEqual(H.difference(state.records[0],state.records[1]),{totalAssets:200,netWorth:200,residence:200});
});

test('다른 기기 기록을 합치고 동일 날짜 충돌을 감지한다',()=>{
  const state=H.queue(H.emptyState(),b.date,b);
  const remote={version:1,records:[a,edited]};
  assert.deepEqual(H.conflicts(remote,state.pending),[b.date]);
  const merged=H.mergeRemote(state,remote);
  assert.deepEqual(merged.records.map(r=>r.netWorth),[300,200]);
  assert.equal(merged.pending.length,1);
});

test('원격 반영된 기록 확인 후 대기 변경만 제거하고 삭제를 적용한다',()=>{
  const base=H.mergeRemote(H.emptyState(),{version:1,records:[a,b]});
  const state=H.queue(base,b.date,null);
  assert.equal(state.records.length,1);
  assert.deepEqual(H.conflicts({version:1,records:[a,b]},state.pending),[]);
  assert.deepEqual(H.conflicts({version:1,records:[a]},state.pending),[]);
  const more=H.queue(state,a.date,record(a.date,230,'12:00:00'));
  const confirmed=H.acknowledge(more,state.pending,{version:1,records:[a]});
  assert.equal(confirmed.pending.length,1);
  assert.equal(confirmed.records[0].netWorth,230);
});

test('Gist 기록 파일이 사라져도 기기 사본을 동기화 대기 상태로 보존한다',()=>{
  const state=H.mergeRemote(H.emptyState(),{version:1,records:[a,b]});
  const restored=H.recoverMissingFile(state);
  assert.equal(restored.records.length,2);
  assert.equal(restored.pending.length,2);
  assert.deepEqual(H.conflicts(H.empty(),restored.pending),[]);
  assert.equal(H.mergeRemote(restored,H.empty()).records.length,2);
});

test('형식 오류 또는 같은 날짜 중복을 허용하지 않는다',()=>{
  assert.throws(()=>H.validate({version:1,records:[b,edited]}),/중복/);
  assert.throws(()=>H.validate({version:1,records:[{date:'2026-01-01'}]}),/형식/);
});
