export const DAY = 86400000;
const number = n => Number.isFinite(n) && n >= 0;
const positive = n => number(n) && n > 0;
export const isoDay = t => new Date(t).toISOString().slice(0, 10);
export const shiftDay = (date, n) => isoDay(Date.parse(date) + n * DAY);
const sum = values => values.length && values.every(number) ? values.reduce((a,b) => a+b, 0) : null;
const known = values => sum(values.filter(number));
const sameCost = (a,b) => number(a) && number(b) && Math.abs(a-b) <= 0.000001 * Math.max(1,a,b);
export const percent = (cost, value) => number(cost) && positive(value) ? cost / value * 100 : null;
const rows = (data, key) => data[key]?.availability === 'available' ? data[key].rows : [];
const dateFormatter = zone => new Intl.DateTimeFormat('en-CA', {year:'numeric', month:'2-digit', day:'2-digit', timeZone:zone});
const modelKey = name => name?.trim().toLowerCase().replace(/^(?:openai|openai-codex|chatgpt)\//,'').replace(/\s+/g,'-');

// Match model families, retaining any route namespace except the first-party ones.
// The Codex client also runs external models, sometimes via an OpenAI-compatible API.
const chatModel = /^(?:(?:gpt-|chatgpt-)\d+(?:\.\d+)*o?|o\d+)(?:-[a-z0-9.]+)*$/;
function eligible(name) {
  const key = modelKey(name);
  if (/^codex-(?:\d+|mini)(?:-latest|-\d{4}-\d{2}-\d{2})?$/.test(key)) return true;
  const specialized = /-(?:audio|realtime|transcribe|tts|search-api|search-preview)(?:-|$)/;
  return chatModel.test(key) && !specialized.test(key);
}
function conflictingProvider(row) {
  return row.providers?.some(({provider,totalTokens}) => totalTokens !== 0 && provider &&
    !['openai','openai-codex','chatgpt','unknown'].includes(provider.trim().toLowerCase()));
}

// A whole-row cost is usable only when all of its tokens belong to included models.
const scopedRows = new WeakMap();
function quotaRow(row) {
  if (!scopedRows.has(row)) scopedRows.set(row,scopeModels(row));
  return scopedRows.get(row);
}
function scopeModels(row) {
  let models = row.models.filter(m => eligible(m.model));
  if (!models.length) return null;
  const totalTokens = sum(models.map(m => m.totalTokens));
  const whole = models.length === row.models.length && number(totalTokens) && totalTokens === row.totalTokens;
  if (whole && models.length === 1 && !number(models[0].knownUsd))
    models = [{...models[0],knownUsd:row.cost.knownUsd}];
  const prices = models.map(m => m.knownUsd);
  const cost = whole ? row.cost : {
    knownUsd: known(prices),
    completeness: row.cost.completeness === 'complete' && prices.every(number) ? 'complete' : 'partial'
  };
  return {...row,models,totalTokens,cost};
}

function statistic(values, method) {
  if (!values.length) return null;
  if (method === 'latest') return values.at(-1);
  if (method === 'mean') return sum(values) / values.length;
  const sorted = [...values].sort((a,b) => a-b);
  return (sorted[Math.floor((sorted.length-1)/2)] + sorted[Math.floor(sorted.length/2)]) / 2;
}

// This is the publisher's normalization, not an official entitlement ratio.
// Old plugin caches already contain the serialized provenance tuple.
const scaleCache = new Map();
function referenceDivisor(day, plan) {
  if (day.unit !== 'pro20' || plan === 'pro20') return null;
  if (!scaleCache.has(day.policy)) {
    let scale = {};
    try {
      const [, , normalization, , unit] = JSON.parse(day.policy);
      if (unit === 'pro20' && normalization === 'pro_x1_prolite_x4_promax_x0_8_plus_x20')
        scale = {pro5:4,plus:20,promax:0.8};
    } catch { /* Unrecognized provenance has no cross-plan interpretation. */ }
    scaleCache.set(day.policy,scale);
  }
  return scaleCache.get(day.policy)[plan] ?? null;
}

export function benchmark(days, settings, asOf, model) {
  const from = shiftDay(asOf,-6);
  const series = days.filter(d => d.date >= from && d.date <= asOf);
  const policy = series.at(-1)?.policy;
  const afterChange = series.findLastIndex(d => d.policy !== policy);
  let compatible = series.slice(afterChange + 1).filter(d =>
    settings.plan === 'plus' || asOf < '2026-10-29' || d.date > '2026-10-29');
  const modelId = modelKey(model);
  // Nov 26 UTC straddles the GPT-6.2 Astra/Sol metering correction. A plan
  // estimate can include either model. Keep a legacy scenario only if no
  // later valid evidence exists; do not combine both regimes into a median.
  let legacy = false;
  if (asOf >= '2026-11-26' && (!modelId || /^gpt-6\.2-(astra|sol)(?:-|$)/.test(modelId))) {
    const valid = d => positive(d.plans[settings.plan]) || (d.unit === settings.plan && modelId && positive(d.models[modelId])) ||
      (referenceDivisor(d,settings.plan) && (positive(d.plans[d.unit]) || (modelId && positive(d.models[modelId]))));
    const newer = compatible.filter(d=>d.date > '2026-11-26' && valid(d));
    legacy = !newer.length;
    compatible = legacy ? compatible.filter(d=>d.date < '2026-11-26') : newer;
  }
  const native = compatible.filter(d=>modelId && d.unit === settings.plan && positive(d.models[modelId]));
  let samples = native.length ? native : compatible.filter(d=>positive(d.plans[settings.plan]));
  const direct = samples.length > 0;
  if (!direct) samples = compatible.filter(d=>referenceDivisor(d,settings.plan) &&
    (positive(d.plans[d.unit]) || (modelId && positive(d.models[modelId]))));
  const projectedModel = samples.filter(d=>referenceDivisor(d,settings.plan) && modelId && positive(d.models[modelId]));
  if (projectedModel.length) samples = projectedModel;
  const at = d => native.length ? d.models[modelId] : d.plans[settings.plan];
  // Compare the methods on the same dates, holding the model/plan basis
  // constant within each series. Never substitute a differently named model.
  const paired = samples.map(d => {
    const divisor = referenceDivisor(d,settings.plan);
    const reference = projectedModel.length ? d.models[modelId] : d.plans[d.unit];
    return divisor && positive(reference) ? reference/divisor : null;
  });
  const projected = paired.length && paired.every(positive) ? statistic(paired,settings.method) : null;
  const value = direct ? statistic(samples.map(at),settings.method) : projected;
  const custom = positive(settings.customUsd);
  return {value:custom ? settings.customUsd : value, alternate:custom ? settings.customUsd : projected ?? value,
    basis:custom ? 'custom' : native.length ? 'model' : direct || !positive(value) ? 'plan' : 'projected', sourceValue:value,
    legacy:!custom && legacy && !!samples.length, participants:samples.at(-1)?.participants?.[settings.plan],
    count:samples.length,first:samples[0]?.date,last:samples.at(-1)?.date};
}

function officialReading(account, now) {
  const windows = account?.windows?.filter(w => w.kind === 'weekly' && !w.additional && w.metric !== 'credits');
  if (windows?.length !== 1 || account.status !== 'ok' || !['oauth','rpc'].includes(account.source)) return null;
  const w = windows[0], measured = Date.parse(account.updatedAt);
  if (!Number.isFinite(measured) || measured > now) return null;
  const raw = number(w.usedPercent) ? w.usedPercent : number(w.remainingPercent) ? 100-w.remainingPercent : null;
  return { w, measured, used: number(raw) && raw <= 100 ? raw : null };
}

export function weekly(account, now, reading = officialReading(account,now)) {
  if (!reading) return null;
  const {w, measured, used} = reading, end = Date.parse(w.resetsAt);
  const minutes = w.windowMinutes ?? 10080;
  if (minutes !== 10080 || !(end > now)) return null;
  const start = end - minutes * 60000;
  if (measured < start || start > now) return null;
  return { start, end, used, inferred: w.windowMinutes == null };
}

// Only the most recent official sample and the latest observed full refill per
// account are needed. Opaque account IDs are valid within one source/privacy scope.
export function observeRefills(previous, accounts, now) {
  const next = new Map();
  for (const account of accounts) {
    if (!account.identityAvailable || !account.accountId) continue;
    const prior = previous.get(account.accountId);
    const reading = officialReading(account,now);
    if (!reading || !number(reading.used) || (prior && reading.measured <= prior.measured)) {
      if (prior) next.set(account.accountId,prior);
      continue;
    }
    const window = weekly(account,now,reading);
    let fullAt = prior?.fullAt;
    if (prior?.used > 0 && reading.used === 0) {
      // If the advertised new window started between these samples, its start
      // is a better boundary than the later time we first saw a full balance.
      fullAt = window && window.start >= prior.measured ? window.start : reading.measured;
    }
    if (fullAt < (window?.start ?? now-7*DAY)) fullAt = undefined;
    next.set(account.accountId,{used:reading.used,measured:reading.measured,fullAt});
  }
  return next;
}

function measureModels(ledger, evidence, labels, quote) {
  const totals = new Map(), components = new Map();
  for (const row of ledger) for (const m of row.models) {
    const total = totals.get(m.model) || {total:0,usd:null,priced:true};
    total.total = number(total.total) && number(m.totalTokens) ? total.total + m.totalTokens : null;
    if (number(m.knownUsd)) total.usd = (total.usd ?? 0) + m.knownUsd;
    total.priced &&= row.cost.completeness === 'complete' && number(m.knownUsd);
    totals.set(m.model,total);
  }
  for (const row of evidence) for (const m of row.models) {
    const c = m.tokenComponents;
    const acc = components.get(m.model) || {observed:0,componentTokens:null,input:0,cached:0,output:0,full:true};
    acc.observed += m.totalTokens ?? 0;
    if (number(c?.totalTokens)) acc.componentTokens = (acc.componentTokens ?? 0)+c.totalTokens;
    if (c && number(m.totalTokens) && c.totalTokens === m.totalTokens &&
        sum([c.inputTokens,c.cacheReadTokens,c.cacheWriteTokens,c.outputTokens]) === c.totalTokens) {
      acc.input += c.inputTokens+c.cacheReadTokens+c.cacheWriteTokens;
      acc.cached += c.cacheReadTokens;
      acc.output += c.outputTokens;
    } else acc.full = false;
    components.set(m.model,acc);
  }
  const registry = new Map(labels.map(r => [r.model,r.label]));
  return Array.from(totals,([model,total]) => {
    const c = components.get(model), full = c?.full && c.observed === total.total;
    const q = quote(model);
    return {...total,model,label:registry.get(model) || model, input:full ? c.input : null,
      output:full ? c.output : null, componentTokens:c?.componentTokens ?? null,
      hit:full ? percent(c.cached,c.input) : null,quote:q,pct:total.priced ? percent(total.usd,q.value) : null,
      alternatePct:total.priced ? percent(total.usd,q.alternate) : null};
  });
}

function sessionEstimate(s, quote, shared, field) {
  if (s.cost?.completeness !== 'complete') return null;
  if (s.models.length === 1 && s.models[0].totalTokens === s.totalTokens)
    return percent(s.cost.knownUsd, quote(s.models[0].model)[field]);
  if (!s.models.length || sum(s.models.map(m => m.totalTokens)) !== s.totalTokens ||
      !sameCost(sum(s.models.map(m => m.knownUsd)), s.cost.knownUsd)) return null;
  if (!shared) {
    const plan = quote()[field];
    return positive(plan) && s.models.every(m=>sameCost(quote(m.model)[field],plan))
      ? percent(s.cost.knownUsd,plan) : null;
  }
  return sum(s.models.map(m => percent(m.knownUsd,quote(m.model)[field])));
}

function subtotal(ledger, quote, shared) {
  const costs = new Map();
  let cost = null, tokens = ledger.length ? 0 : null, modelCost = 0;
  let priced = !!ledger.length, reconciled = true;
  for (const r of ledger) {
    if (number(r.cost.knownUsd)) cost = (cost ?? 0)+r.cost.knownUsd;
    priced &&= r.cost.completeness === 'complete' && number(r.cost.knownUsd);
    tokens = number(tokens) && number(r.totalTokens) ? tokens+r.totalTokens : null;
    let modelTokens = 0;
    for (const m of r.models) {
      modelTokens += m.totalTokens ?? NaN;
      if (!number(m.knownUsd)) { reconciled = false; continue; }
      modelCost += m.knownUsd;
      costs.set(m.model,(costs.get(m.model) ?? 0)+m.knownUsd);
    }
    reconciled &&= number(r.totalTokens) && modelTokens === r.totalTokens;
  }
  if (priced && reconciled && costs.size && (shared || costs.size === 1) && sameCost(modelCost,cost)) {
    const byModel = field => sum(Array.from(costs,([model,usd])=>percent(usd,quote(model)[field])));
    const estimate = byModel('value');
    if (number(estimate)) return {cost,tokens,priced,estimate,alternateEstimate:byModel('alternate'),weighted:true};
  }
  return {cost,tokens,priced,estimate:priced ? percent(cost,quote().value) : null,
    alternateEstimate:priced ? percent(cost,quote().alternate) : null,weighted:false};
}

// Client and model history are separate marginals. A complete day can be
// assigned to Codex only if all reported usage is Codex and both totals agree.
function historyDays(data, since, today) {
  const days = new Map(), clients = data.history, models = data.historyModels;
  if (!since || since >= today || clients?.availability !== 'available' || models?.availability !== 'available' ||
      clients.aggregateCoverage?.kind !== 'authorizedCollection' || models.aggregateCoverage?.kind !== 'authorizedCollection' ||
      clients.snapshotRevision == null || clients.snapshotRevision !== models.snapshotRevision) return days;
  const mixed = new Set();
  for (const r of clients.rows) if (r.date >= since && r.date < today) {
    if (r.client === 'codex' && r.cost.completeness === 'complete') days.set(r.date,{...r,models:[]});
    else if (r.totalTokens !== 0 || r.cost.knownUsd !== 0) mixed.add(r.date);
  }
  for (const date of mixed) days.delete(date);
  for (const m of models.rows) {
    const day = days.get(m.date);
    if (!day) continue;
    if (m.cost.completeness !== 'complete') days.delete(m.date);
    else day.models.push({model:m.model,totalTokens:m.totalTokens,knownUsd:m.cost.knownUsd});
  }
  for (const [date,day] of days) {
    const reconciles = sum(day.models.map(m=>m.totalTokens)) === day.totalTokens &&
      sameCost(sum(day.models.map(m=>m.knownUsd)),day.cost.knownUsd);
    const scoped = reconciles && quotaRow(day);
    if (scoped) days.set(date,scoped); else days.delete(date);
  }
  return days;
}

// A daily replacement must include every model subtotal already recorded for
// that day. A multiday session charged in full prevents replacing any of its days.
function useHistory(ledger, days, disputedRows, dateKey) {
  if (!days.size) return ledger;
  const local = new Map(), replaced = new Set();
  function block(first,last) {
    for (const date of days.keys()) if ((!first || first <= date) && (!last || date <= last)) days.delete(date);
  }
  const dateOf = t => Number.isFinite(Date.parse(t)) ? dateKey(Date.parse(t)) : null;
  for (const s of disputedRows) block(dateOf(s.startedAt),dateOf(s.lastUsedAt));
  for (const s of ledger) {
    const first = dateOf(s.startedAt), last = dateOf(s.lastUsedAt);
    if (!first || !last) continue; // Today's tool row has no session timestamps.
    if (first !== last) { block(first,last); continue; }
    if (!days.has(first)) continue;
    if (!local.has(first)) local.set(first,[]);
    local.get(first).push(s);
  }
  for (const [date,parts] of local) {
    const candidate = days.get(date);
    if (!candidate) continue;
    const totals = new Map();
    for (const s of parts) for (const m of s.models) {
      const prior = totals.get(m.model) || {n:0,usd:0};
      prior.n += m.totalTokens ?? NaN; prior.usd += m.knownUsd ?? 0;
      totals.set(m.model,prior);
    }
    for (const m of candidate.models) {
      const old = totals.get(m.model);
      if (old && old.n <= m.totalTokens && (old.usd <= m.knownUsd || sameCost(old.usd,m.knownUsd))) totals.delete(m.model);
    }
    const recorded = known(parts.map(s=>s.cost.knownUsd));
    if (totals.size || (number(recorded) && recorded > candidate.cost.knownUsd && !sameCost(recorded,candidate.cost.knownUsd))) days.delete(date);
    else for (const s of parts) replaced.add(s);
  }
  return days.size ? ledger.filter(s=>!replaced.has(s)).concat([...days.values()]) : ledger;
}

// Remove the identifiable same-day slices before supplementing lifetime
// sessions with today's synced Codex total. Every subtraction must reconcile.
function subtractSessions(whole, parts) {
  const indexed = new Map();
  for (const [i,row] of [whole,...parts].entries()) {
    if (row.cost.completeness !== 'complete' ||
        sum(row.models.map(m=>m.totalTokens)) !== row.totalTokens ||
        !sameCost(sum(row.models.map(m=>m.knownUsd)),row.cost.knownUsd)) return null;
    for (const m of row.models) {
      if (i === 0) { indexed.set(m.model,{...m}); continue; }
      const rest = indexed.get(m.model);
      if (!rest || rest.totalTokens < m.totalTokens ||
          (rest.knownUsd < m.knownUsd && !sameCost(rest.knownUsd,m.knownUsd))) return null;
      rest.totalTokens -= m.totalTokens;
      rest.knownUsd = Math.max(0,rest.knownUsd-m.knownUsd);
    }
  }
  const models = [...indexed.values()].filter(m=>m.totalTokens || !sameCost(m.knownUsd,0));
  return {models,totalTokens:models.reduce((n,m)=>n+m.totalTokens,0),
    cost:{knownUsd:models.reduce((n,m)=>n+m.knownUsd,0),completeness:'complete'}};
}

// Midnight is a calendar boundary in the source zone. Its distance from
// the next midnight can be 23 or 25 hours. Cache both boundaries for the day.
let cachedBounds;
function dayBounds(zone,key,now,dateKey) {
  if (cachedBounds?.zone === zone && cachedBounds.key === key) return cachedBounds;
  const boundary = (lo,hi,target) => {
    while (hi-lo > 1) {
      const mid = Math.floor((lo+hi)/2);
      if (dateKey(mid) < target) lo = mid;
      else hi = mid;
    }
    return hi;
  };
  return cachedBounds = {zone,key,start:boundary(now-2*DAY,now,key),end:boundary(now,now+2*DAY,shiftDay(key,1))};
}

export function analyze(data, external, settings, {now = Date.now(), accountId = '', shared = false, period = 'cycle', offline = false, refills} = {}) {
  const days = external?.days || [], asOf = isoDay(now);
  const savedDay = external?.sourceDay;
  const oldPolicy = settings.plan !== 'plus' && savedDay <= '2026-10-29' && asOf > '2026-10-29';
  const historicalCache = !!(offline && savedDay && savedDay < shiftDay(asOf,-6) && !oldPolicy);
  const valuationDay = historicalCache ? savedDay : asOf;
  const quotes = new Map();
  function quote(model) {
    if (!quotes.has(model)) quotes.set(model,benchmark(days,settings,valuationDay,model));
    return quotes.get(model);
  }
  const plan = quote();
  const accounts = rows(data,'limits');
  const account = accounts.find(a => accountId && a.accountId === accountId) || (accounts.length === 1 ? accounts[0] : null);
  const sub = account?.accountId && rows(data,'subscriptions').filter(s => s.kind === 'subscription' && s.derived?.active && s.accountId === account.accountId);
  const reading = officialReading(account,now);
  const window = weekly(account,now,reading);
  // Codex's provider also publishes the normalized plan in accountLabel.
  const hostPlan = account?.planLabel || (sub?.length === 1 && sub[0].planName) ||
    (/^(Pro (100|200|500)|Plus|Free|Go|Team|Business|Enterprise|Edu)$/i.test(account?.accountLabel) ? account.accountLabel : null);
  const comparablePlans = { 'pro 100':['pro5'], 'pro 200':['pro20','pro10'], 'pro 500':['promax'], plus:['plus'],
    free:[], go:[], team:[], business:[], enterprise:[], edu:[] };
  const options = comparablePlans[hostPlan?.toLowerCase()];
  const mismatch = Array.isArray(options) && !options.includes(settings.plan);
  const verified = !!(shared && !mismatch && window && account?.identityAvailable);
  const usage = rows(data,'usage')[0];
  let zone = usage?.window?.timeZone, zoneKnown = !!zone;
  let formatter;
  try { formatter = dateFormatter(zone); } catch { formatter = dateFormatter(); zoneKnown = false; }
  zone = formatter.resolvedOptions().timeZone;
  const dateKey = formatter.format;
  const today = dateKey(now);
  const day = dayBounds(zone,today,now,dateKey);
  const observed = refills?.get(account?.accountId)?.fullAt;
  const hasObserved = number(observed) && observed <= now && observed > now-7*DAY &&
    observed > (window?.start ?? 0) && reading && (!reading.w.resetsAt || Date.parse(reading.w.resetsAt) > now);
  const cycleStart = hasObserved ? observed : window?.start ?? null;
  const start = period === 'today' ? day.start : cycleStart;
  const since = number(start) ? dateKey(start) : null;
  const fullToday = number(start) && start <= day.start;
  const isCodex = r => r.client === 'codex';
  const lifetime = rows(data,'lifetime').filter(isCodex);
  const month = rows(data,'month').filter(isCodex);
  const todayValid = usage?.window?.key === today;
  const current = key => todayValid && !(Date.parse(data[key]?.collectedAt) < day.start);
  const rawToday = current('sessions') ? rows(data,'sessions').filter(isCodex) : [];
  const disputed = new Set([...lifetime,...month,...rawToday].filter(conflictingProvider).map(s => s.id));
  const scoped = list => list.filter(s => !disputed.has(s.id)).map(quotaRow).filter(Boolean);
  const todaySessions = scoped(rawToday);
  const mayAffectTool = s => disputed.has(s.id) && (!s.models.length ||
    sum(s.models.map(m => m.totalTokens)) !== s.totalTokens || s.models.some(m => eligible(m.model)));
  const conflictToday = rawToday.some(mayAffectTool) || (disputed.size && [...lifetime,...month].some(s => {
    const end = Date.parse(s.lastUsedAt);
    return mayAffectTool(s) && (!Number.isFinite(end) || end >= day.start);
  }));
  const rawTool = current('tools') && current('sessions') && rows(data,'tools').find(isCodex);
  const tool = rawTool && !rawTool.stale && data.sessions?.availability === 'available' && !conflictToday
    ? quotaRow(rawTool) : null;
  const todayLedger = tool ? [tool] : todaySessions;
  const beforeToday = [], spansToday = [], withinToday = [], crossesReset = new Set();
  if (number(start) && (period === 'cycle' || !todayLedger.length || !todaySessions.length)) {
    const includedIds = new Set();
    for (const s of month.length ? lifetime.concat(month) : lifetime) {
      const first = Date.parse(s.startedAt), last = Date.parse(s.lastUsedAt);
      if (disputed.has(s.id)) continue;
      if (period === 'cycle' && first < start && last >= start && last <= now && s.models.some(m=>eligible(m.model)))
        crossesReset.add(s.id);
      if (!(first >= start && first <= last && last <= now)) continue;
      const included = quotaRow(s);
      if (!included || includedIds.has(s.id)) continue;
      includedIds.add(s.id);
      if (last < day.start) beforeToday.push(included);
      else if (first < day.start) spansToday.push(included);
      else withinToday.push(included);
    }
  }
  let sessions, ledger;
  const dailySlices = new Set();
  if (fullToday && todayLedger.length && !spansToday.length) {
    sessions = beforeToday.concat(todaySessions.length ? todaySessions : withinToday);
    ledger = beforeToday.concat(todayLedger);
    for (const r of todayLedger) dailySlices.add(r);
  } else {
    sessions = beforeToday.concat(spansToday,withinToday);
    if (number(start) && (spansToday.length || !fullToday)) {
      const counted = new Set(sessions.map(s => s.id));
      for (const s of todaySessions) {
        const first = Date.parse(s.startedAt), last = Date.parse(s.lastUsedAt);
        if (s.id && !counted.has(s.id) && (fullToday || (first >= start && last >= first && last <= now))) {
          sessions.push(s); dailySlices.add(s);
        }
      }
    }
    ledger = sessions;
  }
  if (fullToday && spansToday.length && tool && data.tools.snapshotRevision != null &&
      data.tools.snapshotRevision === data.sessions?.snapshotRevision) {
    const slices = new Map(todaySessions.map(s=>[s.id,s]));
    const distinct = slices.size === todaySessions.length;
    const todayParts = sessions.filter(s=>Date.parse(s.lastUsedAt)>=day.start);
    const covered = distinct && todayParts.every(s=>{
      const slice = slices.get(s.id);
      if (!slice) return false;
      if (dailySlices.has(s)) return true;
      // A newer local lifetime row can already include activity absent from
      // the older day slice. Do not apply a residual across those revisions.
      const residual = s.lastUsedAt === slice.lastUsedAt && subtractSessions(s,[slice]);
      return residual && (Date.parse(s.startedAt)<day.start || residual.totalTokens===0 && sameCost(residual.cost.knownUsd,0));
    });
    const extra = covered ? subtractSessions(tool,todayParts.map(s=>slices.get(s.id))) : null;
    if (extra?.models.length) ledger = ledger.concat({...extra,date:today});
  }
  // Explicitly measured zeroes can establish empty days. Positive client-only
  // history has no model attribution. Never fill the partial day before a reset.
  const zeroes = rows(data,'history').filter(r => since && r.client === 'codex' && r.date <= today &&
    (r.date > since || (r.date === since && dateKey(start-1) !== since)) &&
    r.totalTokens === 0 && r.cost.knownUsd === 0 && r.cost.completeness === 'complete');
  const fullDate = since && dateKey(start-1) === since ? shiftDay(since,1) : since;
  const archived = historyDays(data,fullDate,today);
  ledger = useHistory(ledger,archived,disputed.size ? [...lifetime,...month,...rawToday].filter(s=>disputed.has(s.id)) : [],dateKey);
  const lifetimePartial = data.lifetime?.aggregateCoverage?.kind === 'partial' || data.lifetime?.availability !== 'available';
  const periodPartial = period === 'cycle' ? lifetimePartial || crossesReset.size > 0 : data.sessions?.aggregateCoverage?.kind === 'partial';
  const {cost,estimate,alternateEstimate,weighted} = subtotal(ledger.length ? ledger : zeroes.map(r=>({...r,models:[]})),quote,verified);
  const delta = period === 'cycle' && verified && zoneKnown && number(estimate) && number(window.used) ? window.used-estimate : null;
  const officialRemaining = !!account?.identityAvailable && !mismatch && number(window?.used);
  let models, sessionList, trend, cycleReport;
  function remaining(alternate) {
    if (officialRemaining) return 100-window.used;
    if (cycleStart == null) return null;
    let spent = alternate ? alternateEstimate : estimate;
    if (period !== 'cycle') {
      cycleReport ??= analyze(data,external,settings,{now,accountId,shared,offline,refills});
      spent = alternate ? cycleReport.alternateEstimate : cycleReport.estimate;
    }
    return number(spent) ? Math.max(0,100-spent) : null;
  }
  return {accounts,account,mismatch,periodPartial,crossesReset:crossesReset.size,historyDates:archived.size,reading,valuationDay,historicalCache,window,plan,cost,estimate,alternateEstimate,
    period,start,end:now,observedReset:!!hasObserved,day,zone,zoneKnown,delta,verified,officialRemaining,
    basis:weighted ? 'weighted' : plan.basis,
    expires:Math.min(day.end,Date.parse(asOf)+DAY,window?.end ?? Infinity,
      hasObserved ? observed+7*DAY : Infinity),
    get models() {
      if (models) return models;
      models = measureModels(ledger,sessions,rows(data,'models'),quote);
      for (const m of models) {
        const forecast = alternate => {
          const left = remaining(alternate), value = alternate ? m.quote.alternate : m.quote.value;
          return number(left) && positive(m.usd) && positive(m.total) && m.priced && positive(value) && number(m.input)
            ? left/100*value*m.total/m.usd : null;
        };
        Object.defineProperties(m,{
          forecast:{get:()=>forecast(false)},alternateForecast:{get:()=>forecast(true)}
        });
      }
      return models;
    },
    get sessions() {
      return sessionList ??= sessions.map(s=>({...s,pct:sessionEstimate(s,quote,verified,'value'),alternatePct:sessionEstimate(s,quote,verified,'alternate')}))
        .sort((a,b)=>(b.lastUsedAt || '').localeCompare(a.lastUsedAt || ''));
    },
    get trend() {
      if (trend) return trend;
      trend = [];
      if (!since) return trend;
      const buckets = new Map();
      for (const r of ledger) {
        const first = r.date || (dailySlices.has(r) ? today : dateKey(Date.parse(r.startedAt)));
        if (!r.date && !dailySlices.has(r) && dateKey(Date.parse(r.lastUsedAt)) !== first) continue;
        if (!buckets.has(first)) buckets.set(first,[]);
        buckets.get(first).push(r);
      }
      if (fullToday && todayLedger.length) buckets.set(today,todayLedger);
      for (const r of zeroes) if (!buckets.has(r.date)) buckets.set(r.date,[{...r,models:[]}]);
      for (let date=since; date<=today; date=shiftDay(date,1)) {
        const dailyQuotes = new Map();
        const daily = subtotal(buckets.get(date) || [],model=>{
          if (!dailyQuotes.has(model)) dailyQuotes.set(model,benchmark(days,settings,date,model));
          return dailyQuotes.get(model);
        },verified);
        trend.push({date,tokens:daily.tokens,usd:daily.cost,priced:daily.priced,pct:daily.estimate,alternatePct:daily.alternateEstimate,
          value:days.find(d=>d.date===date)?.plans[settings.plan]});
      }
      return trend;
    }
  };
}
