import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze, benchmark, isoDay, percent, weekly, DAY, observeRefills} from '../analysis.mjs';
import {tokenFormat} from '../ui.mjs';

const now = Date.parse('2026-12-01T12:00Z');
const stamp = t => new Date(t).toISOString();
const settings = {method:'median',plan:'pro20',customUsd:0};
const day = (date,usd=100,policy='policy-A') => ({date,policy,unit:'pro20',plans:{pro20:usd,pro5:usd/4},models:{'gpt-6.2-astra':2*usd}});
const cache = {days:[day('2026-12-01')],sourceDay:'2026-12-01'};
const ok = rows => ({availability:'available',rows});
const cost = usd => ({knownUsd:usd,currency:'USD',completeness:usd==null?'unknown':'complete'});
const account = {accountId:'a1',identityAvailable:true,source:'oauth',status:'ok',updatedAt:stamp(now-1000),
  windows:[{kind:'weekly',windowMinutes:10080,usedPercent:40,resetsAt:'2026-12-04T00:00:00Z'},
    {kind:'weekly',additional:true,usedPercent:99,resetsAt:stamp(now+DAY)}]};
const part = (model,usd) => ({model,knownUsd:usd,totalTokens:100,tokenComponents:{inputTokens:40,cacheReadTokens:40,outputTokens:20,cacheWriteTokens:0,totalTokens:100}});
const session = {id:'one',client:'codex',startedAt:stamp(now-60000),lastUsedAt:stamp(now-2000),
  totalTokens:200,cost:cost(30),models:[part('gpt-6.2-astra',20),part('gpt-6.2-sol',10)]};
