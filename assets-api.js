// 실제 자산은 업로드 히스토리를 사용하고 API 요약본은 별도 참고로 보관한다.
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

  function combineSources(upload, api, riaKey, identities = {}) {
    // Actual assets always come from the uploaded history. API data is reference only.
    if (!upload) return null;
    const chosenRia = findRia(upload, riaKey);
    const accounts = (upload.accounts || []).map(a => ({...a,
      ...(a.key === chosenRia?.key || identities[a.key]?.alias === 'RIA' ? {alias:'RIA', name:'RIA'} : {}),
      purposeKey:identities[a.key]?.key || (a.key === chosenRia?.key ? RIA_KEY : a.key), source:'history-upload'}));
    const holdings = (upload.holdings || []).map(h => {
      const purposeCode=identities[h.acct]?.holdings?.[String(h.name).replace(/\s/g,'').toUpperCase()];
      return {...h,...(purposeCode?{purposeCode}:{})};
    });
    const invest = accounts.filter(a => a.isInvest);
    const total = sum(accounts,'total');
    return {...upload, accounts, holdings, totalAsset:numeric(upload.totalAsset) ?? total,
      investTotal:sum(invest,'total'), nonInvestTotal:sum(accounts.filter(a=>!a.isInvest),'total'),
      investUsStock:sum(invest,'usStock'), investKrStock:sum(invest,'krStock'),
      investStock:sum(invest,'usStock')+sum(invest,'krStock'), investSgov:sum(invest,'sgovVal'),
      investFxDep:sum(invest,'fxDepKrw')+sum(invest,'sgovVal'), investKrwDep:sum(invest,'krwDep'),
      investCash:sum(invest,'fxDepKrw')+sum(invest,'sgovVal')+sum(invest,'krwDep'),
      uploadDate:upload.date, apiUpdated:null, apiReferenceUpdated:api?.updated || null,
      riaIncluded:accounts.some(isRia), source:'history-upload'};
  }

  return { validateApiSnapshot, combineSources, riaCandidates, findRia, RIA_KEY };
});
