'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('../strategy-engine.js');
const at = '2026-12-31';
const trade = (date, type, qty, price, sharesAfter, extra = {}) => ({ date, type, qty, price, fee:0, year:2026, sharesAfter, ...extra });
const ledger = rows => ({ tcc_tcore:rows });

test('ledger sales use moving-average cost and proportional fees', () => {
  const result = E.strategyRealized('tcore', { invest:ledger([
    { date:'2026-01-01', type:'buy', shares:10, price:10, fee:1 }, { date:'2026-01-02', type:'buy', shares:10, price:20, fee:1 },
    { date:'2026-01-03', type:'sell', shares:5, price:30, fee:2 }, { date:'2026-01-04', type:'buy', shares:5, price:30 },
    { date:'2026-01-05', type:'sell', shares:20, price:25 }]) }, at);
  // First: 150 - (302/20*5) - 2. Second: 500 - remaining basis (226.5 + 150).
  assert.deepEqual(result.history, [{ date:'2026-01-03', realized:72.5 }, { date:'2026-01-05', realized:196 }]);
  assert.equal(result.tracked, 196);
  assert.equal(result.complete, true);
  assert.equal(E.strategyRealized('tcore', { invest:ledger([]) }, at).tracked, null);
});
test('VR sales of shares held before the log stay unknown until their average is supplied', () => {
  const vr = { vr_shares:'95', vr_trades:JSON.stringify([
    trade('01/10','매도',10,30,90), trade('02/10','매수',10,20,100), trade('03/10','매도',5,40,95)]) };
  const unknown = E.strategyRealized('vr', { vr }, at);
  assert.equal(unknown.openingQuantity, 100);
  assert.equal(unknown.tracked, null);
  assert.equal(unknown.unknownQuantity, 15);
  assert.equal(unknown.proceeds, 500);
  assert.equal(unknown.warnings, false);
  assert.deepEqual(unknown.proceedsHistory, [{ date:'2026-01-10', proceeds:300 }, { date:'2026-03-10', proceeds:500 }]);
  const known = E.strategyRealized('vr', { vr, invest:{ seed_ledger:{ vr:{ openAvg:20 } } } }, at);
  assert.equal(known.tracked, 200);
  assert.equal(known.complete, true);
  assert.equal(E.strategyRealized('vr', { vr }, '2026-02-01').proceeds, 300);
});
test('closing an unknown position makes later VR sales calculable but the total partial', () => {
  const vr = { vr_shares:0, vr_trades:[trade('01/10','매도',10,30,0), trade('02/10','매수',5,20,5), trade('03/10','매도',5,25,0)] };
  const result = E.strategyRealized('vr', { vr }, at);
  assert.equal(result.tracked, 25);
  assert.equal(result.unknownQuantity, 10);
  assert.equal(result.complete, false);
});
test('VR trade years come from the entry time, including trades entered after New Year', () => {
  const vr = { vr_shares:8, vr_trades:[
    trade('12/31','매도',1,30,9,{ year:undefined, timestamp:Date.parse('2027-01-01T03:00:00Z') }),
    trade('01/04','매도',1,30,8,{ year:undefined, timestamp:Date.parse('2027-01-04T03:00:00Z') })] };
  assert.deepEqual(E.strategyRealized('vr', { vr }, '2027-02-01').proceedsHistory.map(p => p.date), ['2026-12-31','2027-01-04']);
});
test('quantity mismatches, oversold ledgers and undated trades are flagged', () => {
  assert.equal(E.strategyRealized('vr', { vr:{ vr_shares:50, vr_trades:[trade('01/10','매도',10,30,90)] } }, at).warnings, true);
  const oversold = E.strategyRealized('tcore', { invest:ledger([{ date:'2026-01-01', type:'sell', shares:1, price:10 }]) }, at);
  assert.equal(oversold.warnings, true);
  assert.equal(oversold.tracked, null);
  assert.equal(E.strategyRealized('tcore', { invest:ledger([{ type:'buy', shares:1, price:10 }]) }, at).warnings, true);
});
test('S hard stages are separate and strategies without a trade ledger are not zero', () => {
  const invest = { shard_history:[
    { stage:1, date:'2026-01-01', type:'buy', shares:10, price:10 }, { stage:2, date:'2026-01-01', type:'buy', shares:10, price:20 },
    { stage:1, date:'2026-01-02', type:'sell', shares:10, price:15 }] };
  assert.equal(E.strategyRealized('shard1', { invest }, at).tracked, 50);
  assert.equal(E.strategyRealized('shard2', { invest }, at).sales, 0);
  for (const id of ['pension', 'kstock']) {
    const result = E.strategyRealized(id, { invest }, at);
    assert.equal(result.recorded, false);
    assert.equal(result.tracked, null);
  }
});