function fixture(s=session) {
  return {limits:ok([account]),usage:ok([{window:{key:'2026-12-01',timeZone:'UTC'}}]),lifetime:ok([s]),sessions:ok([s]),
    subscriptions:ok([{accountId:'a1',kind:'subscription',planName:'Pro',derived:{active:true}}]),
    history:ok([{date:'2026-12-01',client:'codex',totalTokens:200,cost:cost(30)}])};
}
test('USD is charged once; model denominators only apply to their reference plan',()=>{
  assert.equal(percent(3.4,680),0.5);
  assert.equal(percent(null,100),null); assert.equal(percent(0,100),0);
  assert.equal(benchmark(cache.days,settings,'2026-12-01','gpt-6.2-astra').value,200);
  assert.equal(benchmark(cache.days,{...settings,plan:'pro5'},'2026-12-01','gpt-6.2-astra').value,25);
  assert.equal(benchmark(cache.days,{...settings,customUsd:300},'2026-12-01','gpt-6.2-astra').value,300);
});
test('seven calendar days, independent observations, contiguous policy, three statistics',()=>{
  const series = [day('2026-11-23',900),day('2026-11-26',55),day('2026-11-27',90,'B'),
    day('2026-11-28',20),day('2026-11-29',40),day('2026-12-01',120)];
  for (const [method,expected] of [['median',40],['latest',120],['mean',60]]) {
    const q=benchmark(series,{...settings,method},'2026-12-01');
    assert.equal(q.count,3); assert.equal(q.value,expected);
  }
  assert.equal(benchmark([day('2026-10-28'),day('2026-10-29'),day('2026-10-30',200)],settings,'2026-10-31').value,200);
  assert.equal(benchmark(series,settings,'2026-12-12').value,null);
});
test('mixed model percentages require confirmed pool; known subtotals are never complete cost',()=>{
  const run = shared => analyze(fixture(),cache,settings,{now,shared});
  const a=run(false), b=run(true);
  assert.equal(a.estimate,30); assert.equal(a.sessions[0].pct,null); assert.equal(a.delta,null);
  assert.equal(b.estimate,20); assert.equal(b.sessions[0].pct,20); assert.equal(b.delta,20);
  assert.equal(b.models[0].input,80); assert.equal(b.models[0].hit,50);
  assert.equal(b.models[0].output,20); assert.equal(b.models[0].forecast,600);
  assert.equal(analyze(fixture(),cache,settings,{now,period:'today',shared:true}).estimate,20);
  const d=fixture({...session,models:[part('gpt-7-future',null)],cost:{knownUsd:0,completeness:'partial'}});
  d.history.rows[0].cost={knownUsd:0,completeness:'partial'};
  const r=analyze(d,cache,settings,{now,shared:true});
  assert.equal(r.estimate,null); assert.equal(r.models[0].pct,null); assert.equal(r.sessions[0].pct,null);
});
test('global model usage never leaks into Codex totals; incomplete component evidence suppresses forecast',()=>{
  const d=fixture(); d.models=ok([{model:'other-client',totalTokens:99},{model:'gpt-6.2-astra',label:'Alpha',totalTokens:1e9}]);
  d.tools=ok([{client:'codex',totalTokens:350,cost:cost(40),models:[{model:'gpt-6.2-astra',totalTokens:250,knownUsd:30},part('gpt-6.2-sol',10)]}]);
  const r=analyze(d,cache,settings,{now,period:'today',shared:true});
  assert.equal(r.models.length,2); assert.equal(r.models[0].total,250);
  assert.equal(r.models[0].input,null); assert.equal(r.models[0].forecast,null);
  assert.equal(r.cost,40); assert.equal(r.models[0].componentTokens,100);
});
test('expired or prior-cycle readings, multiple accounts and adjacent days',()=>{
  assert.equal(weekly(account,Date.parse(account.windows[0].resetsAt)),null);
  assert.equal(weekly({...account,updatedAt:'2026-11-26T12:00:00Z'},now),null);
  assert.equal(weekly({...account,source:'unverified'},now),null);
  const d=fixture();d.limits=ok([account,{...account,accountId:'a2'}]);
  assert.equal(analyze(d,cache,settings,{now}).window,null);
  assert.equal(analyze(d,cache,settings,{now,accountId:'a2'}).window.used,40);
  d.limits=ok([{...account,windows:[{...account.windows[0],resetsAt:'2026-12-04T04:00:00Z'}]}]);
  d.history.rows.push({date:'2026-11-27',client:'codex',totalTokens:120,cost:cost(999)});
  d.lifetime=ok([{...session,startedAt:'2026-11-27T03:00:00Z'}]);
  const r=analyze(d,cache,settings,{now});
  assert.equal(stamp(r.start),'2026-11-27T04:00:00.000Z');assert.equal(r.cost,30);assert.deepEqual(r.sessions.map(s=>s.id),['one']);assert.equal(r.models.length,2);
});
test('unavailable rows, no future benchmark, offline window and token units',()=>{
  assert.equal(analyze({},cache,settings,{now}).cost,null);
  assert.equal(analyze({},cache,settings,{now}).plan.value,100);
  assert.equal(analyze({},cache,settings,{now:now+9*DAY}).plan.value,null);
  const offline=analyze({},cache,settings,{now:now+9*DAY,offline:true});
  assert.equal(offline.plan.value,100); assert.equal(offline.valuationDay,isoDay(now));
  assert.equal(tokenFormat(null,'en'),'—'); assert.deepEqual([0,1000,1e6,1e9].map(v=>tokenFormat(v,'zh-CN')),['0','1K','1M','1B']);
});


test('intraday reset supplements only unrepresented dates and never charges a session across reset',()=>{
  const d=fixture(), cutoff = Date.parse('2026-11-27T04:00:00Z');
  d.limits.rows=[{...account,windows:[{...account.windows[0],resetsAt:stamp(cutoff+7*DAY)}]}];
  const extra={...session,id:'extra',startedAt:stamp(cutoff),lastUsedAt:stamp(cutoff+1000)};
  d.lifetime.rows=[session,extra,{...extra,startedAt:stamp(cutoff-1000)}];
  d.history.rows.push({date:'2026-11-27',client:'codex',totalTokens:1000,cost:cost(999)});
  const r=analyze(d,cache,settings,{now,shared:true});
  assert.equal(r.cost,60); assert.equal(r.estimate,40); assert.equal(r.sessions.length,2);assert.equal(r.trend[0].usd,30);
});
test('known account-plan mismatch blocks pool mixing and comparison',()=>{
  const d=fixture(); d.subscriptions=ok([]);d.limits=ok([{...account,planLabel:'',accountLabel:'Pro 100'}]);
  const r=analyze(d,cache,settings,{now,shared:true});
  assert.ok(r.mismatch);assert.equal(r.delta,null);assert.equal(r.sessions[0].pct,null);
});

