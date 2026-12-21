(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.AssetPanels=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const storageKey='assets_panel_state_v1';
  let state={};
  try{const saved=JSON.parse(globalThis.localStorage?.getItem(storageKey)||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))state=saved;}catch{}
  const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function isOpen(key,fallback=true){return typeof state[key]==='boolean'?state[key]:fallback;}
  function save(){try{globalThis.localStorage?.setItem(storageKey,JSON.stringify(state));}catch{}}
  function set(key,open){state[key]=!!open;save();}
  function attrs(key,fallback=true){return `data-asset-panel="${esc(key)}" ${isOpen(key,fallback)?'open':''} onclick="AssetPanels.click(event,this)" ontoggle="AssetPanels.remember(this)"`;}
  function click(event,el){
    const summary=event.target?.closest?.('summary');
    if(event.defaultPrevented||summary?.parentElement!==el||event.target?.closest?.('button,input,select,textarea,a,label'))return;
    // Save before the native toggle: an input's blur can schedule an immediate rerender.
    set(el.getAttribute('data-asset-panel'),!el.open);
  }
  function remember(el){if(el.isConnected===false)return;const key=el.getAttribute('data-asset-panel');if(key)set(key,el.open);}
  function restore(root){for(const el of root?.querySelectorAll('details[data-asset-panel]')||[])el.open=isOpen(el.getAttribute('data-asset-panel'),el.open);}
  function setAll(root,open){
    for(const el of root?.querySelectorAll('details[data-asset-panel]')||[]){const key=el.getAttribute('data-asset-panel');state[key]=!!open;el.open=!!open;}
    save();
  }
  restore(globalThis.document?.getElementById('tab-assets'));
  return {isOpen,set,attrs,click,remember,restore,setAll};
});
