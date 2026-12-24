'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createPlayerAdmin}=require('../backend/services/playerAdmin');
const root={id:7,is_admin:true,admin_level:'super_admin'};
const staff={id:8,is_admin:true,admin_level:'organizer'};
const people=[{id:'a',username:'Alpha',email:'a@example.test',created_at:'2026-12-24T09:00:00Z',phone:null,games_count:0},{id:'b',username:'Beta',email:'b@example.test',created_at:'2026-12-23T09:00:00Z',phone:null,games_count:0}];
function fixture({failure=false}={}){
  const calls=[];
  const query=async(sql,params)=>{
    calls.push({sql,params});
    if(sql.includes('FROM demo_visits')){
      if(failure)throw Object.assign(new Error('table missing'),{code:'SQLITE_ERROR'});
      return {rows:[{account_id:'a',visited_at:'2026-12-24T08:59:00Z',auth_kind:'register',utm_source:'chatgpt.com',utm_medium:'',utm_campaign:'',utm_content:'',utm_term:'',device:'mobile'}].filter(row=>params.includes(row.account_id))};
    }
    if(sql.includes('FROM player_accounts a LEFT JOIN'))return {rows:sql.includes('a.id=$')?people.filter(row=>params.includes(row.id)):people};
    if(sql.includes('FROM rooms r JOIN player_runs')||sql.includes('FROM player_runs g JOIN rooms')||sql.includes('FROM player_products p JOIN scenarios')||sql.includes('FROM player_admin_audit'))return {rows:[]};
    throw new Error(sql);
  };
  return {calls,admin:createPlayerAdmin({query,transaction:f=>f(query),roomSync:async()=>null,remainingSeconds:()=>0,finalizeRoom:async()=>{}})};
}
test('super administrator gets already stored source, no visit hash, unknown source explicitly null',async()=>{
  const {admin}=fixture();
  const list=await admin.players(root);
  assert.equal(list.items[0].registration_source.utm_source,'chatgpt.com');
  assert.equal(list.items[0].registration_source.auth_kind,'register');
  assert.equal(list.items[1].registration_source,null);
  assert.equal(list.items[0].registration_source.account_id,undefined);
  assert.equal(list.items[0].registration_source.visit_hash,undefined);
  const a=(await admin.player(root,'a')).account;
  assert.equal(a.registration_source.device,'mobile');
  assert.equal((await admin.player(root,'b')).account.registration_source,null);
});
test('organizer never receives or queries global attribution',async()=>{
  const {admin,calls}=fixture();
  assert.equal((await admin.players(staff)).items[0].registration_source,undefined);
  assert.equal((await admin.player(staff,'a')).account.registration_source,undefined);
  assert.equal(calls.some(x=>x.sql.includes('demo_visits')),false);
});
test('unavailable analytics do not prevent access to player list',async()=>{
  const {admin}=fixture({failure:true});
  const list=await admin.players(root);
  assert.equal(list.items.length,2);
  assert.equal(list.items[0].registration_source_unavailable,true);
});
