'use strict';
const { execFileSync } = require('node:child_process');
const E = require('../strategy-engine.js');
// 주 Gist ID는 코드에 없다. 실행 환경의 STRATEGY_GIST_ID(Actions 비밀값)에서만 읽는다.
function mainGist() {
  if (!/^[0-9a-f]{20,64}$/i.test(E.MAIN_GIST)) throw Error('STRATEGY_GIST_ID 환경변수(주 Gist ID)가 없거나 형식이 다릅니다. 기록하지 않았습니다.');
  return E.MAIN_GIST;
}
function github(path, method = 'GET', body) {
  const args = ['api', path, '--method', method];
  if (body) args.push('--input', '-');
  return JSON.parse(execFileSync('gh', args, { input: body ? JSON.stringify(body) : undefined, encoding:'utf8', maxBuffer:32*1024*1024, stdio:['pipe','pipe','pipe'] }));
}
// Reads use gh when it is installed; otherwise plain GET with an optional GH_TOKEN from the environment.
async function get(path) {
  if (process.env.GIST_WRITE_CONFIGURED !== 'false') {
    try { return github(path); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const response = await fetch(`https://api.github.com/${path}`, {
    headers:{Accept:'application/vnd.github+json','User-Agent':'invest-dashboard-strategy-history',
      ...(token ? {Authorization:`Bearer ${token}`} : {})},
    signal:AbortSignal.timeout(20000)
  });
  if (!response.ok) throw Error(`Gist 조회 실패 (${response.status})`);
  return response.json();
}
const gist = (id, version) => get(`gists/${id}${version ? '/'+version : ''}`);
async function readText(g, name) {
  const f = g.files?.[name];
  if (!f) return null;
  if (!f.truncated) return f.content;
  const r = await fetch(f.raw_url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw Error(`${name}: ${r.status}`);
  return r.text();
}
async function read(g, name) {
  const text = await readText(g, name);
  // Legacy price files have occasionally contained non-JSON NaN values.
  return text === null ? null : JSON.parse(text.replace(/:\s*NaN(?=\s*[,}])/g, ':null'));
}
async function quote(symbol, target) {
  const end=Date.parse(target+'T23:59:59Z')/1000,start=end-12*86400;
  const url=`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${Math.floor(start)}&period2=${Math.floor(end)}&interval=1d`;
  const r=await fetch(url,{headers:{'User-Agent':'invest-dashboard-strategy-history/1.0'},signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error(`${symbol} 종가 조회 실패 (${r.status})`);
  const j=await r.json(),v=j.chart?.result?.[0];if(!v)throw Error(`${symbol} 종가 응답 없음`);
  const rows=(v.timestamp||[]).map((t,i)=>({date:new Intl.DateTimeFormat('en-CA',{timeZone:v.meta?.exchangeTimezoneName||'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t*1000)),close:v.indicators?.quote?.[0]?.close?.[i]})).filter(p=>p.date<=target&&p.close>0);
  if(!rows.length)throw Error(`${symbol} ${target} 이전 거래일 종가 없음`);
  return rows.at(-1);
}
async function prices(target) {
  const [t,s]=await Promise.all([quote('TQQQ',target),quote('SOXL',target)]);
  if(t.date!==s.date)throw Error('TQQQ와 SOXL의 거래일이 다릅니다');
  return {date:t.date,TQQQ:t.close,SOXL:s.close,dates:{TQQQ:t.date,SOXL:s.date},source:'Yahoo Finance 일별 비수정 종가'};
}
function lastFriday(now=new Date()) {
  const kst=new Date(now.getTime()+9*3600000),day=kst.getUTCDay();
  const delta=(day+2)%7||7;kst.setUTCDate(kst.getUTCDate()-delta);
  return kst.toISOString().slice(0,10);
}
async function write(db, original) {
  const current=await gist(mainGist()),content=await readText(current,E.FILE);
  if(content!==original)throw Error('동시 변경 감지: 다시 실행해 주세요');
  const text=JSON.stringify(E.validate(db),null,2);
  let saved;
  try { saved=github(`gists/${mainGist()}`,'PATCH',{files:{[E.FILE]:{content:text}}}); }
  catch { throw Error('전략 이력 Gist 쓰기 실패: 시크릿의 Gist 쓰기 권한과 소유자를 확인하세요'); }
  const verified=await read(saved,E.FILE);
  if(JSON.stringify(verified)!==JSON.stringify(db))throw Error('저장 결과 불일치');
}
module.exports={E,mainGist,github,get,gist,readText,read,prices,quote,lastFriday,write};
