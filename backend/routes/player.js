const express = require('express');
const {cabinet,localMode,SESSION_MS,demoFunnel,guests} = require('../services/playerRuntime');
const {authenticateToken,adminRequired} = require('../middleware/auth');
const router = express.Router();
const caseFeedback = require('../services/caseFeedbackRuntime');
const { cabinetEntryDestination } = require('../services/cabinetEntry');
const COOKIE = 'detectum_account';
const attempts = new Map();
const wrap = handler => (req,res,next) => Promise.resolve().then(()=>handler(req,res)).catch(next);
const token = req => {
  const match=(req.headers.cookie||'').split(';').map(p=>p.trim()).find(p=>p.startsWith(COOKIE+'='));
  try{return match?decodeURIComponent(match.slice(COOKIE.length+1)):'';}catch(_){return '';}
};
const setSession = (res,value) => res.cookie(COOKIE,value,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',path:'/api/player',maxAge:SESSION_MS});
const clearSession = res => res.clearCookie(COOKIE,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production',path:'/api/player'});
router.use((req,res,next)=>{
  res.set('Cache-Control','no-store');
  if(!['GET','HEAD'].includes(req.method)){
    if(req.headers['sec-fetch-site']==='cross-site')return res.status(403).json({error:'Запрос с другого сайта запрещён'});
    if(req.headers.origin){try{if(new URL(req.headers.origin).host!==req.get('host'))return res.status(403).json({error:'Запрос с другого сайта запрещён'});}catch(_){return res.status(403).json({error:'Некорректный источник запроса'});}}
    if(!req.is('application/json'))return res.status(415).json({error:'Ожидается JSON'});
  }
  next();
});
const throttle = (req,res,next)=>{
  const key=req.ip+req.path;const time=Date.now();const record=attempts.get(key);
  if(!record||record.until<time)attempts.set(key,{until:time+60000,count:1});else if(++record.count>20){res.set('Retry-After','60');return res.status(429).json({error:'Слишком много попыток. Подождите минуту'});}
  if(attempts.size>5000)for(const [k,v]of attempts)if(v.until<time)attempts.delete(k);
  next();
};
const localOnly = (req,res,next)=>{if(!localMode||!['localhost','127.0.0.1','::1','[::1]'].includes(req.hostname))return res.status(503).json({error:'Тестовая операция доступна только на localhost'});next();};
const auth = (req,res,next)=>cabinet.authenticate(token(req)).then(account=>{req.player=account;next();}).catch(next);
const authResult = async(res,result)=>{setSession(res,result.token);res.json({account:result.account});};
router.use('/admin/manage',require('./playerAdmin'));
const roomActivity = require('../services/roomActivityRuntime');
const { verifiedIdentity, optsOut } = require('../services/roomActivity');
router.get('/room-activity-config',wrap(async(req,res)=>{
  const identity=verifiedIdentity(req.headers);
  if(!roomActivity.available(identity?.room_id))return res.json({enabled:false});
  let account=null;
  try {if(token(req))account=await cabinet.authenticate(token(req));}
  catch(error){if(error.status!==401)throw error;}
  res.json(await roomActivity.config(identity,account,req.headers));
}));
router.post('/room-activity',wrap(async(req,res)=>{
  if(optsOut(req.headers)||req.body?.consent!==true)return res.sendStatus(204);
  const identity=verifiedIdentity(req.headers);
  if(!identity)return res.sendStatus(401);
  if(!roomActivity.available(identity.room_id))return res.sendStatus(204);
  let account=null;
  try {if(token(req))account=await cabinet.authenticate(token(req));}
  catch(error){if(error.status!==401)throw error;}
  try{await roomActivity.record(identity,account,req.body,req.headers);}
  catch(error){if(error.status)return res.sendStatus(error.status);console.warn('[Room activity] Record unavailable');}
  res.sendStatus(204);
}));

const onboardingFunnel=require('../services/onboardingFunnelRuntime');
const onboardingRules=require('../services/onboardingFunnel');
router.post('/onboarding-events',wrap(async(req,res)=>{
  if(onboardingRules.denied(req.headers))return res.sendStatus(204);
  if(!onboardingRules.admissible(req))return res.sendStatus(403);
  if(!onboardingRules.validEvent(req.body))return res.sendStatus(400);
  // Best effort, strictly aggregate; do not log individual requests or inputs.
  try{
    const result=await onboardingFunnel.record(req.body,req.headers);
    if(result==='limited')return res.sendStatus(429);
  }catch{}
  res.sendStatus(204);
}));
const allowMetrics = req => req.headers.dnt !== '1' && req.headers['sec-gpc'] !== '1';
function backgroundMetric(promise) {
  promise.catch(() => console.warn('[Demo] Could not record milestone'));
}
router.post('/demo-events', throttle, wrap(async (req, res) => {
  if (!allowMetrics(req)) return res.sendStatus(204);
  if (req.body?.event === 'demo_return') {
    const account = await cabinet.authenticate(token(req));
    await demoFunnel.identify(req.body.visit, account.id, 'return');
  } else if (!await demoFunnel.record(req.body || {})) {
    return res.status(400).json({error: 'Некорректное событие'});
  }
  res.sendStatus(204);
}));
router.get('/catalog',wrap(async(req,res)=>{
  let account;
  try { account=await cabinet.authenticate(token(req)); } catch(error) { if(error.status!==401)throw error; }
  const products=await cabinet.catalog(account?.id);
  const data={products,bundles:await cabinet.bundles(),local_mode:localMode};
  if(req.get('X-Detectum-View')==='catalog'){
    data.account=account?{id:account.id,username:account.username}:null;
    data.games=account?await cabinet.catalogGames(account.id):[];
  }
  res.json(data);
}));
for (const kind of ['register', 'login']) {
  router.post('/' + kind, throttle, wrap(async (req, res) => {
    const result = await cabinet[kind](req.body || {});
    if (allowMetrics(req) && req.body?.visit) {
      backgroundMetric(demoFunnel.identify(req.body.visit, result.account.id, kind));
    }
    if (kind === 'register') res.status(201);
    await authResult(res, result);
  }));
}
router.post('/logout',wrap(async(req,res)=>{await cabinet.logout(token(req));clearSession(res);res.json({ok:true});}));
router.post('/forgot-password',throttle,localOnly,wrap(async(req,res)=>res.json(await cabinet.requestReset(req.body||{}))));
router.post('/reset-password',throttle,wrap(async(req,res)=>{const result=await cabinet.resetPassword(req.body||{});clearSession(res);res.json(result);}));
router.get('/admin/reviews',authenticateToken,adminRequired,wrap(async(req,res)=>res.json({reviews:(await cabinet.scoring.reviews(req.user,req.query)).items})));
router.post('/admin/reviews/:id',authenticateToken,adminRequired,(req,res)=>res.status(400).json({error:'Обновите страницу проверки: теперь нужно оценить каждый ответ от 0 до 5 и опубликовать гонорар.'}));
router.post('/invite/join',throttle,wrap(async(req,res)=>{
  let account=null;try{account=await cabinet.authenticate(token(req));}catch(error){if(error.status!==401)throw error;}
  const identity = await cabinet.shared.join(req.body?.invite_token,account);
  if(account && !identity.shared_access.is_owner) identity.cabinet_run=await guests.remember(account.id,identity);
  if (allowMetrics(req) && !req.body?.disable_metrics && !identity.shared_access.is_owner) {
    backgroundMetric(demoFunnel.guestJoined(identity.room.id));
  }
  res.json(identity);
}));
// The account cookie is restricted to /api/player. Keep presence separate from game state.
router.post('/room-presence', authenticateToken, wrap(async (req, res) => {
  const browser = req.body?.browser;
  if (typeof browser !== 'string' || !/^[a-f0-9]{32}$/.test(browser)) return res.sendStatus(400);
  const identity = req.roomUser;
  if (!identity) return res.sendStatus(403);
  const { presence } = require('../services/roomPresence');
  if (presence.recent(identity.room_id, browser)) return res.sendStatus(204);
  await cabinet.shared.authorize(identity);
  let account = null;
  try { if (token(req)) account = await cabinet.authenticate(token(req)); }
  catch (error) { if (error.status !== 401) throw error; }
  if(account)await require('../services/playerGuestArchive').createGuestRunArchive(require('../services/playerDatabase')).assertActive(account.id,identity.room_id);
  const member = account && (await require('../services/playerDatabase').query(
    'SELECT account_id FROM player_runs WHERE room_id=$1 AND account_id=$2', [identity.room_id, account.id]
  )).rows[0];
  presence.record(identity.room_id, browser, member?.account_id);
  res.sendStatus(204);
}));
// Navigate where the path-scoped account cookie is available, before painting any page.
router.get('/open-cabinet',wrap(async(req,res)=>{
  res.redirect(302, await cabinetEntryDestination(token(req), value => cabinet.authenticate(value)));
}));
router.use(auth);
router.get('/room-activity-consent',wrap(async(req,res)=>res.json({...await roomActivity.consent(req.player),blocked:optsOut(req.headers)})));
router.post('/room-activity-consent',wrap(async(req,res)=>res.json(await roomActivity.setConsent(req.player,req.body,req.headers))));
router.get('/session',wrap(async(req,res)=>res.json({account:req.player,local_mode:localMode})));
router.get('/profile',wrap(async(req,res)=>res.json({account:req.player,...await guests.profile(req.player.id,{includeDetails:req.get('X-Detectum-View')!=='overview'})})));
router.patch('/account',throttle,wrap(async(req,res)=>authResult(res,await cabinet.updateAccount(req.player.id,req.body||{}))));
router.patch('/account/marketing',throttle,wrap(async(req,res)=>res.json({account:await cabinet.updateMarketing(req.player.id,req.body||{})})));
router.post('/orders',localOnly,wrap(async(req,res)=>res.status(201).json({order:await cabinet.purchase(req.player.id,req.body||{})})));
router.post('/games',wrap(async(req,res)=>{const run=await cabinet.start(req.player.id,req.body||{});res.status(201).json(await cabinet.enter(req.player.id,run.id));}));
router.post('/games/join',throttle,wrap(async(req,res)=>{const run=await cabinet.join(req.player.id,req.body||{});res.json(await cabinet.enter(req.player.id,run.id));}));
router.get('/games/:id/participants',wrap(async(req,res)=>res.json(await guests.participants(req.player.id,req.params.id))));
router.put('/games/:id/readiness',wrap(async(req,res)=>res.json(await guests.setReady(req.player.id,req.params.id,req.body?.ready))));
router.post('/games/:id/enter',wrap(async(req,res)=>res.json(await cabinet.enter(req.player.id,req.params.id))));
router.post('/games/:id/control',wrap(async(req,res)=>res.json({game:await cabinet.control(req.player.id,req.params.id,req.body?.action,{confirmed:req.body?.confirmed===true})})));
router.get('/games/:id/result',wrap(async(req,res)=>res.json(await guests.result(req.player.id,req.params.id))));
router.get('/games/:id/feedback',wrap(async(req,res)=>res.json(await caseFeedback.status(req.player.id,req.params.id))));
router.post('/games/:id/feedback',throttle,wrap(async(req,res)=>res.json(await caseFeedback.submit(req.player.id,req.params.id,{comment:'',...req.body}))));
router.use((error,req,res,next)=>{if(res.headersSent)return next(error);const conflict=error.code==='23505'||String(error.code).startsWith('SQLITE_CONSTRAINT');if(!error.status&&!conflict)console.error('[Player cabinet]',error);res.status(error.status||(conflict?409:500)).json({...((error.code==='ROOM_FINISHED')?{code:error.code}:{}),error:error.status?error.message:conflict?'Эти данные уже используются':'Не удалось выполнить действие. Попробуйте ещё раз'});});
module.exports=router;
