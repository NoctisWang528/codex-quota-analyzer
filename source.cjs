'use strict';
const ORIGIN = 'https://codexquota.today/';
const plans = ['plus', 'pro5', 'pro20', 'pro10', 'promax'];
const fields = ['schemaVersion', 'basis', 'normalization', 'modelBasis', 'referenceUnit'];
const positive = n => Number.isFinite(n) && n > 0;
const validDay = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

// Both layouts publish dated observations. The share card's issue date and
// comparison endpoints are not additional daily measurements.
function observation(date, values, models, provenance, byPlan) {
  if (!validDay(date) || !fields.every(k => typeof provenance?.[k] === 'string' && provenance[k])) return null;
  const unit = provenance.referenceUnit;
  const amounts = Object.fromEntries(plans.filter(k => positive(values?.[k]) && !(k === 'pro20' && unit === 'pro10')).map(k => [k, values[k]]));
  const quotes = Object.fromEntries((models || []).filter(([id, usd, n]) => typeof id === 'string' && positive(usd) && positive(n))
    .map(([id, usd]) => [id, usd]));
  const participants = {};
  for (const [key,raw] of Object.entries({pro5:"prolite",pro20:"pro",plus:"plus",promax:"promax"})) {
    const n = byPlan?.[raw]?.participantCount;
    if (Number.isSafeInteger(n) && n > 0) participants[key] = n;
  }
  return { date, participants, plans: amounts, models: quotes, unit, policy: JSON.stringify(fields.map(k => provenance[k])) };
}

function readPage(html) {
  let stream = '';
  for (const match of html.matchAll(/<script\b[^>]*>\s*self\.__next_f\.push\((\[[\s\S]*?\])\)\s*;?\s*<\/script>/g)) {
    const frame = JSON.parse(match[1]);
    if (frame[0] === 1 && typeof frame[1] === 'string') stream += frame[1];
  }
  for (const line of stream.split('\n')) {
    if (!line.includes('"sourceDay"') || !line.includes('"days"')) continue;
    const start = line.indexOf(':');
    if (!line.slice(start + 1).startsWith('[')) continue;
    const v = JSON.parse(line.slice(start + 1))[3]?.value;
    if (!Array.isArray(v?.days) || !validDay(v.sourceDay)) continue;
    const days = v.days.filter(d => d.date <= v.sourceDay).map(d => observation(d.date, d.plans, d.models, d.provenance, d.rawByPlanType)).filter(Boolean);
    if (!days.some(d => Object.keys(d.plans).length || Object.keys(d.models).length) || !days.some(d => d.date === v.sourceDay)) continue;
    return { days, sourceDay: v.sourceDay, syncedAt: v.syncedAt, mode: 'history', stale: v.freshness?.stale === true };
  }
  throw Error('history-format');
}

function readShare(body) {
  const { share: s } = JSON.parse(body);
  if (s?.schemaVersion !== 1) throw Error('share-format');
  const values = Object.fromEntries(plans.map(k => [k, s.plans?.[k]?.value]));
  const day = observation(s.sourceDay, values, [], s.provenance);
  if (!day || !Object.keys(day.plans).length) throw Error('share-empty');
  return { days: [day], sourceDay: day.date, syncedAt: s.finalizedAt, mode: 'snapshot', stale: day.date !== s.date };
}

async function readPublic(path, signal, request) {
  const res = await request(new URL(path, ORIGIN), {
    method: 'GET', credentials: 'omit', redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
  });
  if (!res.ok) throw Error('http-' + res.status);
  const chunks = [];
  let length = 0;
  for await (const chunk of res.body) {
    length += chunk.length;
    if (length > 4 * 1024 * 1024) throw Error('source-size');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchSource(signal, request = fetch) {
  try { return readPage(await readPublic('/', signal, request)); }
  catch (error) {
    if (signal.aborted) throw error;
    return readShare(await readPublic('/api/share', signal, request));
  }
}

function merge(previous, fresh, fetchedAt) {
  const byDate = new Map((previous?.days || []).map(d => [d.date, d]));
  if (previous?.sourceDay > fresh.sourceDay || fresh.sourceDay > fetchedAt.slice(0,10)) throw Error('source-date');
  // A full release can retract dates or prices after a correction. Only the
  // single-day fallback accumulates snapshots inside the published interval.
  if (fresh.mode === 'history') {
    const first = fresh.days.reduce((min,d) => d.date < min ? d.date : min, fresh.sourceDay);
    for (const date of byDate.keys()) if (date >= first && date <= fresh.sourceDay) byDate.delete(date);
  }
  for (const d of fresh.days) {
    const prior = byDate.get(d.date);
    byDate.set(d.date, fresh.mode === 'snapshot' && prior?.policy === d.policy
      ? { ...d, models: prior.models, participants:prior.participants } : d);
  }
  return { ...fresh, version: 1, fetchedAt, days: [...byDate.values()].sort((a,b) => a.date.localeCompare(b.date)).slice(-45) };
}
module.exports = { fetchSource, readPage, readShare, merge };

