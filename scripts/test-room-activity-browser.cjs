'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {randomUUID}=require('node:crypto');
const {chromium}=require(process.env.ROOM_ACTIVITY_PLAYWRIGHT||'playwright');
test('synthetic real HTTP and desktop/mobile game page: consent, actual tab/input, admin timeline', {timeout:120000},async t=>{
  process.env.NODE_ENV='test';process.env.DB_TYPE='sqlite';process.env.PLAYER_LOCAL_MODE='0';
  process.env.ROOM_ACTIVITY_ANALYTICS='1';process.env.ROOM_ACTIVITY_TEST_ROOM_ID='1';process.env.ROOM_ACTIVITY_NOTICE_BEFORE='2099-01-01T00:00:00Z';
  process.env.JWT_SECRET=randomUUID();
  const dbPath=path.join(__dirname,'..','backend','room-activity-fixture-'+randomUUID()+'.sqlite');
  process.env.SQLITE_DB_PATH=dbPath;
  const express=require('express'),database=require('../backend/config/database');
  const {cabinet,demoFunnel}=require('../backend/services/playerRuntime');
  await database.init();await cabinet.init();await demoFunnel.init();
  await require('../backend/services/roomActivityRuntime').init();
  await database.query("INSERT INTO scenarios(id,name,created_by) VALUES(9001,'Synthetic QA',1)");
  await database.query("INSERT INTO questions(scenario_id,question_text,is_active,question_order) VALUES(9001,'QA answer?',TRUE,1)");
  await database.query("INSERT INTO player_products(id,scenario_id,title,description,cover,price,duration_seconds,difficulty,max_attempts,published) VALUES('window-case',9001,'Synthetic QA','Fixture','/assets/home/window-case-demo.webp',0,2700,2,3,1)");
  const app=express();app.use(express.json());
  app.use('/api/player',require('../backend/routes/player'));
  app.use('/api/game',require('../backend/routes/game'));
  app.use('/api/room',require('../backend/routes/roomPublic'));
  app.use('/api/scenarios',require('../backend/routes/scenarios'));
  app.use('/api/questions',require('../backend/routes/questions'));
  app.use('/api/applications',require('../backend/routes/applications'));
  app.use('/api/choices',require('../backend/routes/choices'));
  app.use('/api/auth',require('../backend/routes/auth'));
  app.use('/api/admin',require('../backend/routes/admin'));
  app.use('/api/rooms',require('../backend/routes/room'));
  app.use('/api/super-admin',require('../backend/routes/superAdmin'));
  const frontend=path.join(__dirname,'..','frontend');
  app.use(express.static(frontend));
  app.get(['/profile','/register','/account','/history','/catalog','/room','/account-login','/room-result'],(_q,res)=>res.sendFile(path.join(frontend,'player.html')));
  app.get('/game',(_q,res)=>res.sendFile(path.join(frontend,'game.html')));
  app.get('/admin',(_q,res)=>res.sendFile(path.join(frontend,'admin.html')));
  app.use((err,_q,res,_next)=>{res.status(err.status||500).json({error:err.status?err.message:'fixture error'});});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const url='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.ROOM_ACTIVITY_CHROME||undefined,headless:true});
  t.after(async()=>{await browser.close();server.closeAllConnections();server.close();await new Promise(resolve=>database.db.close(resolve));});
  const vendor=process.env.ROOM_ACTIVITY_VENDOR;
  if(!vendor)throw new Error('Provide verified local Bootstrap 5.1.3 and FontAwesome 6.0.0 node_modules via ROOM_ACTIVITY_VENDOR');
  assert.equal(require(path.join(vendor,'bootstrap/package.json')).version,'5.1.3');
  assert.equal(require(path.join(vendor,'@fortawesome/fontawesome-free/package.json')).version,'6.0.0');
  const vendorUrls=new Map([
    ['https://cdn.jsdelivr.net/npm/bootstrap@5.1.3/dist/css/bootstrap.min.css',['bootstrap/dist/css/bootstrap.min.css','text/css']],
    ['https://cdn.jsdelivr.net/npm/bootstrap@5.1.3/dist/js/bootstrap.bundle.min.js',['bootstrap/dist/js/bootstrap.bundle.min.js','application/javascript']],
    ['https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css',['@fortawesome/fontawesome-free/css/all.min.css','text/css']]
  ]);
  for(const name of ['fa-brands-400','fa-regular-400','fa-solid-900','fa-v4compatibility'])for(const ext of ['woff2','ttf']){
    vendorUrls.set('https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/webfonts/'+name+'.'+ext,['@fortawesome/fontawesome-free/webfonts/'+name+'.'+ext,ext==='woff2'?'font/woff2':'font/ttf']);
  }
  async function localRoutes(context){
    await context.route('**/*',async route=>{
      const target=route.request().url();
      if(target.startsWith(url+'/'))return route.continue();
      const entry=vendorUrls.get(target);
      if(!entry)return route.abort();
      return route.fulfill({path:path.join(vendor,entry[0]),contentType:entry[1],headers:{'Access-Control-Allow-Origin':'*'}});
    });
  }
  const context=await browser.newContext({baseURL:url,viewport:{width:1920,height:1030}});
  await localRoutes(context);
  const register=async c=>{
    const r=await c.request.post('/api/player/register',{data:{username:'Synthetic detective',email:'qa-'+randomUUID()+'@example.test',password:'trial-password',confirm_password:'trial-password',phone:'+12025550101',accept_terms:true,accept_personal:true,consent_version:'player-legal-2026-12-19-v1'}});
    assert.equal(r.status(),201);return r.json();
  };
  const response=await register(context);
  const page=await context.newPage();page.setDefaultTimeout(15000);
  await page.goto('/profile');
  const banner=page.locator('#roomActivityConsent');
  await banner.getByRole('button',{name:'Не разрешать'}).waitFor();
  assert.equal(await banner.evaluate(e=>e.tagName==='DIALOG'&&e.open),true);
  assert.equal(await banner.getByRole('checkbox').isChecked(),false);
  assert.equal(await banner.getByRole('button',{name:'Подтвердить',exact:true}).isDisabled(),true);
  await page.evaluate(()=>document.fonts.ready);
  const desktopBox=await banner.boundingBox();
  assert.ok(desktopBox.width<=521&&Math.abs(desktopBox.x+(desktopBox.width/2)-960)<=2);
  assert.ok(Math.abs(desktopBox.y+(desktopBox.height/2)-515)<=2);
  await page.screenshot({path:path.join(__dirname,'..','output','room-activity-modal-desktop.png')});
  await page.keyboard.press('Escape');assert.equal(await banner.evaluate(e=>e.open),true);
  await page.mouse.click(5,5);assert.equal(await banner.evaluate(e=>e.open),true);
  for(let i=0;i<6;i++){await page.keyboard.press('Tab');assert.ok(await banner.evaluate(e=>e===document.activeElement||e.contains(document.activeElement)||document.activeElement===document.body));}
  await page.setViewportSize({width:390,height:844});await page.waitForTimeout(200);
  const noticeBox=await banner.boundingBox();assert.ok(noticeBox.x>=0&&noticeBox.x+noticeBox.width<=391);
  assert.ok(noticeBox.y>=0&&noticeBox.y+noticeBox.height<=845);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.screenshot({path:path.join(__dirname,'..','output','room-activity-modal-mobile.png')});
  await page.setViewportSize({width:320,height:480});
  const small=await banner.boundingBox();assert.ok(small.height<=480&&small.y>=0);
  await page.setViewportSize({width:1366,height:900});
  await banner.getByRole('button',{name:'Не разрешать'}).click();
  await page.locator('[data-room-activity-settings]').waitFor({state:'attached'});
  await page.reload();await page.locator('[data-room-activity-settings]').waitFor({state:'attached'});
  let saved=await (await context.request.get('/api/player/room-activity-consent')).json();
  assert.equal(saved.granted,false);assert.equal(saved.decided,true);
  await page.goto('/player-privacy.html#room-activity');
  await banner.getByRole('checkbox').waitFor();assert.equal(await banner.evaluate(e=>e.tagName),'ASIDE');
  await banner.getByRole('checkbox').check();await banner.getByRole('button',{name:'Подтвердить',exact:true}).click();
  await banner.getByRole('button',{name:'Отключить игровую статистику'}).waitFor();
  const acceptedContext=await browser.newContext({baseURL:url,viewport:{width:390,height:844}});
  await localRoutes(acceptedContext);await register(acceptedContext);
  const acceptedPage=await acceptedContext.newPage();await acceptedPage.goto('/profile');
  const acceptedModal=acceptedPage.locator('#roomActivityConsent[open]');await acceptedModal.waitFor();
  await acceptedModal.getByRole('checkbox').check();
  await acceptedModal.getByRole('button',{name:'Подтвердить',exact:true}).click();
  await acceptedModal.waitFor({state:'detached'});
  assert.equal((await (await acceptedContext.request.get('/api/player/room-activity-consent')).json()).granted,true);
  await acceptedPage.reload();await acceptedPage.locator('[data-room-activity-settings]').waitFor({state:'attached'});
  assert.equal(await acceptedModal.count(),0);await acceptedContext.close();
  const created=await context.request.post('/api/player/games',{data:{product_id:'window-case',team_name:'Synthetic room',request_key:randomUUID()}});
  assert.equal(created.status(),201);const identity=await created.json();
  const id=identity.room.id;assert.equal(id,1);
  // Same game entry method as cabinet; no production account or real scenario.
  await page.goto('/profile');
  await page.evaluate(data=>window.gameSession.saveLogin(data),identity);
  await page.goto('/game');
  await page.waitForFunction(()=>window.roomActivity&&window.gameSession?.storage.getItem('token'));
  await page.waitForTimeout(1000);
  const headers={Authorization:'Bearer '+identity.token};
  const config=await (await context.request.get('/api/player/room-activity-config',{headers})).json();
  assert.equal(config.granted,true);assert.equal(config.enabled,true);
  const start=await context.request.post('/api/player/games/'+identity.cabinet_run.id+'/control',{data:{action:'start'}});
  assert.equal(start.status(),200);
  await database.query('UPDATE rooms SET questions_delay_seconds=0,halfway_paused=TRUE WHERE id=$1',[id]);
  // An old undecided account with a running room must be able to return and play.
  const activeContext=await browser.newContext({baseURL:url,viewport:{width:390,height:844}});
  await localRoutes(activeContext);await register(activeContext);
  const join=await activeContext.request.post('/api/player/invite/join',{data:{invite_token:identity.shared_access.invite_path.split('#')[1]}});
  assert.equal(join.status(),200);const joined=await join.json();
  const activePage=await activeContext.newPage();await activePage.goto('/profile');
  await activePage.locator('[data-room-activity-settings]').waitFor({state:'attached'});
  assert.equal(await activePage.locator('#roomActivityConsent[open]').count(),0);
  await activePage.evaluate(data=>window.gameSession.saveLogin(data),joined);await activePage.goto('/game');
  await activePage.locator('[data-room-activity-settings]').waitFor({state:'attached'});
  assert.equal(await activePage.locator('#roomActivityConsent[open]').count(),0);
  assert.equal(await activePage.locator('[data-room-activity-settings]').getAttribute('target'),'_blank');
  await activeContext.close();
  await page.reload();
  await page.waitForFunction(()=>window.roomActivity);
  try {await page.locator('#gameTutorial[open]').waitFor({timeout:3000});await page.locator('#gameTutorialSkip').click();await page.locator('#gameTutorial[open]').waitFor({state:'detached'});}catch(e){if(await page.locator('#gameTutorial[open]').count())throw e;}
  const activity=()=>database.query('SELECT event_type,detail FROM room_activity_events WHERE room_id=$1',[id]);
  await page.waitForFunction(()=>document.querySelector('#questions-tab'),null,{timeout:10000});
  for(const viewport of [{width:1366,height:900},{width:390,height:844}]){
    await page.setViewportSize(viewport);
    // The real game tab handler, rather than a synthetic POST.
    await page.locator('#questions-tab').evaluate(e=>e.click());
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#roomActivityConsent').count(),0);
    const width=await page.evaluate(()=>document.documentElement.scrollWidth);console.log('fixture viewport',viewport.width,width);assert.ok(width<=viewport.width+2);
  }
  await page.waitForTimeout(1000);
  assert.ok((await activity()).rows.some(x=>x.event_type==='tab_open'&&x.detail==='questions'));
  // An actual input event, without revealing its contents to telemetry.
  const answered=page.waitForResponse(r=>r.url().endsWith('/api/player/room-activity')&&r.request().postDataJSON().event==='answer_first');
  const field=page.locator('#questionsList .answer-input').first();await field.click();await field.fill('synthetic confidential answer');
  assert.equal((await answered).status(),204);
  assert.equal((await activity()).rows.filter(x=>x.event_type==='answer_first').length,1);
  assert.doesNotMatch(JSON.stringify((await activity()).rows),/confidential answer/);
  const admin=require('../backend/middleware/auth').generateToken({id:1});
  const roomUrl='/api/player/admin/manage/rooms/'+id;
  assert.equal((await context.request.get(roomUrl,{headers})).status(),403);
  const adminResponse=await context.request.get(roomUrl,{headers:{Authorization:'Bearer '+admin}});
  assert.equal(adminResponse.status(),200);
  assert.equal(adminResponse.headers()['cache-control'],'no-store');
  const result=await adminResponse.json();assert.ok(result.activity.items.some(x=>x.type==='tab_open'&&x.participant===1));
  assert.equal(result.activity.participants[0].account_id,response.account.id);
  const adminContext=await browser.newContext({baseURL:url,viewport:{width:1366,height:900}});
  await localRoutes(adminContext);
  await adminContext.addInitScript(token=>{localStorage.setItem('token',token);localStorage.setItem('user',JSON.stringify({id:1,is_admin:true,admin_level:'super_admin',username:'Fixture admin'}));},admin);
  const adminPage=await adminContext.newPage();await adminPage.goto('/admin#games/'+id);
  const timeline=adminPage.getByRole('heading',{name:'Хронология игры'}).locator('..');
  await timeline.waitFor({timeout:20000});assert.ok(await timeline.getByRole('cell',{name:'Участник 1',exact:true}).count());
  await timeline.screenshot({path:path.join(__dirname,'..','output','room-activity-timeline-desktop.png')});
  await adminPage.setViewportSize({width:390,height:844});
  const timelineBox=await timeline.boundingBox();
  assert.ok(timelineBox.x>=-1&&timelineBox.x+timelineBox.width<=392);
  await timeline.screenshot({path:path.join(__dirname,'..','output','room-activity-timeline-mobile.png')});
  await adminContext.close();
  const key=randomUUID().replaceAll('-','');
  assert.equal((await context.request.post('/api/player/room-activity',{headers:{...headers,DNT:'1'},data:{event:'tab_open',tab:'board',key,consent:true}})).status(),204);
  assert.equal((await activity()).rows.some(x=>x.detail==='board'),false);
  const guest=await browser.newContext({baseURL:url});
  await localRoutes(guest);
  assert.equal((await (await guest.request.get('/api/player/room-activity-config',{headers})).json()).enabled,false);
  await guest.request.post('/api/player/room-activity',{headers,data:{event:'tab_open',tab:'board',key,consent:true}});
  assert.equal((await activity()).rows.some(x=>x.detail==='board'),false);
  // Actual opt-out on policy page persists and blocks the server.
  await page.goto('/player-privacy.html#room-activity');
  await banner.getByRole('button',{name:'Отключить игровую статистику'}).click();
  await banner.getByRole('checkbox').waitFor();
  saved=await (await context.request.get('/api/player/room-activity-consent')).json();assert.equal(saved.granted,false);
  await context.request.post('/api/player/room-activity',{headers,data:{event:'tab_open',tab:'board',key,consent:true}});
  assert.equal((await activity()).rows.some(x=>x.detail==='board'),false);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:path.join(__dirname,'..','output','room-activity-consent-mobile.png')});
  await page.setViewportSize({width:1366,height:900});
  await page.screenshot({path:path.join(__dirname,'..','output','room-activity-consent-desktop.png')});
  // Newly registered users do not get an extra prompt; choice defaults off.
  process.env.ROOM_ACTIVITY_NOTICE_BEFORE='2000-01-01T00:00:00Z';
  const newcomer=await browser.newContext({baseURL:url,viewport:{width:390,height:844}});
  await localRoutes(newcomer);
  await register(newcomer);const np=await newcomer.newPage();await np.goto('/profile');
  await np.locator('[data-room-activity-settings]').waitFor({state:'attached'});
  assert.equal(await np.locator('#roomActivityConsent').count(),0);
  const nc=await (await newcomer.request.get('/api/player/room-activity-consent')).json();
  assert.equal(nc.decided,false);assert.equal(nc.granted,false);assert.equal(nc.show_notice,false);
  await newcomer.close();
  process.env.ROOM_ACTIVITY_ANALYTICS='0';
  assert.equal((await (await context.request.get('/api/player/room-activity-config',{headers})).json()).enabled,false);
  await guest.close();await context.close();
});
