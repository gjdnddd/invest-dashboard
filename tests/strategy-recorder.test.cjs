'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const E = require('../strategy-engine.js');

test('weekly write preserves financial amounts in Gist while public logs contain metadata only', async () => {
  const date='2026-01-02',point={strategy:'tcore',date,seed:100,profit:25,assets:125,rate:25};
  const original=JSON.stringify(E.empty()),logs=[];
  let saved;
  const io={
    E:{...E,build:()=>[point]},
    mainGist:()=>'main',
    gist:async id=>({id}),readText:async()=>original,
    read:async()=>({}),prices:async()=>({date}),lastFriday:()=>date,
    quote:async()=>({date,close:1000}),write:async next=>{saved=JSON.parse(JSON.stringify(next));}
  };
  const source=fs.readFileSync(path.join(__dirname,'../scripts/record-strategies.cjs'),'utf8');
  const process={argv:['node','record-strategies.cjs','--write']};
  await vm.runInNewContext(source,{
    require:name=>name==='./strategy-io.cjs'?io:require(name),process,
    console:{log:value=>logs.push(value),error:value=>{throw new Error(value);}}
  });
  assert.equal(process.exitCode,undefined);
  assert.equal(saved.snapshots[0].seed,100);
  assert.equal(saved.snapshots[0].profit,25);
  assert.equal(saved.snapshots[0].rate,25);
  E.validate(saved);
  const summary=JSON.parse(logs.join(''));
  assert.equal(summary.mode,'saved');
  assert.equal(summary.date,date);
  assert.equal(summary.added,1);
  assert.deepEqual(summary.strategies,['tcore']);
  assert.ok(!/"(?:seed|profit|assets|rate)"/.test(logs.join('')));
});

async function runRecorder(argv, {trades=[], priceDate='2026-01-02'}={}) {
  const point={strategy:'tcore',date:priceDate,seed:100,profit:25,assets:125,rate:25};
  const original=JSON.stringify(E.empty()),calls={targets:[],saved:null},errors=[];
  const io={
    E:{...E,build:()=>[point]},mainGist:()=>'main',gist:async id=>({id}),readText:async()=>original,
    read:async (g,name)=>name==='mumae_data.json'?{trades}:{},
    prices:async target=>{calls.targets.push(target);return {date:priceDate};},lastFriday:()=>'2025-12-26',
    quote:async()=>({date:priceDate,close:1000}),write:async next=>{calls.saved=next;}
  };
  const source=fs.readFileSync(path.join(__dirname,'../scripts/record-strategies.cjs'),'utf8');
  const process={argv:['node','record-strategies.cjs',...argv]};
  await vm.runInNewContext(source,{
    require:name=>name==='./strategy-io.cjs'?io:require(name),process,
    console:{log:()=>{},error:value=>errors.push(value)},Date
  });
  return {calls,errors,process};
}

test('--latest-close writes the most recent completed close, not last Friday', async () => {
  const r=await runRecorder(['--write','--latest-close']);
  assert.deepEqual(r.errors,[]);
  assert.ok(r.calls.saved);
  assert.equal(r.calls.targets[0],new Date(Date.now()-86400000).toISOString().slice(0,10));
});

test('--latest-close refuses an explicit past date and preview combination', async () => {
  const a=await runRecorder(['--write','--latest-close','2026-01-02']);
  assert.match(a.errors[0],/날짜를 지정하지 않습니다/);
  assert.equal(a.calls.saved,null);
  const b=await runRecorder(['--latest-close','--preview-latest']);
  assert.match(b.errors[0],/함께 쓸 수 없습니다/);
});

test('late Moomae trade stops the write and names the evaluation date and trade date', async () => {
  const r=await runRecorder(['--write'],{trades:[{usDate:'2026-01-05'}]});
  assert.match(r.errors[0],/평가일\(2026-01-02\).*2026-01-05/);
  assert.equal(r.calls.saved,null);
});
