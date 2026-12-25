const test=require('node:test');
const assert=require('node:assert/strict');
const sqlite3=require('../backend/node_modules/sqlite3');
const bcrypt=require('../backend/node_modules/bcryptjs');
const {randomUUID}=require('node:crypto');
const {createPlayerCabinet}=require('../backend/services/playerCabinet');
async function fixture(t,localMode=true){
 const db=new sqlite3.Database(':memory:');
 const query=(sql,values=[])=>new Promise((resolve,reject)=>db.all(sql,values,(error,rows)=>error?reject(error):resolve({rows})));
 let queue=Promise.resolve();
 const transaction=work=>{const result=queue.then(async()=>{await query('BEGIN IMMEDIATE');try{const value=await work(query);await query('COMMIT');return value;}catch(e){await query('ROLLBACK');throw e;}});queue=result.catch(()=>{});return result;};
 for(const sql of [
 `CREATE TABLE scenarios (id INTEGER PRIMARY KEY,name TEXT,created_by INTEGER)`,
 `CREATE TABLE rooms (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,scenario_id INTEGER,created_by INTEGER,duration_seconds INTEGER,is_test BOOLEAN,state TEXT,game_start_time TEXT,game_end_time TEXT,halfway_paused BOOLEAN,paused_at TEXT)`,
 `CREATE TABLE room_users (id INTEGER PRIMARY KEY AUTOINCREMENT,room_id INTEGER,username TEXT,password TEXT,UNIQUE(room_id,username))`,
 `CREATE TABLE visit_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,room_id INTEGER,scenario_id INTEGER,found BOOLEAN)`,
 `CREATE TABLE questions (id INTEGER PRIMARY KEY,scenario_id INTEGER,question_text TEXT,question_order INTEGER,is_active BOOLEAN)`,
 `CREATE TABLE question_answers (id INTEGER PRIMARY KEY AUTOINCREMENT,question_id INTEGER,room_user_id INTEGER,answer_text TEXT)`])await query(sql);
 const roomSync=async id=>{let room=(await query('SELECT * FROM rooms WHERE id=$1',[id])).rows[0];if(room?.state==='running'&&room.game_end_time&&new Date(room.game_end_time)<=new Date()){await query("UPDATE rooms SET state='finished' WHERE id=$1",[id]);room={...room,state:'finished'};}return room;};
 const {remainingSeconds}=require('../backend/services/roomTimer');
 const findTeams=async(name,password)=>{const teams=(await query('SELECT u.* FROM room_users u JOIN rooms r ON r.id=u.room_id WHERE u.username=$1 AND r.is_test=FALSE',[name])).rows;const matched=[];for(const team of teams)if(await bcrypt.compare(password,team.password))matched.push(team);return matched;};
 const store=createPlayerCabinet({query,transaction,localMode,roomSync,remainingSeconds,findTeams});await store.init();
 await query("INSERT INTO scenarios VALUES (1,'Demo',1),(2,'Paid',1)");await query("INSERT INTO questions VALUES (1,1,'Who?',1,TRUE),(2,2,'Why?',1,TRUE)");
 const seed=(id,scenario,price,rubric)=>query(`INSERT INTO player_products (id,scenario_id,title,description,cover,price,duration_seconds,difficulty,max_attempts,rubric,solution) VALUES ($1,$2,$1,'Description','/cover.webp',$3,7200,1,3,$4,'Solution')`,[id,scenario,price,rubric]);
 await seed('demo',1,0,JSON.stringify([{question_id:1,answers:['Анна Лебедева']}]));await seed('paid',2,2000,null);
 t.after(()=>new Promise(resolve=>db.close(resolve)));
 const registration=(email='detective@example.test')=>({username:'Детектив',email,password:'secret-password',confirm_password:'secret-password',phone:'+12025550101',accept_terms:true,accept_personal:true,consent_version:"player-legal-2026-12-19-v1"});
 const account=await store.register(registration());
 const start=(extra={})=>store.start(account.account.id,{product_id:'demo',team_name:'Команда',team_password:'team-secret',request_key:randomUUID(),...extra});
 // These fixtures exercise answers after the standard 15-minute investigation period.
 const begin=async extra=>{const run=await start(extra);await store.control(account.account.id,run.id,'start');await query('UPDATE rooms SET game_end_time=$1 WHERE id=$2',[new Date(Date.now()+6300000).toISOString(),run.room_id]);await query('INSERT INTO visit_attempts (user_id,room_id,scenario_id,found) VALUES ($1,$2,$3,TRUE)',[run.room_user_id,run.room_id,run.product_id==='demo'?1:2]);return run;};
 const finish=async run=>{await store.shared.submitAnswers({id:run.room_user_id,room_id:run.room_id},{answers:[{question_id:run.product_id==='demo'?1:2,text:'An answer',revision:0}]});return store.control(account.account.id,run.id,'finish',{confirmed:true});};
 return {query,store,account,registration,start,begin,finish,roomSync};
}
const rejected=(promise,status)=>assert.rejects(promise,error=>error.status===status);

test('sending a final answer sheet atomically finishes the room, consumes one attempt and publishes the team result',async t=>{
 const f=await fixture(t);const run=await f.begin();const identity={id:run.room_user_id,room_id:run.room_id};
 await rejected(f.store.shared.result(identity),409);
 assert.deepEqual(await f.store.shared.submitAnswers(identity,{finish:true,answers:[{question_id:1,text:'Анна Лебедева',revision:0}]}),{submitted:true,finished:true});
 assert.equal((await f.roomSync(run.room_id)).state,'finished');
 const result=await f.store.shared.result(identity);assert.equal(result.scoring.fee,2000);
 assert.equal(result.scoring.grades[0].answer_text,'Анна Лебедева');assert.equal(result.scoring.grades[0].correct_answer,'Анна Лебедева');
 await f.store.shared.result(identity);assert.equal((await f.query('SELECT * FROM player_attempts')).rows.length,1);
 await rejected(f.store.shared.result({...identity,id:identity.id+100}),403);
 await rejected(f.store.shared.saveDraft(identity,{question_id:1,text:'Changed',revision:0}),403);
});

test('an invalid final answer sheet cannot finish the room or consume an attempt',async t=>{
 const f=await fixture(t);const run=await f.begin();const identity={id:run.room_user_id,room_id:run.room_id};
 await f.store.shared.saveDraft(identity,{question_id:1,text:'Saved',revision:0});
 await rejected(f.store.shared.submitAnswers(identity,{finish:true,answers:[{question_id:1,text:'Stale',revision:0}]}),409);
 assert.equal((await f.roomSync(run.room_id)).state,'running');assert.equal((await f.query('SELECT * FROM player_attempts')).rows.length,0);
 assert.equal((await f.query('SELECT * FROM question_answers')).rows.length,0);
});

test('natural shared timeout submits saved partial answers before scoring, exactly once',async t=>{
 const f=await fixture(t);
 await f.query("INSERT INTO questions VALUES (3,1,'Where?',2,TRUE)");
 await f.query("UPDATE player_products SET rubric=$1 WHERE id='demo'", [JSON.stringify([
   {question_id:1,answers:['Анна Лебедева']},{question_id:3,answers:['В архиве']}
 ])]);
 const run=await f.begin(), identity={id:run.room_user_id,room_id:run.room_id};
 await f.store.shared.saveDraft(identity,{question_id:1,text:'Анна Лебедева',revision:0});
 const end=new Date(Date.now()-1000).toISOString();
 await f.query('UPDATE rooms SET game_end_time=$1 WHERE id=$2',[end,run.room_id]);
 await Promise.all([f.store.shared.expire(run.room_id),f.store.shared.expire(run.room_id)]);
 const result=await f.store.shared.result(identity);
 assert.deepEqual(result.scoring.grades.map(x=>[x.answer_text,x.grade]),[['Анна Лебедева',5],['',0]]);
 assert.equal((await f.query('SELECT answers_submitted FROM shared_rooms WHERE room_id=$1',[run.room_id])).rows[0].answers_submitted,1);
 assert.equal((await f.query('SELECT game_end_time FROM rooms WHERE id=$1',[run.room_id])).rows[0].game_end_time,end);
 assert.equal((await f.query('SELECT * FROM question_answers WHERE room_user_id=$1',[run.room_user_id])).rows.length,2);
 assert.equal((await f.query('SELECT * FROM player_attempts WHERE run_id=$1',[run.id])).rows.length,1);
});

test('natural timeout preserves manual submissions and never promotes drafts from already finished or paused rooms',async t=>{
 const f=await fixture(t), run=await f.begin();
 const identity={id:run.room_user_id,room_id:run.room_id};
 await f.store.shared.saveDraft(identity,{question_id:1,text:'Draft',revision:0});
 const end=new Date(Date.now()-1000).toISOString();
 await f.query("UPDATE rooms SET game_end_time=$1,state='paused' WHERE id=$2",[end,run.room_id]);
 await f.store.shared.expire(run.room_id);
 assert.equal((await f.roomSync(run.room_id)).state,'paused');
 await f.query("UPDATE rooms SET state='finished' WHERE id=$1",[run.room_id]);
 await f.store.shared.expire(run.room_id);
 assert.equal((await f.query('SELECT * FROM question_answers')).rows.length,0);
 await f.query("UPDATE rooms SET state='running',game_end_time=$1 WHERE id=$2",[new Date(Date.now()+6300000).toISOString(),run.room_id]);
 await f.store.shared.submitAnswers(identity,{answers:[{question_id:1,text:'Manual',revision:1}]});
 await f.query('UPDATE rooms SET game_end_time=$1 WHERE id=$2',[end,run.room_id]);
 await f.store.shared.expire(run.room_id);
 assert.deepEqual((await f.query('SELECT answer_text FROM question_answers')).rows,[{answer_text:'Manual'}]);
});

