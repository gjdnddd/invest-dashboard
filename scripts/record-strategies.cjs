'use strict';
const fs=require('node:fs');
const {E,mainGist,gist,readText,read,prices,quote,lastFriday,write}=require('./strategy-io.cjs');
(async()=>{
  const args=process.argv.slice(2),publish=args.includes('--write');
  const previewLatest=args.includes('--preview-latest'),latestClose=args.includes('--latest-close');
  if(previewLatest&&publish)throw Error('--preview-latest는 저장할 수 없습니다');
  if(latestClose&&previewLatest)throw Error('--latest-close와 --preview-latest는 함께 쓸 수 없습니다');
  const dateArg=args.find(x=>/^\d{4}-\d{2}-\d{2}$/.test(x));
  if(latestClose&&dateArg)throw Error('--latest-close는 날짜를 지정하지 않습니다. 과거 날짜는 backfill을 사용하세요');
  // 24 hours back always lands on a US session that has already closed, so a partial intraday bar is never recorded.
  const target=latestClose?new Date(Date.now()-86400000).toISOString().slice(0,10):previewLatest?new Date().toISOString().slice(0,10):dateArg||lastFriday();
  const [g,v,m,p]=await Promise.all([gist(mainGist()),gist(E.VR_GIST),gist(E.MUMAE_GIST),prices(target)]);
  // The live ledger can only be used for the current reporting week.
  if(dateArg && !latestClose && target!==lastFriday())throw Error('과거 날짜는 현재 원장으로 기록할 수 없습니다. backfill을 사용하세요');
  const [invest,vr,moomae,original]=await Promise.all([read(g,'invest_data.json'),read(v,'vr_data.json'),read(m,'mumae_data.json'),readText(g,E.FILE)]);
  if (!invest || !vr || !moomae) throw Error('전략 원장 일부가 없습니다');
  moomae.kis_sheet = await read(g,'kis_sheet.json');
  const db=original===null?E.empty():E.migrateShard(E.validate(JSON.parse(original)),invest);
  // Refuse live snapshots containing trades after the valuation date.
  for(const key of ['tcc_tcore','tcc_tcycle','sc_history','shard_history','thard_history']){const late=E.array(invest[key]).filter(t=>t.date>p.date);if(late.length)throw Error(`평가일(${p.date}) 이후 거래가 ${key} 원장에 ${late.length}건 있습니다(가장 이른 ${late.map(t=>t.date).sort()[0]}). 과거 리비전으로 기록해야 합니다`);}
  for(const t of E.array(vr.vr_trades)){const d=t.year?`${t.year}-${t.date.replace('/','-')}`:t.timestamp?new Date(t.timestamp).toISOString().slice(0,10):null;if(d&&d>p.date)throw Error(`VR 평가일(${p.date}) 이후 거래 감지: ${d}`);}
  for(const t of E.array(moomae.trades))if(t.usDate&&t.usDate>p.date)throw Error(`무매 평가일(${p.date}) 이후 거래 감지: 미국 거래일 ${t.usDate}`);
  const points=E.build({date:p.date,invest,vr,moomae,prices:p,changes:db.seedChanges});
  const fresh=points.filter(p=>!db.snapshots.some(x=>x.strategy===p.strategy&&x.date===p.date));
  const next=E.upsert(db,fresh);next.vrEvents=E.vrEvents(vr);
  next.hardEvents=E.hardEvents(invest);
  if(!next.fxRates?.[p.date]) {
    const fx=await quote('KRW=X',p.date);
    if(fx.date!==p.date) throw Error('같은 평가일의 USD/KRW 환율을 확인하지 못했습니다');
    next.fxRates={...next.fxRates,[p.date]:{rate:fx.close,source:'Yahoo Finance USD/KRW 일별 관측'}};
  }
  if(!points.length)throw Error('기록할 전략이 없습니다');
  const incomplete=points.filter(p=>p.rate===null).map(p=>p.strategy);
  if(incomplete.length)throw Error('계산 불가 전략: '+incomplete.join(', '));
  if(publish)await write(next,original);
  else {const out=args.indexOf('--out');if(out>=0)fs.writeFileSync(args[out+1],JSON.stringify(next,null,2));}
  // Actions logs are public. Financial amounts stay in the private Gist.
  const strategies=publish?points.map(p=>p.strategy):points.map(p=>({strategy:p.strategy,seed:p.seed,profit:p.profit,rate:p.rate}));
  console.log(JSON.stringify({mode:publish?'saved':'dry-run',date:p.date,added:fresh.length,strategies,manualInput:'퇴직연금·국내주식은 기준일을 확인한 후 대시보드에서 기록'},null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
