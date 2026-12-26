const express=require('express');
const {cabinet,demoFunnel}=require('../services/playerRuntime');
const {authenticateToken,adminRequired,superAdminRequired}=require('../middleware/auth');
const router=express.Router();
const caseFeedback = require('../services/caseFeedbackRuntime');
router.use(authenticateToken,adminRequired);
router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
const wrap=handler=>(req,res,next)=>Promise.resolve().then(()=>handler(req,res)).catch(next);
router.get('/demo-funnel', superAdminRequired, wrap(async (req, res) => {
  const { days, from, to } = req.query;
  const period = from !== undefined || to !== undefined
    ? (days === undefined ? { from, to } : null)
    : days === undefined ? 30 : days === 'all' ? 'all' : ['7', '14', '30'].includes(days) ? Number(days) : null;
  try {
    res.json(await demoFunnel.report(period));
  } catch (error) {
    if (error.code !== 'INVALID_FUNNEL_PERIOD') throw error;
    res.status(400).json({error: error.message});
  }
}));
router.get('/onboarding-funnel',superAdminRequired,wrap(async(req,res)=>{
  const {days,from,to}=req.query;
  const period=from!==undefined||to!==undefined
    ?(days===undefined?{from,to}:null)
    :days===undefined?30:days==='all'?'all':['7','14','30'].includes(days)?Number(days):null;
  try{res.json(await require('../services/onboardingFunnelRuntime').report(period));}
  catch(error){
    if(error.code==='INVALID_FUNNEL_PERIOD')return res.status(400).json({error:'Invalid date range'});
    if(error.code==='ONBOARDING_UNAVAILABLE')return res.status(503).json({error:'Analytics unavailable'});
    throw error;
  }
}));
router.get('/case-feedback',superAdminRequired,wrap(async(req,res)=>res.json(await caseFeedback.list(req.query.page))));
router.get('/players',wrap(async(req,res)=>res.json(await cabinet.admin.players(req.user,req.query))));
router.get('/players/:id',wrap(async(req,res)=>res.json(await cabinet.admin.player(req.user,req.params.id))));
router.get('/players/:id/guest-archive',superAdminRequired,wrap(async(req,res)=>res.json(await cabinet.admin.previewGuestArchive(req.user,req.params.id))));
router.post('/players/:id/guest-archive',superAdminRequired,wrap(async(req,res)=>res.json(await cabinet.admin.archiveGuests(req.user,req.params.id,req.body))));
router.post('/players/:id/guest-archive/restore',superAdminRequired,wrap(async(req,res)=>res.json(await cabinet.admin.restoreGuestArchive(req.user,req.params.id,req.body))));
router.post('/players/:id/grants',wrap(async(req,res)=>res.json(await cabinet.admin.grant(req.user,req.params.id,req.body))));
router.get('/rooms',wrap(async(req,res)=>res.json(await cabinet.admin.rooms(req.user,req.query))));
router.get('/rooms/:id/presence',wrap(async(req,res)=>res.json(await cabinet.admin.roomPresence(req.user,req.params.id))));
router.get('/rooms/:id',wrap(async(req,res)=>{
  const data=await cabinet.admin.room(req.user,req.params.id);
  try{data.activity=await require('../services/roomActivityRuntime').timeline(req.user,req.params.id);}catch{data.activity=null;}
  res.json(data);
}));
router.post('/rooms/:id/control',wrap(async(req,res)=>res.json(await cabinet.admin.control(req.user,req.params.id,req.body))));
router.get('/journal',wrap(async(req,res)=>res.json({items:await cabinet.admin.journal(req.user,req.query)})));
router.get('/scoring/settings',wrap(async(req,res)=>res.json(await cabinet.scoring.settingsList(req.user))));
router.get('/scoring/settings/:id',wrap(async(req,res)=>res.json(await cabinet.scoring.settings(req.user,Number(req.params.id)))));
router.post('/scoring/settings/:id/window-ai',superAdminRequired,wrap(async(req,res)=>{
  try { res.json(await cabinet.scoring.windowAi.operate(req.user,Number(req.params.id),req.body)); }
  catch(error) {
    if([400,404,409,429,502].includes(error.status)) return res.status(error.status).json({error:error.message});
    throw error;
  }
}));
router.put('/scoring/settings/:id',wrap(async(req,res)=>res.json(await cabinet.scoring.saveSettings(req.user,Number(req.params.id),req.body))));
router.get('/scoring/reviews',wrap(async(req,res)=>res.json(await cabinet.scoring.reviews(req.user,req.query))));
router.get('/scoring/reviews/:id',wrap(async(req,res)=>res.json(await cabinet.scoring.review(req.user,Number(req.params.id)))));
router.post('/scoring/reviews/:id',wrap(async(req,res)=>res.json(await cabinet.scoring.saveReview(req.user,Number(req.params.id),req.body))));
router.post('/scoring/reviews/:id/control-grading',superAdminRequired,wrap(async(req,res)=>{
  res.json(await cabinet.scoring.calibrateFullCase(Number(req.params.id),req.body));
}));
router.post('/scoring/reviews/:id/start-ai',wrap(async(req,res)=>res.json(await cabinet.scoring.startAiReview(req.user,Number(req.params.id),req.body))));
module.exports=router;
