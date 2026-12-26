'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const sqlite3=require('sqlite3');
const {createOnboardingFunnel,validEvent,admissible,periodRange,EVENTS}=require('../backend/services/onboardingFunnel');
async function fixture(t){
 const db=new sqlite3.Database(':memory:');
 const query=(sql,values=[])=>new Promise((resolve,reject)=>db.all(sql,values,(error,rows)=>error?reject(error):resolve({rows})));
 let now=Date.parse('2026-12-24T20:59:59Z');
 const funnel=createOnboardingFunnel({query,now:()=>now});await funnel.init();
 t.after(()=>new Promise(resolve=>db.close(resolve)));
 return {query,funnel,time:n=>{now=n;}};
}
const event=(event='step1',device='desktop',mode='first')=>({device,mode,event});
const group=(report,mode,device)=>report.groups.find(x=>x.mode===mode&&x.device===device).counts;
test('exact aggregate schema, concurrent atomic increments, day boundary, all and empty range',async t=>{
 const f=await fixture(t);const empty=await f.funnel.report('all');
 assert.equal(empty.hasData,false);
 assert.equal(empty.groups.length,6);assert.ok(empty.groups.every(g=>EVENTS.every(e=>g.counts[e]===0)));
 assert.ok((await Promise.all(Array.from({length:10},()=>f.funnel.record(event())))).every(r=>r==='ok'));
 await f.funnel.record(event('step2','desktop','first'));
 await f.funnel.record(event('step1','desktop','replay'));
 await f.funnel.record(event('skip1','desktop','replay'));
 f.time(Date.parse('2026-12-24T21:00:00Z'));
 await f.funnel.record(event('step1','mobile'));
 const first=await f.funnel.report({from:'2026-12-24',to:'2026-12-24'});
 assert.equal(group(first,'first','desktop').step1,10);
 assert.equal(group(first,'first','desktop').step2,1);
 assert.equal(group(first,'replay','desktop').skip1,1);
 assert.equal(group(first,'first','mobile').step1,0);
 const all=await f.funnel.report('all');
 assert.equal(group(all,'first','mobile').step1,1);
 assert.equal(group(all,'first','desktop').step1,10);
 assert.deepEqual((await f.query('PRAGMA table_info(onboarding_daily)')).rows.map(x=>x.name),['day_msk','device','mode','event','total']);
 assert.rejects(f.funnel.report({from:'2026-12-26',to:'2026-12-26'}),{code:'INVALID_FUNNEL_PERIOD'});
 assert.throws(()=>periodRange({from:'2026-02-31',to:'2026-03-04'},Date.now()),{code:'INVALID_FUNNEL_PERIOD'});
});
test('strict event/transport validation, DNT/GPC and global+cell cap',async t=>{
 const f=await fixture(t);
 assert.equal(validEvent({...event(),account:'x'}),false);assert.equal(validEvent({...event(),timestamp:'now'}),false);
 assert.equal(validEvent(event('unknown')),false);assert.equal(validEvent(event('step1','phone')),false);
 assert.equal(await f.funnel.record(event(),{dnt:'1'}),'ignored');
 assert.equal(await f.funnel.record(event(),{'sec-gpc':'1'}),'ignored');
 const req={headers:{origin:'https://example.test','sec-fetch-site':'same-origin'},protocol:'https',get:()=> 'example.test',originalUrl:'/api/player/onboarding-events'};
 assert.equal(admissible(req),true);
 for(const headers of [{cookie:'bad'},{authorization:'bad'},{referer:'https://example.test/a'}, {origin:'https://other.test'},{origin:'http://example.test'},{'sec-fetch-site':'cross-site'}])
 assert.equal(admissible({...req,headers:{...req.headers,...headers}}),false);
 assert.equal(admissible({...req,headers:{}}),false);
 assert.equal(admissible({...req,originalUrl:'/api/player/onboarding-events?anything=1'}),false);
 await f.query("INSERT INTO onboarding_daily VALUES('2026-12-24','desktop','first','step1',24999)");
 await f.funnel.record(event());await f.funnel.record(event());
 assert.equal(group(await f.funnel.report('all'),'first','desktop').step1,25000);
 for(let i=0;i<298;i++)assert.equal(await f.funnel.record(event('step2')),'ok');
 assert.equal(await f.funnel.record(event('step2')),'limited');
});
test('client uses only enums with credentials omitted, no referrer and device stable across mobile reload',async()=>{
 const {createOnboardingMetrics,resetFirstMetrics}=await import('../frontend/js/player/onboarding-metrics.mjs');
 const store=new Map(),local=new Map(),calls=[];
 const makeStorage=m=>({getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)});
 let mobile=true;
 const win={navigator:{},sessionStorage:makeStorage(store),localStorage:makeStorage(local),
  matchMedia:q=>({matches:q.startsWith('(max-width')?mobile:!mobile}),fetch:async(url,options)=>{calls.push({url,options});}};
 const first=createOnboardingMetrics(win,'first');first.track('step1');first.track('step1');
 mobile=false;const reloaded=createOnboardingMetrics(win,'first');reloaded.track('step1');reloaded.track('step2');
 assert.equal(calls.length,2);
 for(const {url,options}of calls){
   assert.equal(url,'/api/player/onboarding-events');assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');
   assert.deepEqual(Object.keys(JSON.parse(options.body)).sort(),['device','event','mode']);
   assert.equal(JSON.parse(options.body).device,'mobile');
 }
 assert.doesNotMatch([...store.values()].join(),/account|session|browser|room|visit|hash|timestamp|utm/i);
 const replay=createOnboardingMetrics(win,'replay');replay.track('step1');replay.track('skip1');
 assert.equal(JSON.parse(calls.at(-1).options.body).mode,'replay');
 assert.equal(JSON.parse(calls.at(-1).options.body).device,'desktop');
 local.set('detektum.disableMetrics','1');replay.track('step2');assert.equal(calls.length,4);
 resetFirstMetrics(win);assert.equal(store.size,0);
 const blocked=createOnboardingMetrics(win,'first');blocked.track('step1');local.delete('detektum.disableMetrics');blocked.track('step2');assert.equal(calls.length,4);
 win.navigator.globalPrivacyControl=true;createOnboardingMetrics(win,'replay').track('step1');assert.equal(calls.length,4);
});
