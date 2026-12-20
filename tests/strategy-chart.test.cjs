const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const E=require('../strategy-engine.js'),source=fs.readFileSync(require.resolve('../strategy-trends.js'),'utf8');
const chartCode=source.slice(source.indexOf('  function chart('),source.indexOf('  function renderMoomaeRealized('));
const context={E,esc:s=>String(s??''),money:(n)=>'$'+n};vm.createContext(context);vm.runInContext(chartCode,context);
test('estimated and sparse records are joined by visible lines',()=>{
  const rows=[E.point('vr','2026-03-16',100,10,{quality:'estimated',sparse:true}),E.point('vr','2026-11-25',100,20,{quality:'estimated',sparse:true})];
  const html=context.chart(rows,[{key:'profit',name:'수익',color:'#fff'}],'USD');
  assert.match(html,/class="trend-series-line"/);assert.match(html,/stroke-width="2.8"/);
});
test('deposit and withdrawal amounts have explicit visible Korean captions',()=>{
  const rows=[E.point('vr','2026-11-01',100,10),E.point('vr','2026-11-25',100,20)];
  const html=context.chart(rows,[{key:'profit',name:'수익',color:'#fff'}],'USD',false,[{date:'2026-11-08',amount:4600},{date:'2026-11-09',amount:-100}]);
  assert.match(html,/>입금 \+\$4600<\/text>/);assert.match(html,/>출금 \$-100<\/text>/);
});
test('explicitly missing values never become zero or a fabricated connecting line',()=>{
  const rows=[E.point('vr','2026-11-01',100,10),E.point('vr','2026-11-02',100,null),E.point('vr','2026-11-03',100,20)];
  assert.doesNotMatch(context.chart(rows,[{key:'profit',name:'수익',color:'#fff'}],'USD'),/class="trend-series-line"/);
});
test('combined chart has a separate USD axis and joins estimated points with dashed lines',()=>{
  const rows=[{date:'2026-11-01',usd:100,krw:10000,total:140000,quality:'estimated'},
    {date:'2026-11-08',usd:120,krw:11000,total:166000,quality:'estimated'}];
  const html=context.chart(rows,[{key:'total',name:'총액',color:'#fff'},{key:'usd',name:'달러',color:'#fff',currency:'USD'}],'KRW');
  assert.match(html,/>USD<\/text>/);
  assert.match(html,/class="trend-series-line"[^>]*stroke-dasharray="6 5"/);
});
test('every chart draws a zero baseline, including the USD axis of combined charts',()=>{
  const single=context.chart([E.point('vr','2026-11-01',100,-10),E.point('vr','2026-11-08',100,20)],[{key:'profit',name:'수익',color:'#fff'}],'USD');
  assert.equal((single.match(/class="trend-zero-line"/g)||[]).length,1);
  const series=[{key:'total',name:'총액',color:'#fff'},{key:'usd',name:'달러',color:'#fff',currency:'USD'}];
  // 두 축 모두 양수면 0 위치가 같아 선 하나만 그린다.
  const aligned=context.chart([{date:'2026-11-01',usd:100,total:140000},{date:'2026-11-08',usd:120,total:166000}],series,'KRW');
  assert.equal((aligned.match(/class="trend-zero-line"/g)||[]).length,1);
  const split=context.chart([{date:'2026-11-01',usd:-50,total:140000},{date:'2026-11-08',usd:120,total:166000}],series,'KRW');
  assert.equal((split.match(/class="trend-zero-line"/g)||[]).length,2);
});

test('realized gains stay flat between trades and step on the sale date', () => {
  const html = context.chart([{date:'2026-11-01',realized:10},{date:'2026-11-05',realized:20}],
    [{key:'realized',name:'실현손익',color:'#fbbf24',step:true}],'USD');
  assert.match(html,/class="trend-series-line" d="M[^"]+H[^"]+V[^"]+"/);
});