test('official timestamped reading survives a missing reset without supplying current-cycle attribution',()=>{
  const d=fixture();d.limits=ok([{...account,windows:[{kind:'weekly',remainingPercent:60}]}]);
  const r=analyze(d,cache,settings,{now,shared:true});
  assert.equal(r.reading.used,40);assert.equal(r.window,null);assert.equal(r.delta,null);
  assert.equal(r.start,null);assert.equal(r.cost,null);assert.deepEqual(r.models,[]);
  assert.equal(analyze(d,cache,settings,{now,period:'today'}).cost,30);
});

test('Codex routing is independent of ChatGPT model eligibility in every view',()=>{
  const names=['deepseek-v4-pro','auto/gpt-6.2-sol','openrouter/openai/gpt-7','glm-5.3','kimi-k3.1-pro',
    'claude-opus-4','gpt-oss-120b','openai/gpt-oss-20b','gpt-4o-mini-transcribe','gpt-4o-realtime-preview','gpt4all','group/gemini-4-carbon','not-a-model'];
  const foreign=names.map(name=>part(name,90));
  const models=[part('OpenAI/GPT-7.1-Future',4),part('o3-mini',2),...foreign];
  const mixed={...session,models,totalTokens:models.length*100,cost:cost(6+90*names.length)};
  const excluded={...session,id:'excluded',models:foreign,totalTokens:100*names.length,cost:cost(90*names.length)};
  const d=fixture(mixed);
  d.sessions=ok([mixed,excluded]);d.lifetime=ok([mixed,excluded]);
  d.tools=ok([{...mixed,models:[...models.slice(0,2),...foreign.map(m=>({...m,totalTokens:200,knownUsd:180}))],
    cost:cost(6+180*names.length),totalTokens:200+200*names.length}]);
  d.history.rows[0].cost=d.tools.rows[0].cost;
  for(const period of ['cycle','today']) {
    const r=analyze(d,cache,settings,{now,shared:true,period});
    assert.deepEqual(r.models.map(m=>m.model),['OpenAI/GPT-7.1-Future','o3-mini']);
    assert.equal(r.sessions.length,1);
    assert.deepEqual(r.sessions[0].models.map(m=>m.model),r.models.map(m=>m.model));
    assert.equal(r.sessions[0].totalTokens,200);
    assert.equal(r.sessions[0].cost.knownUsd,6);assert.equal(r.sessions[0].pct,6);
    assert.equal(r.cost,6);assert.equal(r.estimate,6);assert.equal(r.delta,period==='today' ? null : 34);
    assert.equal(r.trend.at(-1).tokens,200);assert.equal(r.trend.at(-1).usd,6);assert.equal(r.trend.at(-1).pct,6);
    assert.equal(r.models[0].forecast,1500);
  }
});
test('explicit third-party provider defeats an OpenAI-style alias, including tool aggregates',()=>{
  const real={...session,models:[part('gpt-6.2-sol',5)],providers:[{provider:'openai',totalTokens:100}],totalTokens:100,cost:cost(5)};
  const routed={...real,id:'via-proxy',cost:cost(80),models:[part('gpt-6.2-sol',80)],providers:[{provider:'openrouter',totalTokens:100}]};
  const ambiguous={...real,id:'multiple',providers:[{provider:'openai',totalTokens:50},{provider:'proxy',totalTokens:50}]};
  const d=fixture(real);d.sessions=ok([real,routed,ambiguous]);d.lifetime=d.sessions;
  d.tools=ok([{client:'codex',cost:cost(90),totalTokens:300,models:[{model:'gpt-6.2-sol',totalTokens:300,knownUsd:90}]}]);
  for (const period of ['cycle','today']) {
    const r=analyze(d,cache,settings,{now,period});
    assert.equal(r.cost,5);assert.equal(r.estimate,5);assert.equal(r.trend.at(-1).usd,5);
    assert.equal(r.sessions.length,1);assert.equal(r.models[0].total,100);assert.equal(r.models[0].usd,5);
  }
});
test('unscoped client totals and missing child prices never become ChatGPT costs',()=>{
  const d=fixture();
  d.sessions=ok([]);d.lifetime=ok([]);
  d.tools=ok([{client:'codex',cost:cost(100),totalTokens:1000,models:[]}]);
  let r=analyze(d,cache,settings,{now});
  assert.equal(r.cost,null);assert.equal(r.estimate,null);assert.equal(r.trend.at(-1).pct,null);
  const mixed={...session,models:[part('gpt-6.2-sol',null),part('deepseek-v4-pro',4)]};
  d.sessions=ok([mixed]);d.lifetime=d.sessions;d.tools=ok([mixed]);
  r=analyze(d,cache,settings,{now,period:'today'});
  assert.equal(r.cost,null);assert.equal(r.sessions[0].totalTokens,100);
  assert.equal(r.sessions[0].cost.knownUsd,null);assert.equal(r.models[0].pct,null);
});
test('multiday sessions count once in the cycle and never fill earlier daily trend cells',()=>{
  const long={...session,startedAt:stamp(now-2*DAY),models:[part('gpt-6.2-sol',10),part('glm-5',70)],cost:cost(80)};
  const todaySlice={...long,models:[part('gpt-6.2-sol',4),part('glm-5',30)],cost:cost(34)};
  const d=fixture(long);d.sessions=ok([todaySlice]);d.tools=ok([todaySlice]);
  d.history.rows.push({date:'2026-11-30',client:'codex',totalTokens:800,cost:cost(64)});
  const r=analyze(d,cache,settings,{now});
  assert.equal(r.cost,10);assert.equal(r.trend.at(-1).usd,4);assert.equal(r.trend.at(-2).usd,null);
});