test('real HTTP: a finished team can read only its result, while gameplay and invalid identities remain blocked',async t=>{
 const f=await fixture(t);const run=await f.begin();
 const fs=require('node:fs'),vm=require('node:vm'),express=require('../backend/node_modules/express'),jwt=require('../backend/node_modules/jsonwebtoken');
 const secret='result-route-test-secret';const dependencies={express,jsonwebtoken:jwt,'../models/user':{},'../models/room':{},'../services/roomTimer':{syncRoomTimer:f.roomSync},'../services/playerRuntime':{cabinet:f.store}};
 function load(path){const module={exports:{}};vm.runInNewContext(fs.readFileSync(path,'utf8'),{module,process:{env:{JWT_SECRET:secret}},require:name=>{if(!(name in dependencies))throw Error('Unexpected dependency '+name);return dependencies[name];}});return module.exports;}
 dependencies['../middleware/auth']=load('backend/middleware/auth.js');
 const respond=(_req,res)=>res.json({ok:true});dependencies['../controllers/gameController']={visitLocation:respond,getActiveScenario:respond,getVisitedLocations:respond,roomEventsStream:respond};dependencies['../controllers/statsController']={getUserAttempts:respond};dependencies['../controllers/addressBookController']={getAddressBookSections:respond,getAddressBookEntries:respond};dependencies['./investigationBoard']=express.Router();dependencies['./sharedGame']=express.Router();
 const app=express();app.use('/api/game',load('backend/routes/game.js'));app.use((e,_req,res,_next)=>res.status(e.status||500).json({error:e.message}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 const token=id=>jwt.sign({room_user_id:id,room_id:run.room_id},secret,{expiresIn:'24h'});
 const get=(path,auth=token(run.room_user_id))=>fetch('http://127.0.0.1:'+server.address().port+'/api/game/'+path,{headers:{Authorization:'Bearer '+auth}});
 assert.equal((await get('shared/result')).status,409);
 await f.store.shared.submitAnswers({id:run.room_user_id,room_id:run.room_id},{finish:true,answers:[{question_id:1,text:'Анна Лебедева',revision:0}]});
 const result=await get('shared/result');assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'no-store');assert.equal((await result.json()).scoring.grades[0].grade,5);
 assert.equal((await get('scenario')).status,403);assert.equal((await get('shared/result',token(run.room_user_id+100))).status,403);
 assert.equal((await get('shared/result','invalid')).status,403);assert.equal((await get('shared/result',jwt.sign({room_user_id:run.room_user_id,room_id:run.room_id},secret,{expiresIn:-1}))).status,403);
});

test('new and existing accounts receive the free demo in their library without an order or a used attempt',async t=>{
 const f=await fixture(t,false);
 await f.query("INSERT INTO player_products (id,scenario_id,title,description,cover,price,duration_seconds,difficulty,max_attempts) VALUES ('borrowed-time',1,'Время взаймы','Демо','/assets/landing/borrowed-time-case-cover-v1.webp',0,5400,2,3)");
 const fresh=await f.store.register(f.registration('fresh@example.test'));
 for(const id of [f.account.account.id,fresh.account.id]){
  const profile=await f.store.profile(id);const demo=profile.products.find(p=>p.id==='borrowed-time');
  assert.equal(demo.owned,true);assert.equal(demo.price,0);assert.equal(demo.duration_seconds,5400);assert.equal(demo.attempts_used,0);
  assert.deepEqual(profile.bundles,[]);
 }
 assert.equal((await f.query('SELECT * FROM player_orders')).rows.length,0);
 assert.equal((await f.query('SELECT * FROM player_attempts')).rows.length,0);
 const run=await f.store.start(fresh.account.id,{product_id:'borrowed-time',team_name:'Демо-команда',request_key:randomUUID()});
 const room=await f.roomSync(run.room_id);assert.equal(room.state,'pending');assert.equal(room.duration_seconds,5400);
});
test('optional personal details normalize, remain private and can be cleared without changing the phone store', async t=>{
 const f=await fixture(t);const id=f.account.account.id;const base={username:'Следователь',email:f.account.account.email};
 const updated=await f.store.updateAccount(id,{...base,phone:'8 (999) 000-12-34',city:' Казань ',telegram:'https://t.me/detective_team/',vk:'vk.ru/detective.test'});
 assert.equal(updated.account.phone,'+79990001234');assert.equal(updated.account.city,'Казань');assert.equal(updated.account.telegram,'@detective_team');assert.equal(updated.account.vk,'https://vk.com/detective.test');
 assert.equal((await f.store.authenticate(updated.token)).city,'Казань');
 assert.deepEqual((await f.query('SELECT phone FROM player_account_phones WHERE account_id=$1',[id])).rows,[{phone:'+79990001234'}]);
 const other=await f.store.register(f.registration('other-private@example.test'));
 assert.equal((await f.store.authenticate(other.token)).city,'');
 assert.equal(JSON.stringify(await f.store.catalog()).includes('detective_team'),false);
 await f.store.updateAccount(id,{...base,city:'',telegram:'',vk:''});
 const saved=await f.store.authenticate(updated.token);assert.equal(saved.city,'');assert.equal(saved.telegram,'');assert.equal(saved.vk,'');assert.equal(saved.phone,'+79990001234');
});

test('invalid optional contacts roll back account edits and do not replace canonical phone or social fields', async t=>{
 const f=await fixture(t);const id=f.account.account.id;const base={username:'Следователь',email:f.account.account.email};
 await f.store.updateAccount(id,{...base,city:'Казань',telegram:'@detective_team'});
 await rejected(f.store.updateAccount(id,{...base,username:'Новое имя',city:'Москва',telegram:'<script>'}),400);
 await rejected(f.store.updateAccount(id,{...base,username:'Новое имя',city:'Москва',phone:'not a phone'}),400);
 const saved=await f.store.authenticate(f.account.token);assert.equal(saved.username,'Следователь');assert.equal(saved.city,'Казань');assert.equal(saved.telegram,'@detective_team');assert.equal(saved.phone,'+12025550101');
});

test('registration requires a valid phone, stores it privately, and preserves login for legacy accounts', async t=>{
 const f=await fixture(t);const email='phone@example.test';const base=f.registration(email);
 for(const phone of [undefined, '', {}, '+111', 'не телефон', '+7 000-00-00', '++12025550101'])
   await rejected(f.store.register({...base,phone}),400);
 assert.equal((await f.query('SELECT id FROM player_accounts WHERE email=$1',[email])).rows.length,0);
 const {account,token}=await f.store.register({...base,phone:'8 (999) 000-12-34'});
 assert.deepEqual((await f.query('SELECT phone FROM player_account_phones WHERE account_id=$1',[account.id])).rows,[{phone:'+79990001234'}]);
 assert.equal(account.phone,'+79990001234');
 assert.equal((await f.store.authenticate(token)).phone,'+79990001234');
 assert.equal(JSON.stringify(await f.store.catalog()).includes('+79990001234'),false);
 await f.query('DELETE FROM player_account_phones WHERE account_id=$1',[f.account.account.id]);
 assert.equal((await f.store.login(f.registration())).account.id,f.account.account.id);
});

test('registration validates agreement, confirmation, Unicode password length and unique normalized email',async t=>{const f=await fixture(t);await rejected(f.store.register({...f.registration('other@test.ru'),accept_terms:false}),400);await rejected(f.store.register({...f.registration('other@test.ru'),confirm_password:'different'}),400);await rejected(f.store.register({...f.registration('other@test.ru'),password:'я'.repeat(40),confirm_password:'я'.repeat(40)}),400);await rejected(f.store.register(f.registration('DETECTIVE@EXAMPLE.TEST')),409);const row=(await f.query('SELECT * FROM player_accounts')).rows[0];assert.notEqual(row.password_hash,'secret-password');assert.equal(f.account.account.password_hash,undefined);assert.equal((await f.store.authenticate(f.account.token)).email,'detective@example.test');});
test('login, logout and expiration enforce sessions',async t=>{const f=await fixture(t);await rejected(f.store.login({email:'detective@example.test',password:'wrong'}),401);const login=await f.store.login({email:' DETECTIVE@EXAMPLE.TEST ',password:'secret-password'});assert.equal((await f.store.authenticate(login.token)).id,f.account.account.id);await f.store.logout(login.token);await rejected(f.store.authenticate(login.token),401);await f.query("UPDATE player_login_sessions SET expires_at='2000-01-01'");await rejected(f.store.authenticate(f.account.token),401);});
test('password change requires current password and revokes old sessions',async t=>{const f=await fixture(t);await rejected(f.store.updateAccount(f.account.account.id,{username:'Новое имя',email:'new@test.ru',current_password:'wrong'}),400);const updated=await f.store.updateAccount(f.account.account.id,{username:'Новое имя',email:'new@test.ru',current_password:'secret-password',new_password:'next-password',confirm_password:'next-password'});await rejected(f.store.authenticate(f.account.token),401);assert.equal((await f.store.authenticate(updated.token)).email,'new@test.ru');await rejected(f.store.login({email:'new@test.ru',password:'secret-password'}),401);});
test('recovery links are expiring, single-use and revoke sessions',async t=>{const f=await fixture(t);const reset=await f.store.requestReset({email:'detective@example.test'});const body={token:reset.reset_url.split('#')[1],password:'new-password',confirm_password:'new-password'};await f.store.resetPassword(body);await rejected(f.store.resetPassword(body),400);await rejected(f.store.authenticate(f.account.token),401);const expired=await f.store.requestReset({email:'detective@example.test'});await f.query("UPDATE player_password_resets SET expires_at='2000-01-01'");await rejected(f.store.resetPassword({...body,token:expired.reset_url.split('#')[1]}),400);});
test('client flags cannot enable payments or recovery outside local mode',async t=>{const f=await fixture(t,false);await rejected(f.store.purchase(f.account.account.id,{confirm_local:true,product_id:'paid',request_key:randomUUID()}),503);await rejected(f.store.requestReset({email:'detective@example.test'}),503);});
test('catalog hides answer keys and checks ownership before creating a paid game',async t=>{const f=await fixture(t);const products=await f.store.catalog(f.account.account.id);assert.equal(products[0].owned,true);assert.equal(products[1].owned,false);assert.equal(products[0].rubric,undefined);assert.equal(products[0].solution,undefined);await rejected(f.start({product_id:'paid'}),403);});
test('checkout uses server price, is idempotent and rejects already owned cases',async t=>{const f=await fixture(t);const body={product_id:'paid',amount:1,confirm_local:true,request_key:randomUUID()};const [a,b]=await Promise.all([f.store.purchase(f.account.account.id,body),f.store.purchase(f.account.account.id,body)]);assert.equal(a.id,b.id);assert.equal(a.amount,2000);assert.equal((await f.query('SELECT * FROM player_orders')).rows.length,1);await rejected(f.store.purchase(f.account.account.id,{...body,request_key:randomUUID()}),409);assert.equal((await f.store.catalog(f.account.account.id))[1].owned,true);});
test('bundle uses server price and grants every included case',async t=>{const f=await fixture(t);const order=await f.store.purchase(f.account.account.id,{bundle_id:'starter',confirm_local:true,request_key:randomUUID()});assert.equal(order.amount,1800);assert.equal((await f.query('SELECT * FROM player_entitlements')).rows.length,2);});
test('concurrent creation with same request key consumes just one attempt',async t=>{const f=await fixture(t);const key=randomUUID();const [a,b]=await Promise.all([f.start({request_key:key}),f.start({request_key:key})]);assert.equal(a.id,b.id);assert.equal((await f.query('SELECT * FROM rooms')).rows.length,1);await rejected(f.start({team_password:'other-password'}),409);assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_used,0);});
test('pause preserves time and continuing does not consume another attempt',async t=>{const f=await fixture(t);const run=await f.begin();await f.store.control(f.account.account.id,run.id,'pause');const before=await f.roomSync(run.room_id);await f.query('UPDATE rooms SET paused_at=$1 WHERE id=$2',[new Date(Date.now()-600000).toISOString(),run.room_id]);await f.store.control(f.account.account.id,run.id,'resume');const after=await f.roomSync(run.room_id);assert.ok(new Date(after.game_end_time)>new Date(before.game_end_time));assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_used,0);});

