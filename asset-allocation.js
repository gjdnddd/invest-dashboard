// Account values are counted once; selections only assign a purpose to those values.
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.AssetAllocation=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const num=v=>v===null||v===undefined||v===''?null:Number.isFinite(Number(v))?Number(v):null;
  const sum=rows=>rows.reduce((s,r)=>s+(num(r.value)||0),0);
  const isApi=a=>a.source==='meritz-readonly'||a.source==='meritz-api'||String(a.key).startsWith('meritz-')||(a.source==='history-upload'&&!String(a.key).startsWith('__manual__')&&(a.alias||a.name)!=='RIA');
  const name=a=>a.alias||a.name||a.key;
  function accountAssets(snapshot){
    const assets=[];
    for(const a of snapshot?.accounts||[]){
      const id='account:'+(a.purposeKey||a.key),total=num(a.total),date=isApi(a)?snapshot.apiUpdated||snapshot.date:snapshot.uploadDate||snapshot.date;
      const parent={id,label:name(a),value:total,financial:true,accountKey:a.key,date,source:snapshot?.source==='history-upload'?'히스토리':isApi(a)?'API':'수동 계좌',kind:'account'};
      assets.push(parent);
      if(total===null||total<0)continue;
      const holdings=(snapshot.holdings||[]).filter(h=>h.acct===a.key);
      const market=(num(a.krStock)||0)+(num(a.usStock)||0)+(num(a.sgovVal)||0),holdingTotal=holdings.reduce((s,h)=>s+(num(h.ev)||0),0);
      const children=[{suffix:'krw',label:'원화예수금',value:num(a.krwDep)||0,kind:'krwCash'},{suffix:'usd',label:'달러예수금',value:num(a.fxDepKrw)||0,kind:'usdCash'}];
      // Prefer individual holdings only when they reconcile to the account's stock categories.
      if(holdings.length&&Math.abs(holdingTotal-market)<=1){
        const grouped=new Map();
        for(const h of holdings){const key=String(h.purposeCode||[h.ticker,h.symbol,h.code].find(v=>v&&!['—','-'].includes(v))||h.name),p=grouped.get(key);grouped.set(key,{suffix:'holding:'+encodeURIComponent(key),label:p&&p.label!==h.name?'보유종목 합계':h.name,value:(p?.value||0)+(num(h.ev)||0),kind:'holding'});}
        children.push(...grouped.values());
      }else{
        children.push({suffix:'krstock',label:'국내 보유종목 합계',value:num(a.krStock)||0,kind:'holding'},{suffix:'usstock',label:'미국 보유종목 합계',value:num(a.usStock)||0,kind:'holding'},{suffix:'sgov',label:'SGOV',value:num(a.sgovVal)||0,kind:'holding'});
      }
      const difference=total-sum(children);
      if(difference < -1 || children.some(r=>r.value<0)){parent.detailUnavailable=true;parent.detailNote='계좌 합계와 세부 금액이 달라 전체 금액만 선택할 수 있습니다';continue;}
      if(difference>1)children.push({suffix:'other',label:'기타 평가액',value:difference,kind:'other'});
      parent.detailDifference=difference;
      for(const c of children.filter(c=>c.value>0))assets.push({id:id+':'+c.suffix,parentId:id,label:c.label,value:c.value,financial:true,kind:c.kind,accountKey:a.key,date,source:parent.source});
    }
    return assets;
  }
  function sourceOptions(snapshot){
    const assets=accountAssets(snapshot),api=(snapshot?.accounts||[]).filter(isApi);
    const groups=api.length?[{id:'api:krwCash',label:'메리츠 원화예수금 전체',value:api.reduce((s,a)=>s+(num(a.krwDep)||0),0)},{id:'api:krStock',label:'메리츠 국내 보유종목 전체',value:api.reduce((s,a)=>s+(num(a.krStock)||0),0)},{id:'api:usdCash',label:'메리츠 달러예수금 전체',value:api.reduce((s,a)=>s+(num(a.fxDepKrw)||0),0)}]:[];
    return [...groups,...assets.map(a=>({...a,label:a.parentId?name((snapshot.accounts||[]).find(x=>x.key===a.accountKey))+' · '+a.label:a.label}))];
  }
  function reconcileManual(items,snapshot){
    const options=sourceOptions(snapshot),references=new Set(options.map(o=>o.id));
    const hasApi=(snapshot?.accounts||[]).some(isApi);
    const rows=(items||[]).map(item=>{
      const automatic=!item.sourceType&&hasApi&&/^메리츠\s*원화\s*예수금$/.test(String(item.name||'').trim());
      const sourceType=item.sourceType||(automatic?'included':'pending'),sourceRef=item.sourceRef||(automatic?'api:krwCash':'');
      const reference=options.find(o=>o.id===sourceRef),referenceMissing=sourceType==='included'&&!references.has(sourceRef);
      return {...item,sourceType,sourceRef,automatic,referenceMissing,referenceLabel:reference?.label||'',included:sourceType!=='included',pending:sourceType==='pending'||referenceMissing};
    });
    return {rows,options,included:rows.filter(r=>r.included),excluded:rows.filter(r=>!r.included),unresolved:rows.filter(r=>r.pending&&(num(r.value)||0)!==0),excludedTotal:rows.filter(r=>!r.included).reduce((s,r)=>s+(num(r.value)||0),0)};
  }
  function allocate(assets,homeMap={},waitingMap={},virtualLoans=[],financialExtra=null){
    const parents=new Set(assets.filter(a=>!a.parentId).map(a=>a.id));
    const parentSelected=new Set([...parents].filter(id=>(homeMap[id]?.selected??assets.find(a=>a.id===id).defaultSelected)||waitingMap[id]?.selected));
    const rows=assets.map(a=>{
      const home=homeMap[a.id]||{},wait=waitingMap[a.id]||{},blocked=!!a.parentId&&parentSelected.has(a.parentId);
      const available=num(a.value),capacity=Math.max(0,available||0),selected=!blocked&&(home.selected??!!a.defaultSelected);
      const requested=num(home.amount),gross=selected?(available===null?null:requested===null?available:Math.min(Math.max(0,requested),capacity)):0;
      const cost=a.allowCosts?Math.min(Math.max(0,num(home.cost)||0),Math.max(0,gross||0)):0;
      const homeUsable=selected&&gross!==null?gross-cost:0;
      const waitingSelected=!blocked&&!!a.financial&&!!wait.selected,waitingRequested=num(wait.amount);
      const waitingCapacity=Math.max(0,capacity-Math.max(0,gross||0));
      const waitingAmount=waitingSelected?(waitingRequested===null?waitingCapacity:Math.min(Math.max(0,waitingRequested),waitingCapacity)):0;
      return {...a,available,selected,amount:requested,gross,cost,usable:homeUsable,blocked,waitingSelected,waitingRequested,waitingAmount,waitingCapacity};
    });
    const financialRoots=rows.filter(r=>r.financial&&!r.parentId),financialKnown=financialRoots.filter(r=>r.available!==null);
    const financialSelected=rows.filter(r=>r.financial&&r.selected).reduce((s,r)=>s+Math.max(0,r.gross||0),0);
    const financialRemaining=financialKnown.length?Math.max(0,financialKnown.reduce((s,r)=>s+r.available,0)-financialSelected):null;
    const financialRequested=num(financialExtra),financialUsed=Math.min(Math.max(0,financialRequested||0),financialRemaining||0);
    let budget=Math.max(0,(financialRemaining||0)-financialUsed);
    for(const r of rows){const requested=r.waitingAmount;r.waitingAmount=Math.min(requested,budget);budget-=r.waitingAmount;r.waitingLimited=r.waitingAmount<requested;}
    const actual=rows.reduce((s,r)=>s+r.usable,0)+financialUsed,virtual=(virtualLoans||[]).reduce((s,l)=>s+Math.max(0,num(l.value)||0),0);
    return {rows,actual,virtual,total:actual+virtual,financialRemaining,financialRequested,financialUsed,waitingTotal:rows.reduce((s,r)=>s+r.waitingAmount,0),missing:rows.filter(r=>r.selected&&r.available===null).map(r=>r.label)};
  }
  function select(assets,homeMap,waitingMap,id,purpose,selected){
    const home=structuredClone(homeMap||{}),waiting=structuredClone(waitingMap||{}),map=purpose==='waiting'?waiting:home;
    const asset=assets.find(a=>a.id===id);if(!asset)throw new Error('선택한 자산을 찾을 수 없습니다');
    if(purpose==='waiting'&&!asset.financial)throw new Error('대기자금은 금융자산에서 선택하세요');
    if(selected){
      const ids=asset.parentId?[asset.parentId]:assets.filter(a=>a.parentId===id).map(a=>a.id);
      for(const other of ids){home[other]={...home[other],selected:false};waiting[other]={...waiting[other],selected:false};}
    }
    map[id]={...map[id],selected};
    return {home,waiting};
  }
  return {accountAssets,sourceOptions,reconcileManual,allocate,select};
});
