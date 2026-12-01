import { analyze, observeRefills } from './analysis.mjs';
import { observe } from './data.mjs';

const fallback = {plan:'pro5',method:'median',hours:24,customUsd:0,language:'auto'};
const plans = {pro5:'ChatGPT Pro $100',pro20:'Pro 20×',pro10:'Pro 10×',promax:'Pro Max',plus:'ChatGPT Plus'};
const present = Number.isFinite;
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text, key, action) {
  const b = el('button',text); b.type = 'button'; b.dataset.key = key; b.onclick = action;
  return b;
}
function select(label, key, choices, value, change) {
  const wrap = el('label', label+' '), s = el('select');
  s.dataset.key = key; s.setAttribute('data-tm-native-select','');
  for (const [val,text] of choices) { const op = el('option',text); op.value = val; s.append(op); }
  s.value = value; s.onchange = () => change(s.value);
  wrap.append(s); return wrap;
}
function meter(n,label) {
  const bar = el('progress'); bar.max = 100; bar.value = Math.min(100, Math.max(0,n));
  bar.setAttribute('aria-label',label); return bar;
}
function table(label, headers, rows, empty) {
  const box = el('div',null,'cqa-scroll'); box.tabIndex = 0; box.setAttribute('role','region'); box.setAttribute('aria-label',label);
  const labels = headers.map(h => h instanceof Node ? h.textContent : h);
  const tbl = el('table'), head = tbl.createTHead().insertRow(), body = tbl.createTBody();
  tbl.setAttribute('aria-label',label);
  for (const h of headers) {
    const th = el('th'); th.scope = 'col';
    if (h instanceof Node) { th.append(h); if (h.dataset.order) th.setAttribute('aria-sort',h.dataset.order); }
    else th.textContent = h;
    head.append(th);
  }
  for (const cells of rows) {
    const row = body.insertRow();
    cells.forEach((c,i) => {
      const cell = el(i ? 'td' : 'th');
      if (!i) cell.scope = 'row';
      else cell.dataset.label = labels[i];
      cell.append(c ?? '—'); row.append(cell);
    });
  }
  if (!rows.length) { const cell = body.insertRow().insertCell(); cell.className = 'cqa-empty'; cell.colSpan = headers.length; cell.textContent = empty; }
  box.append(tbl); return box;
}
const formats = new Map();
function numberText(value,lang,places=2) {
  if (!present(value)) return '—';
  const key = lang+'|'+places;
  if (!formats.has(key)) formats.set(key,new Intl.NumberFormat(lang,{maximumFractionDigits:places}));
  return formats.get(key).format(value);
}
export function tokenFormat(value, lang) {
  if (!present(value)) return '—';
  const [scale,suffix] = value>=1e9 ? [1e9,'B'] : value>=1e6 ? [1e6,'M'] : value>=1e3 ? [1e3,'K'] : [1,''];
  return numberText(value/scale,lang,scale===1 ? 0 : 2)+suffix;
}