test('shared questions remain secret and both answer writes stay blocked for the standard 15 minutes',async t=>{
 const f=await fixture(t);const run=await f.start();
 const identity={id:run.room_user_id,room_id:run.room_id};
 let state=await f.store.shared.snapshot(identity);assert.equal(state.questions_access.remaining_seconds,900);assert.deepEqual(state.questions,[]);
 await f.store.control(f.account.account.id,run.id,'start');
 state=await f.store.shared.snapshot(identity);assert.deepEqual(state.questions,[]);assert.equal(state.questions_access.is_open,false);
 await rejected(f.store.shared.saveDraft(identity,{question_id:1,text:'Early',revision:0}),403);
 await rejected(f.store.shared.submitAnswers(identity,{answers:[{question_id:1,text:'Early',revision:0}]}),403);
 assert.equal((await f.query('SELECT * FROM question_answers')).rows.length,0);
 await f.store.control(f.account.account.id,run.id,'pause');
 assert.equal((await f.store.shared.snapshot(identity)).questions_access.remaining_seconds,900);
 await f.query('UPDATE rooms SET game_end_time=$1,paused_at=$2 WHERE id=$3',[new Date(Date.now()+6200000).toISOString(),new Date().toISOString(),run.room_id]);
 state=await f.store.shared.snapshot(identity);assert.equal(state.questions_access.is_open,true);assert.equal(state.questions[0].question_text,'Who?');
 await f.store.control(f.account.account.id,run.id,'resume');
 await f.store.shared.saveDraft(identity,{question_id:1,text:'Now open',revision:0});
 assert.equal((await f.store.shared.snapshot(identity)).questions[0].answer_text,'Now open');
});

test('cabinet fixes the delay at 15 minutes and ignores client attempts to override it',async t=>{
 for(const delay of [undefined,0,-1,120,'abc',1.5]){
  const f=await fixture(t);const run=await f.start({questions_delay_minutes:delay});
  assert.equal((await f.roomSync(run.room_id)).questions_delay_seconds,900);
  assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_used,0);
 }
});
test('unrelated account cannot enter, control or read a private game',async t=>{const f=await fixture(t);const run=await f.start();const other=await f.store.register(f.registration('second@test.ru'));await rejected(f.store.enter(other.account.id,run.id),404);await rejected(f.store.control(other.account.id,run.id,'finish'),404);await rejected(f.store.result(other.account.id,run.id),404);});
test('invite joins without an account and never grants creator controls',async t=>{const f=await fixture(t);const run=await f.begin();const identity=await f.store.enter(f.account.account.id,run.id);const token=identity.shared_access.invite_path.split('#')[1];const joined=await f.store.shared.join(token);assert.equal(joined.user.id,run.room_user_id);assert.equal(joined.shared_access.is_owner,false);assert.equal(joined.shared_access.run_id,null);await rejected(f.store.shared.join('invalid'),404);const profile=await f.store.profile(f.account.account.id);assert.equal(profile.products[0].attempts_used,0);});
test('demo grading uses stored answers and finish never changes a finalized score',async t=>{const f=await fixture(t);const run=await f.begin();await rejected(f.store.result(f.account.account.id,run.id),409);await f.store.shared.submitAnswers({id:run.room_user_id,room_id:run.room_id},{answers:[{question_id:1,text:'Анна, Лебедева!',revision:0}]});await f.store.control(f.account.account.id,run.id,'finish',{confirmed:true});const result=await f.store.result(f.account.account.id,run.id);assert.equal(result.run.score,2000);assert.equal(result.solution,'Solution');await f.store.control(f.account.account.id,run.id,'finish',{confirmed:true});const profile=await f.store.profile(f.account.account.id);assert.equal(profile.stats.played,1);assert.equal(profile.stats.rating,0);await rejected(f.store.control(f.account.account.id,run.id,'resume'),409);});
test('server enforces three attempts after separate completed games',async t=>{const f=await fixture(t);for(let i=0;i<3;i++){const run=await f.begin({team_password:'team-secret-'+i});assert.equal(run.attempt_number,i+1);await f.finish(run);}await rejected(f.begin({team_password:'fourth-password'}),409);assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_left,0);});
test('expired timer finalizes history and preserves its result on later reads',async t=>{const f=await fixture(t);const run=await f.begin();await f.query("UPDATE rooms SET game_end_time='2000-01-01' WHERE id=$1",[run.room_id]);const history=await f.store.history(f.account.account.id);assert.equal(history[0].state,'finished');assert.equal(history[0].score,0);assert.equal(history[0].elapsed_seconds,7200);assert.equal((await f.store.history(f.account.account.id))[0].score,0);});
test('overall rating uses the first paid completion even when a replay scores higher',async t=>{const f=await fixture(t);await f.store.purchase(f.account.account.id,{product_id:'paid',confirm_local:true,request_key:randomUUID()});for(const [i,score]of [800,1200].entries()){const run=await f.begin({product_id:'paid',team_password:'paid-password-'+i});await f.finish(run);assert.equal((await f.store.result(f.account.account.id,run.id)).run.result_status,'pending_review');await f.query("UPDATE player_runs SET score=$1,result_status='graded' WHERE id=$2",[score,run.id]);}const profile=await f.store.profile(f.account.account.id);assert.equal(profile.stats.rating,800);assert.equal(profile.stats.rank,1);});

