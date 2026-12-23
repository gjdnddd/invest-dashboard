(function () {
  'use strict';
  const E = StrategyEngine;
  let db = E.empty(), remoteText = null, loaded = false, busy = false, staged = false, historicalFx = {};
  const $ = id => document.getElementById(id);
  const money = (n, c) => {
    if(n === null || n === undefined)return '산출 불가';
    const digits=c==='USD'?2:0,v=Math.round(Number(n)*10**digits)/10**digits;
    return (v<0?'−':'')+(c==='USD'?'$':'₩')+Math.abs(v).toLocaleString('ko-KR',{maximumFractionDigits:digits});
  };
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date());
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const config = () => getGistConfig();
  function markGistSync() {
    const c = config();
    const key = ['trend_gist_sync', c.id, c.vrId, c.mumaeId].join(':');
    const timestamp = new Date().toISOString();
    localStorage.setItem(key, timestamp);
    $('trend-gist-sync').textContent = gistSyncLabel(timestamp);
  }
  function showGistSync() {
    const c = config();
    const key = ['trend_gist_sync', c.id, c.vrId, c.mumaeId].join(':');
    $('trend-gist-sync').textContent = gistSyncLabel(localStorage.getItem(key));
  }
  function status(s, error = false) { $('trend-status').textContent = s; $('trend-status').style.color = error ? '#fca5a5' : '#94a3b8'; }
  async function gist(id) {
    const headers = { Accept: 'application/vnd.github+json' };
    if (config().token) headers.Authorization = `Bearer ${config().token}`;
    const r = await fetch(`https://api.github.com/gists/${id}`, { headers, cache:'no-store' });
    if (!r.ok) throw new Error(`Gist 읽기 실패 (${r.status})`);
    return r.json();
  }
  async function load() {
    if (busy) return;
    showGistSync();
    busy = true; loaded = false; status('전략 원장과 추이 이력을 불러오는 중…');
    try {
      const c = config();
      if (!c.id) throw new Error('설정에서 Gist ID를 넣어 주세요 · 주 Gist 주소는 기기 설정에서만 읽습니다');
      const [invest, fx] = await Promise.all([loadAllGistData(),
        fetch('fx-history.json').then(r => r.ok ? r.json() : {}).catch(() => ({}))]);
      if (config().id !== c.id) return;
      historicalFx = fx;
      remoteText = invest?.id === c.id && invest.changesLoaded ? invest.historyText
        : await readStrategyGistFile(await gist(c.id), E.FILE);
      if (config().id !== c.id) return;
      const history = remoteText === null ? E.empty() : E.validate(JSON.parse(remoteText));
      db = E.migrateShard(history, currentStrategyInputs().invest);
      staged = false; $('trend-save').textContent = '현재 관측값 기록';
      loaded = true;
      renderOverviewHeader(); render();
      markGistSync();
      status(`${db.snapshots.length}개 기록 · 최신 이력 확인 완료`);
    } catch (e) { render(); status(e.message, true); }
    finally { busy = false; }
  }
  async function write(next) {
    const c = config();
    if (!loaded) throw new Error('먼저 최신 자료를 불러와 주세요');
    if (!c.token) throw new Error('전략현황 설정에서 Gist 쓰기 권한이 있는 토큰을 저장해 주세요');
    const current = await gist(c.id);
    const text = await readStrategyGistFile(current,E.FILE);
    if (text !== remoteText) throw new Error('다른 기기에서 이력이 변경됐습니다. 다시 불러온 뒤 저장해 주세요');
    const content = JSON.stringify(E.validate(next), null, 2);
    const r = await fetch(`https://api.github.com/gists/${c.id}`, {method:'PATCH',headers:{Authorization:`Bearer ${c.token}`,Accept:'application/vnd.github+json','Content-Type':'application/json'},body:JSON.stringify({files:{[E.FILE]:{content}}})});
    if (!r.ok) throw new Error(`Gist 저장 실패 (${r.status}) · 저장 완료되지 않음`);
    const saved = await r.json();
    const actual = await readStrategyGistFile(saved,E.FILE);
    if (actual !== content) throw new Error('저장 결과 확인 실패 · 다시 불러와 확인해 주세요');
    db = next; remoteText = content;
    receiveStrategySeedChanges(c.id, db.seedChanges);
    renderOverviewHeader(); render(); markGistSync();
  }
  async function save() {
    if (busy) return;
    busy = true;
    try {
      if (!loaded) throw new Error('최신 자료를 먼저 불러와 주세요');
      if (staged) {
        if (!confirm(`검토 중인 복원 후보 ${db.snapshots.length}개 기록을 Gist에 저장할까요?`)) return;
        await write(db); staged=false; $('trend-save').textContent='현재 관측값 기록'; status('복원 이력 Gist 저장 완료'); return;
      }
      const inputs = currentStrategyInputs();
      const preview = E.build({ ...inputs, includeManual: $('trend-include-kr').checked });
      if (!preview.length) throw new Error('기록할 전략 자료가 없습니다');
      if (!confirm('현재값의 시드·손익과 가격 시각을 확인하셨나요? 오늘 관측값을 Gist에 기록합니다.')) return;
      const fresh=preview.filter(p=>{
        const prior=db.snapshots.find(x=>x.strategy===p.strategy&&x.date===p.date);
        if(!prior)return true;
        if(['seed','profit','assets','rate'].every(k=>prior[k]===p[k]))return false;
        throw new Error(`${p.date} ${p.strategy} 기존 기록과 값이 다릅니다. 덮어쓰지 않았습니다`);
      });
      if(!fresh.length)throw new Error('동일한 기록이 이미 있습니다');
      const next = E.upsert(db,fresh,false);
      next.vrEvents = E.vrEvents(inputs.vr);
      next.hardEvents = E.hardEvents(inputs.invest);
      const timestamp = getPriceTimes().fx?.ok;
      const rate = Number(getUsdKrwRate());
      if (timestamp && Date.now() - timestamp >= 0 && Date.now() - timestamp < 15 * 60 * 1000
          && rate > 0 && !next.fxRates?.[today()]) {
        next.fxRates = {...next.fxRates, [today()]: {rate, source:'대시보드 환율 관측', observedAt:new Date(timestamp).toISOString()}};
      }
      await write(next); status('Gist 저장 완료 · 기기를 바꿔도 이력이 유지됩니다');
    } catch (e) { status(e.message,true); }
    finally {busy = false;}
  }
  async function changeSeed(event) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    try {
      if(staged)throw new Error('복원 후보 검토 중입니다. 후보를 먼저 저장하거나 최신 자료를 다시 불러온 뒤 시드를 변경해 주세요');
      const strategy = $('trend-seed-strategy').value, date = $('trend-seed-date').value, amount = Number($('trend-seed-amount').value);
      if (!date || !Number.isFinite(amount) || amount === 0 || !$('trend-seed-amount').value) throw new Error('날짜와 시드 증감액을 입력해 주세요');
      if (db.snapshots.some(p => p.strategy === strategy && p.date >= date)) throw new Error('이미 기록된 날짜 이전의 시드 변경입니다. 기존 이력 정정이 필요하므로 자동 변경하지 않습니다');
      const base = E.baseSeed(currentStrategyInputs().invest, strategy, date);
      if (base === null) throw new Error('시드 원장이 없습니다');
      if (E.seedAt(strategy,date,base,[...db.seedChanges,{strategy,date,amount}]) < 0) throw new Error('시드가 음수가 됩니다');
      const next = structuredClone(db);
      next.seedChanges.push({id:crypto.randomUUID(),strategy,date,amount,note:$('trend-seed-note').value.trim(),recordedAt:new Date().toISOString()});
      await write(next); status('시드 변경 저장 완료 · 변경일부터 적용합니다'); event.target.reset(); $('trend-seed-date').value=today();
    } catch(e) {status(e.message,true);} finally {busy=false;}
  }
  // Connect all recorded values; an explicitly unknown value still breaks the line.
  function chart(rows, series, currency, rate = false, events = []) {
    const dual = series.some(s => s.currency === 'USD' && currency === 'KRW');
    const valid = rows.filter(p=>series.some(s=>Number.isFinite(p[s.key])));
    if (!valid.length) return '<p class="trend-empty">아직 기록이 없습니다</p>';
    const W=dual?540:360,H=events.length?270:220,L=dual?100:84,R=dual?93:14,T=events.length?85:28,B=42;
    const times=valid.map(p=>Date.parse(p.date+'T00:00:00Z'));
    const minX=Math.min(...times),maxX=Math.max(...times),span=maxX-minX||86400000;
    function scale(axis) {
      const vals=valid.flatMap(p=>series.filter(s=>(s.currency||currency)===axis).map(s=>p[s.key]).filter(Number.isFinite));
      let low=Math.min(...vals,0), high=Math.max(...vals,0); if(low===high) high=low+1;
      const pad=(high-low)*.08;low-=pad;high+=pad;
      return {low,high,y:v=>T+(high-v)/(high-low)*(H-T-B)};
    }
    const left=scale(currency), right=dual ? scale('USD') : left;
    const x=d=>L+(Date.parse(d+'T00:00:00Z')-minX)/span*(W-L-R);
    const fmt=v=>rate?v.toFixed(1)+'%':Math.abs(v)>=1e8?(v/1e8).toFixed(1)+'억':Math.abs(v)>=1e4?(v/1e4).toFixed(1)+'만':Math.round(v).toLocaleString();
    let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${rate?'수익률':'금액'} 추이"><text x="14" y="17" fill="#94a3b8" font-size="16">${rate?'%':currency}</text>`;
    if (dual) svg+=`<text x="${W-R+10}" y="17" fill="#7dd3fc" font-size="16">USD</text>`;
    for(let i=0;i<4;i++){
      const val=left.low+(left.high-left.low)*i/3,yy=left.y(val);
      svg+=`<path d="M${L} ${yy}H${W-R}" stroke="#334155"/><text x="${L-8}" y="${yy+4}" text-anchor="end" fill="#94a3b8" font-size="16">${fmt(val)}</text>`;
      if(dual)svg+=`<text x="${W-R+8}" y="${yy+4}" fill="#7dd3fc" font-size="16">${fmt(right.low+(right.high-right.low)*i/3)}</text>`;
    }
    // 0 기준선: 축 범위는 항상 0을 포함한다. 이중축이면 USD 축의 0선도 따로 그린다.
    const gridYs=[0,1,2,3].map(i=>left.y(left.low+(left.high-left.low)*i/3));
    const zeroY=left.y(0);
    svg+=`<path class="trend-zero-line" d="M${L} ${zeroY}H${W-R}" stroke="#cbd5e1" stroke-width="1.4"/>`;
    if(gridYs.every(g=>Math.abs(g-zeroY)>12))svg+=`<text x="${L-8}" y="${zeroY+4}" text-anchor="end" fill="#cbd5e1" font-size="16">0</text>`;
    if(dual&&Math.abs(right.y(0)-zeroY)>1)svg+=`<path class="trend-zero-line" d="M${L} ${right.y(0)}H${W-R}" stroke="#7dd3fc" stroke-width="1.4" stroke-dasharray="3 3"/>`;
    const markers=new Map();
    for(const e of events){const t=Date.parse(e.date+'T00:00:00Z');if(t<minX||t>maxX)continue;const kind=e.note?.includes('매수')?'매수':e.amount>0?'입금':'출금',key=e.date+kind;const prior=markers.get(key);markers.set(key,{...e,kind,amount:(prior?.amount||0)+e.amount});}
    let markerIndex=0;
    for(const e of [...markers.values()].sort((a,b)=>a.date.localeCompare(b.date))){
      const label=`${e.kind} ${e.amount>0?'+':''}${money(e.amount,currency)}`,width=label.length*7.8+12,bx=Math.max(L,Math.min(x(e.date)-width/2,W-R-width)),by=26+(markerIndex++%3)*18;
      svg+=`<g><title>${esc(e.date)} ${esc(label)}</title><path d="M${x(e.date)} ${T}V${H-B}" stroke="#fbbf24" stroke-dasharray="4 4" opacity=".65"/><rect x="${bx}" y="${by-13}" width="${width}" height="18" rx="4" fill="#422d10"/><text x="${bx+6}" y="${by}" fill="#fde68a" font-size="13">${esc(label)}</text></g>`;
    }
    for(const s of series){
      const unit=s.currency||currency,y=dual&&unit==='USD'?right.y:left.y;
      let prev=null;
      for(const p of rows){const v=p[s.key];if(!Number.isFinite(v)){prev=null;continue;}
        // 이중축(총자산) 차트의 추정 구간은 점선으로 잇는다.
        const dashed=dual && (prev?.quality==='estimated' || p.quality==='estimated');
        if (prev) {
          const end = s.step ? `H${x(p.date)}V${y(v)}` : `L${x(p.date)} ${y(v)}`;
          svg+=`<path class="trend-series-line" d="M${x(prev.date)} ${y(prev[s.key])}${end}" fill="none" stroke="${s.color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"${dashed?' stroke-dasharray="6 5"':''}/>`;
        }
        svg+=`<circle cx="${x(p.date)}" cy="${y(v)}" r="2" fill="${s.color}"><title>${esc(p.date)} · ${esc(s.name)} ${rate?v.toFixed(2)+'%':money(v,unit)}${p.rate&&p.fxSource?' · '+esc(p.fxSource)+' '+p.rate:''}${p.partial?' · 일부 전략 합산':''}${p.included?' · '+esc(p.included.map(id=>E.STRATEGIES.find(s=>s.id===id).name).join(', ')):''}${p.quality==='estimated'?' · 추정':''}${p.note?' · '+esc(p.note):''}</title></circle>`;prev=p;
      }
    }
    for(const d of [valid[0].date,valid.at(-1).date].filter((d,i,a)=>a.indexOf(d)===i)) svg+=`<text x="${x(d)}" y="${H-12}" text-anchor="${d===valid[0].date?'start':'end'}" fill="#94a3b8" font-size="16">${d}</text>`;
    return svg+'</svg><div class="trend-legend">'+series.map(s=>`<span style="color:${s.color}">● ${s.name}</span>`).join('')+'</div>';
  }
  function moomaeRealizedView({ moomae, date, prices }) {
    const result = E.moomaeRealized(moomae, date, prices);
    const { kis } = result;
    const amount = value => value === null ? '미확인' : money(value, 'USD');
    const rows = [
      [result.warnings ? 'mmNoti 실현손익 (확인분)' : 'mmNoti 실현손익', result.tracked],
      ['완료 사이클', result.completed],
      ['진행 중 사이클 부분매도', result.partial],
      ['한투 시드', kis.seed],
      // Cost and unrealized P/L use the same lots as the realized figure whenever they are known.
      [kis.fifo ? '한투 보유원가 (선입선출)' : kis.source === 'google-sheet' ? '한투 보유원가 (이동평균)' : kis.postWash ? '한투 워시세일 조정 후 보유원가' : '한투 보유원가', kis.fifo ? kis.fifo.cost : kis.cost],
      ['한투 보유 평가액', kis.equity],
      ['한투 보유 평가손익', kis.fifo && kis.equity !== null ? kis.equity - kis.fifo.cost : kis.unrealized],
      [kis.realizedComplete || kis.realized === null ? '한투 실현손익' : '한투 실현손익 (확인분)', kis.realized],
      ...(kis.source === 'google-sheet' && !kis.fifo && kis.averageRealized !== null ? [['참고: 시트 누적수익 (이동평균)', kis.averageRealized]] : []),
      ...(kis.segmentRealized == null ? [] : [['└ 이전 원금 구간 합계', kis.realized - kis.segmentRealized], ['└ 현재 원금 구간', kis.segmentRealized]]),
      ['실현손익 합계', result.total]
    ];
    const notes = [
      kis.asOf ? '한투 보유 기준일 ' + kis.asOf : '',
      '진행 중 사이클의 매도는 먼저 산 주식부터 판 것으로 계산합니다(선입선출). 완료 사이클은 mmNoti 기록값입니다.',
      kis.fifo ? '한투는 시트의 수량·평단·누적수익 변화로 매수가와 매도대금을 역산합니다. 주문과 보유 현황의 평단은 이동평균 그대로입니다.' : '',
      kis.source === 'google-sheet' && !kis.fifo && kis.asOf ? '시트 확인본에 첫 매수부터의 기록이 없어 한투 실현손익을 선입선출로 계산할 수 없습니다.' : '',
      kis.source !== 'google-sheet' && !kis.realizedComplete ? '한투 실현손익 합계에는 매도대금·워시세일 조정원가·수수료가 확인된 원장이 필요합니다.' : '',
      result.warnings && moomae ? 'mmNoti 거래일·수량·원가를 대조해야 하는 기록이 있습니다.' : ''
    ].filter(Boolean);
    const name = result.warnings ? 'mmNoti 실현손익 (확인분)' : 'mmNoti 실현손익 (거래일 기준)';
    const view = { rows: rows.map(([label, value]) => [label, amount(value)]), notes };
    if (!kis.history.length) return { ...view, history: result.history, series: [{ key: 'realized', name, color: '#fbbf24' }] };
    const at = (list, day) => list.filter(p => p.date <= day).at(-1)?.realized ?? 0;
    const days = [...new Set([...result.history, ...kis.history].map(p => p.date))].sort();
    return { ...view, history: days.map(day => ({ date: day, realized: at(result.history, day), kis: at(kis.history, day),
      total: at(result.history, day) + at(kis.history, day) })),
      series: [{ key: 'total', name: '합계', color: '#34d399' }, { key: 'realized', name, color: '#fbbf24' }, { key: 'kis', name: '한투 실현손익', color: '#60a5fa' }] };
  }
  function strategyRealizedView(strategy, inputs) {
    const { id, currency } = strategy, result = E.strategyRealized(id, inputs, inputs.date), notes = [], rows = [];
    if (id === 'pension' || id === 'kstock') notes.push('매도 기록이 없는 원장입니다. ' +
      (id === 'pension' ? '현재 보유 내역' : '평가액·예수금 합계') + '만 저장되어 실현손익을 계산할 수 없습니다.');
    else if (!result.recorded) notes.push('전략 원장을 아직 불러오지 못했습니다.');
    else if (result.sales) {
      const shares = value => value.toLocaleString('ko-KR') + '주';
      const label = '실현손익' + (result.tracked === null ? '' : !result.complete ? ' (확인분)' : '');
      rows.push([label,
        result.tracked === null ? '미확인' : money(result.tracked, currency)],
      ['매도대금 합계', money(result.proceeds, currency)], ['매도 수량', shares(result.soldQuantity)]);
      if (result.unknownQuantity) rows.push(['매입원가 미확인 매도 수량', shares(result.unknownQuantity)]);
      if (result.openingQuantity > 0) rows.push(['기록 시작 전 보유 수량', shares(result.openingQuantity)]);
      notes.push('먼저 산 주식부터 판 것으로 보고(선입선출) 매입원가와 기록된 수수료를 차감합니다.');
      if (result.unknownQuantity) notes.push('매매 기록 이전에 보유하던 수량의 매입가가 없어 해당 매도의 실현손익은 계산하지 않습니다.');
    } else if (!result.warnings) notes.push('현재 원장에 매도 기록이 없습니다.');
    if (result.warnings) notes.push('거래일·수량·원가를 대조해야 하는 기록이 있습니다.');
    if (['tcycle','scycle'].includes(id)) notes.push('초기화 이전 사이클의 실현손익은 포함하지 않습니다.');
    const proceedsOnly = result.tracked === null && result.sales > 0;
    return { rows, notes, history: proceedsOnly ? result.proceedsHistory : result.history,
      series: [{ color: '#fbbf24', ...(proceedsOnly ? { key: 'proceeds', name: '누적 매도대금 (실현손익 아님)' }
        : { key: 'realized', name: result.complete ? '실현손익 (거래일 기준)' : '실현손익 (확인분)' }) }] };
  }
  function renderRealized(inputs = currentStrategyInputs()) {
    const strategy = E.STRATEGIES.find(item => item.id === $('trend-strategy').value);
    const view = strategy.id === 'moomae' ? moomaeRealizedView(inputs) : strategyRealizedView(strategy, inputs);
    $('trend-realized-title').textContent = strategy.name + ' 실현손익';
    $('trend-realized-values').innerHTML = view.rows.map(([label, value]) =>
      `<div class="flex justify-between gap-3"><dt>${label}</dt><dd class="text-right tabular-nums">${value}</dd></div>`).join('');
    $('trend-realized-note').textContent = view.notes.join(' ');
    const months = Number($('trend-period').value), cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - months);
    const history = view.history.filter(point => !months || point.date >= cutoff.toISOString().slice(0, 10));
    $('trend-realized-chart').innerHTML = strategy.id === 'moomae' || view.rows.length
      ? chart(history, view.series.map(s => ({ ...s, step: true })), strategy.currency) : '';
  }

  // VR only: cumulative FIFO realized P/L as of each recorded date. It is already part of the total P/L.
  // Returns null unless every recorded sale has a known cost, so no partial figure is drawn.
  function withRealized(id, rows, inputs) {
    if (id !== 'vr') return null;
    const result = E.strategyRealized(id, inputs, inputs.date);
    if (!result.complete) return null;
    return rows.map(p => ({ ...p, realized: result.history.filter(h => h.date <= p.date).at(-1)?.realized ?? 0 }));
  }

  function render() {
    renderRealized();
    const id=$('trend-strategy').value, s=E.STRATEGIES.find(s=>s.id===id);
    // VR shows its realized card right under the money chart, on its own scale.
    const anchor=id==='vr'?$('trend-money-chart'):$('trend-strategy').closest('.trend-card');
    if(anchor.nextElementSibling!==$('trend-realized')) anchor.after($('trend-realized'));
    const months=Number($('trend-period').value), cutoff=new Date();cutoff.setMonth(cutoff.getMonth()-months);
    const filter=p=>!months||p.date>=cutoff.toISOString().slice(0,10);
    const rows=db.snapshots.filter(p=>p.strategy===id&&filter(p)).sort((a,b)=>a.date.localeCompare(b.date));
    const moneySeries=[{key:'assets',name:'평가액 + 예수금',color:'#60a5fa'},{key:'seed',name:'배정 시드',color:'#c4b5fd'},{key:'profit',name:'전체 손익',color:'#34d399'}];
    const events=[...E.moomaeEvents(currentStrategyInputs().moomae),...db.seedChanges,...(db.vrEvents||[]),...(db.hardEvents||[])].filter(e=>e.strategy===id&&filter(e));
    const realizedRows=withRealized(id,rows,currentStrategyInputs());
    if(realizedRows) moneySeries.push({key:'realized',name:'실현손익 (전체 손익에 포함)',color:'#fbbf24',step:true});
    $('trend-money-chart').innerHTML=chart(realizedRows||rows,moneySeries,s.currency,false,events);
    $('trend-rate-chart').innerHTML=chart(rows,[{key:'rate',name:'시드 대비 수익률',color:'#fbbf24'}],s.currency,true,events);
    $('trend-events').innerHTML=events.sort((a,b)=>a.date.localeCompare(b.date)).map(e=>`<li>${esc(e.date)} · ${e.note?.includes('매수')?'매수':e.amount>0?'입금':'출금'} ${e.amount>0?'+':''}${money(e.amount,s.currency)} ${esc(e.note||e.source||'')}</li>`).join('')||'<li>확인된 시드 변경 없음</li>';
    $('trend-record-head').innerHTML=['기준일','시드','전체 손익',...(realizedRows?['실현손익']:[]),'수익률'].map(h=>'<th>'+h+'</th>').join('');
    $('trend-records').innerHTML=(realizedRows||rows).slice().reverse().slice(0,100).map(p=>`<tr><td>${esc(p.date)}<small>${p.quality==='estimated'?'추정':p.sparse?'비정기 관측':'관측'}${p.feesKnown===false?' · 비용 미확인':''}</small></td><td>${money(p.seed,s.currency)}</td><td>${money(p.profit,s.currency)}</td>${realizedRows?`<td>${money(p.realized,s.currency)}</td>`:''}<td>${p.rate===null?'—':p.rate.toFixed(2)+'%'}</td></tr>`).join('');
    const total=E.totalAssets(db.snapshots,{...historicalFx,...db.fxRates}).filter(filter);
    $('trend-total-chart').innerHTML=chart(total,[
      {key:'total',name:'총자산 (KRW)',color:'#fbbf24'},
      {key:'krw',name:'원화 자산',color:'#34d399'},
      {key:'usd',name:'달러 자산',color:'#60a5fa',currency:'USD'}
    ],'KRW');
    for(const c of ['USD','KRW']) {
      const totals=E.aggregate(db.snapshots,c).filter(filter),name=id=>E.STRATEGIES.find(s=>s.id===id).name;
      const table=totals.slice().reverse().slice(0,100).map(p=>{
        const sourceText=p.sources.map(src=>`${esc(name(src.strategy))} ${esc(src.date)}${src.carried?` · ${src.ageDays}일 전 기록`:''}`).join('<br>');
        const notes=[p.beforeFirstRecord.length?'첫 기록 이전: '+p.beforeFirstRecord.map(name).join(', '):'',p.unrecorded.length?'기록 없음: '+p.unrecorded.map(name).join(', '):'',p.unknown.length?'평가 누락: '+p.unknown.map(name).join(', '):''].filter(Boolean).join(' / ');
        return `<tr><td>${esc(p.date)}</td><td>${money(p.assets,c)}</td><td style="white-space:normal;min-width:180px;text-align:left">${sourceText}${notes?'<small>'+esc(notes)+'</small>':''}</td></tr>`;
      }).join('');
      $('trend-aggregate-'+c).innerHTML=chart(totals,[{key:'assets',name:'기준일별 전략 자산 합계',color:c==='USD'?'#60a5fa':'#34d399'}],c)+`<details><summary>${c} 합산 기준일·사용 기록 확인</summary><div class="trend-table-wrap"><table class="trend-table"><thead><tr><th>합산 기준일</th><th>합계</th><th>전략별 기록 기준일</th></tr></thead><tbody>${table}</tbody></table></div></details>`;
    }
  }
  const tab=document.createElement('button');tab.className='tab-btn flex-shrink-0 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 border-transparent text-[#64748b]';tab.dataset.tab='trends';tab.textContent='전략추이';
  $('tab-scroll-wrap').insertBefore(tab,$('tab-scroll-wrap').children[1]);
  tab.addEventListener('click',()=>{
    document.querySelectorAll('.tab-btn').forEach(b=>{b.classList.remove('border-blue-400','text-blue-400');b.classList.add('border-transparent','text-[#64748b]');});
    tab.classList.add('border-blue-400','text-blue-400');tab.classList.remove('border-transparent','text-[#64748b]');
    document.querySelectorAll('.tab-content').forEach(c=>c.classList.add('hidden'));$('tab-trends').classList.remove('hidden');
    renderOverviewHeader();
    if(!loaded) load();
  });
  const section=document.createElement('div');section.id='tab-trends';section.className='tab-content hidden space-y-3';
  section.innerHTML=`<div class="trend-card"><h2>전략추이</h2><p>배정 시드 대비 전략이 만든 수익을 기록합니다. 미사용 시드의 외부 운용 수익은 포함하지 않습니다.</p><div class="trend-actions"><button id="trend-load">최신 자료 불러오기</button><button id="trend-save">현재 관측값 기록</button><button id="trend-export">이력 내보내기</button></div><p id="trend-gist-sync"></p><p id="trend-status" role="status" aria-live="polite">전략추이 탭을 열면 이력을 불러옵니다</p><details open><summary>전략별 현재값</summary><div id="trend-preview" data-current-strategy></div><label class="trend-check"><input type="checkbox" id="trend-include-kr"> 퇴직연금의 보유·가격과 국내주식 입력값도 확인했습니다</label><p>하드 시드는 원장 기준입니다. 원장이 없는 기존 하드 기록에는 누적 매수금이 적용됩니다. 비용이 원장에 없는 전략은 비용 미반영 손익입니다.</p></details></div>
  <div class="trend-card"><h3>전략별 성과</h3><div class="trend-actions"><select id="trend-strategy" aria-label="전략">${E.STRATEGIES.map(s=>`<option value="${s.id}">${s.name}</option>`).join('')}</select><select id="trend-period" aria-label="조회 기간"><option value="0">전체 기간</option><option value="3">최근 3개월</option><option value="6">최근 6개월</option><option value="12">최근 1년</option></select></div><div id="trend-money-chart"></div><div id="trend-rate-chart"></div><p>기록된 값을 선으로 연결합니다. 기록 사이의 선은 추세를 보여주며, 추정 여부는 기록표에서 확인할 수 있습니다.</p><h3>시드 변경</h3><ul id="trend-events"></ul></div>
  <section id="trend-realized" class="trend-card" aria-labelledby="trend-realized-title"><h3 id="trend-realized-title">실현손익</h3>
    <dl id="trend-realized-values" class="space-y-1 text-xs"></dl><p id="trend-realized-note"></p><div id="trend-realized-chart"></div></section>
  <div class="trend-card"><h3>총자산 추이</h3><div id="trend-total-chart"></div><p>왼쪽 KRW, 오른쪽 USD. 점선 구간은 추정 기록이 포함된 구간입니다. 각 기록일에 저장된 환율 또는 해당 날짜의 공표 환율로 환산합니다. 환율이 비어 있는 날은 총합에 공백으로 표시합니다.</p></div>
  <details class="trend-card"><summary>달러·원화 전략 합산</summary><p>각 합산 기준일 이전의 전략별 최신 기록을 모아 합산합니다. 당일 기록이 없으면 이전 값을 유지하므로 모든 전략을 같은 날 평가한 금액은 아닙니다. 사용한 기록의 날짜와 경과일은 아래 표에서 확인할 수 있습니다. 첫 기록 이전 전략과 기록이 없는 전략은 제외하며 별도로 표시합니다.</p><div id="trend-aggregate-USD"></div><div id="trend-aggregate-KRW"></div></details>
  <details class="trend-card"><summary>시드 증감 기록</summary><p>증가분은 양수, 감소분은 음수로 입력합니다. 무매와 VR은 각 Gist에 기록된 입출금 이력을 사용합니다.</p><form id="trend-seed-form"><select id="trend-seed-strategy" aria-label="시드 변경 전략">${E.STRATEGIES.filter(s=>!['moomae','vr'].includes(s.id)).map(s=>`<option value="${s.id}">${s.name}</option>`).join('')}</select><input type="date" id="trend-seed-date" required aria-label="적용일"><input type="number" step="0.01" id="trend-seed-amount" required placeholder="시드 증감액 (+/−)" aria-label="시드 증감액"><input id="trend-seed-note" maxlength="200" placeholder="변경 사유" aria-label="변경 사유"><button type="submit">시드 변경 저장</button></form></details>
  <details class="trend-card"><summary>선택 전략 기록표 · 최근 100개</summary><div class="trend-table-wrap"><table class="trend-table"><thead><tr id="trend-record-head"></tr></thead><tbody id="trend-records"></tbody></table></div></details>`;
  $('tab-overview').parentNode.appendChild(section);
  const style=document.createElement('style');style.textContent=`.trend-card{background:#1e293b;border:1px solid #334155;border-radius:12px;padding:16px;font-size:14px;line-height:1.6}.trend-card h2{font-size:19px;font-weight:700}.trend-card h3{font-size:16px;font-weight:600;margin:12px 0}.trend-card p{color:#94a3b8;margin:10px 0}.trend-actions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.trend-card button,.trend-card select,.trend-card input:not([type=checkbox]){background:#0f172a;border:1px solid #475569;border-radius:8px;padding:8px 10px;color:#f1f5f9;min-height:40px;max-width:100%;font-size:14px}.trend-card button{cursor:pointer}.trend-card button:hover{border-color:#60a5fa}.trend-card summary{cursor:pointer;font-weight:600}.trend-card svg{width:100%;height:auto;margin-top:12px}.trend-legend{display:flex;flex-wrap:wrap;gap:12px;font-size:13px}.trend-table-wrap{overflow-x:auto}.trend-table{width:100%;border-collapse:collapse;white-space:nowrap;font-size:13px}.trend-table th,.trend-table td{padding:9px 7px;text-align:right;border-bottom:1px solid #334155}.trend-table th:first-child,.trend-table td:first-child{text-align:left}.trend-table small{display:block;color:#94a3b8;font-size:12px}.trend-up{color:#6ee7b7}.trend-down{color:#fca5a5}.trend-empty{padding:28px 0;text-align:center}.trend-check{display:flex;gap:8px;align-items:flex-start;margin:12px 0}#trend-seed-form{display:flex;flex-direction:column;gap:10px;margin-top:12px}#trend-status{font-size:13px}`;document.head.appendChild(style);
  $('trend-load').onclick=load;$('trend-save').onclick=save;
  const importLabel=document.createElement('label');importLabel.style.cssText='display:block;margin:12px 0;font-size:14px';importLabel.textContent='복원 후보 파일 검토 ';
  const input=document.createElement('input');input.type='file';input.accept='.json,application/json';input.setAttribute('aria-label','복원 후보 파일');importLabel.appendChild(input);$('trend-export').parentElement.after(importLabel);
  input.onchange=async()=>{
    try{
      if(!loaded)throw new Error('최신 자료를 먼저 불러와 주세요');
      const f=input.files[0];if(!f)return;if(f.size>8*1024*1024)throw new Error('8MB 이하의 추이 파일만 지원합니다');
      const candidate=E.migrateShard(E.validate(JSON.parse(await f.text())),currentStrategyInputs().invest);
      const {next,added}=E.mergeCandidate(db,candidate);
      db=next;staged=true;$('trend-save').textContent='복원 후보 이력 저장';render();status(`복원 후보 ${added}개 추가 미리보기 · 아직 Gist에 저장하지 않았습니다`);
    }catch(e){status(e.message,true);}finally{input.value='';}
  };
  $('trend-strategy').onchange=render;$('trend-period').onchange=render;$('trend-seed-form').onsubmit=changeSeed;$('trend-seed-date').value=today();
  $('trend-export').onclick=()=>{const blob=new Blob([JSON.stringify(db,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=E.FILE;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  document.addEventListener('strategy-current-updated', event => renderRealized(event.detail));
  showGistSync();
  renderOverviewHeader();
  render();
})();
