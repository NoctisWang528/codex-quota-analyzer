'use strict';
// Isolated end-to-end fixture with the host's real installer, preload, trusted
// module loader, data projections, Electron backend and preset styles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const electron = require('electron');
const {app,BrowserWindow,ipcMain,session,protocol,utilityProcess} = electron;
const root = path.resolve(process.env.TOKEN_MONITOR_ROOT);
const archive = path.resolve(process.argv[2]);
const id = 'codex-quota-analyzer', ref = id+'/analysis';
const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'cqa-runtime-'));
const {createPluginRuntime,registerPluginScheme} = require(path.join(root,'src/electron/plugins/runtime'));
const {THEME_PRESETS,themeCssVarEntries} = require(path.join(root,'src/electron/renderer/themePresets'));
app.setPath('userData',path.join(scratch,'profile'));
registerPluginScheme(protocol);
let runtime;
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
const deadline = setTimeout(()=>{ console.error('Runtime check timed out'); app.exit(1); },90000);

async function check() {
  let source = 'fixture', selectedFile = archive;
  let prefs = {pluginsEnabled:true,pluginStates:{},homeModuleOrder:'',pluginMainPages:[]};
  const save = patch => { prefs = {...prefs,...patch}; };
  const win = new BrowserWindow({show:false,width:700,height:780,webPreferences:{
    preload:path.join(root,'src/electron/preload.js'),sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false
  }});
  const js = expr => win.webContents.executeJavaScript(expr);
  async function wait(expr) {
    for(let i=0;i<150;i++) { if(await js(expr)) return; await pause(60); }
    throw Error('Timed out '+expr+' '+await js('document.body.innerText.slice(0,1300)'));
  }
  runtime = createPluginRuntime({electron:{BrowserWindow,ipcMain,session,utilityProcess,dialog:{
    showOpenDialog:async()=>({canceled:false,filePaths:[selectedFile]}),showMessageBox:async()=>({response:1})}},
    userDataDir:scratch,getSettings:()=>prefs,getContext:()=>({source}),businessAdapters:{sourceId:()=>source},getLocale:()=>'en',
    isMainSender:e=>e.sender===win.webContents,persistPluginStates:pluginStates=>save({pluginStates}),
    persistManagementSettings:save,applySettingsPatch:save,env:{},log:()=>{}});
  await runtime.start();
  const asset = name=>pathToFileURL(path.join(root,'src/electron/renderer',name)).href;
  const html = path.join(scratch,'fixture.html');
  fs.writeFileSync(html,'<!doctype html><html lang="en"><meta charset="utf-8"><link rel="stylesheet" href="'+asset('styles.css')+'"><link rel="stylesheet" href="'+asset('pluginViews.css')+'"><style>body{display:block;overflow:auto;padding:10px;background:rgb(var(--panel-rgb))}</style><div id="page"></div><div id="home"></div><script src="'+asset('pluginUi.js')+'"></script></html>');
  await win.loadFile(html);
  if (process.argv.includes('--upgrade')) {
    selectedFile = path.resolve(__dirname,'../codex-quota-analyzer-1.2.0.tmplugin');
    const old = await js("tokenMonitor.plugins.importPackage('file')");
    assert.equal(old.version,'1.2.0');
    await js('tokenMonitor.plugins.install('+JSON.stringify(old.token)+')');
    const settings = await js("tokenMonitor.plugins.getSettings('codex-quota-analyzer')");
    await js("tokenMonitor.plugins.updateSettings('codex-quota-analyzer',"+JSON.stringify({
      schemaVersion:settings.schemaVersion,expectedRevision:settings.revision,patch:{customUsd:145}})+")");
    selectedFile = archive;
  }
  const preview = await js("tokenMonitor.plugins.importPackage('file')");
  assert.equal(preview.id,id);assert.equal(preview.version,'1.3.0');assert.ok(preview.trustedCode);
  await js('tokenMonitor.plugins.install('+JSON.stringify(preview.token)+',{trustUpdate:true})');
  if (process.argv.includes('--upgrade')) {
    assert.equal(await js("tokenMonitor.plugins.getSettings('codex-quota-analyzer').then(s=>s.values.customUsd)"),145);
    console.log('PASS 1.2.0 to 1.3.0 package update preserves plugin settings');
  }
  assert.equal(runtime.manager.backendCount(),0);
  if (!process.argv.includes('--live')) {
    const observed = new Date().toISOString(), observedDay = observed.slice(0,10);
    const cacheDirectory = path.join(scratch,'plugin-data',id);
    fs.mkdirSync(cacheDirectory,{recursive:true});
    fs.writeFileSync(path.join(cacheDirectory,'observations-v1.json'),JSON.stringify({
      version:1,fetchedAt:observed,sourceDay:observedDay,days:[{date:observedDay,unit:'pro20',
        plans:{pro20:1000,pro5:400},models:{},policy:JSON.stringify(['v1.5','weekly','pro_x1_prolite_x4_promax_x0_8_plus_x20','composition','pro20'])}]
    }));
  }
  await js("tokenMonitor.plugins.setEnabled('codex-quota-analyzer',true)");
  await js("tokenMonitor.plugins.setDemand('page',['codex-quota-analyzer/analysis']);tokenMonitor.plugins.setDemand('home',['codex-quota-analyzer/analysis']);");
  const settings = await js("tokenMonitor.plugins.getSettings('codex-quota-analyzer')");
  await js("tokenMonitor.plugins.updateSettings('codex-quota-analyzer',"+JSON.stringify({
    schemaVersion:settings.schemaVersion,expectedRevision:settings.revision,patch:{customUsd:200,language:'en'}})+")");

  const {buildLocalUsageView} = require(path.join(root,'src/shared/providers/codex/localUsage'));
  const sample = buildLocalUsageView([{threadId:'rate-check',model:'fixture-model',observedAt:new Date().toISOString(),
    usage:{input:1000000,cacheRead:2000000,cacheWrite:0,output:100000,reasoning:30000,total:3100000}}],
    {projectsEnabled:false,pricingByModel:{'fixture-model':{inputCostPerToken:2e-6,cacheReadInputTokenCost:0.2e-6,outputCostPerToken:10e-6}}});
  assert.ok(Math.abs(sample.allTime.costUsd-3.4)<1e-6);
  assert.equal(sample.allTime.outputTokens,100000);
  assert.equal(sample.allTime.totalTokens,3100000);
  assert.equal(sample.graph.contributions[0].clients[0].tokens.reasoning,30000);
  const now=Date.now(), iso=n=>new Date(n).toISOString(), day=iso(now).slice(0,10);
  const model='gpt-6.2-astra', other='gpt-6.2-sol', foreign='auto/deepseek-v4-pro';
  const sessionRecord={client:'codex',sessionId:'s1',title:'Synthetic build session',totalTokens:10000,costUsd:100,startedAt:iso(now-3600000),lastUsedAt:iso(now-120000),
    models:{[model]:800,[other]:200,[foreign]:9000},modelCosts:{[model]:8,[other]:2,[foreign]:90},modelTokenComponents:{
      [model]:{totalTokens:800,inputTokens:200,cacheReadTokens:400,cacheWriteTokens:0,outputTokens:200},
      [other]:{totalTokens:200,inputTokens:70,cacheReadTokens:110,cacheWriteTokens:0,outputTokens:20}}};
  const period={totalTokens:10000,costUsd:100,clients:{codex:10000},models:sessionRecord.models,modelCosts:sessionRecord.modelCosts,
    clientCosts:{codex:100},clientModels:{codex:sessionRecord.models},clientModelCosts:{codex:sessionRecord.modelCosts},sessions:{one:sessionRecord}};
  const yesterday={...sessionRecord,sessionId:'s2',title:'Yesterday',costUsd:20,totalTokens:800,
    startedAt:iso(now-86400000-10000),lastUsedAt:iso(now-86400000),models:{[model]:800},
    modelCosts:{[model]:20},modelTokenComponents:{[model]:sessionRecord.modelTokenComponents[model]}};
  const allTime={...period,sessions:{one:sessionRecord,two:yesterday}};
  const stats={updatedAt:iso(now),periodWindows:{timeZone:'UTC',today:{key:day}},
    periods:{today:period,allTime},history:{daily:[{date:day,perClient:{codex:{tokens:10000,cost:100}}}]},
    limits:{providers:[{provider:'codex',source:'rpc',status:'ok',accountKey:'fixture',planLabel:'Pro',updatedAt:iso(now),windows:[{
      kind:'weekly',windowMinutes:10080,resetsAt:iso(now+4*86400000),usedPercent:30}]}]},subscriptions:[]};
  const publish = (titles,epoch)=>runtime.publishStats(stats,stats,{preferences:{sessionTitlesEnabled:titles},identityEpoch:epoch,allTime,history:stats.history,subscriptions:[]});
  publish(true,'1');
  await js("window.uiErrors=[];window.hostUi=TokenMonitorPluginUi.createHost({document,window,bridge:tokenMonitorTrustedPlugins,onError:e=>uiErrors.push(String(e))});void 0;");
  for(const surface of ['page','home']) {
    const desc=(await js("tokenMonitorTrustedPlugins.views('"+surface+"')")).views[ref];
    assert.ok(desc?.entry,'missing '+surface+' placement: '+JSON.stringify(prefs));
    await js('hostUi.mount(document.querySelector("#'+surface+'"),'+JSON.stringify(desc)+','+JSON.stringify({surface,visible:true,source:'client'})+')');
  }
  await wait("document.querySelector('#page .cqa-metrics')?.innerText.includes('15%') && document.querySelector('#home .cqa-metrics')?.innerText.includes('15%')");
  assert.equal(runtime.manager.backendCount(),1);
  await wait("document.querySelector('#page table')?.innerText.includes('gpt-6.2-astra')");
  assert.equal(await js("document.querySelectorAll('#page tbody tr').length"),2);
  assert.equal(await js("document.querySelector('#page table').innerText.includes('deepseek')"),false);
  assert.equal(await js("document.querySelector('#home .cqa-primary dd').textContent"),'15%');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#page thead th'),th=>th.textContent)"),
    ['Model','Est. usage','Input tokens','Output tokens','Cache hit','API cost','Quota value']);
  for (const surface of ['home','page']) {
    await js("document.querySelector('#"+surface+" [data-key=period-today]').click()");
    await wait("document.querySelector('#"+surface+" .cqa-primary dd')?.textContent==='5%'");
    assert.equal(await js("document.querySelector('#"+surface+" .cqa-info').children.length"),2);
  }
  if (!process.argv.includes('--live')) {
    async function setCustom(value) {
      const current = await js("tokenMonitor.plugins.getSettings('codex-quota-analyzer')");
      const update = {schemaVersion:current.schemaVersion,expectedRevision:current.revision,patch:{customUsd:value}};
      await js("tokenMonitor.plugins.updateSettings('codex-quota-analyzer',"+JSON.stringify(update)+")");
    }
    await setCustom(0);
    await wait("document.querySelector('#home .cqa-primary dd').textContent==='2.5–4%' && document.querySelector('#page .cqa-primary dd').textContent==='2.5–4%'");
    win.setSize(320,760);
    await wait("window.innerWidth===320 && document.querySelector('#page tbody tr').scrollWidth<=document.querySelector('#page tbody tr').clientWidth+1");
    assert.ok((await js("document.querySelector('#page tbody').innerText")).includes('$250–$400'));
    await setCustom(200);
    await wait("document.querySelector('#page .cqa-primary dd').textContent==='5%'");
    console.log('PASS two valuation scenarios on page and Home; custom value collapses both endpoints');
  }
  if (process.argv.includes('--live')) {
    const result = await js("tokenMonitorTrustedPlugins.call('codex-quota-analyzer','refresh')");
    assert.equal(result.issue,null);assert.ok(result.cache.days.length);
    console.log('PASS public GET in real backend: '+result.cache.mode+' through '+result.cache.sourceDay);
  }
  for (const theme of ['dark','light']) {
    const colors=THEME_PRESETS.find(t=>t.id===theme).colors;
    const vars=themeCssVarEntries(colors);
    await js('for(const {name,value} of '+JSON.stringify(vars)+'){if(value)document.documentElement.style.setProperty(name,value);else document.documentElement.style.removeProperty(name)}');
    const ink=await js("getComputedStyle(document.querySelector('.cqa')).color");
    assert.equal(ink,theme==='dark'?'rgb(236, 235, 232)':'rgb(31, 30, 28)');
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    const png=await win.webContents.capturePage();
    assert.ok(!png.isEmpty());fs.writeFileSync(path.join(scratch,theme+'.png'),png.toPNG());
  }
  const fits = "Array.from(document.querySelectorAll('#page table,#page tbody tr,#page .cqa-scroll,#page .cqa')).every(e=>e.scrollWidth<=e.clientWidth+2)";
  for (const width of [920,750,640,452,390,320]) {
    win.setSize(width,760); await wait('window.innerWidth==='+width);
    await wait(fits);
    const narrow = await js("getComputedStyle(document.querySelector('#page thead')).display==='none'");
    assert.equal(narrow,width<=720);
    if(narrow) {
      assert.equal(await js("Array.from(document.querySelector('#page tbody tr').cells).every(c=>c.getBoundingClientRect().width>0 && c.getBoundingClientRect().right<=document.querySelector('#page').getBoundingClientRect().right)"),true);
      assert.equal(await js("document.querySelector('#page tbody th').getBoundingClientRect().width>110"),true);
      assert.equal(await js("document.querySelector('#page [data-key=compact-sort]').getBoundingClientRect().width>0"),true);
    }
  }
  win.setSize(390,760);
  await wait("getComputedStyle(document.querySelector('.cqa-metrics')).gridTemplateColumns.split(' ').length===2");
  await js("window.initialQuotaRow=document.querySelector('#page tbody tr');var menu=document.querySelector('[data-key=compact-sort]');menu.value='input';menu.dispatchEvent(new Event('change'));document.querySelector('[data-key=sort-direction]').click()");
  assert.equal(await js("initialQuotaRow.isConnected"),true);
  assert.equal(await js("document.querySelector('th[aria-sort]')?.textContent.includes('Input tokens')"),true);
  await js("document.querySelector('[data-key=pool]').click();document.querySelector('[data-key=sessions]').click()");
  await wait("document.querySelector('#page table')?.innerText.includes('Synthetic build session')");
  const cells=await js("Array.from(document.querySelector('#page tbody tr').cells,c=>c.textContent)");
  assert.deepEqual(cells,['Synthetic build session','gpt-6.2-astra, gpt-6.2-sol','1K','$10','5%']);
  await js("document.querySelector('[data-key=forecast]').click()");
  await wait("document.querySelector('#page tbody td[data-label=\"Remaining tokens\"]')");
  assert.equal(await js("document.querySelectorAll('#page tbody tr').length"),2);
  assert.equal(await js("document.querySelector('#page table').innerText.includes('deepseek')"),false);
  await js("document.querySelector('[data-key=trend]').click()");
  await wait("document.querySelector('#page tbody td[data-label=\"Daily quota value\"]')");
  assert.equal(await js("document.querySelectorAll('#page tbody tr').length"),1);
  assert.deepEqual(await js("Array.from(document.querySelector('#page tbody tr:last-child').cells,c=>c.textContent).slice(1,4)"),['1K','$10','5%']);
  await js("document.querySelector('#page [data-key=period-cycle]').click()");
  await wait("document.querySelector('#page .cqa-primary dd').textContent==='15%'");
  assert.equal(await js("document.querySelectorAll('#page tbody tr').length"),4);
  console.log('PASS mixed Codex session: $10 of $100 retained across Home, model/session tables, forecast and trend');
  await js("document.querySelector('[data-key=sessions]').click()");publish(false,'2');
  await wait("document.querySelector('#page table')?.innerText.includes('Title unavailable') && !document.querySelector('#page').innerText.includes('Synthetic build session')");
  assert.equal(await js("document.querySelector('[data-key=pool]').checked"),false);
  const initialSettings=await js("tokenMonitor.plugins.getSettings('codex-quota-analyzer')");
  await js("tokenMonitor.plugins.updateSettings('codex-quota-analyzer',"+JSON.stringify({schemaVersion:1,expectedRevision:initialSettings.revision,patch:{language:'zh-CN'}})+")");
  await wait("document.querySelector('#page').innerText.includes('上次刷新')");
  await js("document.querySelector('[data-key=models]').click()");
  await wait("document.querySelector('#page tbody td[data-label=\"等效额度\"]')");
  for(const width of [452,320,920]) {
    win.setSize(width,860);await wait('window.innerWidth==='+width);await wait(fits);
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    const bounds=await js("(()=>{const b=document.querySelector('#page').getBoundingClientRect();return {x:Math.round(b.x),y:Math.round(b.y),width:Math.floor(b.width),height:Math.min(Math.floor(b.height),innerHeight-Math.ceil(b.y))}})()");
    const png=await win.webContents.capturePage(bounds);
    fs.writeFileSync(path.join(scratch,'zh-'+width+'.png'),png.toPNG());
  }
  console.log('PASS responsive desktop table and compact cards at 320–920 CSS px, seven fields visible, keyboard-operable sorting');
  source = 'next-source';
  const otherPeriod={totalTokens:40,costUsd:4,clients:{codex:40},clientCosts:{codex:4},models:{[model]:40},clientModels:{codex:{[model]:40}},clientModelCosts:{codex:{[model]:4}},sessions:{}};
  const nextStats={...stats,limits:{providers:[]},history:{daily:[]},periods:{today:otherPeriod,allTime:otherPeriod}};
  runtime.publishStats(nextStats,nextStats,{allTime:otherPeriod,history:nextStats.history,subscriptions:[]});
  await wait("document.querySelector('#page .cqa-info')?.innerText.includes('未取得重置时间')");
  await js("document.querySelector('#page [data-key=period-today]').click()");
  await wait("document.querySelector('#page .cqa-metrics')?.innerText.includes('2%') && !document.querySelector('#page').innerText.includes('Synthetic build session')");


  const current=await js("tokenMonitor.plugins.getSettings('codex-quota-analyzer')");
  await js("tokenMonitor.plugins.updateSettings('codex-quota-analyzer',"+JSON.stringify({schemaVersion:1,expectedRevision:current.revision,patch:{language:'zh-CN'}})+")");
  await wait("document.querySelector('#page').innerText.includes('上次刷新')");
  await js("hostUi.setVisibility(document.querySelector('#page'),false);hostUi.setVisibility(document.querySelector('#home'),false);");
  await wait("!document.querySelector('#page').innerText.trim()");
  assert.deepEqual(await js('uiErrors'),[]);
  await js("hostUi.unmount(document.querySelector('#page'));hostUi.unmount(document.querySelector('#home'));");
  await js("tokenMonitor.plugins.setEnabled('codex-quota-analyzer',false)");
  assert.equal(runtime.manager.backendCount(),0);
  await runtime.dispose(); runtime=null;
  console.log('PASS packaged import, real IPC, shared backend, page + Home, privacy reset, sorting, bilingual settings, dark/light presets, narrow layout and teardown');
  console.log('Theme captures: '+scratch);
}
app.whenReady().then(check).then(()=>{clearTimeout(deadline);app.exit(0);}).catch(async e=>{
  console.error(e);clearTimeout(deadline);try {await runtime?.dispose();} finally {app.exit(1);}
});

