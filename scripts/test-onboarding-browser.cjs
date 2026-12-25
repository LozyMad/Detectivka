const { test }=require('node:test');
const assert=require('node:assert/strict');
const { fork }=require('node:child_process');
const { once }=require('node:events');
const { randomUUID }=require('node:crypto');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs/promises');

test('production-mode player welcome and manual witness replay', {timeout:180000}, async t=>{
  const db=path.join(os.tmpdir(),'onboarding-'+randomUUID()+'.sqlite');
  const app=fork(path.join(__dirname,'test-helpers/landing-server.cjs'),[],{env:{
    NODE_ENV:'test',SQLITE_DB_PATH:db,SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,
  }});
  const exit=once(app,'exit');
  t.after(async()=>{if(app.connected)app.disconnect();await exit;await fs.unlink(db).catch(e=>{if(e.code!=='ENOENT')throw e;});});
  const [{url}]=await Promise.race([once(app,'message'),exit.then(()=>{throw Error('test server failed');})]);
  const {chromium}=require(process.env.ONBOARDING_PLAYWRIGHT||'playwright');
  const packedModule=process.env.ONBOARDING_PACKED_CHROMIUM&&require(process.env.ONBOARDING_PACKED_CHROMIUM);
  const packed=packedModule?.default||packedModule;
  const executablePath=packed?await packed.executablePath():process.env.BROWSER_EXECUTABLE;
  const browser=await chromium.launch({...(executablePath?{executablePath}:{channel:process.env.BROWSER_CHANNEL||'chrome'}),args:packed?.args||[]});
  t.after(()=>browser.close());
  async function context(viewport={width:1366,height:900}){
    const c=await browser.newContext({baseURL:url,viewport,reducedMotion:'reduce',extraHTTPHeaders:{DNT:'1'}});
    t.after(()=>c.close());return c;
  }
  async function register(page,email,path='/register'){
    await page.goto(path);
    await page.waitForSelector('[data-form=register]');
    for(const [name,value] of Object.entries({username:'Детектив',email,password:'trial-password',confirm_password:'trial-password',phone:'+12025550101'}))
      await page.fill('[data-form=register] [name='+name+']',value);
    await page.check('[name=accept_terms]');await page.check('[name=accept_personal]');
    await page.click('[data-form=register] [type=submit]');
  }
  const main=await context(), page=await main.newPage(), errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  // Actual public landing CTA and successful registration; fixture local_mode=false.
  await page.goto('/');await page.click('[data-demo=hero]');
  await register(page,'new@onboarding.test','/register?demo=window-case');
  await page.waitForURL('**/profile?demo=window-case');
  const guide=page.locator('.player-guide');
  await guide.waitFor();
  assert.equal((await(await main.request.get('/api/player/profile')).json()).local_mode,false);
  assert.match(await guide.innerText(),/Вы как раз вовремя/);
  assert.equal(await page.locator('.player-onboarding-replay').count(),0);
  assert.equal(await guide.locator('.player-guide__label').innerText(),'1 / 3');
  const sizes=[[320,568],[390,844],[768,1024],[1024,768],[1196,550],[1366,900],[1536,737],[1920,920]];
  async function screen(step){
    for(const [width,height]of sizes){
      await page.setViewportSize({width,height});await page.waitForTimeout(70);
      const b=await guide.boundingBox();
      assert.ok(b.x>=0&&b.y>=0&&b.x+b.width<=width&&b.y+b.height<=height,'guide fits '+width+'x'+height);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      const intro=step===1&&width>=761&&height>=500;
      assert.equal(await guide.evaluate(el=>el.classList.contains('guide-d-intro')),intro);
      if(!intro)assert.equal(await page.evaluate(()=>{
        const a=document.querySelector('.player-guide').getBoundingClientRect();
        return [...document.querySelectorAll('.player-header,.cabinet-nav,.cabinet-workspace,.library-feature,.section-heading')].filter(e=>e.getClientRects().length).every(e=>{
          const r=e.getBoundingClientRect();return Math.max(0,Math.min(a.right,r.right)-Math.max(a.left,r.left))*Math.max(0,Math.min(a.bottom,r.bottom)-Math.max(a.top,r.top))===0;
        });
      }),true,'no overlap '+width);
      await guide.locator('.player-guide__next').click({trial:true});
      await guide.locator('.player-guide__skip').click({trial:true});
      await guide.locator('.player-guide__close').click({trial:true});
      if(process.env.ONBOARDING_SCREENSHOTS)
        await page.screenshot({path:path.join(process.env.ONBOARDING_SCREENSHOTS,'onboarding-production-'+width+'-step'+step+'.png')});
    }
  }
  await screen(1);await guide.getByRole('button',{name:'С чего начать'}).click();
  assert.match(await guide.innerText(),/45 минут/);assert.equal(await page.locator('.library-feature.player-guide-target').count(),1);
  await screen(2);await guide.getByRole('button',{name:'Как начать?'}).click();
  assert.equal(await page.locator('.library-feature.player-guide-target').count(),0);
  assert.equal(await page.locator('.library-feature [data-action=case][data-id=window-case].player-guide-target').count(),1);
  await screen(3);await guide.getByRole('button',{name:'Открыть досье'}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByRole('button',{name:'Повторить онбординг'}).waitFor();
  assert.match(await dialog.innerText(),/Свидетель|Человек у окна/i);
  assert.equal(await guide.count(),0);assert.equal(await page.locator('.player-guide-target').count(),0);
  assert.equal((await(await main.request.get('/api/player/profile')).json()).games.length,0);
  const initialTime=await page.evaluate(()=>performance.timeOrigin);
  await dialog.getByRole('button',{name:'Повторить онбординг'}).click();
  await guide.waitFor();assert.equal(await guide.getAttribute('data-step'),'1');
  assert.equal(await page.evaluate(()=>performance.timeOrigin),initialTime);
  assert.equal(await dialog.count(),0);
  assert.equal(await page.locator('.player-onboarding-replay').count(),0);
  await guide.getByRole('button',{name:'Пропустить'}).click();
  assert.equal(await guide.count(),0);
  await page.reload();await page.waitForSelector('.library-feature');
  assert.equal(await guide.count(),0);
  assert.equal(await page.locator('.player-onboarding-replay').count(),0);
  // Manual replay remains accessible only from the actual witness modal.
  await page.locator('#my-library [data-action=case][data-id=window-case]').first().click();
  await dialog.getByRole('button',{name:'Повторить онбординг'}).click();
  await guide.waitFor();await page.keyboard.press('Escape');
  assert.equal(await guide.count(),0);
  await page.locator('#my-library [data-action=case][data-id=window-case]').first().click();
  await dialog.getByRole('button',{name:'Повторить онбординг'}).click();
  await guide.waitFor();await guide.getByRole('button',{name:'Скрыть приветствие'}).click();
  assert.equal(await guide.count(),0);
  assert.equal((await(await main.request.get('/api/player/profile')).json()).games.length,0);

  // Returning account and replay from the authenticated catalogue; no page reload.
  const returning=await context(), old=await returning.newPage();
  await old.goto('/account-login');
  await old.fill('[name=email]','new@onboarding.test');
  await old.fill('[name=password]','trial-password');
  await old.click('[data-form=login] [type=submit]');
  await old.waitForURL('**/profile');await old.waitForSelector('.library-feature');
  assert.equal(await old.locator('.player-guide').count(),0);
  await old.goto('/profile?onboarding=preview&variant=d');await old.waitForSelector('.library-feature');
  assert.equal(await old.locator('.player-guide').count(),0);
  assert.equal(await old.locator('.player-onboarding-replay').count(),0);
  await old.goto('/catalog');await old.locator('[data-action=case][data-id=borrowed-time]').first().click();
  assert.equal(await old.getByRole('dialog').getByRole('button',{name:'Повторить онбординг'}).count(),0);
  await old.keyboard.press('Escape');
  await old.locator('[data-action=case][data-id=window-case]').first().click();
  const fromCatalog=await old.evaluate(()=>performance.timeOrigin);
  await old.getByRole('dialog').getByRole('button',{name:'Повторить онбординг'}).click();
  await old.waitForURL('**/profile');await old.locator('.player-guide').waitFor();
  assert.equal(await old.evaluate(()=>performance.timeOrigin),fromCatalog);
  await old.locator('.player-guide__skip').click();
  assert.equal(await old.locator('.player-guide').count(),0);

  // A new account that refreshes before dismissal doesn't get another automatic welcome.
  const refresh=await context(), refreshPage=await refresh.newPage();
  await register(refreshPage,'refresh@onboarding.test');await refreshPage.locator('.player-guide').waitFor();
  await refreshPage.reload();await refreshPage.waitForSelector('.library-feature');
  assert.equal(await refreshPage.locator('.player-guide').count(),0);

  // Invitation and non-profile registration flows do not trigger auto-welcome.
  const join=await context(), joinPage=await join.newPage();
  await register(joinPage,'join@onboarding.test','/register?next='+encodeURIComponent('/profile?join=1'));
  await joinPage.waitForURL('**/profile?join=1');await joinPage.getByRole('dialog').waitFor();
  assert.equal(await joinPage.locator('.player-guide').count(),0);
  assert.equal(await joinPage.locator('.player-onboarding-replay').count(),0);
  await joinPage.keyboard.press('Escape');await joinPage.goto('/profile');await joinPage.waitForSelector('.library-feature');
  assert.equal(await joinPage.locator('.player-guide').count(),0);
  const other=await context(), otherPage=await other.newPage();
  await register(otherPage,'other@onboarding.test','/register?next=%2Fcatalog');
  await otherPage.waitForURL('**/catalog');await otherPage.goto('/profile');await otherPage.waitForSelector('.library-feature');
  assert.equal(await otherPage.locator('.player-guide').count(),0);

  const anon=await context(), anonPage=await anon.newPage();
  await anonPage.goto('/catalog');await anonPage.locator('[data-action=case][data-id=window-case]').first().click();
  assert.equal(await anonPage.getByRole('dialog').getByRole('button',{name:'Повторить онбординг'}).count(),0);
  assert.equal((await anon.request.get('/onboarding-preview')).status(),404);
  assert.equal(await anonPage.locator('.player-guide').count(),0);
  // A genuine guest invitation for a separately created temporary test room.
  const created=await main.request.post('/api/player/games',{data:{product_id:'window-case',team_name:'Тестовая команда',request_key:randomUUID()}});
  assert.equal(created.status(),201);
  const [room]= (await(await main.request.get('/api/player/profile')).json()).games;
  assert.equal(room.state,'pending');
  assert.ok(room.invite_path);
  const invited=await context(), guest=await invited.newPage();
  await guest.goto(room.invite_path);await guest.waitForURL('**/game');
  assert.equal(await guest.locator('.player-guide').count(),0);
  assert.equal(await guest.locator('.player-onboarding-replay').count(),0);
  // Existing player with the featured witness pending, then completed/exhausted.
  async function replayFeaturedWitness(expectedState,temporaryExpected=true){
    await page.goto('/catalog');
    await page.locator('[data-action=case][data-id=window-case]').first().click();
    await page.getByRole('dialog').getByRole('button',{name:'Повторить онбординг'}).click();
    await page.waitForURL('**/profile');await guide.waitFor();
    assert.equal(await page.locator('[data-onboarding-temporary]').count(),temporaryExpected?1:0);
    await guide.getByRole('button',{name:'С чего начать'}).click();
    assert.equal(await page.locator(temporaryExpected?'.library-feature.player-guide-target':'.library-tile.player-guide-target').count(),1);
    await guide.getByRole('button',{name:'Как начать?'}).click();
    assert.equal(await page.locator(temporaryExpected?'[data-onboarding-temporary].player-guide-target':'.library-tile [data-action=case].player-guide-target').count(),1);
    await guide.getByRole('button',{name:'Открыть досье'}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Повторить онбординг'}).waitFor();
    assert.equal(await page.locator('[data-onboarding-temporary]').count(),0);
    const profile=await (await main.request.get('/api/player/profile')).json();
    assert.equal(profile.games.length,1);assert.equal(profile.games[0].state,expectedState);
    await page.keyboard.press('Escape');
  }
  await replayFeaturedWitness('pending');
  for(const [action,state] of [['start','running'],['pause','paused']]){
    const result=await main.request.post('/api/player/games/'+room.id+'/control',{data:{action}});
    assert.equal(result.status(),200);
    await replayFeaturedWitness(state);
  }
  // Manipulate only this disposable SQLite fixture to construct a completed and
  // exhausted account without having to play a test room or call the grader.
  const sqlite3=require('../backend/node_modules/sqlite3');
  const conn=new sqlite3.Database(db);
  conn.configure('busyTimeout',5000);
  const exec=(sql,params=[])=>new Promise((resolve,reject)=>conn.run(sql,params,e=>e?reject(e):resolve()));
  const ownerId=(await(await main.request.get('/api/player/profile')).json()).account.id;
  const time=new Date().toISOString();
  try{
    await exec("UPDATE rooms SET state='finished',game_start_time=?,game_end_time=? WHERE id=?",[new Date(Date.now()-60000).toISOString(),time,room.room_id]);
    for(const runId of [room.id,randomUUID(),randomUUID()])
      await exec('INSERT OR IGNORE INTO player_attempts (run_id,account_id,product_id,completed_at) VALUES (?,?,?,?)',[runId,ownerId,'window-case',time]);
  }finally{await new Promise((resolve,reject)=>conn.close(e=>e?reject(e):resolve()));}
  const exhausted=await(await main.request.get('/api/player/profile')).json();
  assert.equal(exhausted.products.find(p=>p.id==='window-case').attempts_left,0);
  await replayFeaturedWitness('finished');
  const feedback=await main.request.post('/api/player/games/'+room.id+'/feedback',{data:{rating:5,comment:'Тест',discovery_source:'Тест'}});
  assert.equal(feedback.status(),200);
  await replayFeaturedWitness('finished',false);
  assert.deepEqual(errors,[]);
});
