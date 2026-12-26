'use strict';
const DAY=86400000, OFFSET=3*60*60*1000;
const DEVICES=['mobile','tablet','desktop'];
const MODES=['first','replay'];
const EVENTS=['step1','step2','step3','dossier_cta','dossier_open','skip1','skip2','skip3'];
const CELL_LIMIT=25000;
const day=t=>new Date(t+OFFSET).toISOString().slice(0,10);
function start(dayValue){
  if(typeof dayValue!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(dayValue))return NaN;
  const n=Date.parse(dayValue+'T00:00:00+03:00');
  return Number.isFinite(n)&&day(n)===dayValue?n:NaN;
}
function periodRange(period,now){
  const today=day(now);
  if(period==='all')return {days:'all',from:'0001-01-01',to:today};
  if([7,14,30].includes(period))return {days:period,from:day(now-(period-1)*DAY),to:today};
  if(period&&Number.isFinite(start(period.from))&&Number.isFinite(start(period.to))&&period.from<=period.to&&period.to<=today)
    return {days:null,from:period.from,to:period.to};
  throw Object.assign(new Error('Invalid onboarding date range'),{code:'INVALID_FUNNEL_PERIOD'});
}
function validEvent(body){
  return !!body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).length===3&&
    Object.keys(body).every(k=>['device','mode','event'].includes(k))&&
    DEVICES.includes(body.device)&&MODES.includes(body.mode)&&EVENTS.includes(body.event);
}
function denied(headers){return headers.dnt==='1'||headers['sec-gpc']==='1';}
function admissible(req){
  if(req.headers.cookie||req.headers.authorization||req.headers.referer||req.originalUrl!=='/api/player/onboarding-events')return false;
  if(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')return false;
  try{
    const origin=new URL(req.headers.origin);
    return origin.origin===req.headers.origin&&origin.protocol===req.protocol+':'&&origin.host===req.get('host');
  }catch{return false;}
}
function createOnboardingFunnel({query, now=Date.now}){
  let ready=false, minute=-1, used=0, inflight=0;
  async function init(){
    await query(`CREATE TABLE IF NOT EXISTS onboarding_daily (
      day_msk TEXT NOT NULL,
      device TEXT NOT NULL CHECK(device IN ('mobile','tablet','desktop')),
      mode TEXT NOT NULL CHECK(mode IN ('first','replay')),
      event TEXT NOT NULL CHECK(event IN ('step1','step2','step3','dossier_cta','dossier_open','skip1','skip2','skip3')),
      total BIGINT NOT NULL CHECK(total>=0 AND total<=25000),
      PRIMARY KEY(day_msk,device,mode,event)
    )`);
    ready=true;
  }
  async function record(body,headers={}){
    if(denied(headers)||!ready)return 'ignored';
    if(!validEvent(body))return 'invalid';
    const time=now(), window=Math.floor(time/60000);
    if(window!==minute){minute=window;used=0;}
    // No per-visitor buckets, fingerprints or IP. Limit aggregate pressure only.
    if(++used>300||inflight>=16)return 'limited';
    inflight++;
    try{
      await query(`INSERT INTO onboarding_daily(day_msk,device,mode,event,total) VALUES($1,$2,$3,$4,1)
        ON CONFLICT(day_msk,device,mode,event) DO UPDATE SET total=onboarding_daily.total+1 WHERE onboarding_daily.total<$5`,
        [day(time),body.device,body.mode,body.event,CELL_LIMIT]);
      return 'ok';
    }finally{inflight--;}
  }
  async function report(period){
    const range=periodRange(period,now());
    if(!ready)throw Object.assign(new Error('Onboarding analytics unavailable'),{code:'ONBOARDING_UNAVAILABLE'});
    const {rows}=await query(`SELECT device,mode,event,SUM(total) AS total FROM onboarding_daily
      WHERE day_msk >= $1 AND day_msk <= $2 GROUP BY device,mode,event`,[range.from,range.to]);
    const groups=[];
    for(const mode of MODES)for(const device of DEVICES){
      const counts=Object.fromEntries(EVENTS.map(e=>[e,0]));
      for(const row of rows)if(row.mode===mode&&row.device===device&&EVENTS.includes(row.event))counts[row.event]=Number(row.total)||0;
      groups.push({device,mode,counts});
    }
    return {period:range,groups,hasData:rows.length>0};
  }
  return {init,record,report};
}
module.exports={createOnboardingFunnel,validEvent,admissible,denied,periodRange,EVENTS};
