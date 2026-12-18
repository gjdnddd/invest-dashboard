// 날짜별 총자산 기록. 로컬 미동기화 변경을 보존하며 Gist 자료와 병합한다.
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.NetworthHistory=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const validDate=date=>typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date);
  const validAmount=value=>typeof value==='number'&&Number.isFinite(value);
  const revision=record=>record?.recordedAt??null;
  const sort=records=>[...records].sort((a,b)=>b.date.localeCompare(a.date));
  const empty=()=>({version:1,records:[]});
  const emptyState=()=>({version:1,records:[],pending:[]});

  function validateRecord(record){
    if(!record||!validDate(record.date)||!Number.isFinite(Date.parse(record.recordedAt))||!validAmount(record.totalAssets)||!validAmount(record.netWorth)||
      !record.residence||!['actual','virtual','total'].every(k=>validAmount(record.residence[k])))throw new Error('스냅샷 기록 형식 오류');
    return record;
  }
  function validate(document){
    if(!document||document.version!==1||!Array.isArray(document.records))throw new Error('기록 파일 형식 오류');
    const dates=new Set();
    for(const record of document.records){validateRecord(record);if(dates.has(record.date))throw new Error('중복 기록 날짜');dates.add(record.date);}
    return {version:1,records:sort(document.records)};
  }
  function validateState(state){
    const document=validate(state);
    if(!Array.isArray(state.pending))throw new Error('기록 동기화 상태 오류');
    const dates=new Set();
    for(const item of state.pending){
      if(!item||!validDate(item.date)||dates.has(item.date)||!(item.base===null||Number.isFinite(Date.parse(item.base))))throw new Error('동기화 항목 형식 오류');
      if(item.record!==null&&(validateRecord(item.record).date!==item.date))throw new Error('동기화 날짜 오류');
      dates.add(item.date);
    }
    return {...document,pending:state.pending};
  }
  function apply(records,pending){
    const byDate=new Map(records.map(record=>[record.date,record]));
    for(const item of pending){if(item.record===null)byDate.delete(item.date);else byDate.set(item.date,item.record);}
    return sort([...byDate.values()]);
  }
  function queue(state,date,record){
    if(!validDate(date)||(record!==null&&validateRecord(record).date!==date))throw new Error('기록 날짜 오류');
    const oldPending=state.pending.find(item=>item.date===date);
    const base=oldPending?oldPending.base:revision(state.records.find(item=>item.date===date));
    const pending=[...state.pending.filter(item=>item.date!==date),{date,base,record}];
    return {version:1,records:apply(state.records,[{date,record}]),pending};
  }
  function mergeRemote(state,document){
    const remote=validate(document);
    return {version:1,records:apply(remote.records,state.pending),pending:state.pending};
  }
  function recoverMissingFile(state){
    const dates=new Set(state.pending.map(item=>item.date));
    const pending=state.pending.map(item=>({...item,base:null}));
    for(const record of state.records){if(!dates.has(record.date))pending.push({date:record.date,base:null,record});}
    return {...state,pending};
  }
  function conflicts(document,pending){
    const remote=new Map(validate(document).records.map(record=>[record.date,record]));
    return pending.filter(item=>{
      const existing=revision(remote.get(item.date));
      return existing!==item.base&&existing!==revision(item.record);
    }).map(item=>item.date);
  }
  function acknowledge(state,sent,document){
    const remaining=state.pending.filter(item=>!sent.some(saved=>JSON.stringify(saved)===JSON.stringify(item)));
    return mergeRemote({...state,pending:remaining},document);
  }
  function difference(current,previous){
    if(!previous)return null;
    return {totalAssets:current.totalAssets-previous.totalAssets,netWorth:current.netWorth-previous.netWorth,
      residence:current.residence.total-previous.residence.total};
  }
  return {empty,emptyState,validate,validateState,queue,mergeRemote,recoverMissingFile,conflicts,acknowledge,difference};
});
