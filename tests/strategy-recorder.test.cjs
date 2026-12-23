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
