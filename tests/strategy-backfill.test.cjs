'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const E = require('../strategy-engine.js');
const { moomaeInput, lateTrades } = require('../scripts/backfill-strategies.cjs');

const split = { initial_manual:1000, initial_kis:15000, deposits:[], cur_kis:15000 };
const revision = { totalSeed:15900, portfolios:[{ symbol:'SOXL', hold_qty:10, avg_price:10 }] };
const current = { totalSeed:16100, seed_flow:split, portfolios:[{ cycles:[{ end:'2026-01-05', profit:100 }] }] };
const sheet = { version:1, records:[{ asOf:'2026-02-07', recordedAt:'2026-02-07T10:00:00+09:00',
  valuationDate:'2026-02-06', quantity:20, average:10, cash:14000 }] };
const price = { SOXL:12 };

test('backfill values Moomae from the confirmed KIS sheet and never from a later record', () => {
  const at = date => E.moomaeValuation({}, moomaeInput(revision, current, sheet, date), date, price);
  // manual 1,100 - 100 cost + 120 value; KIS 14,000 cash + 240 value
  assert.equal(at('2026-02-06').assets, 1000 + 120 + 14000 + 240);
  assert.equal(at('2026-02-06').seed, 16000);
  assert.equal(at('2026-01-30').assets, null);
});
test('a cycle closed after the valuation date prevents reuse of the later principal split', () => {
  assert.throws(() => moomaeInput(revision, current, sheet, '2026-01-02'), /완료 사이클/);
  const own = { ...revision, seed_flow:{ ...split, cur_kis:14900 } };
  assert.equal(moomaeInput(own, current, sheet, '2026-01-02').totalSeed, 15900);
});
test('trades entered after the revision are identified by date and id', () => {
  const now = [{ id:1, date:'2026-01-01' }, { id:2, date:'2026-01-02' }, { id:3, date:'2026-03-01' }];
  assert.deepEqual(lateTrades(now.slice(0, 1), now, '2026-02-01').map(r => r.id), [2]);
});
test('reads fall back to an authenticated GET only when gh is not installed', async t => {
  const io = require.resolve('../scripts/strategy-io.cjs');
  const saved = { ...process.env };
  t.after(() => { process.env = saved; delete require.cache[io]; });
  process.env.GH_TOKEN = 'synthetic'; delete process.env.GIST_WRITE_CONFIGURED;
  let error = Object.assign(new Error('missing'), { code:'ENOENT' });
  t.mock.method(childProcess, 'execFileSync', () => { throw error; });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('{"ok":true}'));
  delete require.cache[io];
  const fresh = require(io);
  assert.deepEqual(await fresh.get('gists/x'), { ok:true });
  assert.equal(fetchMock.mock.calls[0].arguments[1].headers.Authorization, 'Bearer synthetic');
  assert.equal(fetchMock.mock.calls[0].arguments[1].method, undefined);
  error = Object.assign(new Error('gh failed'), { status:1 });
  await assert.rejects(fresh.get('gists/x'), /gh failed/);
  assert.equal(fetchMock.mock.calls.length, 1);
});
test('a restored candidate adds missing points and rates while preserving existing ones', () => {
  const db = E.upsert(E.empty(), [E.point('vr','2026-01-02',100,1)]);
  db.fxRates = { '2026-01-02':{ rate:1000, source:'a' } };
  const candidate = E.upsert(db, [E.point('vr','2026-01-09',100,2)]);
  candidate.fxRates = { '2026-01-02':{ rate:1, source:'b' }, '2026-01-09':{ rate:1100, source:'b' } };
  const { next, added } = E.mergeCandidate(db, candidate);
  assert.equal(added, 1);
  assert.deepEqual(Object.values(next.fxRates).map(r => r.rate).sort(), [1000, 1100]);
  assert.equal(next.fxRates['2026-01-02'].rate, 1000);
  const conflict = structuredClone(candidate);
  Object.assign(conflict.snapshots[0], E.point('vr','2026-01-02',100,5));
  assert.throws(() => E.mergeCandidate(db, conflict), /충돌/);
});
