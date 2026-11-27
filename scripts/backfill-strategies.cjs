'use strict';
// Read-only reconstruction. Writes a reviewable candidate file, never the live Gist.
const fs=require('node:fs');
const {E,github,gist,read,prices,quote}=require('./strategy-io.cjs');
const args=process.argv.slice(2),out=args[args.indexOf('--out')+1];
if(!args.includes('--out')||!out)throw Error('--out <candidate.json> 필요');
const maxPages=Number(args[args.indexOf('--max-pages')+1])||50;
async function commits(id,from){
  const all=[];
  for(let page=1;page<=maxPages;page++){
    const batch=github(`gists/${id}/commits?per_page=100&page=${page}`);all.push(...batch);
    if(batch.length<100||batch.at(-1).committed_at<from)return {all,complete:true};
  }
  return {all,complete:false};
}
function prior(list,date){const end=Date.parse(date+'T23:59:59-05:00');return list.filter(c=>Date.parse(c.committed_at)<=end).sort((a,b)=>b.committed_at.localeCompare(a.committed_at))[0];}
(async()=>{
  const [g,v,m]=await Promise.all([gist(E.MAIN_GIST),gist(E.VR_GIST),gist(E.MUMAE_GIST)]);
  const [invest,vr,existing]=await Promise.all([read(g,'invest_data.json'),read(v,'vr_data.json'),read(g,E.FILE)]);
  let db=existing?E.migrateShard(E.validate(existing),invest):E.empty();
  db.vrEvents=E.vrEvents(vr);db.hardEvents=E.hardEvents(invest);
  const points=[];
  // Native VR cycle-start observations precede daily-price history.
  const currentSeed=Number(vr.vr_seed),events=E.vrEvents(vr);
  for(const h of E.array(vr.vr_v_history)){
    if(!(h.startPrice>0)||h.startShares===undefined||h.startPool===undefined)continue;
    const date=h.startDate,seed=currentSeed-events.filter(e=>e.date>date).reduce((s,e)=>s+e.amount,0);
    const futureInCycle=E.array(h.deposits).filter(e=>e.date>date).reduce((s,e)=>s+e.amount,0);
    const legacyFuture=!E.array(h.deposits).length&&h.depositDate>date?Number(h.deposit)||0:0;
    points.push(E.point('vr',date,seed,h.startShares*h.startPrice+Number(h.startPool)-futureInCycle-legacyFuture-seed,{source:'VR 사이클 시작 스냅샷',quality:'observed',sparse:true,recordedAt:new Date().toISOString(),note:'당시 저장된 수량·가격·풀'}));
  }
  for(const h of E.array(invest.kstock_history))points.push(E.point('kstock',h.date,Number(invest.kstock_seed),Number(h.eval)+Number(h.cash)-Number(invest.kstock_seed),{source:'국내주식 수동 이력',quality:'estimated',sparse:true,note:'현재 원금 적용 · 과거 원금 변경 미확인',recordedAt:new Date().toISOString()}));
  const histories={};
  for(const [key,id] of [['main',E.MAIN_GIST],['vr',E.VR_GIST],['moomae',E.MUMAE_GIST]]){
    console.log(`${key} 리비전 목록 확인`);histories[key]=await commits(id,'2026-04-28');
  }
  const cache=new Map(),issues=[];
  async function revision(key,date,name){const id={main:E.MAIN_GIST,vr:E.VR_GIST,moomae:E.MUMAE_GIST}[key],c=prior(histories[key].all,date);if(!c)return null;const k=id+'/'+c.version;if(!cache.has(k))cache.set(k,await gist(id,c.version));return {data:await read(cache.get(k),name),version:c.version,committedAt:c.committed_at};}
  const end=new Date();end.setUTCDate(end.getUTCDate()-1);
  const dates=['2026-04-28','2026-08-05','2026-11-15','2026-11-19'];
  for(let day=new Date('2026-05-01T00:00:00Z');day<=end;day.setUTCDate(day.getUTCDate()+7))dates.push(day.toISOString().slice(0,10));
  const seenDates=new Set();
  for(const target of dates.filter(d=>d<=end.toISOString().slice(0,10)).sort()){
    console.log(`${target} 복원`);
    try{
      const p=await prices(target),valuationDate=target==='2026-11-15'?target:p.date;
      if(seenDates.has(valuationDate))continue;seenDates.add(valuationDate);
      const [i,v,m]=await Promise.all([revision('main',valuationDate,'invest_data.json'),revision('vr',valuationDate,'vr_data.json'),revision('moomae',valuationDate,'mumae_data.json')]);
      // These current ledgers retain dated purchases and have no resets. Use the full ledger,
      // filtered by valuation date, to recover trades entered into Gist retrospectively.
      if(i?.data)for(const key of ['tcc_tcore','tcc_tcycle','shard_history','thard_history'])i.data[key]=invest[key];
      const rows=E.build({date:valuationDate,invest:i?.data,vr:v?.data,moomae:m?.data,prices:p,changes:db.seedChanges});
      if(i?.data && valuationDate===p.date && p.date>='2026-08-05' && E.array(i.data.pension_holdings).length){
        try{
          const quotes=await Promise.all(i.data.pension_holdings.map(async h=>({ticker:h.ticker,...await quote(h.ticker+'.KS',p.date)})));
          if(new Set(quotes.map(q=>q.date)).size!==1)throw Error('퇴직연금 종목별 거래일 불일치');
          if(quotes[0].date!==p.date)throw Error('퇴직연금 국내 휴장일 · 해당 주 평가 생략');
          const pension=E.build({date:p.date,invest:i.data,prices:{...p,pension:Object.fromEntries(quotes.map(q=>[q.ticker,q.close]))},changes:db.seedChanges,includeManual:true}).find(r=>r.strategy==='pension');
          if(pension)rows.push(pension);
        }catch(e){issues.push({date:target,strategy:'pension',error:e.message});}
      }
      for(const row of rows){
        // A weekly point reconstructed from revision state is an estimate, never a direct observation.
        row.quality='estimated';row.sparse=true;
        const source=row.strategy==='vr'?v:row.strategy==='moomae'?m:i;
        row.sourceVersion=source?.version;row.sourceRecordedAt=source?.committedAt;
        if(['tcore','tcycle','shard1','shard2','thard'].includes(row.strategy))row.ledgerSourceRecordedAt=g.updated_at;
        row.note=[row.note,'과거 리비전과 외부 종가로 복원 · 원장 완전성 미확인'].filter(Boolean).join(' · ');
        if(row.rate!==null)points.push(row);
      }
    }catch(e){issues.push({date:target,error:e.message});}
  }
  const unique=points.filter((p,i,a)=>a.findIndex(x=>x.strategy===p.strategy&&x.date===p.date)===i&&!db.snapshots.some(x=>x.strategy===p.strategy&&x.date===p.date));
  db=E.upsert(db,unique);
  db.backfillReport={createdAt:new Date().toISOString(),revisionCoverage:Object.fromEntries(Object.entries(histories).map(([k,v])=>[k,{complete:v.complete,count:v.all.length,earliest:v.all.at(-1)?.committed_at}])),issues};
  fs.writeFileSync(out,JSON.stringify(db,null,2));
  console.log(JSON.stringify({candidate:out,points:db.snapshots.length,issues:issues.length,coverage:db.backfillReport.revisionCoverage},null,2));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
