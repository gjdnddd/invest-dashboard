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
test('an estimated opening average is labelled and opening lots drive the FIFO reference', () => {
  const vr = { vr_shares:95, vr_trades:[trade('01/10','매도',15,30,85), trade('02/10','매수',10,20,95)] };
  const opened = { openAvg:20, openAvgEstimated:true, openAvgNote:'가정', openLots:[{ quantity:10, price:28 }, { quantity:90, price:19 }] };
  const run = ledger => E.strategyRealized('vr', { vr, invest:{ seed_ledger:{ vr:ledger } } }, at);
  const result = run(opened);
  assert.equal(result.tracked, 150);
  assert.equal(result.fifo, 450 - 280 - 95);
  assert.equal(result.estimated, true);
  assert.equal(result.note, '가정');
  assert.equal(run({ ...opened, openLots:[{ quantity:10, price:28 }] }).fifo, null);
  assert.equal(run({ openAvg:20 }).estimated, false);
});
test('saving from a device without VR cost fields keeps the remote fields', () => {
  const remote = { vr:{ openAvg:20 }, tcore:{ seed:1 } };
  assert.deepEqual(E.keepVrLedger({ tcore:{ seed:2 } }, remote), { tcore:{ seed:2 }, vr:{ openAvg:20 } });
  assert.deepEqual(E.keepVrLedger(undefined, remote), remote);
  assert.deepEqual(E.keepVrLedger({ vr:{ openAvg:21 } }, remote), { vr:{ openAvg:21 } });
  assert.deepEqual(E.keepVrLedger({ tcore:{} }, null), { tcore:{} });
  const invest = { seed_ledger:remote };
  assert.equal(E.baseSeed(invest, 'vr'), null);
});
test('KIS realized gains accumulate across principal segments; older sheets keep working', () => {
  const row = (d, realized, realizedTotal) => ({ asOf:d, recordedAt:d+'T10:00:00+09:00', valuationDate:d, quantity:0, average:0, cash:100, realized, realizedTotal });
  const moomae = records => ({ portfolios:[{ cycles:[{ end:'2026-01-02', profit:50 }], ended:true, acc_profit:50 }], kis_sheet:{ version:1, records } });
  const sheet = [row('2026-01-01',0,0), row('2026-01-05',30,30), row('2026-01-06',30,30), row('2026-01-07',0,30), row('2026-01-08',-10,20)];
  const result = E.moomaeRealized(moomae(sheet), at);
  assert.equal(result.kis.realized, 20);
  assert.equal(result.kis.segmentRealized, -10);
  assert.equal(result.total, 70);
  assert.deepEqual(result.kis.history, [{ date:'2026-01-05', realized:30 }, { date:'2026-01-08', realized:20 }]);
  assert.equal(E.moomaeRealized(moomae(sheet), '2026-01-06').total, 80);
  const old = E.moomaeRealized(moomae([row('2026-01-08',-10,undefined)]), at);
  assert.equal(old.kis.realized, -10);
  assert.deepEqual(old.kis.history, []);
});
