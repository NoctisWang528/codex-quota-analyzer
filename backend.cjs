'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { fetchSource, merge } = require('./source.cjs');

async function createBackend({ dataDirectory, host, publish }, { request = fetch, now = Date.now } = {}) {
  const file = path.join(dataDirectory, 'observations-v1.json');
  let cache = null, issue = null, timer, pending, stopped = false, lastAttempt = 0;
  const controller = new AbortController();
  try {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    if (saved.version === 1 && Number.isFinite(Date.parse(saved.fetchedAt)) && Array.isArray(saved.days)
      && saved.days.every(d => d?.date && d.plans && d.models && d.policy)) cache = saved;
  } catch (error) { if (error.code !== 'ENOENT') issue = 'storage'; }

  let settings = await host.call('settings.get');
  const state = () => ({ cache, issue, settings: settings.values, settingsStatus: settings.status });
  function emit() { if (!stopped) publish(state()); }
  function schedule() {
    clearTimeout(timer);
    if (stopped) return;
    const interval = (settings.values.hours || 24) * 3600000;
    const due = Math.max(Date.parse(cache?.fetchedAt) || 0, lastAttempt) + interval;
    timer = setTimeout(refresh, Math.max(0, due - now()));
  }
  function refresh() {
    if (pending) return pending;
    clearTimeout(timer);
    lastAttempt = now();
    pending = (async () => {
      try {
        const fresh = await fetchSource(controller.signal, request);
        if (stopped) return;
        cache = merge(cache, fresh, new Date(now()).toISOString());
        issue = null;
        try {
          await fs.mkdir(dataDirectory, { recursive: true });
          await fs.writeFile(file + '.tmp', JSON.stringify(cache), { mode: 0o600 });
          await fs.rename(file + '.tmp', file);
        } catch { issue = 'storage'; }
      } catch { issue = 'offline'; }
      finally { emit(); schedule(); pending = null; }
      return state();
    })();
    return pending;
  }
  emit(); schedule();
  return {
    call(method) {
      if (method === 'status') return state();
      if (method === 'refresh') return refresh();
      throw Error('Unknown operation');
    },
    update(context) {
      if (context.settings && context.settings.revision >= settings.revision) {
        settings = context.settings; emit(); schedule();
      }
    },
    async dispose() { stopped = true; clearTimeout(timer); controller.abort(); await pending; }
  };
}
exports.activate = createBackend;
exports.createBackend = createBackend;

