'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const H = require('../networth-history.js');

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const code = html.slice(html.indexOf('  function nwBuildHistoryRecord()'), html.indexOf('  function nwToggleHistoryDetail('));

function setup() {
  const model = {
    E: { num: value => value == null ? null : Number(value) },
    actual: { ok:true, grossAssets:1000, netWorth:900, financial:500 },
    snap: { accounts:[], uploadDate:'2026-01-01', apiUpdated:'2026-01-01T00:00:00Z', riaIncluded:true },
    residenceAlloc: { rows:[], actual:200, virtual:50, total:250 },
    residenceData: {}, acctMap: {}, fx:1300,
    rows: [{ id:'vr', seed:120, currency:'USD' }, { id:'mumae', seed:340, currency:'USD' }],
    properties:[], loans:[], bonds:[], homeDeposit:{}, virtualLoans:[], pen:{}
  };
  const storage = new Map(), toasts = [], button = { disabled:false };
  const context = {
    AssetPanels:require('../asset-panels.js'),NetworthHistory:H, Date, AbortController, setTimeout, clearTimeout,
    nwBuildModel:() => model,
    seedLedgerData:() => ({ vr:{ initial:10, added:20, seed:999 }, mumae:{ seed:888 } }),
    getPensionHoldings:() => [], getPensionSeeds:() => [],
    localStorage:{ getItem:key => storage.get(key) ?? null, setItem:(key,value) => storage.set(key,value) },
    getGistConfig:() => ({}), document:{ getElementById:() => button },
    renderNetworth:() => {}, showToast:(...args) => toasts.push(args),
    confirm:() => true, nwHistoryBusy:false, nwHistoryNotice:'', nwHistoryOpen:false, nwHistoryDetail:null
  };
  vm.createContext(context);
  vm.runInContext(code, context);
  context.nwReadLatestHistory = async () => false;
  return { context, model, storage, toasts, button };
}

test('snapshot captures the current displayed VR and moomae seeds and keeps a fixed copy', () => {
  const { context:c, model } = setup();
  const record = c.nwBuildHistoryRecord();
  H.validate({ version:1, records:[record] });
  assert.equal(record.seedLedger.vr.seed, 120);
  assert.equal(record.seedLedger.mumae.seed, 340);
  assert.equal(record.seedLedger.vr.initial, 10);
  const stored = JSON.parse(JSON.stringify(record));
  model.rows[0].seed = 999;
  assert.equal(stored.seedLedger.vr.seed, 120);
  assert.equal(stored.strategies[0].seed, 120);
});

test('unknown external seeds stay unknown instead of falling back to stale ledger amounts', () => {
  const { context:c, model } = setup();
  model.rows = [{ id:'vr', seed:null }];
  const record = c.nwBuildHistoryRecord();
  assert.equal(record.seedLedger.vr.seed, null);
  assert.equal(record.seedLedger.mumae.seed, null);
});

test('record button saves a valid snapshot locally and retains pending sync without Gist config', async () => {
  const { context:c, button } = setup();
  await c.nwRecordHistory();
  const state = c.nwReadHistoryState();
  assert.equal(state.records.length, 1);
  assert.equal(state.pending.length, 1);
  assert.equal(state.records[0].seedLedger.mumae.seed, 340);
  assert.equal(c.nwHistoryNotice, '이 기기 저장 · Gist 연동 필요');
  assert.equal(c.nwHistoryBusy, false);
  assert.equal(button.disabled, false);
});

test('record construction errors show a failure message and do not write history', async () => {
  const { context:c, storage, toasts, button } = setup();
  c.nwBuildModel = () => { throw new Error('fixture failure'); };
  await c.nwRecordHistory();
  assert.equal(storage.has('networth_history'), false);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0][1], 'error');
  assert.equal(c.nwHistoryBusy, false);
  assert.equal(button.disabled, false);
});
test('unreviewed additional assets cannot silently create a new definitive snapshot',async()=>{
  const {context:c,model,storage,toasts}=setup();
  model.reconciliation={unresolved:[{name:'출처 확인 자산'}]};
  await c.nwRecordHistory();assert.equal(storage.has('networth_history'),false);
  assert.match(toasts[0][0],/원천을 먼저 확인/);
});
test('snapshot preserves purpose checks and source links without rewriting earlier saved records',()=>{
  const {context:c,model}=setup();
  model.residenceAlloc.rows=[{id:'account:test:krw'}];model.residenceAlloc.waitingTotal=50;
  model.residenceData={map:{'account:test:krw':{selected:true,amount:20}},waiting:{'account:test:krw':{selected:true,amount:50}}};
  model.reconciliation={rows:[{id:'duplicate',sourceType:'included',sourceRef:'account:test:krw',included:false,pending:false}],unresolved:[]};
  const record=c.nwBuildHistoryRecord(),stored=JSON.parse(JSON.stringify(record));
  assert.equal(record.inputs.residenceSelection.waiting['account:test:krw'].amount,50);
  assert.equal(record.inputs.assetSources.rows[0].included,false);
  model.residenceData.waiting['account:test:krw'].amount=999;
  assert.equal(stored.inputs.residenceSelection.waiting['account:test:krw'].amount,50);
});

test('new snapshots preserve independent reconciliation results and do not store obsolete account assignments',()=>{
 const {context:c,model}=setup();model.inventory={version:1,rows:[{symbol:'TQQQ',difference:0}]};
 model.cashOverview={comparable:false,ledgerUsd:100};
 const record=c.nwBuildHistoryRecord();assert.equal(record.sources.actualSource,'history-upload');
 assert.equal(record.calculations.strategyReconciliation.rows[0].difference,0);
 assert.equal(record.inputs.accountMap,undefined);assert.equal(record.calculations.strategyCash,undefined);
});
test('missing old purpose selections cannot silently write a lower new snapshot',async()=>{
 const {context:c,model,storage,toasts}=setup();model.missingChoices=['account:old'];
 await c.nwRecordHistory();assert.equal(storage.has('networth_history'),false);assert.match(toasts[0][0],/현재 히스토리/);
});

test('financial formula inputs in a snapshot stay fixed after displayed values change',()=>{
 const {context:c,model}=setup();model.actual.financialBreakdown={history:400,pension:50,external:50,accountsSum:400};
 const saved=JSON.parse(JSON.stringify(c.nwBuildHistoryRecord()));model.actual.financialBreakdown.history=999;
 assert.equal(saved.calculations.financialBreakdown.history,400);
});
