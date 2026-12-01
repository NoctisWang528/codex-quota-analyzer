import test from 'node:test';
import assert from 'node:assert/strict';
import {observe,traverse} from '../data.mjs';
const page=(rows,cursor,revision=1)=>({availability:'available',rows,snapshotRevision:revision,pageInfo:{hasMore:!!cursor,nextCursor:cursor}});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('cursor expiry discards old rows and restarts with identical filters',async()=>{
  const query={resource:'sessions',filter:{client:'codex'},page:{limit:250}};
  const seen=[];
  const api={async query(q){seen.push(q);if(q.page.cursor==='old') return {availability:'snapshotExpired'};
    return q.page.cursor?page(['last'],null,2):page(['new'],'next',2);}};
  const r=await traverse(api,query,page(['stale'],'old'),()=>true);
  assert.deepEqual(r.rows,['new','last']);assert.deepEqual(seen.map(s=>s.page.cursor),['old',undefined,'next']);
  assert.ok(seen.every(s=>s.filter===query.filter));
});
test('privacy reset clears all rows synchronously; old in-flight data and late subscriptions cannot repopulate',async()=>{
  let callbacks=[],disposed=0,latest,resolvePage;
  const ctx={data:{subscribe(q,cb){callbacks.push([q,cb]);return Promise.resolve(()=>disposed++);},
    query(){return new Promise(resolve=>{resolvePage=resolve;});}}};
  const store=observe(ctx,state=>{latest={...state};});
  store.setLevel(2);await tick();
  const cb=callbacks.find(([q])=>q.resource==='sessions'&&q.period==='allTime')[1];
  cb({type:'snapshot',value:page(['private'],null)});await tick();
  assert.deepEqual(latest.lifetime.rows,['private']);
  cb({type:'snapshot',value:page(['old'],'next')});await tick();
  cb({type:'invalidate',refetch:true,reset:true});
  assert.deepEqual(latest,{});
  resolvePage(page(['leak'],null));await tick();assert.deepEqual(latest,{});
  const firstCount=disposed; assert.ok(firstCount>=6);
  store.setLevel(0);await tick();assert.equal(disposed,firstCount*2);
  store.dispose();
});