function answerController(room) {
 const module={exports:{}};const requests=[],created=[];
 const dependencies={
  '../services/questionAccess':require('../backend/services/questionAccess'),
  '../models/question':{getByScenario:async id=>{requests.push(id);return id===12?[{id:7}]:[];}},
  '../models/questionAnswer':{getByQuestionAndUser:async()=>null,create:async answer=>{created.push(answer);return answer;}},
  '../services/roomTimer':{syncRoomTimer:async()=>room}
 };
 require('node:vm').runInNewContext(require('node:fs').readFileSync('backend/controllers/questionController.js','utf8'),{module,console,require:name=>{if(!dependencies[name])throw new Error('Unexpected dependency '+name);return dependencies[name];}});
 return {controller:module.exports.createAnswer,requests,created};
}
async function submitAnswer(f,questionId=7){const res={statusCode:200,status(code){this.statusCode=code;return this;},json(value){this.body=value;return this;}};await f.controller({body:{question_id:questionId,answer_text:'An answer'},roomUser:{id:4,room_id:20,scenario_id:999}},res);return res;}
test('answer scope follows current room scenario, including a switched test scenario',async()=>{const f=answerController({scenario_id:12,state:'running',is_test:true});const res=await submitAnswer(f);assert.equal(res.statusCode,201);assert.equal(f.requests[0],12);assert.equal(f.created[0].room_user_id,4);});
test('cross-scenario answers never get stored',async()=>{const f=answerController({scenario_id:12,state:'running',is_test:false});assert.equal((await submitAnswer(f,8)).statusCode,403);assert.equal(f.created.length,0);});
test('paused, pending, ended and missing rooms reject answer writes',async()=>{for(const room of [null,...['paused','pending','finished'].map(state=>({scenario_id:12,state,is_test:false}))]){const f=answerController(room);assert.equal((await submitAnswer(f)).statusCode,403);assert.equal(f.created.length,0);}});

test('an expired run cannot block starting the next attempt from a stale profile',async t=>{const f=await fixture(t);const old=await f.begin();await f.query("UPDATE rooms SET game_end_time='2000-01-01' WHERE id=$1",[old.room_id]);const next=await f.start({team_password:'next-team-password'});assert.equal(next.attempt_number,2);assert.notEqual(next.room_id,old.room_id);});

test('production catalog publishes only the existing advertised case and never creates the local demo',async()=>{
 const calls=[];const module={exports:{}};
 const query=async(sql,values=[])=>{calls.push({sql,values});if(sql.startsWith('SELECT id,name'))return {rows:[{id:7,name:'Ставка на молчание',created_by:1},{id:9,name:'Неопубликованный черновик',created_by:1}]};return {rows:[]};};
 require('node:vm').runInNewContext(require('node:fs').readFileSync('backend/services/playerCatalogSeed.js','utf8'),{module,process:{env:{NODE_ENV:'production',PLAYER_LOCAL_MODE:'1'}},require:name=>{if(name==='../config/database')return {query};if(['../models/scenario','../models/address','../models/question'].includes(name))return {};throw new Error('Unexpected dependency '+name);}});
 await module.exports.seedCatalog();const inserts=calls.filter(c=>c.sql.startsWith('INSERT'));assert.equal(inserts.length,1);assert.equal(inserts[0].values[0],'silence');assert.equal(inserts[0].values[1],7);assert.match(inserts[0].sql,/ON CONFLICT\(id\) DO NOTHING/);assert.equal(calls.some(c=>c.sql.includes('FROM users')),false);
});

test('creation opens a lobby without a timer or a consumed attempt',async t=>{const f=await fixture(t);const run=await f.start();const room=await f.roomSync(run.room_id);assert.equal(room.state,'pending');assert.equal(room.game_end_time,null);assert.equal(room.duration_seconds,7200);assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_left,3);await rejected(f.store.control(f.account.account.id,run.id,'finish',{confirmed:true}),409);});
test('early finish requires shared answer submission and explicit confirmation',async t=>{const f=await fixture(t);const run=await f.begin();await rejected(f.store.control(f.account.account.id,run.id,'finish',{confirmed:true}),409);await f.store.shared.submitAnswers({id:run.room_user_id,room_id:run.room_id},{answers:[{question_id:1,text:'Анна Лебедева',revision:0}]});await rejected(f.store.control(f.account.account.id,run.id,'finish'),400);await f.store.control(f.account.account.id,run.id,'finish',{confirmed:true});await Promise.all([f.store.control(f.account.account.id,run.id,'finish',{confirmed:true}),f.store.control(f.account.account.id,run.id,'finish',{confirmed:true})]);assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_used,1);});
test('guests share canonical progress and edits reject stale revisions',async t=>{const f=await fixture(t);const run=await f.begin();const identity={id:run.room_user_id,room_id:run.room_id};await f.store.shared.saveNotes(identity,{text:'Общая улика',revision:0});await rejected(f.store.shared.saveNotes(identity,{text:'Stale',revision:0}),409);assert.equal((await f.store.shared.snapshot(identity)).notes,'Общая улика');await f.store.shared.saveDraft(identity,{question_id:1,text:'Анна Лебедева',revision:0});await rejected(f.store.shared.saveDraft(identity,{question_id:1,text:'Other',revision:0}),409);await rejected(f.store.shared.saveDraft(identity,{question_id:2,text:'Other',revision:0}),403);await rejected(f.store.shared.snapshot({id:run.room_user_id+100,room_id:run.room_id}),403);assert.equal((await f.store.shared.snapshot(identity)).questions[0].answer_text,'Анна Лебедева');});
test('answer batch is atomic and submitted answers cannot be edited later',async t=>{const f=await fixture(t);const run=await f.begin();const identity={id:run.room_user_id,room_id:run.room_id};await f.store.shared.saveDraft(identity,{question_id:1,text:'Draft',revision:0});await rejected(f.store.shared.submitAnswers(identity,{answers:[{question_id:1,text:'Stale',revision:0}]}),409);assert.equal((await f.query('SELECT * FROM question_answers')).rows.length,0);await f.store.shared.submitAnswers(identity,{answers:[{question_id:1,text:'Final',revision:1}]});await rejected(f.store.shared.saveDraft(identity,{question_id:1,text:'Changed',revision:1}),409);await f.store.shared.submitAnswers(identity,{answers:[{question_id:1,text:'Repeated',revision:1}]});assert.equal((await f.query('SELECT * FROM question_answers')).rows[0].answer_text,'Final');});
test('pending and paused rooms never consume attempts; an expired room consumes exactly once',async t=>{const f=await fixture(t);const run=await f.begin();await f.store.control(f.account.account.id,run.id,'pause');await f.query("UPDATE rooms SET game_end_time='2000-01-01',paused_at='1999-12-31T23:00:00.000Z' WHERE id=$1",[run.room_id]);assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_used,0);await f.store.control(f.account.account.id,run.id,'resume');await f.query("UPDATE rooms SET game_end_time='2000-01-01' WHERE id=$1",[run.room_id]);await Promise.all([f.store.catalog(f.account.account.id),f.store.catalog(f.account.account.id)]);assert.equal((await f.query('SELECT * FROM player_attempts')).rows.length,1);assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_used,1);});