function render(root,state,report,external,settings,actions,compact) {
  const lang = !settings.language || settings.language === 'auto' ? document.documentElement.lang || navigator.language : settings.language;
  const t = (en,zh) => /^zh/i.test(lang) ? zh : en;
  const fmt = (n,places=2) => numberText(n,lang,places);
  const pct = n => present(n) ? fmt(n)+'%' : '—';
  const usd = n => present(n) ? '$'+fmt(n,n > 0 && n < 0.01 ? 6 : 2) : '—';
  const tok = n => tokenFormat(n,lang);
  // Collapse equal rounded endpoints, including a user's single custom quote.
  const span = (a,b,format) => {
    if (!present(a) || !present(b)) return format(a);
    const lo = format(Math.min(a,b)), hi = format(Math.max(a,b));
    return lo === hi ? lo : lo+'–'+hi;
  };
  const estimated = (a,b) => span(a,b,v=>present(v) ? (v > 0 && v < 0.01 ? '<0.01' : fmt(v,present(b) && a !== b && v >= 10 ? 1 : 2)) : '—')+(present(a) ? '%' : '');
  const scenarioNote = t('Selected-plan benchmark and published reference-plan projection. These are two scenarios, not confidence bounds.',
    '分别按所选套餐观测值和来源公布的参考套餐比例换算。区间展示两种情景，不代表实际扣额的上下限。');
  const clock = new Intl.DateTimeFormat(lang,{timeZone:report.zone,month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const time = stamp => present(stamp) ? clock.format(stamp) : '—';
  const r = report, oldFocus = root.contains(document.activeElement) && document.activeElement.dataset.key;
  const scroll = root.querySelector('.cqa-scroll'), offset = scroll && [scroll.scrollLeft,scroll.scrollTop];
  const fragment = document.createDocumentFragment();
  const heading = el('div',null,'cqa-heading'), periods = el('div',null,'cqa-periods');
  periods.setAttribute('role','group'); periods.setAttribute('aria-label',t('Reporting period','统计周期'));
  for (const [key,label] of [['cycle',t('Since last reset','自上次重置以来')],['today',t('Today','本日用量')]]) {
    const b = button(label,'period-'+key,()=>actions.period(key));
    b.setAttribute('aria-pressed',String(state.period===key)); periods.append(b);
  }
  const refresh = button(state.busy ? t('Refreshing…','刷新中…') : t('Refresh','刷新'),'refresh',actions.refresh);
  refresh.disabled = state.busy;
  heading.append(periods,refresh); fragment.append(heading);
  const range = present(r.start) ? (r.period==='cycle' ? '≈ ' : '')+clock.formatRange(r.start,r.end) : t('Reset time unavailable','未取得重置时间');
  const info = el('div',null,'cqa-info');
  const interval = el('span',t('Period · ','统计周期 · ')+range);
  interval.title = r.zone+(r.period==='cycle' && r.start!=null ? ' · '+(r.observedReset ?
    t('First full weekly reading after recorded use','上次有用量后首次观测到周额度回满') :
    t('Start inferred from the weekly reset deadline','按官方周窗口的下次重置时间回推起点')) : '');
  const updated = el('span',t('Last refreshed · ','上次刷新 · ')+time(Math.max(...[state.usageUpdated,r.account?.updatedAt,external?.cache?.fetchedAt].map(Date.parse).filter(present))));
  updated.title=t('Latest usage, quota or benchmark update','用量、官方额度或估值最近一次成功更新');
  info.append(interval,updated); fragment.append(info);
  const metrics = el('dl',null,'cqa-metrics');
  function metric(label,value,highlight=false) {
    const block = el('div',null,highlight ? 'cqa-primary' : '');
    block.append(el('dt',label),el('dd',value)); metrics.append(block);
    return block;
  }
  const summary = metric(r.plan.legacy ? t('Usage · historical estimate','消耗 · 历史估算') : t('Estimated usage','估算消耗'),estimated(r.estimate,r.alternateEstimate),true);
  summary.title = scenarioNote;
  metric(t('API cost','等效费用'),usd(r.cost));
  const value = metric(r.plan.basis==='projected' ? t('Projected weekly value','折算周额度') : t('Weekly value','周等效额度'),span(r.plan.value,r.plan.alternate,usd));
  value.title = (r.plan.basis==='custom' ? t('Custom value','自定义额度') : 'Quota Today')+' · '+plans[settings.plan]+
    ' · '+r.plan.count+'/7 '+t('sample days','个观测日');
  if (r.plan.value !== r.plan.alternate) value.title += ' · '+scenarioNote;
  if (external?.cache?.stale || r.historicalCache || r.plan.legacy) value.title += ' · '+t('Historical benchmark','历史估值');
  if (r.period==='cycle') {
    const official = metric(t('Official weekly usage','官方周已用'),pct(r.window?.used ?? (r.observedReset ? r.reading?.used : null)));
    if (present(r.delta)) official.append(el('small',t('Difference from estimates ','与估算相差 ')+span(r.delta,present(r.alternateEstimate) ? r.window.used-r.alternateEstimate : null,v=>fmt(v,1))+' pp'));
  }
  fragment.append(metrics);
  if (external?.issue || state.backendError) {
    updated.append(' · '+(external?.issue==='storage' ? t('Cache error','缓存异常') :
      external?.cache ? t('Offline cache','离线缓存') : t('Offline','离线')));
  }
  if (r.accounts.length>1) fragment.append(select(t('Account','账户'),'account',[
    ['',t('Choose an account','选择账户')],...r.accounts.filter(a=>a.accountId).map((a,i)=>
      [a.accountId,a.accountLabel || a.accountName || t('Account ','账户 ')+(i+1)])],state.accountId,actions.account));
  if (!compact) {
    const scope = el('details',null,'cqa-scope');
    scope.open = state.scopeOpen === true;
    const source = {client:t('Hub aggregate','Hub 汇总'),icloud:t('iCloud aggregate','iCloud 汇总'),
      local:t('Local device','本机')}[state.source] || t('Current source','当前数据源');
    scope.append(el('summary',source+(r.periodPartial ? t(' · Partial detail',' · 部分明细') : '')));
    scope.append(el('p',t('Totals use attributable Codex models from the selected source. Synced devices can omit older sessions. Sessions crossing reset need dated detail.','按当前数据源中可归属的 Codex 模型统计。同步设备可能缺少历史会话，跨重置会话需要按日明细才能拆分。')));
    if (r.period==='cycle' && (r.crossesReset || r.historyDates)) scope.append(el('p',[
      t('Sessions spanning reset','跨重置会话')+' '+r.crossesReset,
      t('Reconciled history days','已核对历史日')+' '+r.historyDates].join(' · ')));
    const benchmark = r.plan.basis==='custom' ? t('Custom weekly value','自定义周额度') :
      'Quota Today · '+r.plan.count+'/7 '+t('sample days','个观测日')+(external?.cache?.stale ? t(' · stale release',' · 来源已标记滞后') : '');
    scope.append(el('p',benchmark+(present(r.plan.participants) ? ' · '+t('Latest plan participants: ','最近观测人数 ')+r.plan.participants : '')));
    if (r.plan.value !== r.plan.alternate) scope.append(el('p',scenarioNote));
    if (r.plan.legacy) scope.append(el('p',t('Benchmark predates the Nov 26 GPT-6.2 metering correction.','当前可用基准早于 11 月 26 日 GPT-6.2 扣额调整。')));
    scope.append(el('p',t('The official reading covers the whole account. The difference includes estimation error and usage without matching records.','官方读数覆盖整个账户；差额包含换算误差和未匹配用量。')));
    scope.ontoggle = () => { if (scope.isConnected) state.scopeOpen = scope.open; };
    const toolbar = el('div',null,'cqa-toolbar');
    const check = el('input'); check.type = 'checkbox'; check.dataset.key = 'pool'; check.checked = r.verified;
    check.disabled = !r.account?.identityAvailable || !r.window || r.mismatch;
    check.onchange = () => actions.pool(check.checked);
    const bind = el('label',null,'cqa-pool'); bind.append(check,t('Shared weekly pool','同一周额度池'));
    bind.title = r.mismatch ? t('Select the matching plan in settings','请在设置中选择匹配的套餐') :
      t('Confirm that included usage belongs to this account and weekly quota pool','确认计入的用量属于此账户和同一周额度池');
    const tabs = el('nav',null,'cqa-tabs');
    const names = {models:t('Models','模型'),sessions:t('Sessions','会话'),forecast:t('Forecast','剩余预测'),trend:t('Daily history','每日趋势')};
    tabs.setAttribute('aria-label',t('Analysis','分析'));
    for (const [key,label] of Object.entries(names)) {
      const b = button(label,key,() => actions.tab(key)); b.setAttribute('aria-pressed',String(key === state.tab)); tabs.append(b);
    }
    toolbar.append(tabs,bind); fragment.append(toolbar);
    const empty = t('No attributable usage in this period','此周期暂无可归属的用量');
    if (state.tab === 'models') {
      const models = r.models;
      const columns = [['pct',t('Est. usage','估算消耗')],['input',t('Input tokens','总输入 Token')],
        ['output',t('Output tokens','输出 Token')],['hit',t('Cache hit','缓存率')],['usd',t('API cost','等效费用')]];
      const headers = columns.map(([key,label])=>{
        const b = button(label,'sort-'+key,()=>{
          state.desc = state.sort===key ? !state.desc : true;
          state.sort = key; sortRows();
        });
        b.setAttribute('aria-description',t('Sortable','可排序')); return b;
      });
      const box = table(names.models,[t('Model','模型名称'),...headers,t('Quota value','等效额度')],
        models.map(m=>{
          const cell = el('div',estimated(m.pct,m.alternatePct),'cqa-meter');
          if (present(m.pct)) cell.append(meter(m.pct,m.label));
          const q = el('span',span(m.quote.value,m.quote.alternate,usd));
          q.title = {model:t('Model benchmark','模型独立估值'),plan:t('Plan estimate','套餐近似'),custom:t('Custom value','自定义额度'),projected:t('Published reference-plan projection','按来源的参考套餐折算')}[m.quote.basis];
          if (m.quote.value !== m.quote.alternate) q.title += ' · '+scenarioNote;
          return [m.label,cell,tok(m.input),tok(m.output),pct(m.hit),usd(m.usd)+(present(m.usd)&&!m.priced?' *':''),q];
        }),empty);
      box.classList.add('cqa-models');
      const compactSort = el('div',null,'cqa-sort');
      const choice = select(t('Sort by','排序'),'compact-sort',columns,state.sort,key=>{
        state.sort = key; state.desc = true; sortRows();
      });
      const direction = button('','sort-direction',()=>{state.desc=!state.desc;sortRows();});
      compactSort.append(choice,direction);
      const body = box.querySelector('tbody');
      const pairs = models.map((m,i)=>[m,body.rows[i]]);
      function sortRows() {
        choice.querySelector('select').value=state.sort;
        direction.textContent=state.desc ? '↓' : '↑';
        direction.setAttribute('aria-label',state.desc ? t('Sort ascending','切换为升序') : t('Sort descending','切换为降序'));
        direction.title=direction.getAttribute('aria-label');
        for (let i=0;i<headers.length;i++) {
          const th = headers[i].parentElement;
          if (columns[i][0]===state.sort) th.setAttribute('aria-sort',state.desc ? 'descending' : 'ascending');
          else th.removeAttribute('aria-sort');
        }
        pairs.sort(([a],[b])=>{
          const x=a[state.sort], y=b[state.sort];
          if (!present(x) || !present(y)) return Number(present(y))-Number(present(x));
          return (state.desc ? y-x : x-y) || a.label.localeCompare(b.label);
        });
        for (const [,row] of pairs) body.append(row);
      }
      sortRows(); fragment.append(compactSort,box);
    }
    if (state.tab === 'sessions') {
      const ordered = r.sessions;
      const pages = Math.max(1,Math.ceil(ordered.length/20)), page = Math.min(state.page,pages-1);
      fragment.append(table(names.sessions,[t('Session','会话'),t('Models','使用模型'),'Tokens',t('API cost','等效费用'),t('Est. usage','估算消耗')],
        ordered.slice(page*20,page*20+20).map(s => [s.title || t('Title unavailable','标题不可用'),s.models.map(m=>m.model).join(', ') || '—',tok(s.totalTokens),usd(s.cost.knownUsd)+(s.cost.completeness==='complete'?'':' *'),estimated(s.pct,s.alternatePct)]),empty));
      if (pages > 1) {
        const prev = button('←','previous',()=>actions.page(page-1)), next = button('→','next',()=>actions.page(page+1));
        prev.disabled = !page; next.disabled = page+1 >= pages;
        prev.setAttribute('aria-label',t('Previous page','上一页')); next.setAttribute('aria-label',t('Next page','下一页'));
        const nav = el('div',null,'cqa-pages'); nav.append(prev,(page+1)+' / '+pages,next); fragment.append(nav);
      }
    }
    if (state.tab === 'forecast') {
      fragment.append(table(names.forecast,[t('Model','模型'),t('Cache hit','缓存率'),t('Output share','输出占比'),t('USD / 1M','美元 / 百万 Token'),t('Remaining tokens','可用 Token')],
        r.models.map(m=>[m.label,pct(m.hit),pct(m.total>0 && present(m.output)?100*m.output/m.total:null),usd(m.priced && m.total>0 ? m.usd*1e6/m.total : null),span(m.forecast,m.alternateForecast,tok)]),empty));
    }
    if (state.tab === 'trend') {
      const maxima = Object.fromEntries(['tokens','usd','pct','value'].map(key =>
        [key,Math.max(0,...r.trend.map(d=>d[key]).filter(present))]));
      function trendCell(day,key,text) {
        const cell = el('div',text,'cqa-meter');
        if (present(day[key]) && maxima[key] > 0) {
          const bar = meter(100*day[key]/maxima[key],key);
          bar.setAttribute('aria-hidden','true'); cell.append(bar);
        }
        return cell;
      }
      fragment.append(table(names.trend,[t('Date','日期'),'Tokens',t('API cost','等效费用'),t('Est. usage','估算消耗'),t('Daily quota value','当日周额度估值')],
        r.trend.map(d=>[d.date,trendCell(d,'tokens',tok(d.tokens)),trendCell(d,'usd',usd(d.usd)+(present(d.usd)&&!d.priced?' *':'')),
          trendCell(d,'pct',estimated(d.pct,d.alternatePct)),trendCell(d,'value',usd(d.value))]),empty));
    }
    fragment.append(scope);
  }
  root.replaceChildren(fragment);
  if (offset) root.querySelector('.cqa-scroll')?.scrollTo(...offset);
  if (oldFocus) root.querySelector('[data-key="'+CSS.escape(oldFocus)+'"]')?.focus({preventScroll:true});
}


export function activate(ctx) {
  const views = new Set();
  let data = {}, external = null, publicStop, frame, clock, epoch = 0, dead = false, reading = false;
  const reports = new Map();
  let refills = new Map(), lastLimits;
  function redraw() {
    if (frame != null || dead) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      let deadline = Infinity;
      for (const view of views) if (view.visible) {
        const end = draw(view).expires;
        if (end && end > Date.now()) deadline = Math.min(deadline,end);
      }
      clearTimeout(clock);
      if (present(deadline)) clock = setTimeout(redraw,Math.max(1,deadline-Date.now()));
    });
  }
  const store = observe(ctx,(next,reset) => {
    reports.clear();
    if (reset) { lastLimits = null; refills.clear(); }
    if (next.limits !== lastLimits && next.limits?.availability === 'available') {
      lastLimits = next.limits;
      refills = observeRefills(refills,lastLimits.rows,Date.now());
    }
    data = next;
    if (reset) for (const v of views) {
      v.state.accountId = ''; v.state.shared = false; v.state.page = 0;
      v.root.replaceChildren();
    }
    if (!dead) redraw();
  });
  function draw(v) {
    const settings = external?.settings || fallback;
    const key = JSON.stringify([v.state.period,v.state.accountId,v.state.shared]);
    let r = reports.get(key);
    const now = Date.now();
    if (!r || r.expires <= now) {
      r = analyze(data,external?.cache,settings,{...v.state,now,refills,offline:external?.issue === 'offline'});
      reports.set(key,r);
    }
    const identity = JSON.stringify([r.account?.accountId,settings.plan,r.window?.end,refills.get(r.account?.accountId)?.fullAt]);
    if (v.identity !== identity) {
      v.identity = identity;
      if (v.state.shared) { v.state.shared = false; return draw(v); }
    }
    v.state.source = v.source;
    v.state.usageUpdated = data.usage?.availability === 'available' ? data.usage.collectedAt : null;
    render(v.root,v.state,r,external,settings,v.actions,v.compact);
    return r;
  }
  function receive(value) {
    if (!value?.settings || dead) return;
    external = value; reports.clear();
    for (const v of views) v.state.backendError = false;
    redraw();
  }
  function demand() {
    const visible = [...views].filter(v=>v.visible);
    store.setLevel(visible.some(v=>!v.compact) ? 2 : visible.length ? 1 : 0);
    if (!visible.length) {
      epoch++; publicStop?.(); publicStop = null; clearTimeout(clock); cancelAnimationFrame(frame); frame = null;
      external = null; reading = false; for (const v of views) v.state.busy = false; return;
    }
    if (!publicStop) {
      const token = ++epoch;
      publicStop = ctx.backend.subscribe(receive);
      void ctx.backend.call('status').then(value=>{if(token===epoch && !external) receive(value);}).catch(()=>{
        if (token===epoch) { for (const v of views) v.state.backendError = true; redraw(); }
      });
    }
    redraw();
  }
  const locale = new MutationObserver(redraw);
  locale.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  function dispose() {
    dead = true; epoch++; locale.disconnect(); store.dispose(); publicStop?.();
    clearTimeout(clock); cancelAnimationFrame(frame);
    for (const v of views) v.root.remove();
    views.clear();
  }
  ctx.onDispose(dispose);
  return {
    mount(container,context) {
      const root = el('section',null,'cqa');
      const state = {tab:'models',period:'cycle',sort:'pct',desc:true,page:0,accountId:'',shared:false};
      const view = {root,state,visible:false,compact:context.surface==='home',source:context.source};
      function change(field,value) {
        state[field]=value;
        if (view.visible) redraw();
      }
      view.actions = {
        tab: v=>change('tab',v), page: v=>change('page',v), pool:v=>change('shared',v),
        account(v) { state.shared = false; change('accountId',v); },
        period(v) { state.page = 0; change('period',v); },
        async refresh() {
          if (reading) return;
          const token = epoch;
          reading = true;
          for (const v of views) v.state.busy = true;
          redraw();
          try { const value = await ctx.backend.call('refresh'); if (token===epoch) receive(value); }
          catch { if (token===epoch) for (const v of views) v.state.backendError = true; }
          finally { if (token===epoch) { reading=false; for (const v of views) v.state.busy=false; redraw(); } }
        }
      };
      views.add(view); container.append(root);
      function update(next) {
        if (!views.has(view)) return;
        if (next.source !== view.source) { view.source = next.source; store.reset(); }
        const visible = next.visible !== false;
        if (view.visible !== visible) {
          view.visible = visible;
          if (!visible) { state.accountId=''; state.shared=false; root.replaceChildren(); }
          demand();
        }
      }
      update(context);
      return { update, dispose() { views.delete(view); root.remove(); demand(); } };
    }
  };
}
