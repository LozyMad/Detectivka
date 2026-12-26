'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs/promises');
const {fork}=require('node:child_process');
const {once}=require('node:events');
const {randomUUID}=require('node:crypto');
const {chromium}=require(process.env.ONBOARDING_PLAYWRIGHT||'playwright');
test('real first/replay, mobile refresh, skips, privacy, super-admin report and responsive dashboard',{timeout:150000},async t=>{
  const db=path.join(os.tmpdir(),'onboarding-funnel-'+randomUUID()+'.sqlite');
  const app=fork(path.join(__dirname,'test-helpers/landing-server.cjs'),[],{env:{
    NODE_ENV:'test',SQLITE_DB_PATH:db,SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,ONBOARDING_ANALYTICS_FIXTURE:'1'
  }});
  const exit=once(app,'exit');
  t.after(async()=>{if(app.connected)app.disconnect();await exit;await fs.unlink(db).catch(e=>{if(e.code!=='ENOENT')throw e;});});
  const [{url,admin,staff}]=await Promise.race([once(app,'message'),exit.then(()=>{throw Error('test server failed');})]);
  const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined,headless:true});
  t.after(()=>browser.close());
  const vendor=process.env.ROOM_ACTIVITY_VENDOR;
  assert.equal(require(path.join(vendor,'bootstrap/package.json')).version,'5.1.3');
  assert.equal(require(path.join(vendor,'@fortawesome/fontawesome-free/package.json')).version,'6.0.0');
  const vendors=new Map([
    ['https://cdn.jsdelivr.net/npm/bootstrap@5.1.3/dist/css/bootstrap.min.css',['bootstrap/dist/css/bootstrap.min.css','text/css']],
    ['https://cdn.jsdelivr.net/npm/bootstrap@5.1.3/dist/js/bootstrap.bundle.min.js',['bootstrap/dist/js/bootstrap.bundle.min.js','application/javascript']],
    ['https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css',['@fortawesome/fontawesome-free/css/all.min.css','text/css']]
  ]);
  for(const name of ['fa-brands-400','fa-regular-400','fa-solid-900','fa-v4compatibility'])for(const ext of ['woff2','ttf'])
    vendors.set('https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/webfonts/'+name+'.'+ext,['@fortawesome/fontawesome-free/webfonts/'+name+'.'+ext,ext==='woff2'?'font/woff2':'font/ttf']);
  const calls=[];
  async function context(viewport,extra={}){
    const c=await browser.newContext({baseURL:url,viewport,reducedMotion:'reduce',...extra});
    t.after(()=>c.close());
    await c.route('**/*',async r=>{
      const target=r.request().url();
      if(target.startsWith(url+'/'))return r.continue();
      const p=vendors.get(target);
      if(!p)return r.abort();
      return r.fulfill({path:path.join(vendor,p[0]),contentType:p[1],headers:{'Access-Control-Allow-Origin':'*'}});
    });
    c.on('request',r=>{
      if(r.url()===url+'/api/player/onboarding-events')calls.push((async()=>({headers:await r.allHeaders(),body:r.postDataJSON()}))());
    });
    return c;
  }
  async function register(c,label){
    const p=await c.newPage();p.setDefaultTimeout(15000);await p.goto('/register?demo=window-case');
    await p.waitForSelector('[data-form=register]');
    const data={username:'Synthetic detective',email:label+'-'+randomUUID()+'@example.test',password:'trial-password',confirm_password:'trial-password',phone:'+12025550101'};
    for(const [name,value]of Object.entries(data))await p.fill('[data-form=register] [name='+name+']',value);
    await p.check('[name=accept_terms]');await p.check('[name=accept_personal]');await p.click('[data-form=register] [type=submit]');
    await p.waitForURL('**/profile?demo=window-case');await p.locator('.player-guide[data-step="1"]').waitFor();return p;
  }
  const main=await context({width:1366,height:900}), page=await register(main,'desktop');
  const guide=page.locator('.player-guide');
  async function next(p,step){
    const g=p.locator('.player-guide');await g.locator('.player-guide__next').click();
    await p.locator('.player-guide[data-step="'+step+'"]').waitFor();
  }
  await next(page,2);await next(page,3);await guide.locator('.player-guide__next').click();
  await page.locator('#player-dialog[open][data-case-id=window-case]').waitFor();
  await page.locator('[data-action=replay-onboarding]').click();
  await page.locator('.player-guide[data-step="1"]').waitFor();await next(page,2);
  await guide.locator('.player-guide__skip').click();await guide.waitFor({state:'detached'});
  const mobile=await context({width:390,height:844}), mp=await register(mobile,'mobile');
  await mp.locator('.player-guide-mobile-intro[open]').waitFor();await mp.waitForTimeout(300);
  await mp.reload();await mp.locator('.player-guide[data-step="1"]').waitFor();
  await next(mp,2);await mp.locator('.player-guide__skip').click();
  await mp.locator('.player-guide').waitFor({state:'detached'});
  const tablet=await context({width:900,height:1000}), tp=await register(tablet,'tablet');
  await tp.locator('.player-guide__skip').click();
  await tp.locator('.player-guide').waitFor({state:'detached'});
  const beforePrivacy=calls.length;
  const dnt=await context({width:1366,height:900},{extraHTTPHeaders:{DNT:'1'}});
  await dnt.addInitScript(()=>Object.defineProperty(navigator,'doNotTrack',{value:'1'}));
  const dp=await register(dnt,'dnt');await next(dp,2);await dp.locator('.player-guide__skip').click();
  const gpc=await context({width:390,height:844});
  await gpc.addInitScript(()=>Object.defineProperty(navigator,'globalPrivacyControl',{value:true}));
  const gp=await register(gpc,'gpc');await next(gp,2);await gp.locator('.player-guide__skip').click();
  const disabled=await context({width:1366,height:900});
  await disabled.addInitScript(()=>localStorage.setItem('detektum.disableMetrics','1'));
  const op=await register(disabled,'disabled');await next(op,2);await op.locator('.player-guide__skip').click();
  await page.waitForTimeout(500);
  assert.equal(calls.length,beforePrivacy);
  const observed=await Promise.all(calls);
  for(const {body,headers}of observed){
    assert.deepEqual(Object.keys(body).sort(),['device','event','mode']);
    assert.equal(headers.cookie,undefined);assert.equal(headers.authorization,undefined);assert.equal(headers.referer,undefined);
    assert.equal(headers.origin,url);
  }
  const api='/api/player/admin/manage/onboarding-funnel';
  assert.equal((await main.request.get(api+'?days=all')).status(),401);
  assert.equal((await main.request.get(api+'?days=all',{headers:{Authorization:'Bearer '+staff}})).status(),403);
  const report=async suffix=>{const r=await main.request.get(api+suffix,{headers:{Authorization:'Bearer '+admin}});assert.equal(r.status(),200);assert.equal(r.headers()['cache-control'],'no-store');return r.json();};
  const get=(data,mode,device)=>data.groups.find(g=>g.mode===mode&&g.device===device).counts;
  const all=await report('?days=all');
  assert.deepEqual(get(all,'first','desktop'),{step1:1,step2:1,step3:1,dossier_cta:1,dossier_open:1,skip1:0,skip2:0,skip3:0});
  assert.deepEqual(get(all,'replay','desktop'),{step1:1,step2:1,step3:0,dossier_cta:0,dossier_open:0,skip1:0,skip2:1,skip3:0});
  assert.deepEqual(get(all,'first','mobile'),{step1:1,step2:1,step3:0,dossier_cta:0,dossier_open:0,skip1:0,skip2:1,skip3:0});
  assert.deepEqual(get(all,'first','tablet'),{step1:1,step2:0,step3:0,dossier_cta:0,dossier_open:0,skip1:1,skip2:0,skip3:0});
  assert.deepEqual(get(await report('?from=2020-01-01&to=2020-01-01'),'first','desktop'),{step1:0,step2:0,step3:0,dossier_cta:0,dossier_open:0,skip1:0,skip2:0,skip3:0});
  const anon=await context({width:1366,height:900});
  const endpoint='/api/player/onboarding-events';
  for(const [extra,status]of [[{DNT:'1'},204],[{'Sec-GPC':'1'},204],[{Cookie:'unwanted=1'},403],[{Origin:'https://example.invalid'},403],[{Referer:url+'/profile'},403]]){
    assert.equal((await anon.request.post(endpoint,{headers:{Origin:url,...extra},data:{event:'step1',mode:'replay',device:'mobile'}})).status(),status);
  }
  assert.equal((await anon.request.post(endpoint,{headers:{Origin:url},data:{event:'step1',mode:'first',device:'desktop',account:'forbidden'}})).status(),400);
  assert.equal(get(await report('?days=all'),'replay','mobile').step1,0);
  const adminContext=await context({width:1920,height:1030});
  await adminContext.addInitScript(token=>{localStorage.setItem('token',token);localStorage.setItem('user',JSON.stringify({id:1,is_admin:true,admin_level:'super_admin',username:'Fixture admin'}));},admin);
  const ap=await adminContext.newPage();await ap.goto('/admin#analytics');
  const card=ap.locator('#onboarding-funnel-card');await card.waitFor({timeout:20000});
  assert.match(await card.innerText(),/Первое прохождение/);assert.match(await card.innerText(),/Открыли досье/);
  await ap.evaluate(()=>document.fonts.ready);
  await ap.screenshot({path:path.join(__dirname,'..','output','onboarding-funnel-admin-desktop.png')});
  await card.locator('[data-onboarding-mode=replay]').click();
  assert.match(await card.innerText(),/Пропустили: на первом шаге — 0, на втором — 1/);
  await card.locator('[data-onboarding-mode=first]').click();
  await ap.setViewportSize({width:390,height:844});await ap.waitForTimeout(300);
  const b=await card.boundingBox();assert.ok(b.x>=0&&b.x+b.width<=392);
  assert.ok(await ap.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await card.evaluate(el=>{el.scrollIntoView({block:'start'});let parent=el.parentElement;while(parent&&parent!==document.body){if(parent.scrollHeight>parent.clientHeight+1&&/auto|scroll/.test(getComputedStyle(parent).overflowY)){parent.scrollTop-=95;return;}parent=parent.parentElement;}window.scrollBy(0,-95);});
  await ap.waitForTimeout(100);
  await ap.screenshot({path:path.join(__dirname,'..','output','onboarding-funnel-admin-mobile.png')});
  await ap.locator('#demo-funnel select').selectOption('all');await card.waitFor();
  await ap.locator('#demo-funnel select').selectOption('custom');await card.waitFor();
  await ap.locator('#demo-funnel-to').fill('2020-01-01');
  await ap.locator('#demo-funnel-from').fill('2020-01-01');
  await card.waitFor();await card.getByText('За выбранный период пока нет событий.',{exact:false}).waitFor();
});