const chief={id:1,username:'Главный',is_admin:true,admin_level:'super_admin'};
const organizer={id:1,username:'Организатор',is_admin:true,admin_level:'admin'};
const outsider={id:99,username:'Чужой',is_admin:true,admin_level:'admin'};
const adminBody=extra=>({request_key:randomUUID(),reason:'Проверка управления',...extra});
test('admin player search is scoped and never exposes password hashes or session tokens',async t=>{
 const f=await fixture(t);const run=await f.start();
 const list=await f.store.admin.players(chief,{q:'DETECTIVE@EXAMPLE'});assert.equal(list.total,1);assert.equal(list.items[0].id,f.account.account.id);assert.equal(list.items[0].phone,'+12025550101');
 const card=await f.store.admin.player(organizer,f.account.account.id);assert.equal(card.account.password_hash,undefined);assert.equal(card.account.phone,'+12025550101');assert.equal(card.games[0].id,run.room_id);assert.equal(card.products.length,2);
 await f.query('DELETE FROM player_account_phones WHERE account_id=$1',[f.account.account.id]);
 assert.equal((await f.store.admin.players(chief)).items[0].phone,null);
 assert.equal((await f.store.admin.player(organizer,f.account.account.id)).account.phone,null);
 assert.equal((await f.store.admin.players(outsider)).total,0);await rejected(f.store.admin.player(outsider,f.account.account.id),404);
 await rejected(f.store.admin.players({id:1,is_admin:false}),403);
});
test('manual access is audited and idempotent without fabricating a paid order',async t=>{
 const f=await fixture(t);const body=adminBody({action:'grant_access',product_id:'paid'});
 await rejected(f.store.admin.grant(organizer,f.account.account.id,body),403);
 const [a,b]=await Promise.all([f.store.admin.grant(chief,f.account.account.id,body),f.store.admin.grant(chief,f.account.account.id,body)]);assert.deepEqual(a,b);
 assert.equal((await f.store.catalog(f.account.account.id)).find(p=>p.id==='paid').owned,true);
 assert.equal((await f.query('SELECT * FROM player_orders')).rows.length,0);assert.equal((await f.store.admin.journal(chief)).length,1);
 await rejected(f.store.admin.grant(chief,f.account.account.id,{...body,reason:'Другая причина'}),409);
 await rejected(f.store.admin.grant(chief,f.account.account.id,adminBody({action:'grant_access',product_id:'paid'})),409);
});
test('added attempts survive reload, preserve completed history and work in player and admin starts',async t=>{
 const f=await fixture(t);for(let i=0;i<3;i++){const run=await f.begin();await f.finish(run);}
 await rejected(f.start(),409);
 const body=adminBody({action:'add_attempts',product_id:'demo',amount:2});await f.store.admin.grant(chief,f.account.account.id,body);await f.store.admin.grant(chief,f.account.account.id,body);
 const product=(await f.store.catalog(f.account.account.id)).find(p=>p.id==='demo');assert.equal(product.attempts_used,3);assert.equal(product.attempts_left,2);assert.equal(product.max_attempts,5);
 assert.equal((await f.query('SELECT * FROM player_attempts')).rows.length,3);
 const fourth=await f.start();await f.store.control(f.account.account.id,fourth.id,'start');await f.query('UPDATE rooms SET game_end_time=$1 WHERE id=$2',[new Date(Date.now()+6300000).toISOString(),fourth.room_id]);await f.finish(fourth);
 const fifth=await f.start();await f.store.admin.control(chief,fifth.room_id,adminBody({action:'start'}));assert.equal((await f.roomSync(fifth.room_id)).state,'running');
 assert.equal((await f.store.admin.player(chief,f.account.account.id)).products.find(p=>p.id==='demo').attempts_left,1);
 await rejected(f.store.admin.grant(chief,f.account.account.id,adminBody({action:'add_attempts',product_id:'paid',amount:1})),409);
});
test('admin timer controls preserve paused time, are idempotent and record every accepted action',async t=>{
 const f=await fixture(t);const run=await f.start();
 const listing=await f.store.admin.rooms(organizer,{q:'Команда',state:'pending'});assert.equal(listing.items.length,1);assert.equal(listing.items[0].owner_id,f.account.account.id);
 await f.store.admin.control(organizer,run.room_id,adminBody({action:'start'}));await f.store.admin.control(organizer,run.room_id,adminBody({action:'pause'}));
 const before=await f.roomSync(run.room_id);const remaining=f.store.admin.room(organizer,run.room_id);assert.equal((await remaining).room.state,'paused');
 const body=adminBody({action:'add_time',minutes:15});await f.store.admin.control(organizer,run.room_id,body);await f.store.admin.control(organizer,run.room_id,body);
 const after=await f.roomSync(run.room_id);assert.equal(after.duration_seconds,before.duration_seconds+900);assert.equal(new Date(after.game_end_time)-new Date(before.game_end_time),900000);assert.equal(after.paused_at,before.paused_at);
 await f.store.admin.control(organizer,run.room_id,adminBody({action:'resume'}));assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_used,0);
 assert.equal((await f.store.admin.journal(organizer,{room_id:run.room_id})).length,4);
});

test('administrator controls keep an untimed shared room open through pause and resume until manual finish',async t=>{
 const f=await fixture(t);const run=await f.start();
 await f.query('UPDATE rooms SET duration_seconds=0,questions_delay_seconds=0 WHERE id=$1',[run.room_id]);
 await f.store.admin.control(organizer,run.room_id,adminBody({action:'start'}));
 let room=await f.roomSync(run.room_id);assert.equal(room.state,'running');assert.equal(room.game_end_time,null);
 await f.store.admin.control(organizer,run.room_id,adminBody({action:'pause'}));
 assert.equal((await f.roomSync(run.room_id)).state,'paused');
 await f.store.admin.control(organizer,run.room_id,adminBody({action:'resume'}));
 room=await f.roomSync(run.room_id);assert.equal(room.state,'running');assert.equal(room.game_end_time,null);
 assert.equal((await f.store.shared.snapshot({id:run.room_user_id,room_id:run.room_id})).questions_access.is_open,true);
 await rejected(f.store.admin.control(organizer,run.room_id,adminBody({action:'add_time',minutes:15})),400);
 await f.store.admin.control(organizer,run.room_id,adminBody({action:'finish',confirmed:true}));
 assert.equal((await f.roomSync(run.room_id)).state,'finished');
});

test('adding time to shared rooms preserves lobby, running and paused state without resetting question access',async t=>{
 const f=await fixture(t);const run=await f.start();
 for(const state of ['pending','running','paused']){
  const end=state==='pending'?null:new Date(Date.now()+3600000).toISOString();
  const paused=state==='paused'?new Date().toISOString():null;
  await f.query('UPDATE rooms SET state=$1,game_end_time=$2,paused_at=$3 WHERE id=$4',[state,end,paused,run.room_id]);
  const before=await f.roomSync(run.room_id),body=adminBody({action:'add_time',minutes:10});
  await f.store.admin.control(organizer,run.room_id,body);await f.store.admin.control(organizer,run.room_id,body);
  const after=await f.roomSync(run.room_id);
  assert.equal(after.state,state);assert.equal(after.duration_seconds,before.duration_seconds+600);
  assert.equal(after.paused_at,paused);assert.equal(after.game_start_time,before.game_start_time);
  assert.equal(after.questions_delay_seconds,before.questions_delay_seconds);
  assert.equal(after.game_end_time,end?new Date(new Date(end).getTime()+600000).toISOString():null);
 }
 assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_used,0);
 assert.equal((await f.store.admin.journal(organizer,{room_id:run.room_id})).filter(j=>j.action==='add_time').length,3);
});

test('adding time also supports legacy organizer rooms with scoped access, validation and no timer restart',async t=>{
 const f=await fixture(t);
 for(const state of ['pending','running','paused']){
  const end=state==='pending'?null:new Date(Date.now()+3600000).toISOString(),paused=state==='paused'?new Date().toISOString():null;
  const room=(await f.query('INSERT INTO rooms (name,scenario_id,created_by,duration_seconds,is_test,state,game_end_time,paused_at) VALUES ($1,1,$2,7200,FALSE,$3,$4,$5) RETURNING id',['Обычная комната',organizer.id,state,end,paused])).rows[0];
  const body=adminBody({action:'add_time',minutes:15});
  await rejected(f.store.admin.control(outsider,room.id,body),404);
  await f.store.admin.control(organizer,room.id,body);await f.store.admin.control(organizer,room.id,body);
  const after=await f.roomSync(room.id);assert.equal(after.duration_seconds,8100);assert.equal(after.state,state);assert.equal(after.paused_at,paused);
  assert.equal(after.game_end_time,end?new Date(new Date(end).getTime()+900000).toISOString():null);
  for(const minutes of [0,-1,241,1.5,'15'])await rejected(f.store.admin.control(chief,room.id,adminBody({action:'add_time',minutes})),400);
  await f.query("UPDATE rooms SET state='finished' WHERE id=$1",[room.id]);
  await rejected(f.store.admin.control(chief,room.id,adminBody({action:'add_time',minutes:15})),409);
 }
 const testRoom=(await f.query("INSERT INTO rooms (name,scenario_id,created_by,duration_seconds,is_test,state) VALUES ('Тест',1,$1,0,TRUE,'running') RETURNING id",[organizer.id])).rows[0];
 await rejected(f.store.admin.control(chief,testRoom.id,adminBody({action:'add_time',minutes:15})),400);
 assert.equal((await f.store.admin.journal(organizer)).filter(j=>j.action==='add_time').length,3);
});
test('admin can force confirmed finish without answers, consuming one attempt and preventing restart',async t=>{
 const f=await fixture(t);const run=await f.begin();const body=adminBody({action:'finish',confirmed:true});
 await rejected(f.store.admin.control(chief,run.room_id,{...body,confirmed:false}),400);
 await f.store.admin.control(chief,run.room_id,body);await f.store.admin.control(chief,run.room_id,body);
 assert.equal((await f.store.catalog(f.account.account.id))[0].attempts_used,1);assert.equal((await f.store.admin.room(chief,run.room_id)).run.score,0);
 await rejected(f.store.admin.control(chief,run.room_id,adminBody({action:'start'})),409);await rejected(f.store.admin.control(chief,run.room_id,adminBody({action:'add_time',minutes:10})),409);
 assert.equal((await f.store.admin.journal(chief,{room_id:run.room_id})).length,1);
});
test('organizers cannot inspect, invite or mutate another organizer room, answers or journal',async t=>{
 const f=await fixture(t);const run=await f.begin();await f.store.shared.saveDraft({id:run.room_user_id,room_id:run.room_id},{question_id:1,text:'Private answer',revision:0});
 await f.store.admin.control(chief,run.room_id,adminBody({action:'pause'}));
 assert.equal((await f.store.admin.rooms(outsider)).total,0);await rejected(f.store.admin.room(outsider,run.room_id),404);
 await rejected(f.store.admin.control(outsider,run.room_id,adminBody({action:'resume'})),404);assert.equal((await f.store.admin.journal(outsider)).length,0);
 assert.equal((await f.store.admin.room(organizer,run.room_id)).questions[0].answer_text,'Private answer');
});
test('admin rejects invalid values and never records a failed grant or timer action',async t=>{
 const f=await fixture(t);const run=await f.start();
 for(const amount of [0,-1,11,1.5,'1'])await rejected(f.store.admin.grant(chief,f.account.account.id,adminBody({action:'add_attempts',product_id:'demo',amount})),400);
 await rejected(f.store.admin.grant(chief,f.account.account.id,adminBody({action:'add_attempts',product_id:'demo',amount:1,reason:''})),400);
 await rejected(f.store.admin.control(chief,run.room_id,adminBody({action:'finish',confirmed:true})),409);
 await rejected(f.store.admin.control(chief,run.room_id,adminBody({action:'add_time',minutes:0})),400);
 assert.equal((await f.store.admin.journal(chief)).length,0);assert.equal((await f.query('SELECT * FROM player_attempt_credits')).rows.length,0);
});
test('admin room filters settle expired timers and finish attempts exactly once',async t=>{
 const f=await fixture(t);const run=await f.begin();await f.query("UPDATE rooms SET game_end_time='2000-01-01' WHERE id=$1",[run.room_id]);
 assert.equal((await f.store.admin.rooms(chief,{state:'running'})).total,0);assert.equal((await f.store.admin.rooms(chief,{state:'finished'})).total,1);
 assert.equal((await f.query('SELECT * FROM player_attempts')).rows.length,1);
});

