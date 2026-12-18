// API 요약본과 업로드 수동계좌를 분리해 기존 자산현황 스냅샷으로 합친다.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AssetsApi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const numeric = v => v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null);
  const sum = (rows, field) => rows.reduce((total, row) => total + (numeric(row[field]) || 0), 0);
  const manualKey = key => typeof key === 'string' && key.startsWith('__manual__');
  const isRia = row => (row.alias || row.name || '').trim().toUpperCase() === 'RIA';
  const RIA_KEY = '__manual__ria';

  function validateApiSnapshot(snapshot) {
    if (!snapshot || snapshot.source !== 'meritz-readonly' || !/^\d{4}-\d{2}-\d{2}$/.test(snapshot.date) || !Number.isFinite(Date.parse(snapshot.updated)) || !Array.isArray(snapshot.accounts) || !snapshot.accounts.length || !Array.isArray(snapshot.holdings)) {
      throw new Error('메리츠 요약본 형식 오류');
    }
    const keys = new Set();
    const required = ['total', 'krStock', 'usStock', 'sgovVal', 'krwDep', 'fxDepKrw'];
    for (const row of snapshot.accounts) {
      if (typeof row.key !== 'string' || !/^meritz-[a-f0-9]{16}$/.test(row.key) || keys.has(row.key) || typeof row.alias !== 'string' || required.some(field => numeric(row[field]) === null)) throw new Error('메리츠 계좌 요약값 오류');
      keys.add(row.key);
    }
    for (const row of snapshot.holdings) {
      if (!keys.has(row.acct) || typeof row.name !== 'string' || numeric(row.ev) === null) throw new Error('메리츠 보유 종목 오류');
    }
    return snapshot;
  }

  function riaCandidates(upload) {
    return (upload?.accounts || []).filter(row => !manualKey(row.key) && row.source !== 'meritz-api' && row.source !== 'meritz-readonly');
  }

  function findRia(upload, riaKey) {
    const candidates = riaCandidates(upload);
    return candidates.find(row => row.key === riaKey) || candidates.find(isRia) || null;
  }

  function combineSources(upload, api, riaKey) {
    if (!upload && !api) return null;
    const ria = findRia(upload, riaKey);
    const manual = (upload?.accounts || []).filter(row => manualKey(row.key) && !isRia(row));
    const manualKeys = new Set(manual.map(row => row.key));
    const manualHoldings = (upload?.holdings || []).filter(row => manualKeys.has(row.acct));
    if (ria) {
      manual.push({ ...ria, key: RIA_KEY, alias: 'RIA', name: 'RIA', source: 'manual-upload' });
      manualHoldings.push(...(upload.holdings || []).filter(row => row.acct === ria.key).map(row => ({ ...row, acct: RIA_KEY })));
    } else {
      const manualRia = (upload?.accounts || []).find(row => manualKey(row.key) && isRia(row));
      if (manualRia) {
        manual.push({ ...manualRia, key: RIA_KEY, alias: 'RIA', name: 'RIA', source: 'manual-upload' });
        manualHoldings.push(...(upload.holdings || []).filter(row => row.acct === manualRia.key).map(row => ({ ...row, acct: RIA_KEY })));
      }
    }
    const accounts = [...manual, ...(api?.accounts || [])];
    const holdings = [...manualHoldings, ...(api?.holdings || [])];
    const invest = accounts.filter(row => row.isInvest);
    const totalAsset = sum(accounts, 'total'), investTotal = sum(invest, 'total');
    const investUsStock = sum(invest, 'usStock'), investKrStock = sum(invest, 'krStock');
    const investSgov = sum(invest, 'sgovVal'), investFxDep = sum(invest, 'fxDepKrw') + investSgov;
    const investKrwDep = sum(invest, 'krwDep');
    return { date: [upload?.date, api?.date].filter(Boolean).sort().at(-1), accounts, holdings,
      totalAsset, investTotal, nonInvestTotal: totalAsset - investTotal,
      investUsStock, investKrStock, investStock: investUsStock + investKrStock,
      investSgov, investFxDep, investKrwDep, investCash: investFxDep + investKrwDep,
      fxRate: numeric(api?.fxRate) ?? numeric(upload?.fxRate),
      apiUpdated: api?.updated || null, uploadDate: upload?.date || null,
      riaIncluded: manual.some(row => row.key === RIA_KEY), source: 'combined' };
  }

  return { validateApiSnapshot, combineSources, riaCandidates, findRia, RIA_KEY };
});
