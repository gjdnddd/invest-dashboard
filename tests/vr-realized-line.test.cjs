const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const E=require('../strategy-engine.js'),source=fs.readFileSync(require.resolve('../strategy-trends.js'),'utf8');
const context={E};vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('  function withRealized('),source.indexOf('  function render() {',source.indexOf('  function withRealized('))),context);
const trade=(date,type,qty,price,sharesAfter)=>({date,year:2026,type,qty,price,amount:qty*price,fee:0,sharesAfter});
const inputs={date:'2026-12-31',invest:{},vr:{vr_shares:5,vr_trades:[trade('04/01','매수',10,10,10),trade('04/10','매도',5,14,5)]}};
const rows=[{date:'2026-03-30'},{date:'2026-04-10'},{date:'2026-05-01'}];
test('VR records carry the cumulative realized gain as of their date',()=>{
  assert.deepEqual(Array.from(context.withRealized('vr',rows,inputs),p=>p.realized),[0,20,20]);
  assert.equal(rows[1].realized,undefined);
});
test('no realized figure for other strategies or when a sold lot has no known cost',()=>{
  assert.equal(context.withRealized('moomae',rows,inputs),null);
  const unknown={...inputs,vr:{vr_shares:5,vr_trades:[trade('04/10','매도',5,14,5)]}};
  assert.equal(context.withRealized('vr',rows,unknown),null);
});
