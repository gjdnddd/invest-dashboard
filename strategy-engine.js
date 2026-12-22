(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StrategyEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MAIN_GIST = '4524dc65d83c480f30d15253e531b3e7';
  const VR_GIST = 'a7f3ce217b1003560ac4a3ac66772fff';
  const MUMAE_GIST = '41596c39240f37d3d196d42b00316d87';
  const FILE = 'strategy_history_v1.json';
  const STRATEGIES = [
    ['moomae', '무매', 'USD'], ['vr', 'VR', 'USD'],
    ['tcore', 'T코어', 'USD'], ['tcycle', 'T사이클', 'USD'],
    ['scycle', 'S사이클', 'USD'], ['shard1', 'S하드 1차', 'USD'], ['shard2', 'S하드 2차', 'USD'],
    ['thard', 'T하드', 'USD'], ['pension', '퇴직연금', 'KRW'], ['kstock', '국내주식', 'KRW']
  ].map(([id, name, currency]) => ({ id, name, currency }));
  const LEGACY_MOOMAE_SEED = 99000;
  const KIS_MOOMAE_SEED = 15000;
  // 승인된 고정 가상 시드(2026-12-17). 최초원금·추가입금은 자료 확인 전까지 null.
  const DEFAULT_SEED_LEDGER = {
    tcore:{initial:null,added:null,seed:44171.72,washRef:44175,washNote:'02 TQQQ 526@52.77 + 03 TQQQ 550@29.85 (근사, 12/17 메리츠 평단×수량)'},
    tcycle:{initial:null,added:null,seed:54798,washRef:54797,washNote:'근사, 12/17 메리츠 평단×수량'},
    scycle:{initial:null,added:null,seed:53351.353,washRef:8307,washNote:'02 149주만 (이네 제외, 근사)',note:'이네 포함 고정 가상 시드'},
    shard1:{initial:null,added:null,seed:9535.24,holdings:{'04':143},washRef:4515,washNote:'04 143주 @31.57 (근사)'},
    shard2:{initial:null,added:null,seed:21653.70,holdings:{'03':655,'02':55},washRef:22414,washNote:'03 655주 @31.57 = 20,678 + 02 55주 1,736 (02 SOXL 평단 49.23 기준, 근사)',note:'55주는 리아 매도용 이동'}
  };
  const num = v => v !== null && v !== '' && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null;
  const array = v => { if (Array.isArray(v)) return v; try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch (_) { return []; } };
  const round = n => n === null ? null : Math.round(n * 1000000) / 1000000;
  function empty() { return { version: 1, seedChanges: [], snapshots: [] }; }
  function validate(db) {
    if (!db || db.version !== 1 || !Array.isArray(db.snapshots) || !Array.isArray(db.seedChanges)) throw new Error('추이 파일 형식이 올바르지 않습니다');
    const ids = new Set([...STRATEGIES.map(s => s.id), 'shard']); // legacy combined records are migrated on load
    for (const p of db.snapshots) {
      if (!ids.has(p.strategy) || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) throw new Error('추이 기록의 전략·날짜 오류');
      for (const k of ['seed', 'profit', 'assets', 'rate']) if (p[k] !== null && (typeof p[k] !== 'number' || !Number.isFinite(p[k]))) throw new Error('추이 숫자 오류');
      if (!(p.seed === null || p.seed >= 0)) throw new Error('시드는 음수가 될 수 없습니다');
      if (p.seed !== null && p.profit !== null && (p.assets === null || Math.abs(p.assets-p.seed-p.profit)>0.00002)) throw new Error('전략 자산과 시드·수익금 불일치');
      if (p.seed > 0 && p.profit !== null && (p.rate === null || Math.abs(p.rate-p.profit/p.seed*100)>0.00002)) throw new Error('수익률 계산 불일치');
    }
    if (db.fxRates !== undefined) {
      for (const [date, quote] of Object.entries(db.fxRates)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !quote || !Number.isFinite(quote.rate)
            || quote.rate <= 0 || typeof quote.source !== 'string') throw new Error('환율 기록 오류');
      }
    }
    for (const e of db.seedChanges) if (!ids.has(e.strategy) || !/^\d{4}-\d{2}-\d{2}$/.test(e.date) || typeof e.amount !== 'number' || !Number.isFinite(e.amount)) throw new Error('시드 변경 기록 오류');
    return db;
  }
  function seedAt(id, date, base, changes = []) {
    return num(base) === null ? null : base + changes.filter(e => e.strategy === id && e.date <= date).reduce((s, e) => s + Number(e.amount), 0);
  }
  function point(id, date, seed, profit, extra = {}) {
    seed = num(seed); profit = num(profit);
    return { strategy: id, date, seed: round(seed), profit: round(profit), assets: seed === null || profit === null ? null : round(seed + profit), rate: seed > 0 && profit !== null ? round(profit / seed * 100) : null, quality: 'observed', ...extra };
  }
  // Net trade cash flow + remaining market value preserves closed-cycle gains.
  function ledger(rows, price) {
    let shares = 0, cashFlow = 0, buys = 0;
    for (const r of array(rows)) {
      const q = num(r.shares ?? r.qty), p = num(r.price);
      if (!(q > 0) || p === null || !(p >= 0)) throw new Error('거래 수량·가격 오류');
      const buy = r.type === 'buy' || r.type === '매수';
      const sell = r.type === 'sell' || r.type === '매도';
      if (!buy && !sell) throw new Error('알 수 없는 거래 유형');
      const fee = num(r.fee) ?? 0;
      shares += buy ? q : -q;
      cashFlow += (buy ? -1 : 1) * q * p - fee;
      if (buy) buys += q * p;
    }
    if (shares < -0.000001) throw new Error('매도 수량이 매수 수량보다 많습니다');
    return { shares, buys, cashFlow, profit: shares === 0 ? cashFlow : num(price) > 0 ? cashFlow + shares * price : null };
  }
  function vrEvents(vr) {
    const events = [];
    for (const h of array(vr?.vr_v_history)) {
      const details = array(h.deposits);
      if (details.length) details.forEach((e, i) => events.push({ id: `vr-${h.cycleWeek}-${i}`, strategy: 'vr', date: e.date, amount: Number(e.amount), source: 'VR 입출금 이력' }));
      else if (num(h.deposit)) events.push({ id: `vr-${h.cycleWeek}`, strategy: 'vr', date: h.depositDate || h.startDate, amount: Number(h.deposit), source: 'VR 입출금 이력' });
    }
    return events;
  }
  function hardEvents(invest) {
    return ['shard','thard'].flatMap(id => array(invest?.[id+'_history']).filter(r => r.type === 'buy').map(r => {
      if(id==='shard' && ![1,2].includes(Number(r.stage)))throw new Error('S하드 거래의 1차·2차 구분이 없습니다');
      return {id:`${id}-${r.id}`,strategy:id==='shard'?'shard'+Number(r.stage):id,date:r.date,amount:r.shares*r.price,note:'매수금만큼 시드 증가'};
    }));
  }
  // 시드 원장: 최초원금 → 추가입금 → 현재시드 → 매수금(워시 전 원가) 4줄 + 필요시드/초과.
  // 시드는 invest.seed_ledger[id].seed(고정 가상 시드), 매수금은 로트에서 계산한다(워시 후 값은 washRef에 따로 둔다).
  const LEDGER_LOTS = { tcore:'tcc_tcore', tcycle:'tcc_tcycle', scycle:'sc_history', shard1:'shard_history', shard2:'shard_history', thard:'thard_history' };
  function seedLedger(invest) {
    const out = {}, led = invest?.seed_ledger || DEFAULT_SEED_LEDGER;
    for (const id of Object.keys(LEDGER_LOTS)) {
      const e = led[id] ?? DEFAULT_SEED_LEDGER[id];
      const seed = baseSeed(invest, id);
      if (seed === null) continue;
      let rows = array(invest?.[LEDGER_LOTS[id]]).filter(r => r.type === 'buy');
      if (id.startsWith('shard')) rows = rows.filter(r => Number(r.stage) === Number(id.at(-1)));
      const buyCost = round(rows.reduce((s, r) => s + r.shares * r.price, 0));
      const gap = round(seed - buyCost);
      out[id] = { initial: num(e?.initial), added: num(e?.added), seed, buyCost,
        neededSeed: gap < 0 ? 0 : gap, excess: gap < 0 ? round(-gap) : 0,
        holdings: e?.holdings || null, washRef: e?.washRef ?? null, washNote: e?.washNote || null };
    }
    return out;
  }
  function baseSeed(invest, id, date = '9999-12-31') {
    const seed = num(invest?.seed_ledger?.[id]?.seed);
    if (seed !== null) return seed;
    if (id === 'kstock') return num(invest?.kstock_seed);
    if (id === 'pension') {
      const deposits = array(invest?.pension_seeds).filter(event => event.date <= date);
      return deposits.length ? deposits.reduce((sum, event) => sum + Number(event.amount), 0) : null;
    }
    if (!invest?.seed_ledger && DEFAULT_SEED_LEDGER[id]) return DEFAULT_SEED_LEDGER[id].seed;
    if (isHard(id) && array(invest?.[LEDGER_LOTS[id]]).length)
      return ledger(hardRows(invest, id), null).buys;
    return num(DEFAULT_SEED_LEDGER[id]?.seed);
  }
  function hardSeed(invest, id) {
    return baseSeed(invest, id) ?? 0;
  }
  function ledgerValuation(invest, id, date, price, changes = []) {
    const rows = array(invest?.[LEDGER_LOTS[id]]).filter(r => !r.date || r.date <= date);
    if (id.startsWith('shard') && rows.some(r => ![1, 2].includes(Number(r.stage))))
      throw new Error('S하드 거래 차수 누락');
    const lots = id.startsWith('shard') ? hardRows({ shard_history: rows }, id) : rows;
    const l = ledger(lots, price);
    const seed = seedAt(id, date, baseSeed({ ...invest, [LEDGER_LOTS[id]]: rows }, id), changes);
    const equity = l.shares === 0 ? 0 : num(price) > 0 ? l.shares * Number(price) : null;
    // TCC의 공용 예수금은 기존 전략현황 표기대로 T사이클에 귀속한다.
    const cash = isHard(id) ? l.cashFlow + l.buys
      : id === 'tcycle' ? num(invest?.tcc_cash) ?? 0
      : id === 'scycle' ? num(invest?.sc_cash) ?? 0 : 0;
    return { seed, equity, cash, assets: equity === null ? null : equity + cash, trades: lots.length };
  }
  function vrValuation(vr, date, price) {
    const current = num(vr?.vr_seed), shares = num(vr?.vr_shares), pool = num(vr?.vr_pool);
    const future = vrEvents(vr).filter(e => e.date > date).reduce((s, e) => s + e.amount, 0);
    const seed = current === null ? null : current - future;
    const equity = shares === 0 ? 0 : shares !== null && num(price) > 0 ? shares * Number(price) : null;
    const cash = pool === null ? null : pool - future;
    return { seed, equity, cash, assets: equity === null || cash === null ? null : equity + cash };
  }
  function moomaeEvents(moomae) {
    return array(moomae?.seed_flow?.deposits).flatMap((event, index) => {
      const amount = num(event.amount);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(event.date) || amount === null || !amount) return [];
      return [{ id: `moomae-deposit-${event.date}-${index}`, strategy: 'moomae', date: event.date, amount,
        source: '무매 Gist 입출금 이력' }];
    });
  }
  const dateOnly = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const ms = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === value ? value : null;
  };

  function moomaeTradeDate(trade, start, asOf) {
    if (trade.usDate) return dateOnly(trade.usDate);
    const stamp = String(trade.id || '').match(/(?:^|\|)meritz_(\d{13})$/);
    if (stamp) return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(Number(stamp[1]));
    const full = dateOnly(trade.date);
    if (full) return full;
    const parts = String(trade.date || '').match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!start || !parts) return null;
    const suffix = parts.slice(1).map(p => p.padStart(2, '0')).join('-');
    const years = [start.slice(0, 4), asOf.slice(0, 4)];
    if (Number(years[1]) - Number(years[0]) > 1) return null;
    const candidates = [...new Set(years)].map(year => dateOnly(year + '-' + suffix)).filter(d => d && d >= start && d <= asOf);
    return candidates.length === 1 ? candidates[0] : null;
  }

  function kisMoomaePosition(moomae, date, prices) {
    // An explicitly connected sheet never falls back to an old wash copy.
    if (Object.hasOwn(moomae || {}, 'kis_sheet')) {
      const sheet = moomae.kis_sheet;
      const row = sheet?.version === 1 ? array(sheet.records).filter(r =>
        dateOnly(r.asOf) && dateOnly(r.valuationDate || r.asOf) && dateOnly(r.valuationDate || r.asOf) <= date)
        .sort((a,b)=>(a.recordedAt || a.asOf).localeCompare(b.recordedAt || b.asOf)).at(-1) : null;
      const quantity = num(row?.quantity), average = num(row?.average), cash = num(row?.cash);
      const valid = quantity !== null && quantity >= 0 && cash !== null && cash >= 0 && (quantity === 0 || average > 0);
      const cost = valid ? quantity * (average || 0) : null;
      const price = num(prices.SOXL);
      const equity = !valid ? null : quantity === 0 ? 0 : price > 0 ? quantity * price : null;
      return {seed:KIS_MOOMAE_SEED, asOf:valid ? dateOnly(row.asOf) : null,
        quantity:valid ? quantity : null, average:valid ? average : null, cost, equity,
        cash:valid ? cash : null,
        // The sheet restarts its running gain per principal segment; realizedTotal spans all segments.
        realized:valid ? num(row.realizedTotal) ?? num(row.realized) : null,
        segmentRealized:valid && num(row.realizedTotal) !== null ? num(row.realized) : null,
        unrealized:cost === null || equity === null ? null : equity-cost,
        postWash:true, source:'google-sheet', checkedAt:sheet?.checkedAt || null};
    }
    const wash = moomae?.seed_flow?.wash_snapshot, lot = wash?.kis;
    const after = dateOnly(lot?.now_date);
    const before = dateOnly(wash?.date);
    const postWash = after && after <= date;
    const asOf = postWash ? after : before && before <= date ? before : null;
    const quantity = asOf ? num(postWash ? lot.now_qty : lot.qty) : null;
    const average = asOf ? num(postWash ? lot.now_avg : lot.avg) : null;
    const price = num(prices[String(lot?.symbol).toUpperCase()]);
    const cost = quantity === 0 ? 0 : quantity > 0 && average > 0 ? quantity * average : null;
    const equity = quantity === 0 ? 0 : quantity > 0 && price > 0 ? quantity * price : null;
    return { seed: KIS_MOOMAE_SEED, asOf, postWash: Boolean(postWash), quantity, average, cost, equity,
      unrealized: cost === null || equity === null ? null : equity - cost };
  }

  // mmNoti keeps closed-cycle profit and the open cycle's fills separately.
  function moomaeRealized(moomae, asOf, prices = {}) {
    const posted = new Map(), portfolios = array(moomae?.portfolios);
    let warnings = !portfolios.length;
    let completed = null, partial = null;
    const add = (date, profit) => posted.set(date, (posted.get(date) || 0) + profit);

    for (const portfolio of portfolios) {
      const closed = array(portfolio.cycles);
      let closedSum = 0;
      for (const cycle of closed) {
        const date = dateOnly(cycle.end), profit = num(cycle.profit);
        if (!date || profit === null) { warnings = true; continue; }
        closedSum += profit;
        if (date > asOf) continue;
        completed = (completed ?? 0) + profit;
        add(date, profit);
      }
      const recorded = num(portfolio.acc_profit);
      if (recorded !== null && Math.abs(recorded - closedSum) > 0.01) warnings = true;
      if (portfolio.ended) continue;

      const trades = array(portfolio.trades)
        .map((trade, index) => ({ trade, index, date: moomaeTradeDate(trade, dateOnly(portfolio.start_date), asOf) }));
      // Unknown sequence means a sale's attributable buy basis cannot be established.
      if (trades.some(row => !row.date)) { warnings = true; continue; }
      const applicable = trades.filter(row => row.date <= asOf).sort((a,b) => a.date.localeCompare(b.date) || a.index-b.index);
      let held = 0, basis = 0, buyFees = 0, previous = null;
      for (const { trade, date } of applicable) {
        const quantity = num(trade.qty), price = num(trade.price), fee = Math.max(0, num(trade.fee) ?? 0);
        if (!Number.isInteger(quantity) || quantity <= 0 || !(price > 0)) { warnings = true; break; }
        if (previous?.date === date && previous.type !== trade.type) warnings = true;
        previous = { date, type: trade.type };
        if (trade.type === '매수') {
          held += quantity; basis += quantity * price; buyFees += fee;
          continue;
        }
        const proceeds = trade.amount == null ? price * quantity : num(trade.amount);
        if (trade.type !== '매도' || quantity > held || !(basis > 0) || !(proceeds > 0)) { warnings = true; break; }
        const cost = basis * quantity / held, fees = buyFees * quantity / held;
        const profit = proceeds - cost - fees - fee;
        partial = (partial ?? 0) + profit;
        add(date, profit);
        held -= quantity; basis -= cost; buyFees -= fees;
      }
      const currentQuantity = num(portfolio.hold_qty), currentAverage = num(portfolio.avg_price);
      if (applicable.length && applicable.length === trades.length && (held !== currentQuantity || (held && Math.abs(basis / held - currentAverage) > 0.000001)))
        warnings = true;
    }
    let running = 0;
    const history = [...posted].sort(([a], [b]) => a.localeCompare(b)).map(([date, profit]) =>
      ({ date, realized: round(running += profit) }));
    const tracked = history.at(-1)?.realized ?? null;

    const position = kisMoomaePosition(moomae, asOf, prices);
    const ledger = moomae?.seed_flow?.wash_snapshot?.kis;
    // KIS realized P/L requires the broker's adjusted basis for the sold lot.
    let kisRealized = position.source === 'google-sheet' ? position.realized : null;
    let kisComplete = position.source === 'google-sheet' ? position.realized !== null : ledger?.sales_complete === true && Array.isArray(ledger.sales);
    for (const sale of position.source === 'google-sheet' ? [] : array(ledger?.sales)) {
      const date = dateOnly(sale.date), proceeds = num(sale.proceeds), basis = num(sale.adjusted_cost), fee = num(sale.fee);
      if (date && date > asOf) continue;
      if (!date || !(proceeds > 0) || basis === null || basis < 0 || fee === null || fee < 0) { kisComplete = false; continue; }
      kisRealized = (kisRealized ?? 0) + proceeds - basis - fee;
    }
    if (kisComplete && kisRealized === null) kisRealized = 0;
    const kisHistory = [];
    if (position.source === 'google-sheet') {
      const records = array(moomae.kis_sheet?.records).filter(r => dateOnly(r.valuationDate) && r.valuationDate <= asOf && num(r.realizedTotal) !== null)
        .sort((a, b) => (a.recordedAt || a.asOf).localeCompare(b.recordedAt || b.asOf));
      for (const r of records) {
        const value = num(r.realizedTotal), last = kisHistory.at(-1);
        if (value === (last?.realized ?? 0)) continue;
        if (last?.date === r.valuationDate) last.realized = value;
        else kisHistory.push({ date: r.valuationDate, realized: value });
      }
    }
    return { completed: round(completed), partial: round(partial), tracked, warnings, history,
      kis: { ...position, realized: round(kisRealized), realizedComplete: kisComplete, history: kisHistory },
      total: tracked !== null && !warnings && kisComplete ? round(tracked + kisRealized) : null };
  }

  // A device that has not received the VR cost fields must not erase them when it saves.
  function keepVrLedger(local, remote) {
    if (!remote || local?.vr) return local;
    return local ? remote.vr ? { ...local, vr: remote.vr } : local : remote;
  }

  function vrTradeDate(trade) {
    const parts = String(trade.date || '').match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!parts) return dateOnly(trade.date);
    const suffix = parts.slice(1).map(p => p.padStart(2, '0')).join('-');
    if (trade.year) return dateOnly(trade.year + '-' + suffix);
    const entered = num(trade.timestamp);
    if (entered === null) return null;
    // A December trade entered in January belongs to the previous year.
    const year = new Date(entered).getUTCFullYear(), date = dateOnly(year + '-' + suffix);
    return date && Date.parse(date) > entered + 7 * 86400000 ? dateOnly(year - 1 + '-' + suffix) : date;
  }

  // FIFO is a tax-basis reference. It needs every opening lot, not just their average.
  function openingLots(ledger, quantity) {
    const lots = array(ledger?.openLots).map(l => ({ quantity: num(l.quantity), price: num(l.price) }));
    const valid = lots.length && lots.every(l => l.quantity > 0 && l.price > 0)
      && Math.abs(lots.reduce((sum, l) => sum + l.quantity, 0) - quantity) < 0.000001;
    return valid ? lots : null;
  }

  // Moving-average realized P/L of recorded sales, net of recorded fees (same rule as Moomae).
  // Shares held before the first trade have no recorded cost, so sales that draw on them stay
  // unknown until the position is closed or an opening average is supplied.
  function strategyRealized(id, { invest, vr } = {}, asOf) {
    let source = null, opening = 0, openingAverage = null, warnings = false, lots = null;
    const opened = id === 'vr' ? invest?.seed_ledger?.vr : null;
    if (id === 'vr' && vr) {
      source = array(vr.vr_trades).map(t => ({ ...t, date: vrTradeDate(t), ordered: true }));
      const signed = t => (t.type === '매수' ? 1 : -1) * num(t.qty);
      const first = source[0], shares = num(vr.vr_shares);
      opening = shares === null ? null : round(shares - source.reduce((sum, t) => sum + signed(t), 0));
      const recorded = num(first?.sharesAfter);
      if (opening === null || opening < 0 || (recorded !== null && Math.abs(recorded - signed(first) - opening) > 0.000001))
        warnings = true;
      openingAverage = num(opened?.openAvg);
      lots = openingLots(opened, opening);
    } else if (LEDGER_LOTS[id] && invest) {
      source = isHard(id) ? hardRows(invest, id) : array(invest[LEDGER_LOTS[id]]);
      if (id.startsWith('shard') && array(invest.shard_history).some(r => ![1, 2].includes(Number(r.stage)))) warnings = true;
    }
    const result = { recorded: source !== null, sales: 0, soldQuantity: 0, proceeds: null, unknownQuantity: 0,
      openingQuantity: opening, openingAverage,
      estimated: false, note: '', fifo: null, tracked: null, complete: false, warnings, history: [], proceedsHistory: [] };
    if (!source) return result;

    const rows = source.map((trade, index) => ({ trade, index, date: dateOnly(trade.date) }));
    if (rows.some(row => !row.date)) return { ...result, warnings: true };
    let held = Math.max(0, opening ?? 0), previous = null;
    let basis = held === 0 ? 0 : openingAverage > 0 ? held * openingAverage : null;
    const gains = new Map(), receipts = new Map();
    for (const { trade, date } of rows.filter(row => row.date <= asOf).sort((a, b) => a.date.localeCompare(b.date) || a.index - b.index)) {
      const quantity = num(trade.shares ?? trade.qty), price = num(trade.price), fee = num(trade.fee) ?? 0;
      const buy = ['buy', '매수'].includes(trade.type), sell = ['sell', '매도'].includes(trade.type);
      if (!(quantity > 0) || !(price > 0) || fee < 0 || (!buy && !sell) || (sell && quantity > held + 0.000001)) { result.warnings = true; break; }
      // Without an entry order, same-day buys and sales have an ambiguous average.
      if (!trade.ordered && previous?.date === date && previous.buy !== buy) result.warnings = true;
      previous = { date, buy };
      if (buy) {
        lots?.push({ quantity, price: price + fee / quantity });
        held += quantity;
        if (basis !== null) basis += quantity * price + fee;
        continue;
      }
      const proceeds = num(trade.amount) ?? quantity * price;
      result.sales++; result.soldQuantity += quantity;
      result.proceeds = (result.proceeds ?? 0) + proceeds;
      receipts.set(date, result.proceeds);
      if (basis === null) result.unknownQuantity += quantity;
      else {
        const cost = basis * quantity / held;
        result.tracked = (result.tracked ?? 0) + proceeds - cost - fee;
        gains.set(date, result.tracked);
        basis -= cost;
      }
      if (lots) {
        let left = quantity, cost = 0;
        while (left > 0.000001 && lots.length) {
          const used = Math.min(left, lots[0].quantity);
          cost += used * lots[0].price; left -= used; lots[0].quantity -= used;
          if (lots[0].quantity < 0.000001) lots.shift();
        }
        result.fifo = (result.fifo ?? 0) + proceeds - cost - fee;
      }
      held -= quantity;
      if (held < 0.000001) { held = 0; basis = 0; }
    }
    result.history = [...gains].map(([date, realized]) => ({ date, realized: round(realized) }));
    result.proceedsHistory = [...receipts].map(([date, proceeds]) => ({ date, proceeds: round(proceeds) }));
    for (const key of ['soldQuantity', 'proceeds', 'unknownQuantity', 'tracked', 'fifo']) result[key] = round(result[key]);
    if (result.warnings) result.fifo = null;
    if (result.tracked !== null && openingAverage > 0 && opening > 0) {
      result.estimated = opened.openAvgEstimated === true;
      result.note = String(opened.openAvgNote || '');
    }
    result.complete = result.sales > 0 && !result.unknownQuantity && !result.warnings;
    return result;
  }

  function moomaeValuation(invest, moomae, date, prices = {}) {
    const manual = num(moomae?.seed_flow?.initial_manual);
    const kisPosition = kisMoomaePosition(moomae, date, prices);
    const kis = kisPosition.postWash ? kisPosition.seed : num(moomae?.seed_flow?.initial_kis);
    const initial = manual !== null && kis !== null ? manual + kis : num(moomae?.initial_totalSeed)
      ?? num(invest?.seed_ledger?.mumae?.seed) ?? LEGACY_MOOMAE_SEED;
    const events = moomaeEvents(moomae);
    const seed = seedAt('moomae', date, initial, events);
    const future = events.filter(event => event.date > date).reduce((sum, event) => sum + event.amount, 0);
    const storedCurrent = num(moomae?.totalSeed);
    const sheetConnected = Object.hasOwn(moomae || {}, 'kis_sheet');
    const oldKis = num(moomae?.seed_flow?.cur_kis);
    // Replace the KIS contribution, including its recorded cash, exactly once.
    const current = sheetConnected ? storedCurrent !== null && oldKis !== null && kisPosition.cost !== null && kisPosition.cash !== null
      ? storedCurrent - oldKis + kisPosition.cost + kisPosition.cash : null : storedCurrent;
    const portfolios = array(moomae?.portfolios).filter(item => !item.ended);
    const kisLot = moomae?.seed_flow?.wash_snapshot?.kis;
    const kisAsOf = kisPosition.asOf;
    if (kisAsOf) portfolios.push({ symbol: sheetConnected ? 'SOXL' : kisLot.symbol, hold_qty: kisPosition.quantity, avg_price: kisPosition.average });
    let cost = 0, equity = 0, costKnown = !(kisLot || sheetConnected) || kisAsOf !== null, marketKnown = costKnown;
    for (const portfolio of portfolios) {
      const quantity = num(portfolio.hold_qty);
      if (quantity === 0) continue;
      const average = num(portfolio.avg_price);
      const price = num(prices[String(portfolio.symbol).toUpperCase()]);
      if (!(quantity > 0) || !(average > 0)) costKnown = false;
      else cost += quantity * average;
      if (!(quantity > 0) || !(price > 0)) marketKnown = false;
      else equity += quantity * price;
    }
    const cash = current === null || !costKnown ? null : current - future - cost;
    return { initial, manual, kis, seed, cash, equity: moomae && marketKnown ? equity : null,
      assets: cash === null || !marketKnown ? null : equity + cash, current, kisAsOf,
      kisSource:kisPosition.source || 'legacy-copy', kisQuantity:kisPosition.quantity,
      kisCash:kisPosition.cash ?? null, kisCheckedAt:kisPosition.checkedAt || null };
  }
  function isHard(id) { return ['shard1','shard2','thard'].includes(id); }
  function hardRows(invest,id) {
    if(id==='shard1'||id==='shard2')return array(invest?.shard_history).filter(r=>Number(r.stage)===Number(id.at(-1)));
    return array(invest?.thard_history);
  }
  function migrateShard(db, invest) {
    validate(db);
    if(!db.snapshots.some(p=>p.strategy==='shard'))return db;
    if(db.seedChanges.some(e=>e.strategy==='shard'))throw new Error('기존 S하드 합산 시드 변경을 차수별로 확인해야 합니다');
    if(array(invest?.shard_history).some(r=>![1,2].includes(Number(r.stage))))throw new Error('S하드 거래 차수 누락으로 분리할 수 없습니다');
    const next=structuredClone(db),points=[];
    for(const p of next.snapshots.filter(p=>p.strategy==='shard')){
      const all=array(invest.shard_history).filter(r=>r.date<=p.date),l=ledger(all,null);
      if(Math.abs(l.buys-p.seed)>0.02)throw new Error('S하드 원장 매수금이 기존 기록의 시드와 달라 자동 분리할 수 없습니다');
      const price=num(p.price) ?? (p.profit!==null && l.shares>0 ? (p.profit-l.cashFlow)/l.shares : null);
      for(const id of ['shard1','shard2']){
        const rows=hardRows(invest,id).filter(r=>r.date<=p.date);if(!rows.length)continue;
        const stage=ledger(rows,price);
        points.push(point(id,p.date,stage.buys,stage.profit,{recordedAt:p.recordedAt,quality:p.quality,source:p.source,sourceVersion:p.sourceVersion,priceSource:p.priceSource,priceDate:p.priceDate,sparse:p.sparse,feesKnown:p.feesKnown,price,note:[p.note,'원장 차수별 분리'].filter(Boolean).join(' · ')}));
      }
    }
    next.snapshots=next.snapshots.filter(p=>p.strategy!=='shard');
    next.hardEvents=hardEvents(invest);
    return upsert(next,points.filter(p=>!next.snapshots.some(x=>x.strategy===p.strategy&&x.date===p.date)));
  }
  function build({ date, invest, vr, moomae, prices = {}, changes = [], recordedAt = new Date().toISOString(),
    includeManual = false, includeEmpty = false }) {
    const result = [], meta = { recordedAt, source: 'Gist 전략 원장', priceSource: prices.source || '수동 확인 가격' };
    function add(id, { seed, equity, cash, assets }, extra) {
      const profit = seed === null || assets === null ? null : assets - seed;
      result.push(point(id, date, seed, profit, { ...meta, equity: round(equity), cash: round(cash),
        assets: round(assets), ...extra }));
    }
    for (const [id, ticker] of [['tcore','TQQQ'],['tcycle','TQQQ'],['scycle','SOXL'],['shard1','SOXL'],['shard2','SOXL'],['thard','TQQQ']]) {
      if (!invest) continue;
      const value = ledgerValuation(invest, id, date, prices[ticker], changes);
      const showCurrent = includeEmpty && (!isHard(id) || value.seed > 0);
      const hasLedgerSeed = value.seed > 0 && Object.hasOwn(invest.seed_ledger || {}, id);
      if (!showCurrent && !hasLedgerSeed && !value.trades && !value.cash) continue;
      add(id, value, { quality: ['scycle','tcycle'].includes(id) ? 'estimated' : 'observed',
        note: ['scycle','tcycle'].includes(id) ? '현재 원장 기준 · 이전 사이클 실현손익 미확인' : '',
        priceDate: prices.dates?.[ticker] || date, price:num(prices[ticker]), feesKnown: false });
    }
    if (vr || includeEmpty) add('vr', vrValuation(vr, date, prices.TQQQ), { priceDate: prices.dates?.TQQQ || date });
    if (moomae || includeEmpty) {
      const value = moomaeValuation(invest, moomae, date, prices);
      add('moomae', value, {
        quality: value.kisAsOf && value.kisAsOf < date ? 'estimated' : 'observed',
        note: value.kisAsOf ? `한투 ${value.kisSource === 'google-sheet' ? '구글시트 확인본' : '과거 복사본'} ${value.kisAsOf} 기준`
          : '계좌 원금 및 확인된 입출금 기준 · 현재시드에 반영된 실현손익 포함',
        feesKnown: false
      });
    }
    if (includeManual && invest) {
      const seed = seedAt('pension', date, baseSeed(invest, 'pension', date), changes);
      const cash = num(invest.pension_cash);
      let equity = 0;
      for (const h of array(invest.pension_holdings)) {
        const quantity = num(h.shares), price = num(prices.pension?.[h.ticker]);
        if (quantity === 0) continue;
        if (!(quantity > 0) || !(price > 0)) { equity = null; break; }
        equity += quantity * price;
      }
      add('pension', { seed, cash, equity, assets: equity === null || cash === null ? null : equity + cash },
        { note: '보유·가격 기준일 수동 확인 필요' });
      const latest = array(invest.kstock_history).filter(h => h.date <= date).sort((a,b) => a.date.localeCompare(b.date)).at(-1);
      if (latest || includeEmpty) {
        const asOf = latest?.date || date;
        const seed = seedAt('kstock', asOf, baseSeed(invest, 'kstock', asOf), changes);
        const equity = num(latest?.eval), cash = latest ? num(latest.cash ?? 0) : null;
        add('kstock', { seed, equity, cash, assets: equity === null || cash === null ? null : equity + cash },
          { date: asOf, note: '국내주식 수동 입력 기준일' });
      }
    }
    return result;
  }
  function upsert(db, points, replace = false) {
    validate(db);
    const next = structuredClone(db);
    for (const p of points) {
      const i = next.snapshots.findIndex(x => x.strategy === p.strategy && x.date === p.date);
      if (i < 0) next.snapshots.push(p);
      else if (replace) {
        const prior = next.snapshots[i];
        next.snapshots[i] = { ...p, revisions: [...(prior.revisions || []), { ...prior, revisions: undefined }] };
      } else throw new Error(`${p.date} ${p.strategy} 기록이 이미 있습니다`);
    }
    next.snapshots.sort((a,b) => a.date.localeCompare(b.date) || a.strategy.localeCompare(b.strategy));
    return validate(next);
  }
  // Restored candidate = current history + only its missing points and exchange rates.
  function mergeCandidate(db, candidate) {
    const fresh = candidate.snapshots.filter(p => {
      const prior = db.snapshots.find(x => x.strategy === p.strategy && x.date === p.date);
      if (!prior) return true;
      if (['seed','profit','assets','rate'].some(k => prior[k] !== p[k])) throw new Error('기존 기록과 충돌하는 복원 후보입니다');
      return false;
    });
    const next = upsert(db, fresh);
    next.vrEvents = candidate.vrEvents || db.vrEvents;
    next.hardEvents = candidate.hardEvents || db.hardEvents;
    next.backfillReport = candidate.backfillReport;
    if (candidate.fxRates) next.fxRates = { ...candidate.fxRates, ...db.fxRates };
    return { next: validate(next), added: fresh.length };
  }
  function aggregate(points, currency, valuationDates = null) {
    const ids = STRATEGIES.filter(s => s.currency === currency).map(s => s.id);
    const history = points.filter(p => ids.includes(p.strategy)).slice().sort((a,b)=>a.date.localeCompare(b.date));
    const dates = valuationDates ?? [...new Set(history.map(p => p.date))];
    const recorded = new Set(history.map(p => p.strategy)), latest = new Map();
    let cursor=0;
    return dates.map(date => {
      while(cursor<history.length && history[cursor].date<=date){const p=history[cursor++];latest.set(p.strategy,p);}
      const rows=ids.filter(id=>latest.has(id)).map(id=>latest.get(id));
      const unknown=rows.filter(p=>!['assets','seed','profit'].every(k=>Number.isFinite(p[k]))).map(p=>p.strategy);
      const sources=rows.map(p=>({strategy:p.strategy,date:p.date,carried:p.date<date,ageDays:Math.round((Date.parse(date)-Date.parse(p.date))/86400000)}));
      const sum=key=>unknown.length || !rows.length ? null : round(rows.reduce((s,p)=>s+p[key],0));
      return {date,assets:sum('assets'),seed:sum('seed'),profit:sum('profit'),included:rows.map(p=>p.strategy),sources,
        carried:sources.filter(s=>s.carried).map(s=>s.strategy),unknown,
        beforeFirstRecord:ids.filter(id=>recorded.has(id)&&!latest.has(id)),unrecorded:ids.filter(id=>!recorded.has(id)),
        partial:rows.length<ids.length || unknown.length>0,
        quality:rows.some(p=>p.quality==='estimated')?'estimated':'observed'};
    });
  }
  function totalAssets(points, fxRates = {}) {
    const dates = [...new Set(points.map(p => p.date))].sort();
    const krw = aggregate(points, 'KRW', dates), usd = aggregate(points, 'USD', dates);
    return dates.map((date, i) => {
      const fx = fxRates[date], rate = num(fx?.rate);
      const left = krw[i], right = usd[i];
      const total = left.assets !== null && right.assets !== null && rate > 0
        ? round(left.assets + right.assets * rate) : null;
      return {date, krw: left.assets, usd: right.assets, total, rate, fxSource: fx?.source,
        partial: left.partial || right.partial,
        quality: left.quality === 'estimated' || right.quality === 'estimated' ? 'estimated' : 'observed'};
    });
  }
  return { MAIN_GIST, VR_GIST, MUMAE_GIST, FILE, STRATEGIES, LEGACY_MOOMAE_SEED, baseSeed, ledgerValuation, vrValuation, moomaeValuation, kisMoomaePosition, moomaeRealized, strategyRealized, keepVrLedger, moomaeEvents, num, array, empty, validate, seedAt, point, ledger, vrEvents, hardEvents, seedLedger, hardSeed, DEFAULT_SEED_LEDGER, isHard, hardRows, migrateShard, build, upsert, mergeCandidate, aggregate, totalAssets };
});