test('today and since reset use distinct ledgers, dates, model totals and weekly remaining',()=>{
  const d=fixture(), yesterday={...session,id:'before',startedAt:stamp(now-DAY),lastUsedAt:stamp(now-DAY+500)};
  d.lifetime=ok([session,yesterday]);
  const week=analyze(d,cache,settings,{now}), today=analyze(d,cache,settings,{now,period:'today'});
  assert.equal(week.cost,60);assert.equal(today.cost,30);
  assert.equal(week.models[0].input,160);assert.equal(today.models[0].input,80);
  assert.equal(week.models[0].forecast,today.models[0].forecast);
  assert.equal(week.sessions.length,2);assert.equal(today.sessions.length,1);
  assert.equal(week.trend[0].date,'2026-11-27');assert.equal(today.trend.length,1);
  assert.strictEqual(week.models,week.models);assert.strictEqual(week.trend,week.trend);
  assert.strictEqual(week.sessions,week.sessions);
});

test('observed return to full supersedes a scheduled start, subsequent zeroes keep the first time',()=>{
  const sample=(used,measured)=>({...account,updatedAt:stamp(measured),windows:[{...account.windows[0],usedPercent:used}]});
  const cutoff=now-3600000;
  let observations=observeRefills(new Map(),[sample(34,cutoff-60000)],now);
  observations=observeRefills(observations,[sample(0,cutoff)],now);
  observations=observeRefills(observations,[sample(0,cutoff+1200)],now);
  observations=observeRefills(observations,[sample(53,cutoff-1000)],now);
  assert.equal(observations.get('a1').fullAt,cutoff);
  assert.equal(observeRefills(new Map(),[sample(0,cutoff)],now).get('a1').fullAt,undefined);
  const d=fixture();
  const earlier={...session,id:'early',startedAt:stamp(cutoff-3600),lastUsedAt:stamp(cutoff-1000)};
  const crossed={...earlier,id:'across',lastUsedAt:stamp(cutoff+10)};
  d.sessions=ok([earlier,crossed,session]);d.lifetime=d.sessions;
  const week=analyze(d,cache,settings,{now,refills:observations});
  assert.equal(week.observedReset,true);assert.equal(week.start,cutoff);
  assert.equal(week.cost,30);assert.equal(week.trend[0].usd,30);
  assert.equal(analyze(d,cache,settings,{now,period:'today',refills:observations}).cost,90);
  d.limits=ok([{...account,accountId:'a2'}]);assert.notEqual(analyze(d,cache,settings,{now,refills:observations}).start,cutoff);
});