test('finished shared rooms reject owner entry, invitation, guest identity and old-session snapshots after either finisher',async t=>{
 for(const finisher of ['player','admin']){
  const f=await fixture(t);const run=await f.begin();const before=await f.store.enter(f.account.account.id,run.id);const token=before.shared_access.invite_path.split('#')[1];
  if(finisher==='player')await f.finish(run);else await f.store.admin.control(chief,run.room_id,adminBody({action:'finish',confirmed:true}));
  for(const operation of [()=>f.store.enter(f.account.account.id,run.id),()=>f.store.shared.join(token),()=>f.store.shared.identity(run.room_id,{id:f.account.account.id}),()=>f.store.shared.snapshot({id:run.room_user_id,room_id:run.room_id}),()=>f.store.shared.saveNotes({id:run.room_user_id,room_id:run.room_id},{text:'late',revision:0})])await rejected(operation(),403);
  await rejected(f.store.shared.adminInvite(run.room_id,chief),409);assert.equal((await f.store.history(f.account.account.id))[0].invite_path,undefined);
  assert.equal((await f.store.result(f.account.account.id,run.id)).run.state,'finished');assert.equal((await f.store.admin.room(chief,run.room_id)).invite_path,null);
 }
});
test('an expired room is closed before invitation or account entry can mint another JWT',async t=>{
 const f=await fixture(t);const run=await f.begin();const identity=await f.store.enter(f.account.account.id,run.id);await f.query("UPDATE rooms SET game_end_time='2000-01-01' WHERE id=$1",[run.room_id]);
 await rejected(f.store.shared.join(identity.shared_access.invite_path.split('#')[1]),403);await rejected(f.store.enter(f.account.account.id,run.id),403);assert.equal((await f.query('SELECT * FROM player_attempts')).rows.length,1);
});

const scoringBody=extra=>({revision:0,reason:'Проверка формулы',request_key:randomUUID(),...extra});
const paidStart=async f=>{await f.store.admin.grant(chief,f.account.account.id,adminBody({action:'grant_access',product_id:'paid'}));return f.begin({product_id:'paid'});};

test('existing v1 rooms retain their fee and rating through completion, restart and corrected publication',async t=>{
 const f=await fixture(t),run=await paidStart(f);
 assert.equal((await f.store.scoring.publicSummary(run.room_id)).formula_version,2);
 await f.query('UPDATE player_room_scoring SET formula_version=1 WHERE room_id=$1',[run.room_id]);
 await f.finish(run);
 const published=await f.store.scoring.saveReview(chief,run.room_id,scoringBody({publish:true,grades:[{question_id:2,grade:3,comment:''}]}));
 assert.equal(published.calculation.fee,720);assert.equal(published.calculation.formula_version,1);
 await f.store.init();
 const saved=await f.store.result(f.account.account.id,run.id);
 assert.equal(saved.run.score,720);assert.equal(saved.scoring.fee,720);assert.equal(saved.scoring.rating_points,720);assert.equal(saved.scoring.formula_version,1);
 const corrected=await f.store.scoring.saveReview(chief,run.room_id,scoringBody({revision:1,publish:true,grades:[{question_id:2,grade:4,comment:'Исправление'}]}));
 assert.equal(corrected.calculation.fee,1280);assert.equal(corrected.calculation.formula_version,1);
 assert.equal((await f.store.profile(f.account.account.id)).stats.rating,1280);
});
test('scoring settings, criteria and questions are frozen at room creation',async t=>{
 const f=await fixture(t);const body=scoringBody({max_fee:3000,standard_trips:10,criteria:[{question_id:2,text:'Первоначальный критерий'}]});await f.store.scoring.saveSettings(chief,2,body);await f.store.scoring.saveSettings(chief,2,body);
 const run=await paidStart(f);await f.store.scoring.saveSettings(chief,2,scoringBody({revision:1,max_fee:5000,standard_trips:30,criteria:[{question_id:2,text:'Новый критерий'}]}));await f.query("UPDATE questions SET question_text='Изменённый вопрос',is_active=FALSE WHERE id=2");
 const conditions=await f.store.scoring.publicSummary(run.room_id);assert.equal(conditions.max_fee,3000);assert.equal(conditions.standard_trips,10);assert.equal((await f.store.shared.snapshot({id:run.room_user_id,room_id:run.room_id})).questions[0].question_text,'Why?');assert.equal(await f.store.scoring.questionInOpenRoom(2),true);
 await f.finish(run);const review=await f.store.scoring.review(chief,run.room_id);assert.equal(review.questions[0].criteria,'Первоначальный критерий');assert.equal(review.questions[0].question_text,'Why?');assert.equal(await f.store.scoring.questionInOpenRoom(2),false);
});
test('draft review stays private; incomplete publication rolls back and complete publication is idempotent',async t=>{
 const f=await fixture(t);await f.query("INSERT INTO questions VALUES (3,2,'Second?',2,TRUE)");const run=await paidStart(f);
 await f.store.shared.submitAnswers({id:run.room_user_id,room_id:run.room_id},{answers:[{question_id:2,text:'First answer',revision:0},{question_id:3,text:'Second answer',revision:0}]});await f.store.control(f.account.account.id,run.id,'finish',{confirmed:true});
 await f.store.scoring.saveReview(chief,run.room_id,scoringBody({publish:false,grades:[{question_id:2,grade:3,comment:'Черновая оценка'}]}));const draft=await f.store.result(f.account.account.id,run.id);assert.equal(draft.scoring.fee,null);assert.equal(draft.scoring.points,null);assert.deepEqual(draft.scoring.grades,[]);
 await rejected(f.store.scoring.saveReview(chief,run.room_id,scoringBody({revision:1,publish:true,grades:[{question_id:2,grade:4,comment:'Changed'}]})),400);assert.equal((await f.store.scoring.review(chief,run.room_id)).questions[0].grade,3);
 const publish=scoringBody({revision:1,publish:true,grades:[{question_id:2,grade:4,comment:'Хорошо'},{question_id:3,grade:5,comment:'Полный ответ'}]});const a=await f.store.scoring.saveReview(chief,run.room_id,publish),b=await f.store.scoring.saveReview(chief,run.room_id,publish);assert.deepEqual(a,b);assert.equal(a.calculation.fee,1800);
 const result=await f.store.result(f.account.account.id,run.id);assert.equal(result.run.score,1800);assert.equal(result.scoring.points,9);assert.equal(result.scoring.grades[1].comment,'Полный ответ');assert.equal((await f.store.scoring.review(chief,run.room_id)).revision,2);
 await f.store.scoring.saveReview(chief,run.room_id,scoringBody({revision:2,publish:false,grades:[{question_id:2,grade:0,comment:'Новая черновая оценка'}]}));assert.equal((await f.store.result(f.account.account.id,run.id)).scoring.fee,1800);assert.equal((await f.store.result(f.account.account.id,run.id)).scoring.grades[0].grade,4);await f.query('DELETE FROM question_answers WHERE room_user_id=$1',[run.room_user_id]);assert.equal((await f.store.scoring.review(chief,run.room_id)).questions[0].answer_text,'First answer');assert.equal((await f.store.result(f.account.account.id,run.id)).scoring.grades[0].answer_text,'First answer');
});
test('fee counts accepted successful, unsuccessful and repeated team trips and freezes the count at finish',async t=>{
 const f=await fixture(t);const run=await paidStart(f);for(let i=0;i<39;i++)await f.query('INSERT INTO visit_attempts (user_id,room_id,scenario_id,found) VALUES ($1,$2,2,$3)',[run.room_user_id,run.room_id,i%2]);await f.query('INSERT INTO visit_attempts (user_id,room_id,scenario_id,found) VALUES ($1,$2,2,TRUE)',[999,run.room_id]);await f.finish(run);
 const pub=scoringBody({publish:true,grades:[{question_id:2,grade:4,comment:''}]});const scored=await f.store.scoring.saveReview(chief,run.room_id,pub);assert.equal(scored.calculation.trips,40);assert.equal(scored.calculation.fee,1131);
 await f.query('INSERT INTO visit_attempts (user_id,room_id,scenario_id,found) VALUES ($1,$2,2,TRUE)',[run.room_user_id,run.room_id]);assert.equal((await f.store.scoring.publicSummary(run.room_id)).trips,40);
});
test('missing answers require zero and zero-trip investigations earn zero even with correct answers',async t=>{
 const f=await fixture(t);const run=await paidStart(f);await f.query('DELETE FROM visit_attempts');await f.store.admin.control(chief,run.room_id,adminBody({action:'finish',confirmed:true}));await rejected(f.store.scoring.saveReview(chief,run.room_id,scoringBody({publish:true,grades:[{question_id:2,grade:5,comment:''}]})),400);
 const zero=await f.store.scoring.saveReview(chief,run.room_id,scoringBody({publish:true,grades:[{question_id:2,grade:0,comment:''}]}));assert.equal(zero.calculation.fee,0);
 const f2=await fixture(t);const perfect=await f2.begin();await f2.query('DELETE FROM visit_attempts');await f2.store.shared.submitAnswers({id:perfect.room_user_id,room_id:perfect.room_id},{answers:[{question_id:1,text:'Анна Лебедева',revision:0}]});await f2.store.control(f2.account.account.id,perfect.id,'finish',{confirmed:true});const result=await f2.store.result(f2.account.account.id,perfect.id);assert.equal(result.scoring.points,5);assert.equal(result.scoring.fee,0);
});
test('scoring rejects stale revisions, wrong question grades, fractional grades and unauthorized organizers',async t=>{
 const f=await fixture(t);const run=await paidStart(f);await f.finish(run);const body=scoringBody({publish:true,grades:[{question_id:2,grade:5,comment:''}]});
 await rejected(f.store.scoring.review(outsider,run.room_id),404);await rejected(f.store.scoring.saveReview(outsider,run.room_id,body),404);await rejected(f.store.scoring.settings(outsider,2),404);
 for(const grade of [-1,6,2.5,'5'])await rejected(f.store.scoring.saveReview(chief,run.room_id,{...body,grades:[{question_id:2,grade,comment:''}]}),400);
 await rejected(f.store.scoring.saveReview(chief,run.room_id,{...body,grades:[{question_id:1,grade:5,comment:''}]}),400);await f.store.scoring.saveReview(organizer,run.room_id,body);
 await rejected(f.store.scoring.saveReview(chief,run.room_id,scoringBody({publish:false,grades:[{question_id:2,grade:4,comment:''}]})),409);
});
test('a higher replay fee cannot change first-completion ranking and corrected first grades can',async t=>{
 const f=await fixture(t);await f.store.admin.grant(chief,f.account.account.id,adminBody({action:'grant_access',product_id:'paid'}));let first;
 for(const grade of [3,5]){const run=await f.begin({product_id:'paid'});await f.finish(run);await f.store.scoring.saveReview(chief,run.room_id,scoringBody({publish:true,grades:[{question_id:2,grade,comment:''}]}));if(!first)first=run;}
 assert.equal((await f.store.profile(f.account.account.id)).stats.rating,1200);const history=await f.store.history(f.account.account.id);assert.equal(history.find(g=>g.id===first.id).ranked,true);assert.equal(history.find(g=>g.id!==first.id).ranked,false);
 await f.store.scoring.saveReview(chief,first.room_id,scoringBody({revision:1,publish:true,grades:[{question_id:2,grade:4,comment:'Исправление оценки'}]}));assert.equal((await f.store.profile(f.account.account.id)).stats.rating,1600);
});
test('migration preserves already published legacy results instead of regrading old rooms',async t=>{
 const f=await fixture(t);const run=await f.begin();await f.finish(run);await f.query("UPDATE player_runs SET score=1375,result_status='graded' WHERE id=$1",[run.id]);await f.query('DELETE FROM player_answer_grades WHERE room_id=$1',[run.room_id]);await f.query('DELETE FROM player_room_scoring WHERE room_id=$1',[run.room_id]);await f.store.init();
 const result=await f.store.result(f.account.account.id,run.id);assert.equal(result.run.score,1375);assert.equal(result.scoring.fee,1375);assert.equal(result.scoring.legacy,true);
});

