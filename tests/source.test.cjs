const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {readPage,readShare,fetchSource,merge} = require('../source.cjs');
const {createBackend} = require('../backend.cjs');
const provenance = {schemaVersion:'v1',basis:'weekly',normalization:'personal',referenceUnit:'pro20',modelBasis:'week'};
const sourceDay='2026-11-26';
const snapshot = {sourceDay,syncedAt:'2026-12-01T00:00:00Z',days:[{date:sourceDay,plans:{pro20:100},models:[['gpt-6.2-sol',140,2]],provenance}]};
const frame = '5:'+JSON.stringify(['$','$L10',null,{value:snapshot}])+'\n';
const html = '<script>self.__next_f.push('+JSON.stringify([1,frame.slice(0,49)])+')</script><script>self.__next_f.push('+JSON.stringify([1,frame.slice(49)])+')</script>';
const share = JSON.stringify({share:{schemaVersion:1,date:'2026-12-01',sourceDay,baselineDay:'2026-11-19',baselinePeriod:7,plans:{pro20:{value:100,baseline:60}},chartPoints:[{date:'2026-11-19',value:60}],provenance}});
test('page decodes split JSON frames; share fallback counts only sourceDay and preserves same-policy model evidence',()=>{
  const page=readPage(html), card=readShare(share);
  assert.equal(page.days[0].models['gpt-6.2-sol'],140);
  assert.equal(card.days.length,1);assert.equal(card.days[0].date,sourceDay);
  const saved=merge(page,card,snapshot.syncedAt);
  assert.equal(saved.days.length,1);assert.equal(saved.days[0].models['gpt-6.2-sol'],140);
  const changed=readShare(share.replace('personal','new-policy'));
  assert.deepEqual(merge(page,changed,snapshot.syncedAt).days[0].models,{});
  assert.throws(()=>readPage('<p>7 days ago $60</p>'));
  assert.throws(()=>merge({...page,sourceDay:'2026-11-28'},card,snapshot.syncedAt));
});
test('only credentialless GETs to the two fixed URLs; bounded response and no usage payload',async()=>{
  const seen=[];
  const data=await fetchSource(new AbortController().signal,async (url,options)=>{
    seen.push(url.href);assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    assert.equal(options.method,'GET');assert.equal(options.body,undefined);assert.equal(options.headers,undefined);
    return new Response(url.pathname==='/'?'page layout changed':share);
  });
  assert.deepEqual(seen,['https://codexquota.today/','https://codexquota.today/api/share']);
  assert.equal(data.mode,'snapshot');
});
test('concurrent refresh, atomic disk cache, settings update and offline restart',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cqa-public-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  let online=true, requests=0, latest;
  const ctx={dataDirectory:dir,host:{async call(m){assert.equal(m,'settings.get');return {values:{hours:24},status:'ready',revision:1};}},publish:s=>{latest=s;}};
  const deps={now:()=>Date.parse(snapshot.syncedAt),request:async()=>{
    requests++;if(!online) throw Error('offline');return new Response(html);
  }};
  let b=await createBackend(ctx,deps);
  await Promise.all([b.call('refresh'),b.call('refresh')]);
  assert.equal(requests,1);assert.equal(latest.issue,null);
  b.update({settings:{values:{hours:12},revision:2,status:'ready'}});assert.equal(latest.settings.hours,12);
  await b.dispose(); online=false;
  b=await createBackend(ctx,deps);
  try {
    assert.equal((await b.call('status')).cache.days.length,1);
    await b.call('refresh');
    assert.equal(latest.issue,'offline');assert.equal(latest.cache.fetchedAt,snapshot.syncedAt.replace('00Z','00.000Z'));
    const stored=JSON.parse(await fs.readFile(path.join(dir,'observations-v1.json')));
    assert.deepEqual(Object.keys(stored).sort(),['days','fetchedAt','mode','sourceDay','stale','syncedAt','version']);
  } finally {await b.dispose();}
});


test('a corrected full release can withdraw an earlier observation',()=>{
  const data=readPage(html), d=data.days[0];
  const old={...data,days:[{...d,date:'2026-11-24'},{...d,date:'2026-11-25'},d]};
  const fresh={...data,days:[old.days[0],d]};
  assert.deepEqual(merge(old,fresh,snapshot.syncedAt).days.map(r=>r.date),['2026-11-24','2026-11-26']);
});
