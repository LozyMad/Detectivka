const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fork}=require('node:child_process');
const {once}=require('node:events');
const {randomUUID}=require('node:crypto');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs/promises');

test('browser organizer archives/restores only guest memberships, real HTTP access and stale preview protections', {timeout:120000},async t=>{
  const db=path.join(os.tmpdir(),'guest-archive-'+randomUUID()+'.sqlite');
  const app=fork(path.join(__dirname,'test-helpers/landing-server.cjs'),[],{env:{
    NODE_ENV:'test',SQLITE_DB_PATH:db,SystemRoot:process.env.SystemRoot,PATH:process.env.PATH
  }});
  const exit=once(app,'exit');
  t.after(async()=>{if(app.connected)app.disconnect();await exit;await fs.unlink(db).catch(e=>{if(e.code!=='ENOENT')throw e;});});
  const [{url,admin,staff}]=await Promise.race([once(app,'message'),exit.then(()=>{throw Error('test server failed');})]);
  const {chromium,request}=require(process.env.ARCHIVE_PLAYWRIGHT||'playwright');
  const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||undefined});
  t.after(()=>browser.close());
  const ctx=await browser.newContext({baseURL:url,viewport:{width:1366,height:900},extraHTTPHeaders:{DNT:'1'}});
  t.after(()=>ctx.close());
  const client=async()=>{const c=await request.newContext({baseURL:url,extraHTTPHeaders:{DNT:'1'}});t.after(()=>c.dispose());return c;};
  const owner=await client(),target=await client(),other=await client(),secondOwner=await client(),chief=await client();
  async function register(c,label){
    const res=await c.post('/api/player/register',{data:{username:label,email:label+'@synthetic.test',password:'trial-password',confirm_password:'trial-password',phone:'+12025550101',accept_terms:true,accept_personal:true,consent_version:'player-legal-2026-12-19-v1'}});
    assert.equal(res.status(),201,await res.text());return (await res.json()).account;
  }
  const ownerAccount=await register(owner,'SyntheticOwner');
  const targetAccount=await register(target,'SyntheticTarget');
  const otherAccount=await register(other,'SyntheticOther');
  const secondAccount=await register(secondOwner,'SyntheticSecondOwner');
  async function makeRoom(client,name){
    const r=await client.post('/api/player/games',{data:{product_id:'window-case',team_name:name,request_key:randomUUID()}});
    assert.equal(r.status(),201,await r.text());return r.json();
  }
  const room1=await makeRoom(owner,'FirstTeam'), room2=await makeRoom(secondOwner,'SecondTeam');
  const own=await makeRoom(target,'OwnTeam');
  const invite=room=>room.shared_access.invite_path.split('#')[1];
  async function join(c,r){const res=await c.post('/api/player/invite/join',{data:{invite_token:invite(r)}});assert.equal(res.status(),200,await res.text());return res.json();}
  const guest=await join(target,room1), otherGuest=await join(other,room1);
  const api='/api/player/admin/manage/players/'+targetAccount.id+'/guest-archive';
  const chiefHead={Authorization:'Bearer '+admin};const staffHead={Authorization:'Bearer '+staff};
  assert.equal((await chief.get(api,{headers:staffHead})).status(),403);
  assert.equal((await target.get(api)).status(),401);
  assert.equal((await chief.post(api,{headers:staffHead,data:{confirmed:true,digest:'0'.repeat(64),reason:'Must fail',request_key:randomUUID()}})).status(),403);
  async function heartbeat(client,identity,browser){
    return client.post('/api/player/room-presence',{headers:{Authorization:'Bearer '+identity.token},data:{browser}});
  }
  assert.equal((await heartbeat(target,guest,'a'.repeat(32))).status(),204);
  assert.equal((await heartbeat(other,otherGuest,'b'.repeat(32))).status(),204);
  assert.equal((await heartbeat(owner,room1,'c'.repeat(32))).status(),204);
  const presenceApi='/api/player/admin/manage/rooms/'+room1.room.id+'/presence';
  const live=await (await chief.get(presenceApi,{headers:chiefHead})).json();
  assert.equal(live.browsers,3);
  assert.equal(live.active_accounts,3);
  const preview=await (await chief.get(api,{headers:chiefHead})).json();
  assert.equal(preview.guest_runs.length,1);assert.equal(preview.owner_count,1);
  await join(target,room2);
  assert.equal((await chief.post(api,{headers:chiefHead,data:{confirmed:true,digest:preview.digest,reason:'Stale preview',request_key:randomUUID()}})).status(),409);
  const page=await ctx.newPage();
  await page.addInitScript(({token})=>{localStorage.setItem('token',token);localStorage.setItem('user',JSON.stringify({id:1,username:'Organizer',is_admin:true,admin_level:'super_admin'}));},{token:admin});
  await page.goto('/admin.html#players/'+targetAccount.id);
  const archiveButton=page.getByRole('button',{name:'Архивировать гостевые участия…'});
  await archiveButton.waitFor({timeout:15000});
  let dialogs=[];
  // First cancel. Confirmed preview must not be sent before user approval.
  const decline=d=>{dialogs.push(d.message());d.dismiss();};
  page.on('dialog',decline);await archiveButton.click();await page.waitForTimeout(300);page.off('dialog',decline);
  assert.match(dialogs[0],/Скрыть 2 гостевых участий/);
  assert.equal((await (await chief.get(api,{headers:chiefHead})).json()).guest_runs.length,2);
  const accept=d=>{dialogs.push(d.message());if(d.type()==='prompt')d.accept('Synthetic browser audit');else d.accept();};
  page.on('dialog',accept);await archiveButton.click();
  await page.getByText('Архивное участие ·',{exact:false}).first().waitFor();
  assert.equal(await page.getByRole('button',{name:'Восстановить'}).count(),2);
  assert.equal(await page.getByText('Гостевые участия архивированы',{exact:true}).count(),1);
  assert.equal((await (await target.get('/api/player/profile')).json()).games.length,1);
  assert.equal((await (await target.get('/api/player/profile')).json()).games[0].id,own.cabinet_run.id);
  assert.equal((await target.post('/api/player/invite/join',{data:{invite_token:invite(room1)}})).status(),403);
  assert.equal((await target.post('/api/player/games/'+guest.cabinet_run.id+'/enter',{data:{}})).status(),404);
  assert.equal((await target.get('/api/player/games/'+guest.cabinet_run.id+'/participants')).status(),404);
  const roster=await (await owner.get('/api/player/games/'+room1.cabinet_run.id+'/participants')).json();
  assert.equal(roster.members.length,2);assert.ok(roster.members.some(x=>x.username===otherAccount.username));
  assert.equal((await other.post('/api/player/games/'+otherGuest.cabinet_run.id+'/enter',{data:{}})).status(),200);
  assert.equal((await heartbeat(target,guest,'d'.repeat(32))).status(),403);
  const filteredPresence=await (await chief.get(presenceApi,{headers:chiefHead})).json();
  assert.equal(filteredPresence.browsers,2);
  assert.equal(filteredPresence.active_accounts,2);
  assert.equal(filteredPresence.guests,0);
  assert.ok(!filteredPresence.members.some(x=>x.id===targetAccount.id));

  const restore=page.getByRole('button',{name:'Восстановить'}).first();
  await restore.click();
  await page.getByText('Гостевые участия восстановлены',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Восстановить'}).count(),1);
  assert.equal((await (await target.get('/api/player/profile')).json()).games.length,2);
  // A fresh preview for the restored membership can be committed once only; retries use the same audit key.
  const pr=await (await chief.get(api,{headers:chiefHead})).json();assert.equal(pr.guest_runs.length,1);
  const body={confirmed:true,digest:pr.digest,reason:'Concurrent duplicate',request_key:randomUUID()};
  const same=await Promise.all([chief.post(api,{headers:chiefHead,data:body}),chief.post(api,{headers:chiefHead,data:body})]);
  assert.deepEqual(same.map(x=>x.status()),[200,200]);
  assert.deepEqual(await same[0].json(),await same[1].json());
  assert.equal((await (await target.get('/api/player/profile')).json()).games.length,1);
  // Distinct requests against the same snapshot do not double archive.
  const after=await (await chief.get(api,{headers:chiefHead})).json();
  const ids=(await (await chief.get('/api/player/admin/manage/players/'+targetAccount.id,{headers:chiefHead})).json()).games.filter(g=>g.guest_archived_at).map(g=>g.run_id);
  const restored=await chief.post(api+'/restore',{headers:chiefHead,data:{confirmed:true,run_ids:[ids[0]],reason:'Synthetic concurrency test',request_key:randomUUID()}});
  assert.equal(restored.status(),200);
  const latest=await (await chief.get(api,{headers:chiefHead})).json();
  const common={confirmed:true,digest:latest.digest,reason:'Concurrent distinct'};
  const distinct=await Promise.all([chief.post(api,{headers:chiefHead,data:{...common,request_key:randomUUID()}}),chief.post(api,{headers:chiefHead,data:{...common,request_key:randomUUID()}})]);
  assert.deepEqual(distinct.map(x=>x.status()).sort(),[200,409]);
  page.off('dialog',accept);
});
