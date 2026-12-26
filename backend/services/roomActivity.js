'use strict';
const jwt = require('jsonwebtoken');
const {questionAccess}=require('./questionAccess');
const RETENTION = 30 * 86400000;
const TYPES = new Set(['enter','return','briefing_open','material_open','file_open','tab_open','answer_first','submit','pause','resume','finish']);
const TABS = new Set(['game','questions','addressbook','board','applications']);
const positive = n => Number.isSafeInteger(n) && n > 0;
const optsOut = headers => headers.dnt === '1' || headers['sec-gpc'] === '1';
const CONSENT_VERSION='room-activity-2026-12-26-v1';
const rollout=require('../config/roomActivityRollout.json');
const POLICY_VERSION='player-privacy-2026-12-26-v1';
function rolloutDate(value) {
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value))return NaN;
  const time=Date.parse(value);
  return Number.isFinite(time)&&new Date(time).toISOString()===value.replace(/(\d\d)Z$/,'$1.000Z')?time:NaN;
}
const cutoff=()=>rolloutDate(process.env.ROOM_ACTIVITY_NOTICE_BEFORE||rollout.noticeBefore);
const enabled=()=>{
  if(process.env.ROOM_ACTIVITY_ANALYTICS!==undefined&&process.env.ROOM_ACTIVITY_ANALYTICS!=='1')return false;
  if(process.env.NODE_ENV!=='production')return process.env.ROOM_ACTIVITY_ANALYTICS==='1'&&positive(Number(process.env.ROOM_ACTIVITY_TEST_ROOM_ID));
  // The committed rollout stays false until explicit authorization; env 0 always wins.
  return (process.env.ROOM_ACTIVITY_ANALYTICS==='1'||rollout.enabled===true)&&
    rollout.policyVersion===POLICY_VERSION&&rollout.consentVersion===CONSENT_VERSION&&Number.isFinite(cutoff());
};
const defaultEligible=id=>process.env.ROOM_ACTIVITY_TEST_ROOM_ID?Number(id)===Number(process.env.ROOM_ACTIVITY_TEST_ROOM_ID):process.env.NODE_ENV==='production';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
function parseEvent(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(k => !['event','key','consent','tab','address_id','number','file_id'].includes(k)) ||
      body.consent !== true || !TYPES.has(body.event) ||
      typeof body.key !== 'string' || !/^[0-9a-f]{32}$/.test(body.key)) return null;
  const {event,key,tab,address_id,number,file_id}=body;
  if (event === 'tab_open') {
    if (!TABS.has(tab) || address_id!==undefined || number!==undefined || file_id!==undefined) return null;
    return {event,key,detail:tab};
  }
  if (tab!==undefined) return null;
  if (event === 'material_open' || event === 'file_open') {
    const briefing = address_id===undefined && number===undefined;
    if (event==='material_open' && briefing) return null;
    if (!briefing && (!positive(address_id)||!positive(number))) return null;
    if (event==='file_open' ? typeof file_id!=='string'||!/^[a-zA-Z0-9_.-]{1,100}$/.test(file_id)||file_id.includes('..') : file_id!==undefined) return null;
    return {event,key,detail:briefing?'briefing':String(address_id)+'/'+number,address_id,number,file_id};
  }
  if (address_id!==undefined || number!==undefined || file_id!==undefined) return null;
  return {event,key,detail:''};
}
function verifiedIdentity(headers) {
  try {
    const m=/^Bearer ([^ ]+)$/.exec(headers.authorization||'');
    const p=m&&jwt.verify(m[1],process.env.JWT_SECRET||'your-secret-key');
    if(!p||!positive(p.room_id)||!positive(p.room_user_id)||p.id) return null;
    return {room_id:p.room_id,id:p.room_user_id};
  } catch {return null;}
}
function timestamp(value) {
  if(!value) return null;
  const s=typeof value==='string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?$/.test(value) ? value.replace(' ','T')+'Z':value;
  const d=new Date(s);return Number.isFinite(d.getTime())?d.toISOString():null;
}
function createRoomActivity({query, now=Date.now, applications, recording=enabled, eligibleRoom=defaultEligible,postgres=false}) {
  let ready=false;
  async function init(){
    await query(`CREATE TABLE IF NOT EXISTS room_activity_events (
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      actor_key TEXT NOT NULL,
      account_id TEXT REFERENCES player_accounts(id) ON DELETE CASCADE,
      event_key TEXT NOT NULL,event_type TEXT NOT NULL,detail TEXT NOT NULL,
      dedupe_bucket TEXT NOT NULL,created_at TEXT NOT NULL,
      PRIMARY KEY(room_id,actor_key,event_key),
      UNIQUE(room_id,actor_key,event_type,detail,dedupe_bucket)
    )`);
    await query('CREATE INDEX IF NOT EXISTS idx_room_activity_time ON room_activity_events(created_at)');
    await query(`CREATE TABLE IF NOT EXISTS room_activity_consents (
      account_id TEXT PRIMARY KEY REFERENCES player_accounts(id) ON DELETE CASCADE,
      document_version TEXT NOT NULL,granted INTEGER NOT NULL CHECK(granted IN (0,1)),updated_at TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 0
    )`);
    try {await query('ALTER TABLE room_activity_consents ADD COLUMN revision INTEGER NOT NULL DEFAULT 0');}catch(error){if(error.code!=='42701'&&!String(error.message).includes('duplicate column'))throw error;}
    await prune();
    ready=true;
  }
  async function prune(){
    await query('DELETE FROM room_activity_events WHERE created_at < $1',[new Date(now()-RETENTION).toISOString()]);
  }
  async function consent(account){
    if(!ready||!account?.id)return {enabled:false,granted:false,version:CONSENT_VERSION};
    const c=(await query('SELECT granted,document_version,revision FROM room_activity_consents WHERE account_id=$1',[account.id])).rows[0];
    return {enabled:recording(),show_notice:Number.isFinite(cutoff())&&Date.parse(account.created_at)<cutoff(),revision:Number(c?.revision||0),decided:c?.document_version===CONSENT_VERSION,granted:c?.document_version===CONSENT_VERSION&&Number(c.granted)===1,version:CONSENT_VERSION};
  }
  const consentLimits=new Map();
  function limitConsentGrant(id) {
    const time=now();
    if(consentLimits.size>=10000)for(const [k,v]of consentLimits)if(v.until<=time)consentLimits.delete(k);
    if(consentLimits.size>=10000&&!consentLimits.has(id))return false;
    const item=consentLimits.get(id);
    if(!item||item.until<=time){consentLimits.set(id,{until:time+60000,count:1});return true;}
    return ++item.count<=6;
  }
  async function setConsent(account,body,headers={}){
    if(!ready||!account?.id)fail(401,'Account authorization required');
    if(!body||Object.keys(body).some(k=>!['granted','version','revision'].includes(k))||typeof body.granted!=='boolean'||body.version!==CONSENT_VERSION||
      !Number.isSafeInteger(body.revision)||body.revision<0)fail(400,'Invalid consent choice');
    if(body.granted){
      if(!recording()||optsOut(headers))fail(403,'Analytics disabled');
      if(!limitConsentGrant(account.id))fail(429,'Too many consent requests');
      // Compare-and-swap prevents a delayed grant from overriding withdrawal.
      const result=await query(`INSERT INTO room_activity_consents(account_id,document_version,granted,updated_at,revision)
        SELECT $1,$2,1,$3,1 WHERE $4=0 OR EXISTS(SELECT 1 FROM room_activity_consents WHERE account_id=$1 AND revision=$4)
        ON CONFLICT(account_id) DO UPDATE SET document_version=excluded.document_version,granted=1,updated_at=excluded.updated_at,
        revision=room_activity_consents.revision+1 WHERE room_activity_consents.revision=$4 RETURNING revision`,
        [account.id,CONSENT_VERSION,new Date(now()).toISOString(),body.revision]);
      if(!result.rows.length)fail(409,'Consent changed; refresh the current choice');
    }else{
      // Revocation is never blocked by the grant rate limit or a stale revision.
      await query(`INSERT INTO room_activity_consents(account_id,document_version,granted,updated_at,revision)
        VALUES($1,$2,0,$3,1) ON CONFLICT(account_id) DO UPDATE SET document_version=excluded.document_version,granted=0,
        updated_at=excluded.updated_at,revision=room_activity_consents.revision+1`,
        [account.id,CONSENT_VERSION,new Date(now()).toISOString()]);
    }
    return consent(account);
  }
  async function member(identity,account){
    if(!identity||!account?.id)return false;
    return !!(await query(`SELECT 1 FROM player_runs g JOIN shared_rooms h ON h.room_id=g.room_id
      JOIN room_users u ON u.room_id=h.room_id AND u.id=h.room_user_id
      WHERE g.room_id=$1 AND h.room_user_id=$2 AND g.account_id=$3 AND NOT EXISTS
      (SELECT 1 FROM player_guest_run_archive a WHERE a.run_id=g.id)`,[identity.room_id,identity.id,account.id])).rows[0];
  }
  async function config(identity,account,headers={}){
    if(!ready||!recording()||!eligibleRoom(identity?.room_id)||!await member(identity,account))return {enabled:false,granted:false,version:CONSENT_VERSION};
    return {...await consent(account),blocked:optsOut(headers)};
  }
  const limits=new Map();
  function throttle(room,actor){
    const time=now(),key=room+':'+actor;
    if(limits.size>10000){for(const [k,v]of limits)if(v.until<=time)limits.delete(k);}
    if(limits.size>10000&&!limits.has(key)) return false;
    const record=limits.get(key);
    if(!record||record.until<=time){limits.set(key,{until:time+60000,count:1});return true;}
    return ++record.count<=90;
  }
  async function record(identity,account,body,headers={}){
    if(!recording()||!ready||optsOut(headers)||body?.consent!==true)return;
    const e=parseEvent(body);if(!e)fail(400,'Invalid activity event');
    if(!identity)fail(401,'Room authorization required');
    if(!account?.id)return;
    if(!eligibleRoom(identity.room_id))return;
    const room=(await query(`SELECT r.*,h.answers_submitted,h.owner_account_id
      FROM rooms r JOIN shared_rooms h ON h.room_id=r.id
      JOIN room_users u ON u.room_id=r.id AND u.id=h.room_user_id
      WHERE r.id=$1 AND h.room_user_id=$2`,[identity.room_id,identity.id])).rows[0];
    if(!room)fail(403,'Room not accessible');
    if(room.is_test===true||Number(room.is_test)===1)return;
    let actor=null;
    if(account?.id){
      const run=(await query(`SELECT g.account_id,
        CASE WHEN EXISTS(SELECT 1 FROM player_guest_run_archive a WHERE a.run_id=g.id) THEN 1 ELSE 0 END AS archived
        FROM player_runs g WHERE g.room_id=$1 AND g.account_id=$2`,[room.id,account.id])).rows[0];
      if(Number(run?.archived))fail(403,'Room membership archived');
      if(!run)fail(403,'Room membership required');
      actor=run.account_id;
    }
    if(!actor||!(await consent(account)).granted)return;
    const actorKey='account:'+actor;
    if(!throttle(room.id,actorKey))fail(429,'Too many activity events');
    if(room.state==='finished'&&!['submit','finish'].includes(e.event))return;
    if(room.state==='pending'&&!['enter','return','tab_open'].includes(e.event))return;
    if(e.event==='answer_first'&&(room.state!=='running'||!questionAccess(room,now()).is_open))return;
    if(e.event==='submit'&&!room.answers_submitted)return;
    if(e.event==='finish'&&room.state!=='finished')return;
    if(e.event==='pause'&&room.state!=='paused')return;
    if(e.event==='resume'&&room.state!=='running')return;
    if(['pause','resume','finish'].includes(e.event)&&actor!==room.owner_account_id)return;
    if(e.event==='briefing_open'&&!await applications.getBriefing(room.scenario_id))return;
    if(e.event==='material_open'||e.event==='file_open'){
      if(e.address_id!==undefined){
        const visited=(await query('SELECT 1 FROM visit_attempts WHERE room_id=$1 AND user_id=$2 AND scenario_id=$3 AND address_id=$4 AND found=TRUE LIMIT 1',[room.id,identity.id,room.scenario_id,e.address_id])).rows[0];
        if(!visited)return;
        if(e.event==='material_open'){
          if(!await applications.get(room.scenario_id,e.address_id,e.number))return;
        }else if(!await applications.getFile(room.scenario_id,e.address_id,e.number,e.file_id))return;
      }else if(!await applications.getBriefingFile(room.scenario_id,e.file_id))return;
    }
    // A material reference is an internal scenario index, not its filename, URL or contents.
    const detail=e.file_id ? e.detail+':'+e.file_id : e.detail;
    const bucket=e.event==='answer_first'?'first':String(Math.floor(now()/3000));
    await query(`INSERT INTO room_activity_events(room_id,actor_key,account_id,event_key,event_type,detail,dedupe_bucket,created_at)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8 WHERE EXISTS (SELECT 1 FROM room_activity_consents WHERE account_id=$9 AND document_version=$10 AND granted=1${postgres?' FOR SHARE':''}) ON CONFLICT DO NOTHING`,[room.id,actorKey,actor,e.key,e.event,detail,bucket,new Date(now()).toISOString(),actor,CONSENT_VERSION]);
  }
  async function timeline(admin,roomId){
    if(!admin?.is_admin)fail(403,'Admin required');
    const room=(await query(`SELECT r.*
      FROM rooms r JOIN shared_rooms h ON h.room_id=r.id WHERE r.id=$1 AND
      ($2='super_admin' OR r.created_by=$3)`,[roomId,admin.admin_level||'',admin.id])).rows[0];
    if(!room)fail(404,'Room not accessible');
    const people=(await query(`SELECT g.account_id,g.is_owner FROM player_runs g
      WHERE g.room_id=$1 AND NOT EXISTS(SELECT 1 FROM player_guest_run_archive a WHERE a.run_id=g.id)
      ORDER BY g.is_owner DESC,g.created_at,g.id`,[roomId])).rows;
    const participantMap=new Map(people.map((p,i)=>[p.account_id,i+1]));
    const participants=people.map((p,i)=>({participant:i+1,account_id:p.account_id,is_owner:Boolean(Number(p.is_owner))}));
    const visits=(await query(`SELECT id,attempted_at,district,house_number,apartment,found,address_id
      FROM visit_attempts WHERE room_id=$1 ORDER BY attempted_at DESC,id DESC LIMIT 1001`,[roomId])).rows;
    const rows=ready?(await query(`SELECT event_type,detail,account_id,created_at FROM room_activity_events
      WHERE room_id=$1 AND created_at >= $2 ORDER BY created_at DESC,event_key DESC LIMIT 1001`,
      [roomId,new Date(now()-RETENTION).toISOString()])).rows:[];
    const labels=new Map(visits.filter(v=>v.address_id).map(v=>[String(v.address_id),[v.district,v.house_number+(v.apartment?'/'+v.apartment:'')].join(' ')]));
    const folders=new Map();
    async function describe(row){
      if(!['material_open','file_open'].includes(row.event_type))return row.detail;
      const [folder,file]=row.detail.split(':');
      const [address,number]=folder.split('/');
      const label=folder==='briefing'?'Брифинг':(labels.get(address)||'Адрес №'+address)+' / приложение '+number;
      if(!file)return label;
      if(!folders.has(folder))folders.set(folder,Promise.resolve().then(()=>folder==='briefing'?applications.getBriefing(room.scenario_id):applications.get(room.scenario_id,Number(address),Number(number))).catch(()=>null));
      const manifest=await folders.get(folder);
      const index=manifest?.files?.findIndex(f=>f.id===file);
      return label+(Number.isInteger(index)&&index>=0?' / файл '+(index+1):' / файл '+file);
    }
    const events=await Promise.all(rows.map(async r=>({time:r.created_at,type:r.event_type,detail:await describe(r),participant:participantMap.get(r.account_id)||null,source:'reported'})));
    for(const v of visits)events.push({time:timestamp(v.attempted_at),type:'trip',detail:[v.district,v.house_number+(v.apartment?'/'+v.apartment:'')].join(' '),participant:null,found:v.found===true||Number(v.found)===1,source:'game'});
    if(room.game_start_time)events.push({time:timestamp(room.game_start_time),type:'start',detail:'',participant:null,source:'game'});
    if(room.state==='paused'&&room.paused_at)events.push({time:timestamp(room.paused_at),type:'paused_state',detail:'',participant:null,source:'game'});
    if(room.state==='finished'&&room.game_end_time)events.push({time:timestamp(room.game_end_time),type:'ended_state',detail:'',participant:null,source:'game'});
    events.sort((a,b)=>String(b.time).localeCompare(String(a.time)));
    return {items:events.slice(0,1000),participants,truncated:events.length>1000,recording:ready&&recording()&&eligibleRoom(roomId)};
  }
  return {init,prune,record,timeline,consent,setConsent,config,available:id=>ready&&recording()&&eligibleRoom(id)};
}
module.exports={createRoomActivity,parseEvent,verifiedIdentity,optsOut};
