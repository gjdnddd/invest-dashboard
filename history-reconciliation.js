(function(root,factory){
  const E=typeof module==='object'&&module.exports?require('./strategy-engine.js'):root.StrategyEngine;
  const api=factory(E);if(typeof module==='object'&&module.exports)module.exports=api;else root.HistoryReconciliation=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(E){
  'use strict';
  const aliases={'PROSHARES QQQ 3X':'TQQQ','DIREXION SEMICONDUCTOR DAILY 3X':'SOXL'};
  const number=v=>E.num(typeof v==='string'?v.replace(/,/g,''):v);
  function symbol(h){
    for(const v of [h.symbol,h.ticker,h.code,h.name]){
      const s=String(v||'').trim().toUpperCase();
      if(['TQQQ','SOXL'].includes(s))return s;
      if(aliases[s])return aliases[s];
    }
    return null;
  }
  function build(snapshot,invest,vr,moomae,date){
    const contributions=[];
    for(const [key,id,name,ticker,stage] of [
      ['tcc_tcore','tcore','T코어','TQQQ'],['tcc_tcycle','tcycle','T사이클','TQQQ'],
      ['sc_history','scycle','S사이클','SOXL'],['shard_history','shard1','S하드 1차','SOXL',1],
      ['shard_history','shard2','S하드 2차','SOXL',2],['thard_history','thard','T하드','TQQQ']]){
      const raw=invest?.[key], rows=E.array(raw).filter(r=>r.date<=date&&(!stage||Number(r.stage)===stage));
      let quantity=null;
      try{quantity=raw==null?null:E.ledger(rows,null).shares;}catch{ /* show unknown */ }
      contributions.push({id,name,symbol:ticker,quantity});
    }
    contributions.push({id:'vr',name:'VR',symbol:'TQQQ',quantity:E.num(vr?.vr_shares)});
    for(const ticker of ['TQQQ','SOXL']){
      const portfolios=moomae?.portfolios;
      const list=Array.isArray(portfolios)?portfolios.filter(p=>!p.ended&&String(p.symbol).toUpperCase()===ticker):[];
      contributions.push({id:'moomae-'+ticker,name:'메리츠 무매',symbol:ticker,
        quantity:!Array.isArray(portfolios)||list.some(p=>E.num(p.hold_qty)===null)?null:list.reduce((s,p)=>s+Number(p.hold_qty),0)});
    }
    const kis=E.kisMoomaePosition(moomae,date,{});
    contributions.push({id:'kis',name:'한투 무매',symbol:'SOXL',quantity:kis.quantity,asOf:kis.asOf,source:kis.source});
    const rows=['TQQQ','SOXL'].map(ticker=>{
      const holdings=(snapshot?.holdings||[]).filter(h=>symbol(h)===ticker),parts=contributions.filter(p=>p.symbol===ticker);
      const historical=!snapshot||holdings.some(h=>number(h.qty??h.shares)===null)?null:holdings.reduce((s,h)=>s+number(h.qty??h.shares),0);
      const strategy=parts.some(p=>p.quantity===null)?null:parts.reduce((s,p)=>s+p.quantity,0);
      const difference=historical===null||strategy===null?null:strategy-historical;
      const value=!snapshot||holdings.some(h=>number(h.ev)===null)?null:holdings.reduce((s,h)=>s+number(h.ev),0);
      // Revalue at the history's weighted KRW price; never mix in a live quote.
      const strategyValue=value!==null&&historical>0&&strategy!==null?value/historical*strategy:null;
      return {symbol:ticker,historical,strategy,difference,value,strategyValue,parts,
        status:difference===null?'비교 불가':Math.abs(difference)<1e-8?'일치':'차이 있음'};
    });
    const recognized=(snapshot?.holdings||[]).filter(h=>symbol(h));
    const other=(snapshot?.holdings||[]).filter(h=>!symbol(h));
    return {version:1,historyDate:snapshot?.uploadDate||snapshot?.date||null,strategyDate:date,rows,
      kisAsOf:kis.asOf,kisCheckedAt:kis.checkedAt||null,
      scope:'TQQQ·SOXL 전체 합계 · 개별 전략 배치 및 매매원가 검증 제외',
      otherHoldingCount:other.length,recognizedHoldingCount:recognized.length,
      notes:['퇴직연금은 히스토리 밖에서 별도 반영','국장 탭은 수동 합계여서 종목별 대조 불가','전략 밖에서 보유한 동일 종목이 있으면 수량 차이에 포함']};
  }
  return {symbol,build};
});
