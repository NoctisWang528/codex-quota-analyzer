const baseQueries = {
  lifetime: {resource:'sessions',period:'allTime',filter:{client:'codex'},sort:{field:'lastUsedAt',direction:'desc'}},
  sessions: {resource:'sessions',filter:{client:'codex'}},
  usage: {resource:'usage'}, tools: {resource:'tools',filter:{client:'codex'}},
  limits: {resource:'limits',filter:{provider:'codex'}},
  subscriptions: {resource:'subscriptions',filter:{provider:'codex'}},
  historyModels: {resource:'history',resolution:'daily',groupBy:'model'},
  history: {resource:'history',resolution:'daily',groupBy:'client'}
};
const details = {
  models: {resource:'models'},
};
const expired = r => ['invalidCursor','snapshotExpired'].includes(r?.availability);
const unavailable = availability => ({availability,rows:[]});

export async function traverse(api, query, first, live) {
  for (let attempt=0; attempt<2 && live(); attempt++) {
    let page = first || await api.query(query);
    first = null;
    const head = page, rows = [], seen = new Set();
    while (live() && page.availability === 'available') {
      if (page.snapshotRevision !== head.snapshotRevision) { page = unavailable('snapshotExpired'); break; }
      rows.push(...page.rows);
      // All valid sessions that can intersect a weekly window sort before this
      // cutoff (extra day accommodates local calendar and DST). Null dates may
      // sort first; only an actual older ISO timestamp can stop pagination.
      if (query.resource === 'sessions' && ['month','allTime'].includes(query.period) && query.sort?.field === 'lastUsedAt' &&
          query.sort.direction === 'desc' && Date.parse(page.rows.at(-1)?.lastUsedAt) < Date.now()-8*86400000) {
        return {...head,rows,pageInfo:page.pageInfo};
      }
      if (!page.pageInfo.hasMore) return {...head,rows,pageInfo:page.pageInfo};
      const cursor = page.pageInfo.nextCursor;
      if (!cursor || seen.has(cursor)) { page = unavailable('invalidCursor'); break; }
      seen.add(cursor);
      page = await api.query({...query,page:{...query.page,cursor}});
    }
    if (!expired(page)) return page;
  }
  return unavailable('snapshotExpired');
}

// Share subscriptions between simultaneous Home/page mounts in a renderer.
// A privacy reset synchronously clears every resource and cancels pending pages.
export function observe(ctx, notify) {
  let slots = new Map(), level = 0, generation = 0, disposed = false, state = {};
  const publish = reset => { if (!disposed) notify(state,reset); };
  function close(slot) {
    slot.closed = true; clearTimeout(slot.timer); slot.stop?.();
  }
  function clear() {
    generation++;
    for (const slot of slots.values()) close(slot);
    slots = new Map(); state = {};
  }
  function reset() {
    clear(); publish(true);
    const current = generation;
    queueMicrotask(() => { if (!disposed && current === generation) reconcile(); });
  }
  function attach(key,raw) {
    const query = {...raw,page:{limit:250}};
    if (raw.resource === 'history') query.filter = {...raw.filter,from:new Date(Date.now()-9*86400000).toISOString().slice(0,10)};
    const slot = {closed:false, busy:false, dirty:false};
    slots.set(key,slot);
    async function read(first) {
      if (slot.closed) return;
      if (slot.busy) { slot.dirty = true; return; }
      slot.busy = true;
      try {
        do {
          slot.dirty = false;
          const result = await traverse(ctx.data,query,first,() => !slot.closed);
          first = null;
          if (slot.closed) return;
          state[key] = result;
          if (key === 'lifetime') reconcile();
          publish(false);
          clearTimeout(slot.timer);
          if (result.availability === 'rateLimited' || expired(result)) {
            slot.timer = setTimeout(() => read(),Math.max(1200,result.retryAfterMs || 2500));
            slot.dirty = false;
          }
        } while (slot.dirty && !slot.closed);
      } catch {
        if (!slot.closed) { state[key] = unavailable('temporarilyUnavailable'); publish(false); }
      } finally { slot.busy = false; }
    }
    Promise.resolve().then(() => {
      if (slot.closed) return;
      return ctx.data.subscribe(query,event => {
        if (slot.closed) return;
        if (event.reset) { reset(); return; }
        if (event.type === 'snapshot') void read(event.value);
        else if (event.refetch) void read();
      });
    }).then(stop => { if (slot.closed) stop?.(); else slot.stop = stop; }).catch(() => {
      if (!slot.closed) { state[key] = unavailable('subscriptionUnavailable'); publish(false); }
    });
  }
  function reconcile() {
    const wanted = level ? {...baseQueries,...(level===2 ? details : {})} : {};
    const life = state.lifetime;
    if (level && life && (life.availability !== 'available' || life.aggregateCoverage?.kind === 'partial'))
      wanted.month = {resource:'sessions',period:'month',filter:{client:'codex'},sort:{field:'lastUsedAt',direction:'desc'}};
    for (const [key,slot] of slots) if (!(key in wanted)) { close(slot); slots.delete(key); delete state[key]; }
    for (const [key,q] of Object.entries(wanted)) if (!slots.has(key)) attach(key,q);
  }
  return {
    setLevel(next) {
      if (level === next) return;
      level = next;
      if (!level) { clear(); publish(true); } else reconcile();
    },
    reset,
    dispose() { disposed = true; clear(); }
  };
}

