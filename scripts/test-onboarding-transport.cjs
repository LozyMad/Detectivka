'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const net=require('node:net');
const {once}=require('node:events');
test('real HTTP server does not log the anonymous endpoint or malformed request body',{timeout:45000},async t=>{
  const root=path.join(__dirname,'..');
  for(const name of ['.env','.env.ai']){
    try{await fs.access(path.join(root,'backend',name));assert.fail('Refusing to start fixture with a local env file');}
    catch(e){if(e.code!=='ENOENT')throw e;}
  }
  const socket=net.createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
  const db=path.join(os.tmpdir(),'onboarding-http-'+randomUUID()+'.sqlite');
  const app=spawn(process.execPath,['backend/server.js'],{cwd:root,env:{
    NODE_ENV:'test',DB_TYPE:'sqlite',SQLITE_DB_PATH:db,HOST:'127.0.0.1',PORT:String(port),
    PLAYER_LOCAL_MODE:'0',JWT_SECRET:randomUUID(),SystemRoot:process.env.SystemRoot,PATH:process.env.PATH
  },stdio:['ignore','pipe','pipe']});
  let logs='';app.stdout.on('data',d=>logs+=d);app.stderr.on('data',d=>logs+=d);
  const closed=once(app,'exit');
  t.after(async()=>{if(app.exitCode===null&&app.signalCode===null)app.kill();await closed;await fs.unlink(db).catch(e=>{if(e.code!=='ENOENT')throw e;});});
  const base='http://127.0.0.1:'+port,endpoint='/api/player/onboarding-events';
  for(let i=0;i<100&&!logs.includes('Server is running on');i++){
    if(app.exitCode!==null)throw new Error('Synthetic server exited: '+logs.slice(-1000));
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  assert.ok(logs.includes('Server is running on'),'Fixture server did not start');
  const headers={Origin:base,'Content-Type':'application/json'};
  const sentinel='MALFORMED_FIXTURE_ONLY_'+randomUUID();
  const invalid=await fetch(base+endpoint,{method:'POST',headers,body:'{"invalid":"'+sentinel+'"'});
  assert.equal(invalid.status,400);
  const valid=await fetch(base+endpoint,{method:'POST',headers,body:JSON.stringify({event:'step1',mode:'replay',device:'desktop'})});
  assert.equal(valid.status,204);
  const extra=await fetch(base+endpoint,{method:'POST',headers,body:JSON.stringify({event:'step1',mode:'replay',device:'desktop',invalid:sentinel})});
  assert.equal(extra.status,400);
  assert.equal(await (await fetch(base+'/')).status,200);
  await new Promise(resolve=>setTimeout(resolve,250));
  assert.doesNotMatch(logs,/\/api\/player\/onboarding-events|MALFORMED_FIXTURE_ONLY/);
});
