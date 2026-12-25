const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fork}=require('node:child_process');
const {once}=require('node:events');
const {randomUUID}=require('node:crypto');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs/promises');

test('Witness dossier uses compact phone copy without changing the original layout', {timeout:120000},async t=>{
  const db=path.join(os.tmpdir(),'witness-dossier-'+randomUUID()+'.sqlite');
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
  const ctx=await browser.newContext({baseURL:url,viewport:{width:390,height:844},reducedMotion:'reduce',extraHTTPHeaders:{DNT:'1'}});
  t.after(()=>ctx.close());
  const registration=await ctx.request.post('/api/player/register',{data:{username:'Детектив',email:'dossier@synthetic.test',password:'trial-password',confirm_password:'trial-password',phone:'+12025550101',accept_terms:true,accept_personal:true,consent_version:'player-legal-2026-12-19-v1'}});
  assert.equal(registration.status(),201);
  const {account}=await registration.json();
  const sqlite3=require('../backend/node_modules/sqlite3');
  const conn=new sqlite3.Database(db);
  conn.configure('busyTimeout',5000);
  t.after(()=>new Promise((resolve,reject)=>conn.close(e=>e?reject(e):resolve())));
  const exec=(sql,params=[])=>new Promise((resolve,reject)=>conn.run(sql,params,e=>e?reject(e):resolve()));
  // Construct a one-attempt-left test account without invoking the grader.
  for(let n=0;n<2;n++)await exec('INSERT INTO player_attempts (run_id,account_id,product_id,completed_at) VALUES (?,?,?,?)',[randomUUID(),account.id,'window-case',new Date().toISOString()]);
  const page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  const dialog=page.getByRole('dialog');
  async function open(){
    await page.goto('/catalog');
    await page.locator('[data-action=case][data-id=window-case]').first().click();
    await dialog.locator('.case-details-layout .witness-attempts').waitFor({state:'attached'});
    assert.equal(await dialog.getByRole('button',{name:'Повторить онбординг'}).count(),1);
  }
  async function checkLayout(label,expectedAction){
    for(const viewport of [{width:390,height:844},{width:320,height:568},{width:1366,height:900}]){
      await page.setViewportSize(viewport);
      await page.waitForTimeout(80);
      const measured=await dialog.locator('.case-details-layout').evaluate(e=>{
        const box=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width};};
        const copy=e.querySelector('.witness-attempts'), long=e.querySelector('.witness-attempts-long'), short=e.querySelector('.witness-attempts-short');
        const action=e.querySelector('[data-action=new-game], [data-action=enter], a[href="/history"]');
        return {meta:box(e.querySelector('.case-meta')),action:box(action.closest('.room-recovery')||action),copy:box(copy),visibleCopy:copy.innerText,long:getComputedStyle(long).display,short:getComputedStyle(short).display,copyDisplay:getComputedStyle(copy).display,overflow:document.documentElement.scrollWidth>innerWidth};
      });
      assert.equal(measured.overflow,false);
      assert.ok(Math.abs(measured.action.left-measured.meta.left)<1,'button remains in right column');
      if(viewport.width<=700){
        assert.equal(measured.long,'none');
        assert.equal(measured.short,'inline');
        if(label==='exhausted'){
          assert.equal(measured.copyDisplay,'none');
          assert.equal((await dialog.innerText()).match(/Попытки закончились/g).length,1);
        }else assert.equal(measured.visibleCopy,'Осталась 1 попытка');
        assert.doesNotMatch(await dialog.innerText(),/Попытка используется при завершении/);
      }else{
        assert.equal(measured.short,'none');
        assert.notEqual(measured.long,'none');
        assert.match(await dialog.innerText(),/Попытка используется при завершении запущенного расследования/);
      }
      await expectedAction().click({trial:true});
      if(process.env.ONBOARDING_SCREENSHOTS)await page.screenshot({path:path.join(process.env.ONBOARDING_SCREENSHOTS,'witness-dossier-short-'+label+'-'+viewport.width+'.png')});
    }
  }
  await open();
  assert.match(await dialog.innerText(),/Осталась 1 попытка/);
  const create=()=>dialog.getByRole('button',{name:'Создать комнату'});
  await checkLayout('one-attempt',create);
  assert.equal((await(await ctx.request.get('/api/player/profile')).json()).games.length,0);
  await page.setViewportSize({width:390,height:844});await create().click();
  await dialog.locator('form[data-form=new-game]').waitFor();
  assert.equal((await(await ctx.request.get('/api/player/profile')).json()).games.length,0);
  await page.keyboard.press('Escape');
  const made=await ctx.request.post('/api/player/games',{data:{product_id:'window-case',team_name:'Тестовая команда',request_key:randomUUID()}});
  assert.equal(made.status(),201);
  let profile=await (await ctx.request.get('/api/player/profile')).json();
  const room=profile.games[0];
  await open();
  assert.equal(await create().count(),0);
  await checkLayout('pending',()=>dialog.getByRole('button',{name:'Вернуться в комнату'}));
  await page.keyboard.press('Escape');
  assert.equal((await ctx.request.post('/api/player/games/'+room.id+'/control',{data:{action:'start'}})).status(),200);
  await open();
  assert.equal(await create().count(),0);
  await checkLayout('running',()=>dialog.getByRole('button',{name:'Вернуться в комнату'}));
  await page.keyboard.press('Escape');
  // Simulate a completed attempt in the disposable DB. The server still enforces the limit.
  const now=new Date().toISOString();
  await exec("UPDATE rooms SET state='finished',game_end_time=? WHERE id=?",[now,room.room_id]);
  await exec('INSERT OR IGNORE INTO player_attempts (run_id,account_id,product_id,completed_at) VALUES (?,?,?,?)',[room.id,account.id,'window-case',now]);
  await open();
  assert.match(await dialog.innerText(),/Попытки закончились/);
  assert.equal(await create().count(),0);
  await checkLayout('exhausted',()=>dialog.getByRole('link',{name:'Открыть историю'}));
  const rejected=await ctx.request.post('/api/player/games',{data:{product_id:'window-case',team_name:'Лимит',request_key:randomUUID()}});
  assert.equal(rejected.status(),409);
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:390,height:844});await page.goto('/catalog');
  await page.locator('[data-action=case][data-id=borrowed-time]').first().click();
  assert.equal(await dialog.locator('.witness-attempts').count(),0);
  assert.equal(await dialog.getByRole('button',{name:'Хочу поиграть'}).count(),1);
  assert.equal(await dialog.getByRole('button',{name:'Повторить онбординг'}).count(),0);
  assert.deepEqual(errors,[]);
});
