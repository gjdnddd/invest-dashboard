'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('../strategy-engine.js');
const at = '2026-12-31';
const trade = (date, type, qty, price, sharesAfter, extra = {}) => ({ date, type, qty, price, fee:0, year:2026, sharesAfter, ...extra });
const ledger = rows => ({ tcc_tcore:rows });

test('ledger sales use first-in first-out cost including lot fees', () => {
  const result = E.strategyRealized('tcore', { invest:ledger([
    { date:'2026-01-01', type:'buy', shares:10, price:10, fee:1 }, { date:'2026-01-02', type:'buy', shares:10, price:20, fee:1 },
    { date:'2026-01-03', type:'sell', shares:5, price:30, fee:2 }, { date:'2026-01-04', type:'buy', shares:5, price:30 },
    { date:'2026-01-05', type:'sell', shares:20, price:25 }]) }, at);
  // First: 150 - 5*10.1 - 2. Second: 500 - (5*10.1 + 10*20.1 + 5*30).
  assert.deepEqual(result.history, [{ date:'2026-01-03', realized:97.5 }, { date:'2026-01-05', realized:196 }]);
  assert.equal(result.tracked, 196);
  assert.equal(result.complete, true);
  assert.equal(E.strategyRealized('tcore', { invest:ledger([]) }, at).tracked, null);
});
test('VR sales of shares held before the log stay unknown until their lots are supplied', () => {
  const vr = { vr_shares:'95', vr_trades:JSON.stringify([
    trade('01/10','매도',10,30,90), trade('02/10','매수',10,20,100), trade('03/10','매도',5,40,95)]) };
  const unknown = E.strategyRealized('vr', { vr }, at);
  assert.equal(unknown.openingQuantity, 100);
  assert.equal(unknown.tracked, null);
  assert.equal(unknown.unknownQuantity, 15);
  assert.equal(unknown.proceeds, 500);
  assert.equal(unknown.warnings, false);
  assert.deepEqual(unknown.proceedsHistory, [{ date:'2026-01-10', proceeds:300 }, { date:'2026-03-10', proceeds:500 }]);
  const known = E.strategyRealized('vr', { vr, invest:{ seed_ledger:{ vr:{ openLots:[{ quantity:100, price:20 }] } } } }, at);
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
test('opening lots are sold oldest first and must add up to the opening quantity', () => {
  const vr = { vr_shares:95, vr_trades:[trade('01/10','매도',15,30,85), trade('02/10','매수',10,20,95)] };
  const run = openLots => E.strategyRealized('vr', { vr, invest:{ seed_ledger:{ vr:{ openLots } } } }, at);
  assert.equal(run([{ quantity:10, price:28 }, { quantity:90, price:19 }]).tracked, 450 - 280 - 95);
  const short = run([{ quantity:10, price:28 }]);
  assert.equal(short.tracked, null);
  assert.equal(short.unknownQuantity, 15);
});
test('a sale reaching past the unrecorded shares realizes only its known part', () => {
  const vr = { vr_shares:5, vr_trades:[trade('01/10','매수',10,20,20), trade('01/11','매도',15,30,5,{ fee:3 })] };
  const result = E.strategyRealized('vr', { vr }, at);
  assert.equal(result.unknownQuantity, 10);
  assert.equal(result.tracked, (450 - 3) / 3 - 100);
  assert.equal(result.complete, false);
});
test('saving from a device without VR cost fields keeps the remote fields', () => {
  const remote = { vr:{ openLots:[1] }, tcore:{ seed:1 } };
  assert.deepEqual(E.keepVrLedger({ tcore:{ seed:2 } }, remote), { tcore:{ seed:2 }, vr:{ openLots:[1] } });
  assert.deepEqual(E.keepVrLedger(undefined, remote), remote);
  assert.deepEqual(E.keepVrLedger({ vr:{ openLots:[2] } }, remote), { vr:{ openLots:[2] } });
  assert.deepEqual(E.keepVrLedger({ tcore:{} }, null), { tcore:{} });
  const invest = { seed_ledger:remote };
  assert.equal(E.baseSeed(invest, 'vr'), null);
});
const row = (d, quantity, average, realized, realizedTotal, extra) => ({ asOf:d, recordedAt:d+'T10:00:00+09:00', valuationDate:d, quantity, average, cash:100, realized, realizedTotal, ...extra });
const withSheet = records => ({ portfolios:[{ cycles:[{ end:'2026-01-02', profit:50 }], ended:true, acc_profit:50 }], kis_sheet:{ version:1, records } });
const kisOf = records => E.moomaeRealized(withSheet(records), at, { SOXL:20 }).kis;
test('KIS lots come from sheet changes and total P/L matches the moving average', () => {
  // 10@10, 10@20 (average 15), sell 10@18 (sheet gain 30, FIFO 80), reset while flat, 10@12, sell 5@10.
  const records = [row('2026-01-01',10,10,0,0), row('2026-01-02',20,15,0,0), row('2026-01-05',10,15,30,30),
    row('2026-01-06',0,0,80,80), row('2026-01-07',0,0,0,80), row('2026-01-08',10,12,0,80), row('2026-01-09',20,13,0,80), row('2026-01-12',15,13,-15,65)];
  const result = E.moomaeRealized(withSheet(records), at, { SOXL:20 });
  assert.deepEqual(result.kis.history, [{ date:'2026-01-05', realized:80 }, { date:'2026-01-06', realized:80 }, { date:'2026-01-12', realized:70 }]);
  assert.equal(result.kis.realized, 70);
  assert.equal(result.kis.segmentRealized, -10);
  assert.equal(result.kis.fifo.cost, 5 * 12 + 10 * 14);
  assert.equal(result.kis.realized + result.kis.equity - result.kis.fifo.cost, result.kis.averageRealized + result.kis.unrealized);
  assert.equal(result.total, 120);
  assert.equal(E.moomaeRealized(withSheet(records), '2026-01-06').total, 130);
});
test('KIS FIFO stays unknown when the sheet copy cannot be split into lots', () => {
  const partial = E.moomaeRealized(withSheet([row('2026-01-08',10,12,-10,undefined)]), at);
  assert.equal(partial.kis.realized, null);
  assert.equal(partial.kis.averageRealized, -10);
  assert.equal(partial.total, null);
  assert.deepEqual(partial.kis.history, []);
  assert.equal(kisOf([row('2026-01-01',10,10,5,5)]).realized, null); // starts after a sale
  assert.equal(kisOf([row('2026-01-01',10,10,0,0), row('2026-01-02',8,11,4,4)]).realized, null); // sale and purchase together
});

const buy = (usDate, qty, price, extra) => ({ usDate, type:'매수', qty, price, ...extra });
const sell = (usDate, qty, price, extra) => ({ usDate, type:'매도', qty, price, ...extra });
const cycle = { symbol:'SOXL', start_date:'2026-01-01', hold_qty:10, avg_price:15, trades:[
  buy('2026-01-02',10,10), buy('2026-01-05',10,20), sell('2026-01-06',10,14)] };
const value = (portfolio, date = at, totalSeed = 1000) =>
  E.moomaeValuation(null, { initial_totalSeed:1000, totalSeed, portfolios:[portfolio] }, date, { SOXL:16 });

test('open-cycle sales are FIFO in realized P/L and counted once in total P/L', () => {
  const realized = E.moomaeRealized({ portfolios:[cycle] }, at);
  assert.equal(realized.partial, 40);
  assert.equal(realized.warnings, false);
  const open = value(cycle);
  // Cash: 1000 - 100 - 200 + 140. Total = FIFO 40 + (160 - 200) = average -10 + (160 - 150).
  assert.deepEqual([open.cash, open.equity, open.assets, open.openGain], [840, 160, 1000, -10]);
  assert.equal(open.current - open.cash, 150);
  // Sell the rest at 16, then let mmNoti close the cycle: the total does not move.
  const flat = { ...cycle, hold_qty:0, avg_price:0, trades:[...cycle.trades, sell('2026-01-07',10,16)] };
  assert.equal(value(flat).assets, 1000);
  const closed = { ...cycle, hold_qty:0, avg_price:0, trades:[], cycles:[{ end:'2026-01-08', profit:0, trades:flat.trades }] };
  assert.equal(value(closed, at, 1000 + 0).assets, 1000);
});
test('closing a profitable cycle moves its gain from trades to totalSeed without double counting', () => {
  const trades = [buy('2026-01-02',10,10,{ fee:1 }), sell('2026-01-05',4,15,{ fee:1 }), sell('2026-01-06',6,20)];
  const flat = { symbol:'SOXL', hold_qty:0, avg_price:0, trades };
  assert.equal(value(flat).assets, 1078);
  assert.equal(value({ ...flat, trades:[], cycles:[{ end:'2026-01-07', profit:78, trades }] }, at, 1078).assets, 1078);
});
test('an earlier valuation date excludes later sales from both the holding and the gain', () => {
  const before = value(cycle, '2026-01-05');
  assert.deepEqual([before.cash, before.equity, before.openGain], [700, 320, 0]);
});
test('a hand-entered holding is unchanged, and unverifiable sales are not guessed', () => {
  assert.equal(value({ symbol:'SOXL', hold_qty:10, avg_price:15 }).cash, 850);
  assert.equal(value({ ...cycle, hold_qty:11 }).assets, null);
  assert.equal(value({ ...cycle, trades:[...cycle.trades, { type:'매도', qty:1, price:1 }] }).assets, null);
});
