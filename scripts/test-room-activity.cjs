const test=require('node:test');
const assert=require('node:assert/strict');
const sqlite3=require('sqlite3');
const jwt=require('jsonwebtoken');
const {randomBytes}=require('node:crypto');
const {createRoomActivity,parseEvent,verifiedIdentity}=require('../backend/services/roomActivity');
const key=()=>randomBytes(16).toString('hex');
const event=(type,extra={})=>({event:type,key:key(),consent:true,...extra});
const owner={id:'owner'},guest={id:'guest'}; const grant=(value=true,revision=0)=>({granted:value,revision,version:'room-activity-2026-12-26-v1'});
const room={room_id:1,id:10};
const admin={id:77,is_admin:true,admin_level:'organizer'};
async function fixture(t,preConsent=true){
 const db=new sqlite3.Database(':memory:');
 const query=(sql,values=[])=>new Promise((resolve,reject)=>db.all(sql,values,(error,rows)=>error?reject(error):resolve({rows})));
 const schemas=[
  'CREATE TABLE rooms (id INTEGER PRIMARY KEY,scenario_id INTEGER,state TEXT,is_test BOOLEAN,created_by INTEGER,game_start_time TEXT,game_end_time TEXT)',
  'CREATE TABLE shared_rooms (room_id INTEGER,room_user_id INTEGER,answers_submitted INTEGER,owner_account_id TEXT)',
  'CREATE TABLE room_users (id INTEGER PRIMARY KEY,room_id INTEGER)',
  'CREATE TABLE player_accounts (id TEXT PRIMARY KEY)',
  'CREATE TABLE player_runs (id TEXT PRIMARY KEY,room_id INTEGER,account_id TEXT,is_owner INTEGER,created_at TEXT)',
  'CREATE TABLE player_guest_run_archive (run_id TEXT PRIMARY KEY)',
  'CREATE TABLE visit_attempts (id INTEGER PRIMARY KEY,room_id INTEGER,user_id INTEGER,scenario_id INTEGER,district TEXT,house_number TEXT,apartment TEXT,found BOOLEAN,address_id INTEGER,attempted_at DATETIME)'
 ];
 for(const s of schemas)await query(s);
 await query("INSERT INTO rooms VALUES(1,1,'running',0,77,'2026-12-25T10:00:00Z',NULL),(2,1,'running',0,88,NULL,NULL)");
 await query("INSERT INTO shared_rooms VALUES(1,10,0,'owner'),(2,20,0,'other')");
 await query("INSERT INTO room_users VALUES(10,1),(20,2)");
 await query("INSERT INTO player_accounts VALUES('owner'),('guest'),('other')");
 await query("INSERT INTO player_runs VALUES('a',1,'owner',1,'2026-01-01'),('b',1,'guest',0,'2026-01-02'),('c',2,'other',1,'2026-01-03')");
 await query("INSERT INTO visit_attempts VALUES(1,1,10,1,'N','17','2',TRUE,33,'2026-12-25 10:05:00'),(2,1,10,1,'N','18','',FALSE,NULL,'2026-12-25 10:06:00'),(3,2,20,1,'X','18','',TRUE,44,'2026-12-25 10:07:00')");
 const applications={getBriefing:async()=>({}),getBriefingFile:async(_s,f)=>f==='known.png'?{}:null,get:async(_s,a,n)=>a===33&&n===1?{}:null,getFile:async(_s,a,n,f)=>a===33&&n===1&&f==='known.png'?{}:null};
 let now=Date.parse('2026-12-25T11:00Z'),flag=true;
 const telemetry=createRoomActivity({query,applications,recording:()=>flag,eligibleRoom:id=>id===1,now:()=>now});await telemetry.init(); if(preConsent){await telemetry.setConsent(owner,grant());await telemetry.setConsent(guest,grant());}
 t.after(()=>new Promise(resolve=>db.close(resolve)));
 return {query,telemetry,advance:ms=>{now+=ms;},flag:v=>{flag=v;}};
}
test('consent/DNT/GPC and disabled flag stop collection; malformed event is rejected',async t=>{
 const f=await fixture(t);const r=f.telemetry.record;
 await r(room,owner,{...event('enter'),consent:false});
 await r(room,owner,event('enter'),{dnt:'1'});
 await r(room,owner,event('enter'),{'sec-gpc':'1'});
 f.flag(false);await r(room,owner,event('enter'));f.flag(true);
 assert.equal((await f.query('SELECT * FROM room_activity_events')).rows.length,0);
 await assert.rejects(r(room,owner,event('tab_open',{tab:'https://test',account_id:'guest'})),e=>e.status===400);
 assert.equal(parseEvent(event('answer_first',{text:'secret'})),null);
});
test('authenticated participant, guest/team, idempotency, membership and admin scope',async t=>{
 const f=await fixture(t);const r=f.telemetry.record;const repeat=event('briefing_open');
 await r(room,owner,repeat);await r(room,owner,repeat);await r(room,owner,event('briefing_open'));
 await r(room,guest,event('tab_open',{tab:'questions'}));await r(room,null,event('enter'));
 await assert.rejects(r(room,{id:'other'},event('enter')),e=>e.status===403);
 await assert.rejects(r({room_id:1,id:20},owner,event('enter')),e=>e.status===403);
 await assert.rejects(f.telemetry.timeline({...admin,id:88},1),e=>e.status===404);
 await assert.rejects(f.telemetry.timeline({id:77},1),e=>e.status===403);
 const data=await f.telemetry.timeline(admin,1);
 assert.equal(data.items.filter(x=>x.type==='briefing_open').length,1);
 assert.equal(data.items.find(x=>x.type==='briefing_open').participant,1);
 assert.equal(data.items.find(x=>x.type==='tab_open').participant,2);
 assert.equal(data.items.some(x=>x.type==='enter'),false);
 assert.deepEqual(data.items.filter(x=>x.type==='trip').map(x=>[x.found,x.participant]),[[false,null],[true,null]]);
 assert.equal(data.items.some(x=>x.detail==='X 18'),false);
 assert.equal((await f.telemetry.timeline({id:99,is_admin:true,admin_level:'super_admin'},1)).items.length,data.items.length);
 await f.query("INSERT INTO player_guest_run_archive VALUES('b')");
 await assert.rejects(r(room,guest,event('enter')),e=>e.status===403);
 assert.equal((await f.telemetry.timeline(admin,1)).items.find(x=>x.type==='tab_open').participant,null);
});
test('material/file access and first answer event without text; lifecycle remains unchanged',async t=>{
 const f=await fixture(t),r=f.telemetry.record;
 await r(room,owner,event('material_open',{address_id:44,number:1}));
 await r(room,owner,event('material_open',{address_id:33,number:1}));
 await r(room,guest,event('file_open',{address_id:33,number:1,file_id:'known.png'}));
 await r(room,guest,event('file_open',{file_id:'made-up.png'}));
 await r(room,guest,event('answer_first'));f.advance(6000);await r(room,guest,event('answer_first'));
 await r(room,owner,event('pause'));await r(room,owner,event('submit'));
 assert.equal((await f.query("SELECT state FROM rooms WHERE id=1")).rows[0].state,'running');
 await f.query("UPDATE rooms SET state='paused' WHERE id=1");await r(room,owner,event('pause'));
 await f.query("UPDATE rooms SET state='running' WHERE id=1");await r(room,owner,event('resume'));
 await f.query("UPDATE shared_rooms SET answers_submitted=1 WHERE room_id=1");await f.query("UPDATE rooms SET state='finished' WHERE id=1");
 await r(room,guest,event('submit'));await r(room,owner,event('finish'));
 const rows=(await f.query('SELECT event_type FROM room_activity_events ORDER BY event_type')).rows.map(x=>x.event_type);
 assert.deepEqual(rows,['answer_first','file_open','finish','material_open','pause','resume','submit']);
 assert.equal((await f.query('SELECT * FROM visit_attempts')).rows.length,3);
 f.advance(31*86400000);
 assert.equal((await f.telemetry.timeline(admin,1)).items.filter(x=>x.source==='reported').length,0);
 await f.telemetry.prune();
 assert.equal((await f.query('SELECT * FROM room_activity_events')).rows.length,0);
 assert.equal((await f.query('SELECT * FROM visit_attempts')).rows.length,3);
});
test('only signed room JWT is accepted',()=>{
 const token=jwt.sign({room_id:1,room_user_id:10},process.env.JWT_SECRET||'your-secret-key');
 assert.deepEqual(verifiedIdentity({authorization:'Bearer '+token}),room);
 assert.equal(verifiedIdentity({authorization:'Bearer '+token+'x'}),null);
 assert.equal(verifiedIdentity({authorization:'Bearer '+jwt.sign({id:1,is_admin:true},process.env.JWT_SECRET||'your-secret-key')}),null);
});
test('new consent requires explicit versioned account choice; denial, withdrawal, unknown guest and DNT fail closed',async t=>{
 const f=await fixture(t,false);
 assert.equal((await f.telemetry.consent(owner)).decided,false);
 await f.telemetry.record(room,owner,event('enter'));
 assert.equal((await f.query('SELECT * FROM room_activity_events')).rows.length,0);
 await assert.rejects(f.telemetry.setConsent(owner,{granted:true,version:'old'}),e=>e.status===400);
 await assert.rejects(f.telemetry.setConsent(owner,grant(),{dnt:'1'}),e=>e.status===403);
 assert.equal((await f.telemetry.config(room,null)).enabled,false);
 assert.equal((await f.telemetry.config(room,{id:'other'})).enabled,false);
 await f.telemetry.setConsent(owner,grant(false));
 assert.equal((await f.telemetry.consent(owner)).decided,true);
 await f.telemetry.record(room,owner,event('enter'));
 assert.equal((await f.query('SELECT * FROM room_activity_events')).rows.length,0);
 await f.telemetry.setConsent(owner,grant(true,1));
 assert.equal((await f.telemetry.config(room,owner)).granted,true);
 await f.telemetry.record(room,owner,event('enter'));
 await f.telemetry.record(room,null,event('enter'));
 await f.telemetry.setConsent(owner,grant(false),{'sec-gpc':'1'});
 await f.telemetry.record(room,owner,event('tab_open',{tab:'questions'}));
 assert.equal((await f.query('SELECT * FROM room_activity_events')).rows.length,1);
});
test('stale grants cannot override a later withdrawal; rate limit never blocks revocation',async t=>{
 const f=await fixture(t,false);
 assert.equal((await f.telemetry.consent(owner)).revision,0);
 await f.telemetry.setConsent(owner,grant());
 assert.equal((await f.telemetry.consent(owner)).revision,1);
 await f.telemetry.setConsent(owner,grant(false,1));
 await assert.rejects(f.telemetry.setConsent(owner,grant(true,1)),e=>e.status===409);
 assert.equal((await f.telemetry.consent(owner)).granted,false);
 await f.telemetry.setConsent(owner,grant(true,2));
 await Promise.allSettled([f.telemetry.setConsent(owner,grant(true,3)),f.telemetry.setConsent(owner,grant(false,3))]);
 assert.equal((await f.telemetry.consent(owner)).granted,false);
 let rev=(await f.telemetry.consent(owner)).revision;
 await f.telemetry.setConsent(owner,grant(true,rev));
 rev=(await f.telemetry.consent(owner)).revision;
 await f.telemetry.setConsent(owner,grant(true,rev));
 rev=(await f.telemetry.consent(owner)).revision;
 await assert.rejects(f.telemetry.setConsent(owner,grant(true,rev)),e=>e.status===429);
 await f.telemetry.setConsent(owner,grant(false,0),{'sec-gpc':'1'});
 assert.equal((await f.telemetry.consent(owner)).granted,false);
 await f.telemetry.record(room,owner,event('tab_open',{tab:'questions'}));
 assert.equal((await f.query('SELECT * FROM room_activity_events')).rows.length,0);
});
test('rollout defaults off, explicit valid cutoff is required, emergency off and local room scope win',async t=>{
 const f=await fixture(t,false);
 const service=createRoomActivity({query:f.query,applications:{}});
 await service.init();
 const keys=['NODE_ENV','ROOM_ACTIVITY_ANALYTICS','ROOM_ACTIVITY_NOTICE_BEFORE','ROOM_ACTIVITY_TEST_ROOM_ID'];
 const prior=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 const rollout=require('../backend/config/roomActivityRollout.json');
 const savedRollout={...rollout};
 try{
  process.env.NODE_ENV='production';delete process.env.ROOM_ACTIVITY_ANALYTICS;delete process.env.ROOM_ACTIVITY_NOTICE_BEFORE;delete process.env.ROOM_ACTIVITY_TEST_ROOM_ID;
  assert.equal(service.available(1),savedRollout.enabled===true);
  rollout.enabled=false;rollout.noticeBefore=null;
  assert.equal(service.available(1),false);
  process.env.ROOM_ACTIVITY_ANALYTICS='1';process.env.ROOM_ACTIVITY_NOTICE_BEFORE='invalid';
  assert.equal(service.available(1),false);
  process.env.ROOM_ACTIVITY_NOTICE_BEFORE='2026-12-26T12:00:00Z';
  assert.equal(service.available(1),true);
  process.env.ROOM_ACTIVITY_ANALYTICS='0';assert.equal(service.available(1),false);
  process.env.NODE_ENV='test';process.env.ROOM_ACTIVITY_ANALYTICS='1';assert.equal(service.available(1),false);
  process.env.ROOM_ACTIVITY_TEST_ROOM_ID='1';assert.equal(service.available(1),true);assert.equal(service.available(2),false);
 }finally{Object.assign(rollout,savedRollout);for(const k of keys)if(prior[k]===undefined)delete process.env[k];else process.env[k]=prior[k];}
});