test('admin-created shared rooms can be reviewed and paid a fee without a buyer account',async t=>{
 const f=await fixture(t);const room=(await f.query("INSERT INTO rooms (name,scenario_id,created_by,duration_seconds,is_test,state,halfway_paused) VALUES ('Комната организатора',1,1,7200,FALSE,'pending',TRUE) RETURNING id")).rows[0];
 const link=await f.store.shared.provision(f.query,{...room,name:'Комната организатора'},null,1);await f.store.admin.control(chief,room.id,adminBody({action:'start'}));await f.query('INSERT INTO visit_attempts (room_id,user_id,scenario_id,found) VALUES ($1,$2,1,TRUE)',[room.id,link.room_user_id]);
 await f.store.shared.submitAnswers({id:link.room_user_id,room_id:room.id},{answers:[{question_id:1,text:'Ответ организованной команды',revision:0}]});await f.store.admin.control(chief,room.id,adminBody({action:'finish',confirmed:true}));
 assert.ok((await f.store.scoring.reviews(chief)).items.some(r=>r.room_id===room.id));await f.store.scoring.saveReview(chief,room.id,scoringBody({publish:true,grades:[{question_id:1,grade:5,comment:'Полный ответ'}]}));assert.equal((await f.store.admin.room(chief,room.id)).scoring.fee,2000);assert.equal((await f.store.profile(f.account.account.id)).stats.rating,0);
});
test('a room closed before start never consumes the first eligible completion or enters review',async t=>{
 const f=await fixture(t);await f.store.admin.grant(chief,f.account.account.id,adminBody({action:'grant_access',product_id:'paid'}));const cancelled=await f.start({product_id:'paid'});await f.query("UPDATE rooms SET state='finished' WHERE id=$1",[cancelled.room_id]);
 assert.equal((await f.store.result(f.account.account.id,cancelled.id)).cancelled,true);await rejected(f.store.scoring.review(chief,cancelled.room_id),409);
 const first=await f.begin({product_id:'paid'});assert.equal(first.attempt_number,1);await f.finish(first);await f.store.scoring.saveReview(chief,first.room_id,scoringBody({publish:true,grades:[{question_id:2,grade:4,comment:''}]}));
 const profile=await f.store.profile(f.account.account.id);assert.equal(profile.stats.rating,1600);assert.equal(profile.stats.played,1);assert.equal(profile.games.find(g=>g.id===cancelled.id).ranked,false);assert.ok(!(await f.store.scoring.reviews(chief,{status:'all'})).items.some(r=>r.room_id===cancelled.room_id));
});

test('invited accounts retain their room without ownership, attempts or rating, and keep result access scoped',async t=>{
 const f=await fixture(t);const run=await f.begin();
 const guest=await f.store.register(f.registration('guest@example.test'));
 const guests=require('../backend/services/playerGuests').createPlayerGuests({query:f.query,cabinet:f.store});
 const {rows:[link]}=await f.query('SELECT invite_token FROM shared_rooms WHERE room_id=$1',[run.room_id]);
 const identity=await f.store.shared.join(link.invite_token,guest.account);
 assert.equal(identity.shared_access.is_owner,false);
 await Promise.all([guests.remember(guest.account.id,identity),guests.remember(guest.account.id,identity)]);
 assert.equal(await guests.remember(null,identity),null);
 const profile=await guests.profile(guest.account.id);
 assert.equal(profile.games.length,1);assert.equal(profile.games[0].is_owner,false);

 const roster=await guests.participants(guest.account.id,profile.games[0].id);
 assert.equal(roster.members.length,2);
 await rejected(guests.setReady(guest.account.id,profile.games[0].id,true),409);
 await rejected(guests.participants(guest.account.id,run.id),404);

 assert.equal(profile.products.find(p=>p.id==='demo').attempts_used,0);
 assert.equal(profile.stats.rating,0);
 await rejected(f.store.control(guest.account.id,profile.games[0].id,'pause'),403);
 await rejected(guests.result(guest.account.id,run.id),404);
 await f.store.control(f.account.account.id,run.id,'pause');
 const ready=await guests.setReady(guest.account.id,profile.games[0].id,true);assert.equal(ready.members.find(m=>m.self).ready,true);
 await f.store.enter(guest.account.id,profile.games[0].id);
 assert.equal((await f.roomSync(run.room_id)).state,'paused');
 await f.store.control(f.account.account.id,run.id,'resume');await f.finish(run);
 const reviewed=await guests.result(guest.account.id,profile.games[0].id);
 assert.equal(reviewed.ranked,false);assert.ok(reviewed.scoring);
 const done=await guests.profile(guest.account.id);
 assert.equal(done.games[0].state,'finished');
 assert.equal(done.products.find(p=>p.id==='demo').attempts_used,0);
});

