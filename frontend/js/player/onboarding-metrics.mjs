// Anonymous count-only metrics. No visit, account, room, session identifier or event log.
const storageKey='detektum.onboarding.countFlags.v1';
export const mobileIntroQuery='(max-width:760px), (pointer:coarse) and (max-width:1100px) and (max-height:500px)';
export const desktopGuideQuery='(min-width: 1110px) and (min-height: 500px)';
const events=new Set(['step1','step2','step3','dossier_cta','dossier_open','skip1','skip2','skip3']);
const devices=new Set(['mobile','tablet','desktop']);
function optedOut(window){
  try{return window.navigator?.doNotTrack==='1'||window.navigator?.globalPrivacyControl===true||window.localStorage.getItem('detektum.disableMetrics')==='1';}
  catch{return true;}
}
export function resetFirstMetrics(window){try{window.sessionStorage.removeItem(storageKey);}catch{}}
export function createOnboardingMetrics(window,mode){
  let device=window.matchMedia?.(mobileIntroQuery)?.matches?'mobile':window.matchMedia?.(desktopGuideQuery)?.matches?'desktop':'tablet';
  let disabled=optedOut(window), seen=new Set();
  // Only booleans and enums live for the current automatic guide across a phone
  // refresh. There is deliberately no random or stable identifier.
  if(mode==='first'){
    try{
      const cached=JSON.parse(window.sessionStorage.getItem(storageKey)||'null');
      if(cached&&devices.has(cached.device)&&Array.isArray(cached.seen)){
        device=cached.device;disabled=disabled||cached.disabled===true;
        seen=new Set(cached.seen.filter(event=>events.has(event)));
      }
    }catch{disabled=true;}
  }
  function persist(){
    if(mode!=='first')return true;
    try{window.sessionStorage.setItem(storageKey,JSON.stringify({device,disabled,seen:[...seen]}));return true;}catch{return false;}
  }
  function track(event){
    if(!events.has(event)||seen.has(event))return;
    if(optedOut(window))disabled=true;
    if(disabled){persist();return;}
    seen.add(event);
    if(!persist())return;
    try{
      void window.fetch('/api/player/onboarding-events',{
        method:'POST',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',keepalive:true,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({device,mode,event})
      }).catch(()=>{});
    }catch{}
  }
  return {track,finish(){if(mode==='first')resetFirstMetrics(window);}};
}
