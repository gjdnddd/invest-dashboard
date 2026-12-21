'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../asset-panels.js'),'utf8');
function setup(saved){
  const values=new Map(saved?[[ 'assets_panel_state_v1',saved ]]:[]);
  function load(){const c={module:{exports:{}},localStorage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)}};vm.runInNewContext(source,c);return c.module.exports;}
  return {api:load(),load,values};
}
const panel=(key,open=true)=>({open,isConnected:true,getAttribute:()=>key});
test('individual fold state survives rerender and a fresh page session',()=>{
  const {api,load,values}=setup(),el=panel('financial-formula',false);api.remember(el);
  assert.equal(api.isOpen('financial-formula'),false);
  assert.doesNotMatch(api.attrs('financial-formula'),/\sopen\s/);
  assert.equal(load().isOpen('financial-formula'),false);
  assert.deepEqual([...values.keys()],['assets_panel_state_v1']);
});
test('bulk folding includes nested panels and survives later price-driven rerenders',()=>{
  const {api,load}=setup(),panels=[panel('parent'),panel('child')],root={querySelectorAll:()=>panels};
  api.setAll(root,false);assert.ok(panels.every(p=>!p.open));assert.equal(load().isOpen('child'),false);
  api.setAll(root,true);assert.ok(panels.every(p=>p.open));assert.equal(load().isOpen('child'),true);
});
test('restoring static sections uses saved state and preserves defaults for new panels',()=>{
  const {api}=setup('{"summary":false}'),panels=[panel('summary'),panel('new',true)];
  api.restore({querySelectorAll:()=>panels});assert.equal(panels[0].open,false);assert.equal(panels[1].open,true);
});
test('detached old details cannot overwrite the state of a replacement panel',()=>{
  const {api}=setup();api.set('summary',false);const old=panel('summary',true);old.isConnected=false;
  api.remember(old);assert.equal(api.isOpen('summary'),false);
});
test('malformed storage and unusual keys cannot break rendering or markup',()=>{
  const {api}=setup('invalid-json');assert.equal(api.isOpen('x'),true);assert.match(api.attrs('a"<b'),/a&quot;&lt;b/);
});

test('summary click persists before a blur-triggered rerender; nested controls do not fold parents',()=>{
 const {api}=setup(),el=panel('inputs',true),summary={parentElement:el};
 const target={closest:selector=>selector==='summary'?summary:null};
 api.click({target},el);assert.equal(api.isOpen('inputs'),false);
 assert.equal(el.open,true); // Native default action has not happened yet.
 const parent=panel('parent',true);api.click({target},parent);assert.equal(api.isOpen('parent'),true);
 const button={closest:selector=>selector==='summary'?summary:{}};
 api.set('inputs',true);api.click({target:button},el);assert.equal(api.isOpen('inputs'),true);
});