test('source-zone midnight, DST boundaries, and previous-day snapshots',()=>{
  for(const [instant,expectedStart,hours] of [
    ['2026-03-08T18:00:00Z','2026-03-08T05:00:00Z',23],
    ['2026-11-01T18:00:00Z','2026-11-01T04:00:00Z',25]]) {
    const d=fixture();d.usage=ok([{window:{key:'2026-02-15',timeZone:'America/New_York'}}]);
    const r=analyze(d,cache,settings,{now:Date.parse(instant),period:'today'});
    assert.equal(r.start,Date.parse(expectedStart));assert.equal(r.day.end-r.start,hours*3600000);
    assert.equal(r.cost,null);assert.equal(r.trend.length,1);
  }
  const d=fixture();d.usage.rows[0].window.timeZone='Asia/Shanghai';
  assert.equal(analyze(d,cache,settings,{now,period:'today'}).start,Date.parse('2026-11-30T16:00Z'));
});

const historyPage = rows=>({...ok(rows),snapshotRevision:7,aggregateCoverage:{kind:'authorizedCollection'}});
function syncedDay(){
  const d=fixture();
  const date='2026-11-29';
  const past={...session,id:'past',startedAt:date+'T01:00Z',lastUsedAt:date+'T02:00Z',
    totalTokens:100,cost:cost(5),models:[part('gpt-6.2-sol',5)]};
  d.lifetime=ok([session,past]);d.lifetime.aggregateCoverage={kind:'partial'};
  d.history=historyPage([{date,client:'codex',totalTokens:300,cost:cost(105)}]);
  d.historyModels=historyPage([{date,model:'gpt-6.2-sol',totalTokens:200,cost:cost(15)},
    {date,model:'openrouter/gpt-6.2-sol',totalTokens:100,cost:cost(90)}]);
  return {d,date,past};
}
test('synced complete Codex day replaces the local slice without charging routed models or duplicating USD',()=>{
  const {d,date}=syncedDay();
  const r=analyze(d,cache,settings,{now});
  assert.equal(r.cost,45);assert.equal(r.estimate,45);
  assert.equal(r.models.find(m=>m.model==='gpt-6.2-sol').usd,25);
  assert.equal(r.trend.find(v=>v.date===date).usd,15);
  assert.equal(r.historyDates,1);assert.ok(r.periodPartial);assert.equal(r.sessions.length,2);
  assert.equal(analyze(d,cache,settings,{now,period:'today'}).cost,30);
});
test('ambiguous client, snapshot, coverage, conflicting provider or inconsistent historical days cannot inflate usage',()=>{
  for(const change of [
    d=>d.history.rows.push({...d.history.rows[0],client:'cursor'}),
    d=>d.historyModels.snapshotRevision++,
    d=>d.historyModels.aggregateCoverage.kind='partial',
    d=>d.historyModels.rows[0].totalTokens++,
    d=>d.historyModels.rows[0].cost.completeness='partial',
    d=>d.lifetime.rows.push({...d.lifetime.rows[1],id:'alias',providers:[{provider:'router',totalTokens:100}]}),
    d=>{d.history.rows[0].date=d.historyModels.rows[0].date=d.historyModels.rows[1].date='2026-11-27';
      d.limits.rows[0]={...account,windows:[{...account.windows[0],resetsAt:'2026-12-04T04:00:00Z'}]};}
  ]){
    const {d}=syncedDay();change(d);const r=analyze(d,cache,settings,{now});
    assert.equal(r.cost,35);assert.equal(r.historyDates,0);
  }
  const {d,past}=syncedDay();
  d.lifetime.rows[1]={...past,startedAt:'2026-11-28T01:00Z'};
  assert.equal(analyze(d,cache,settings,{now}).cost,35);
});
test('monthly synchronized session supplements partial lifetime data once and respects reset',()=>{
  const {d,past}=syncedDay();d.historyModels=ok([]);
  d.month=ok([past,{...past,id:'remote'}, {...past,id:'boundary',startedAt:'2026-11-24T15:00Z'}]);
  const r=analyze(d,cache,settings,{now});
  assert.equal(r.cost,40);assert.equal(r.sessions.length,3);assert.equal(r.crossesReset,1);
});

const published = JSON.stringify(['v1.5','weekly','pro_x1_prolite_x4_promax_x0_8_plus_x20','composition','pro20']);
const pro100 = {...settings,plan:'pro5'};
const quoteDay = (date,planUsd,referenceUsd,models={}) =>
  ({date,unit:'pro20',policy:published,plans:{pro5:planUsd,pro20:referenceUsd},models});

