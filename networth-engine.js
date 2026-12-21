// 총자산 지도 계산 (순수 함수만). 금액·계좌 번호는 여기 두지 않는다 — 값은 localStorage·Gist에서 온다.
// 단위: 원(KRW). 달러 값은 fx(USD/KRW)로 환산. 알 수 없는 값은 null (0으로 채우지 않음).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NetworthEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const TONGAN = 'TIGER 단기통안채';
  const USBOND = 'TIGER 미국초단기(3개월이하)국채';
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const num = v => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
  const sum = arr => arr.reduce((s, v) => s + v, 0);
  const label = a => a.alias || a.name || a.key;

  // 계좌 하나를 투자·현금으로 나눈다.
  // 현금 = (원화예수금 − 단기통안채 − 미국초단기국채) + 달러예수금. 투자 = 비투자 계좌면 0, 아니면 합계 − 현금.
  // (수동 계좌처럼 세부 칸이 없는 투자 계좌는 합계 전체가 투자)
  function bondsByAccount(snapshot) {
    const map = {};
    for (const h of snapshot?.holdings || []) {
      if (h.name !== TONGAN && h.name !== USBOND) continue;
      const m = map[h.acct] || (map[h.acct] = { tongan: 0, usBond: 0 });
      if (h.name === TONGAN) m.tongan += num(h.ev) || 0; else m.usBond += num(h.ev) || 0;
    }
    return map;
  }
  function classifyAccount(a, bonds = { tongan: 0, usBond: 0 }) {
    const total = num(a.total) || 0;
    const krwCash = (num(a.krwDep) || 0) - bonds.tongan - bonds.usBond;
    const fxDepKrw = num(a.fxDepKrw) || 0;
    if (!a.isInvest) return { key: a.key, label: label(a), total, invest: 0, cash: total, krwCash, fxDepKrw };
    const cash = krwCash + fxDepKrw;
    return { key: a.key, label: label(a), total, invest: total - cash, cash, krwCash, fxDepKrw };
  }

  // 스냅샷 전체의 채권·예금성 잔액 (대기자금 점검용)
  function snapshotReserves(snapshot) {
    if (!snapshot) return null;
    const bm = bondsByAccount(snapshot);
    let sgov = 0, tongan = 0, usBond = 0, fxDep = 0;
    for (const a of snapshot.accounts || []) {
      sgov += num(a.sgovVal) || 0;
      fxDep += num(a.fxDepKrw) || 0;
      const b = bm[a.key]; if (b) { tongan += b.tongan; usBond += b.usBond; }
    }
    return { sgov, tongan, usBond, fxDep, total: sgov + tongan + usBond + fxDep };
  }

  // 스냅샷 총원금 = 국내 매수금 + 미국 매수금(달러 × 환율) + SGOV(평가액, 매수금 없음) + 원화·달러 예수금.
  // 매수금이 null인데 주식이 있는 계좌, 세부 칸 없이 합계만 있는 수동 계좌(코인·금 등)는 "원금 미확인".
  // 미확인 계좌가 하나라도 있으면 합계는 null(0으로 채우지 않음). knownTotal은 확인된 계좌만 더한 값.
  function snapshotPrincipal(snapshot, fx) {
    if (!snapshot) return null;
    const unknown = [];
    let known = 0, needFx = false;
    for (const a of snapshot.accounts || []) {
      const krStock = num(a.krStock) || 0, usStock = num(a.usStock) || 0, sgov = num(a.sgovVal) || 0;
      const krwDep = num(a.krwDep) || 0, fxDepKrw = num(a.fxDepKrw) || 0, total = num(a.total) || 0;
      const kr = num(a.krStockBuyKrw), us = num(a.usStockBuyUsd);
      const other = total - (krStock + usStock + sgov + krwDep + fxDepKrw);
      if ((krStock > 0 && kr === null) || (usStock > 0 && us === null) || other > 1) { unknown.push(label(a)); continue; }
      if (usStock > 0 && !(fx > 0)) { needFx = true; continue; }
      known += (kr || 0) + (usStock > 0 ? us * fx : 0) + sgov + krwDep + fxDepKrw;
    }
    return { total: unknown.length || needFx ? null : known, knownTotal: needFx ? null : known, unknown, noFx: needFx };
  }

  // 부동산 순자산과 매도 후 손에 쥐는 금액. 기존 대출 목록에서 연결된 잔액을 읽는다.
  function propertyAmounts(property, loans = []) {
    const value = num(property.value) || 0;
    const tenantDeposit = num(property.tenantDeposit) || 0;
    const linkedLoans = sum(loans.filter(l => property.id && l.linkId === property.id).map(l => num(l.balance) || 0));
    const saleCost = num(property.saleCost) || 0;
    const equity = value - tenantDeposit - linkedLoans;
    return { value, tenantDeposit, linkedLoans, saleCost, equity, proceeds: equity - saleCost };
  }

  // 실제 층: 실거주 / 투자 / 현금 (원)
  // - 금융: 스냅샷 계좌 분류 + 퇴직연금 평가액(투자)
  // - 부동산: 매가에서 임차인 보증금과 연결 대출을 뺀다. 연결 없는 대출은 현금에서 뺀다.
  function actualLayer({ snapshot, pensionValue = 0, realEstate = [], loans = [], manualBonds = [], homeDeposit = 0 }) {
    if (!snapshot) return { ok: false, reason: '스냅샷 없음' };
    if (pensionValue === null) return { ok: false, reason: '퇴직연금 평가액 없음(가격 필요)' };
    const bm = bondsByAccount(snapshot);
    const accts = (snapshot.accounts || []).map(a => classifyAccount(a, bm[a.key]));
    const accountsSum = sum(accts.map(a => a.total));
    const financialSnap = isNum(num(snapshot.totalAsset)) ? num(snapshot.totalAsset) : accountsSum;
    let invest = sum(accts.map(a => a.invest)) + (pensionValue || 0);
    const manualFinancial = sum(manualBonds.map(b => num(b.value) || 0));
    let cash = sum(accts.map(a => a.cash)) + manualFinancial;
    // 스냅샷 총자산과 계좌 합계가 다르면 차이를 현금에 두지 않고 따로 알린다(분류 막대는 계좌 합계 기준)
    const snapDiff = financialSnap - accountsSum;
    const residenceDeposit = num(homeDeposit) || 0;
    let residence = residenceDeposit;
    const re = realEstate.map(r => ({ ...r, ...propertyAmounts(r, loans) }));
    for (const r of re) { if (r.kind === 'home') residence += r.equity; else invest += r.equity; }
    const ids = new Set(re.map(r => r.id));
    for (const l of loans) {
      if (!l.linkId || !ids.has(l.linkId)) cash -= num(l.balance) || 0;
    }
    const realEstateTotal = sum(re.map(r => r.value));
    const tenantDepositTotal = sum(re.map(r => r.tenantDeposit));
    const loanTotal = sum(loans.map(l => num(l.balance) || 0));
    const financial = financialSnap + (pensionValue || 0) + manualFinancial;
    return {
      ok: true, residence, invest, cash, total: residence + invest + cash,
      financial, realEstateTotal, residenceDeposit, tenantDepositTotal, loanTotal,
      financialBreakdown:{history:financialSnap,pension:pensionValue || 0,external:manualFinancial,accountsSum},
      grossAssets: financial + realEstateTotal + residenceDeposit,
      netWorth: financial + realEstateTotal + residenceDeposit - tenantDepositTotal - loanTotal,
      snapDiff, accounts: accts
    };
  }

  // 실거주에 가져갈 자산을 항목별로 선택한다. 빈 금액은 현재 가용액 전체이며, 가상 대출은 별도 합산한다.
  function residenceAllocation(assets, selections = {}, virtualLoans = [], financialExtra = null) {
    const rows = assets.map(asset => {
      const choice = selections[asset.id] || {};
      const selected = choice.selected ?? !!asset.defaultSelected;
      const available = num(asset.value);
      const explicit = num(choice.amount);
      const gross = available === null ? null : explicit === null ? available : Math.min(Math.max(explicit, 0), Math.max(available, 0));
      const cost = asset.allowCosts ? Math.max(0, num(choice.cost) || 0) : 0;
      return { ...asset, selected, available, amount: explicit, gross, cost, usable: selected && gross !== null ? gross - cost : 0 };
    });
    // 금융자산 직접 입력은 이미 선택한 금융자산의 사용 금액을 차감한 잔여액 안에서 반영한다.
    const financialRows = rows.filter(r => r.financial);
    const knownFinancial = financialRows.filter(r => r.available !== null);
    const selectedFinancial = sum(knownFinancial.filter(r => r.selected).map(r => Math.max(0, r.gross || 0)));
    const financialRemaining = knownFinancial.length ? Math.max(0, sum(knownFinancial.map(r => r.available)) - selectedFinancial) : null;
    const financialRequested = num(financialExtra);
    const financialUsed = Math.min(Math.max(0, financialRequested || 0), financialRemaining || 0);
    const actual = sum(rows.map(r => r.usable)) + financialUsed;
    const virtual = sum(virtualLoans.map(r => Math.max(0, num(r.value) || 0)));
    const missing = rows.filter(r => r.selected && r.available === null).map(r => r.label);
    return { rows, actual, virtual, total: actual + virtual, missing, financialRemaining, financialRequested, financialUsed };
  }

  // 할당 층 (마스터 입력 금액)
  function allocLayer(alloc) {
    const h = num(alloc?.residence), i = num(alloc?.invest), c = num(alloc?.cash);
    if (h === null && i === null && c === null) return { ok: false, reason: '할당 금액 없음' };
    return { ok: true, residence: h || 0, invest: i || 0, cash: c || 0, total: (h || 0) + (i || 0) + (c || 0) };
  }

  // 사용자가 입력한 전략 시드를 우선하되, 비워두면 기존 전략 자료의 값을 불러온다.
  function seedChoice(entered, original, fallback = null) {
    const manual = num(entered), source = num(original), defaultValue = num(fallback);
    return { value: manual ?? source ?? defaultValue, automatic: source ?? defaultValue,
      source: manual !== null ? 'manual' : source !== null ? 'gist' : defaultValue !== null ? 'default' : 'missing' };
  }

  // 전략 행을 원화로 바꾼다. row: { id, name, currency:'USD'|'KRW', seed, evalValue, principal, ledgerCash, note }
  function toKrw(v, currency, fx) {
    if (v === null || v === undefined) return null;
    if (currency === 'KRW') return v;
    return fx > 0 ? v * fx : null;
  }
  function strategyRowsKrw(rows, fx) {
    return rows.map(r => ({
      ...r,
      seedKrw: toKrw(num(r.seed), r.currency, fx),
      evalKrw: toKrw(num(r.evalValue), r.currency, fx),
      principalKrw: toKrw(num(r.principal), r.currency, fx),
      ledgerCashKrw: toKrw(num(r.ledgerCash), r.currency, fx)
    }));
  }

  // 배정 층: 투자 = 전략 원금 기준 합계. 실거주·현금 0.
  function assignedLayer(rowsKrw, fx) {
    if (!(fx > 0) && rowsKrw.some(r => r.currency === 'USD')) return { ok: false, reason: '환율 없음' };
    const missing = rowsKrw.filter(r => r.principalKrw === null).map(r => r.name);
    const known = rowsKrw.filter(r => r.principalKrw !== null);
    if (!known.length) return { ok: false, reason: '전략 자료 없음' };
    const invest = sum(known.map(r => r.principalKrw));
    return { ok: true, residence: 0, invest, cash: 0, total: invest, missing, partial: missing.length > 0 };
  }

  // 전략 예수금 = 계좌 안 현금 + 외부 운용분.
  // 계좌 안 현금: 연결한 계좌의 현금(달러 전략은 달러예수금, 원화 전략은 원화예수금 − 채권 ETF).
  // 한 계좌를 여러 전략이 쓰면 표 순서대로 장부 예수금만큼씩 나눈다.
  function splitStrategyCash(rows, snapshot, acctMap = {}, fx) {
    const bm = bondsByAccount(snapshot);
    const left = {};
    for (const a of snapshot?.accounts || []) {
      const c = classifyAccount(a, bm[a.key]);
      left[a.key] = { usd: num(a.fxDepUsd) ?? (fx > 0 ? c.fxDepKrw / fx : null), krw: c.krwCash, fxDepKrw: c.fxDepKrw };
    }
    return rows.map(r => {
      const ledger = num(r.ledgerCash);
      const key = acctMap[r.id];
      if (ledger === null) return { id: r.id, inAccount: null, outside: null, inAccountKrw: null, outsideKrw: null, status: '장부 예수금 없음' };
      // 스냅샷 밖 자기 계좌에 예수금이 있는 전략(퇴직연금): 장부 예수금 전부가 계좌 안 현금
      if (r.ownAccountCash) return { id: r.id, inAccount: ledger, outside: 0, status: 'own', currency: r.currency, inAccountKrw: toKrw(ledger, r.currency, fx), outsideKrw: toKrw(0, r.currency, fx) };
      if (!snapshot) return { id: r.id, inAccount: null, outside: null, inAccountKrw: null, outsideKrw: null, status: '스냅샷 없음' };
      if (!key) return { id: r.id, inAccount: null, outside: null, inAccountKrw: null, outsideKrw: null, status: '계좌 미연결' };
      const pool = left[key];
      if (!pool) return { id: r.id, inAccount: null, outside: null, inAccountKrw: null, outsideKrw: null, status: '연결 계좌가 스냅샷에 없음' };
      const unit = r.currency === 'USD' ? 'usd' : 'krw';
      const avail = Math.max(0, num(pool[unit]) || 0);
      const inAccount = Math.min(Math.max(0, ledger), avail);
      pool[unit] = avail - inAccount;
      const outside = ledger - inAccount;
      return {
        id: r.id, inAccount, outside, status: 'ok', currency: r.currency,
        inAccountKrw: toKrw(inAccount, r.currency, fx), outsideKrw: toKrw(outside, r.currency, fx)
      };
    });
  }

  // 대기자금 점검: 외부 운용분 합계 vs 실제 채권·예금 잔액.
  // 실제 잔액 = SGOV + 단기통안채 + 미국초단기국채 + 달러예수금 + 직접 입력분.
  // 달러예수금 중 '계좌 안 현금'으로 이미 잡힌 몫은 빼고 비교한다(같은 돈을 두 번 세지 않도록).
  function reserveCheck({ splits, snapshot, manualBonds = [], tolerance = { abs: 100000, rel: 0.01 } }) {
    const res = snapshotReserves(snapshot);
    if (!res) return { ok: false, reason: '스냅샷 없음' };
    const counted = splits.filter(s => s.status === 'ok');
    if (counted.some(s => s.outsideKrw === null || s.inAccountKrw === null)) return { ok: false, reason: '환율 없음' };
    const outsideTotal = sum(counted.map(s => s.outsideKrw));
    const inAccountUsdKrw = sum(counted.filter(s => s.currency === 'USD').map(s => s.inAccountKrw));
    const manual = sum(manualBonds.map(b => num(b.value) || 0));
    const actual = res.total + manual - inAccountUsdKrw;
    const diff = actual - outsideTotal;
    const limit = Math.max(tolerance.abs, Math.abs(Math.max(actual, outsideTotal)) * tolerance.rel);
    return {
      ok: true, outsideTotal, actual, diff, mismatch: Math.abs(diff) > limit, limit,
      breakdown: { ...res, manual, inAccountUsdKrw },
      // 'own'(스냅샷 밖 자기 계좌)은 실제 잔액에도 없으므로 비교에서 빼고 미연결로도 치지 않는다
      uncounted: splits.filter(s => !['ok', 'own', '장부 예수금 없음'].includes(s.status)).map(s => s.id)
    };
  }

  // 대기자금 = 할당(투자) − 배정(투자)
  function waitingFunds(alloc, assigned) {
    if (!alloc?.ok || !assigned?.ok) return null;
    return alloc.invest - assigned.invest;
  }

  return { TONGAN, USBOND, num, bondsByAccount, classifyAccount, snapshotReserves, snapshotPrincipal, propertyAmounts, actualLayer, residenceAllocation, allocLayer, seedChoice, strategyRowsKrw, assignedLayer, splitStrategyCash, reserveCheck, waitingFunds };
});