test('catalog summary preserves current and completed games without leaking other accounts or answer details',async t=>{
 const f=await fixture(t);const first=await f.begin();
 await f.finish(first);
 const active=await f.start({team_name:'Вторая команда'});
 const second=await f.store.register(f.registration('other@example.test'));
 const id=f.account.account.id;
 const products=await f.store.catalog(id);
 assert.equal(products.find(p=>p.id==='demo').attempts_left,2);
 const games=await f.store.catalogGames(id);
 assert.deepEqual(games.map(g=>g.id).sort(),[active.id,first.id].sort());
 assert.equal(games.find(g=>g.id===active.id).state,'pending');
 assert.equal(games.find(g=>g.id===first.id).state,'finished');
 assert.ok(games.find(g=>g.id===first.id).game_start_time);
 assert.ok(games.every(g=>!Object.hasOwn(g,'scoring')&&!Object.hasOwn(g,'invite_path')));
 assert.deepEqual(await f.store.catalogGames(second.account.id),[]);
 const summary=await f.store.profile(id,{includeDetails:false});
 assert.ok(!Object.hasOwn(summary,'stats')&&!Object.hasOwn(summary,'orders'));
 assert.equal(summary.games.length,2);
 assert.ok(Object.hasOwn(await f.store.profile(id),'stats'));
});

test('player legal documents require an affirmative current consent and marketing can be withdrawn', async t => {
  const f = await fixture(t);
  const version = require('../backend/services/playerConsents').VERSION;
  await rejected(f.store.register({...f.registration('no-consent@example.test'),accept_personal:false}),400);
  await rejected(f.store.register({...f.registration('stale@example.test'),consent_version:'old'}),409);
  assert.equal(f.account.account.personal_consent,true);
  assert.equal(f.account.account.marketing_consent,false);
  const signed = await f.store.register({...f.registration('marketing@example.test'),accept_marketing:true});
  const id = signed.account.id;
  assert.equal(signed.account.marketing_consent,true);
  const events = (await f.query('SELECT purpose,document_version,granted,confirmed_at FROM player_consent_events WHERE account_id=$1',[id])).rows;
  assert.deepEqual(events.map(e=>e.purpose).sort(),['marketing','personal','terms']);
  assert.ok(events.every(e=>e.document_version===version && Number(e.granted)===1 && Date.parse(e.confirmed_at)>0));
  assert.equal((await f.store.updateMarketing(id,{granted:false})).marketing_consent,false);
  assert.equal((await f.store.authenticate(signed.token)).marketing_consent,false);
  await rejected(f.store.updateMarketing(id,{granted:true,consent_version:'old'}),409);
  assert.equal((await f.store.updateMarketing(id,{granted:true,consent_version:version})).marketing_consent,true);
  await f.store.updateAccount(id,{username:signed.account.username,email:signed.account.email,phone:'+12025550102'});
  assert.equal((await f.store.authenticate(signed.token)).marketing_consent,false);
  const marketing = (await f.query("SELECT granted FROM player_consent_events WHERE account_id=$1 AND purpose='marketing' ORDER BY revision",[id])).rows;
  assert.deepEqual(marketing.map(e=>Number(e.granted)),[1,0,1,0]);
  await f.query('DELETE FROM player_consent_events WHERE account_id=$1',[f.account.account.id]);
  assert.equal((await f.store.authenticate(f.account.token)).personal_consent,false);
  await rejected(f.store.updateAccount(f.account.account.id,{username:f.account.account.username,email:f.account.account.email,city:'Казань'}),400);
  const updated=await f.store.updateAccount(f.account.account.id,{username:f.account.account.username,email:f.account.account.email,city:'Казань',accept_personal:'on',consent_version:version});
  assert.equal(updated.account.personal_consent,true);
  assert.equal(updated.account.city,'Казань');
});

test('guest archive is reversible, scoped and audited without changing room data or other memberships',async t=>{
 const f=await fixture(t);const ownerId=f.account.account.id;
 const target=(await f.store.register({...f.registration('target@example.test'),username:'Synthetic target'})).account;
 const other=(await f.store.register({...f.registration('third@example.test'),username:'Synthetic other'})).account;
 const gt=require('../backend/services/playerGuests').createPlayerGuests({query:f.query,cabinet:f.store});
 const feedback=require('../backend/services/caseFeedback').createCaseFeedback({query:f.query});
 const paused=await f.begin();await f.store.control(ownerId,paused.id,'pause');
 const room=(await f.query("INSERT INTO rooms (name,scenario_id,created_by,duration_seconds,is_test,state,halfway_paused) VALUES ('Second team',1,1,7200,FALSE,'pending',TRUE) RETURNING id")).rows[0];
 const link2=await f.store.shared.provision(f.query,{...room,name:'Second team'},null,1);
 const link1=(await f.query('SELECT invite_token FROM shared_rooms WHERE room_id=$1',[paused.room_id])).rows[0];
 const join=async (link,account)=>gt.remember(account.id,await f.store.shared.join(link.invite_token,account));
 const p=await join(link1,target), q=await join(link2,target), keep=await join(link1,other);
 await gt.setReady(target.id,p.id,true);await gt.setReady(other.id,keep.id,true);
 await f.query("UPDATE rooms SET state='finished',game_start_time=$1,game_end_time=$1 WHERE id=$2",[new Date().toISOString(),room.id]);
 await feedback.submit(target.id,q.id,{rating:4,comment:'Preserve feedback',discovery_source:'Synthetic'});
 const own=await f.store.start(target.id,{product_id:'demo',team_name:'Own team',request_key:randomUUID()});
 const snapshot=async()=>Promise.all(['player_runs','player_attempts','player_entitlements','rooms','room_users','visit_attempts','question_answers','shared_rooms','shared_answer_drafts','player_case_feedback','player_room_readiness'].map(x=>f.query('SELECT * FROM '+x).then(z=>z.rows)));
 const before=await snapshot();
 await rejected(f.store.admin.previewGuestArchive(organizer,target.id),403);
 const preview=await f.store.admin.previewGuestArchive(chief,target.id);
 assert.deepEqual(preview.guest_runs.map(x=>x.run_id).sort(),[p.id,q.id].sort());
 assert.equal(preview.owner_count,1);
 assert.equal(preview.guest_runs.find(x=>x.run_id===q.id).has_feedback,1);
 assert.equal(preview.guest_runs.find(x=>x.run_id===p.id).has_readiness,1);
 assert.deepEqual(await snapshot(),before);
 await rejected(f.store.admin.archiveGuests(chief,target.id,adminBody({confirmed:true,digest:'0'.repeat(64)})),409);
 await rejected(f.store.admin.archiveGuests(organizer,target.id,adminBody({confirmed:true,digest:preview.digest})),403);
 await f.query("CREATE TRIGGER forbid_archive_journal BEFORE INSERT ON player_admin_audit WHEN NEW.action='archive_guest_runs' BEGIN SELECT RAISE(ABORT,'journal failure'); END");
 await assert.rejects(f.store.admin.archiveGuests(chief,target.id,adminBody({confirmed:true,digest:preview.digest})));
 assert.equal((await f.query('SELECT COUNT(*) AS n FROM player_guest_run_archive')).rows[0].n,0);
 assert.deepEqual(await snapshot(),before);
 await f.query('DROP TRIGGER forbid_archive_journal');
 const body=adminBody({confirmed:true,digest:preview.digest});
 const out=await f.store.admin.archiveGuests(chief,target.id,body);
 assert.equal(out.archived,2);
 assert.deepEqual(await f.store.admin.archiveGuests(chief,target.id,body),out);
 assert.deepEqual(await snapshot(),before);
 assert.deepEqual((await f.store.catalogGames(target.id)).map(g=>g.id),[own.id]);
 assert.deepEqual((await gt.profile(target.id)).games.map(g=>g.id),[own.id]);
 const roster=await gt.participants(ownerId,paused.id);
 assert.equal(roster.members.length,2);
 assert.equal(roster.members.find(x=>x.username===other.username).ready,true);
 await rejected(gt.participants(target.id,p.id),404);
 await rejected(gt.setReady(target.id,p.id,true),404);
 await rejected(f.store.enter(target.id,p.id),404);
 await rejected(gt.result(target.id,q.id),404);
 await rejected(feedback.status(target.id,q.id),404);
 await rejected(f.store.shared.join(link1.invite_token,target),403);
 await f.store.shared.join(link1.invite_token,other);
 const detail=await f.store.admin.player(chief,target.id);
 assert.equal(detail.games.filter(g=>g.guest_archived_at).length,2);
 assert.equal(detail.journal.filter(j=>j.action==='archive_guest_runs').length,1);
 const restored=await f.store.admin.restoreGuestArchive(chief,target.id,adminBody({confirmed:true,run_ids:[p.id]}));
 assert.equal(restored.restored,1);
 const roster2=await gt.participants(ownerId,paused.id);
 assert.equal(roster2.members.find(x=>x.username===target.username).ready,true);
 await f.store.shared.join(link1.invite_token,target);
 assert.equal((await f.query('SELECT COUNT(*) AS n FROM player_case_feedback WHERE run_id=$1',[q.id])).rows[0].n,1);
});