test('direct and reference-plan scenarios use matching dates, exact model IDs and explicit normalization',()=>{
  const days=[quoteDay('2026-11-28',600,1100),quoteDay('2026-11-29',610,1200,{'gpt-6.2-astra':1400})];
  const general=benchmark(days,pro100,'2026-12-01');
  assert.equal(general.value,605);assert.equal(general.alternate,287.5);
  const model=benchmark(days,pro100,'2026-12-01','openai/gpt-6.2-astra');
  assert.equal(model.count,1);assert.equal(model.value,610);assert.equal(model.alternate,350);
  assert.equal(benchmark(days,pro100,'2026-12-01','gpt-6-astra').alternate,287.5);
  const plus=benchmark(days,{...pro100,plan:'plus'},'2026-12-01');
  assert.equal(plus.value,57.5);assert.equal(plus.basis,'projected');
  assert.equal(benchmark(days.map(d=>({...d,policy:'unknown'})),pro100,'2026-12-01').alternate,605);
  const custom=benchmark(days,{...pro100,customUsd:750},'2026-12-01');
  assert.equal(custom.value,750);assert.equal(custom.alternate,750);
});

test('metering transition never averages pre-change, transition-day and post-change samples',()=>{
  const old=quoteDay('2026-11-25',600,1100), mixed=quoteDay('2026-11-26',1800,6600);
  const current=quoteDay('2026-11-27',450,1000);
  for (const model of [undefined,'gpt-6.2-astra','gpt-6.2-sol']) {
    const base=benchmark([old,mixed],pro100,'2026-12-01',model);
    assert.equal(base.value,600);assert.ok(base.legacy);
    const fresh=benchmark([old,mixed,current],pro100,'2026-12-01',model);
    assert.equal(fresh.count,1);assert.equal(fresh.value,450);assert.equal(fresh.legacy,false);
    assert.equal(benchmark([mixed],pro100,'2026-12-01',model).value,null);
  }
});

test('both scenarios propagate through both reporting periods, forecasts and the model/session/day breakdown',()=>{
  const ext={days:[quoteDay('2026-12-01',600,1200,{'gpt-6.2-astra':800})]};
  for(const period of ['cycle','today']) {
    const r=analyze(fixture(),ext,pro100,{now,period,shared:true});
    assert.equal(r.estimate,5);assert.equal(r.alternateEstimate,10+10/300*100);
    assert.equal(r.models[0].alternatePct,10);
    assert.equal(r.sessions[0].alternatePct,r.alternateEstimate);
    assert.equal(r.trend.at(-1).alternatePct,r.alternateEstimate);
    assert.equal(r.models[0].alternateForecast,600);assert.equal(r.models[0].forecast,1800);
    const unconfirmed=analyze(fixture(),ext,pro100,{now,period});
    assert.equal(unconfirmed.alternateEstimate,10);
    assert.equal(unconfirmed.sessions[0].alternatePct,null);
  }
});

test('a verified same-day slice permits adding otherwise missing synced usage once',()=>{
  const make=(id,n,usd,start)=>({...session,id,startedAt:start,totalTokens:n,cost:cost(usd),
    models:[{...part('gpt-6.2-sol',usd),totalTokens:n}]});
  const spanning=make('long',200,20,stamp(now-2*DAY)),slice=make('long',50,5,stamp(now-2*DAY));
  const d=fixture(spanning);
  d.sessions={...ok([slice]),snapshotRevision:14};
  d.tools={...ok([make('tool',130,13,stamp(now))]),snapshotRevision:14};
  const r=analyze(d,cache,settings,{now});
  assert.equal(r.cost,28);assert.equal(r.sessions.length,1);assert.equal(r.trend.at(-1).usd,13);
  assert.equal(r.models[0].total,280);assert.equal(r.models[0].input,null);
  d.tools.snapshotRevision=15;assert.equal(analyze(d,cache,settings,{now}).cost,20);
  d.tools.snapshotRevision=14;d.sessions.rows=[{...slice,lastUsedAt:stamp(now-3000)}];
  assert.equal(analyze(d,cache,settings,{now}).cost,20);
});
