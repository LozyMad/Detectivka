import { createGuide } from './onboarding-guide.mjs?v=20261225-onboarding1';

const pendingKey='detektum.onboarding.pending.v1';

// The marker is written only after a successful ordinary registration. It is
// consumed at the first eligible cabinet paint and never uploaded or shared.
export function markNewPlayer(window, accountId, destination, params) {
  try {
    const next=new URL(destination,window.location.origin);
    const requested=params.get('next');
    const original=requested?new URL(requested,window.location.origin):next;
    const invitation=query=>['join','invite','invite_token','session'].some(key=>query.has(key));
    if(!accountId || next.origin!==window.location.origin || next.pathname!=='/profile' ||
       original.origin!==window.location.origin || original.pathname!=='/profile' ||
       next.hash || original.hash || window.location.hash ||
       invitation(params)||invitation(next.searchParams)||invitation(original.searchParams))return;
    window.sessionStorage.setItem(pendingKey,String(accountId));
  } catch {}
}

export function createOnboarding(window, openDossier) {
  const {document}=window;
  let guide, ownerId, replayId, manualReplay=false, featuredDemo=false;
  const getDetails=()=>{
    const controls=[...document.querySelectorAll('#my-library [data-action="case"][data-id="window-case"]')];
    const visible=controls.filter(button=>!button.closest('[hidden]')&&!button.disabled);
    return visible.find(button=>button.closest('.library-feature'))
      ||visible.find(button=>button.matches('.case-title-button'))||visible[0];
  };
  // A featured active/reviewed case may have no existing "Подробнее".
  // Only for a manual replay, provide a temporary real dossier control.
  function ensureDetails(){
    if(getDetails()||!featuredDemo)return;
    const actions=document.querySelector('#my-library .library-feature .feature-actions');
    if(!actions)return;
    const button=document.createElement('button');
    button.type='button';button.className='button secondary';
    button.dataset.action='case';button.dataset.id='window-case';
    button.dataset.onboardingTemporary='1';button.textContent='Подробнее о деле';
    actions.append(button);
  }
  function clearTemporary(){document.querySelectorAll('[data-onboarding-temporary]').forEach(button=>button.remove());}
  const getCard=()=>getDetails()?.closest('article')||(featuredDemo?document.querySelector('#my-library .library-feature'):null);
  function clear(){
    guide?.clear();clearTemporary();guide=undefined;ownerId=undefined;replayId=undefined;manualReplay=false;featuredDemo=false;
  }
  function requestReplay(accountId){
    clear();
    replayId=accountId?String(accountId):undefined;
  }
  function display({route,accountId,params,hasGames,featuredWitness=false}){
    if(route!=='/profile'||!accountId||params.has('join')||window.location.hash){clear();return;}
    const id=String(accountId);
    featuredDemo=featuredWitness;
    // Refreshes can replace the cabinet markup; keep the active step, not a
    // second automatic introduction. Changing account clears the old guide.
    if(guide&&ownerId===id){
      if(guide.isCurrent())return;
      const step=guide.step(),manual=manualReplay;guide.clear();guide=undefined;clearTemporary();
      if(manual||getDetails())start(id,step,manual);
      else ownerId=undefined;
      return;
    }
    if(guide)clear();
    let fresh=false;
    try{
      const marker=window.sessionStorage.getItem(pendingKey);
      fresh=marker===id;
      if(marker)window.sessionStorage.removeItem(pendingKey);
    }catch{}
    const replay=replayId===id;
    replayId=undefined;
    if(!replay&&(!fresh||hasGames||!getDetails()))return;
    start(id,0,replay);
  }
  function start(id,step=0,manual=false){
    ownerId=id;manualReplay=manual;
    if(manual)ensureDetails();
    guide=createGuide(window,getDetails,getCard,openDossier,()=>{clearTemporary();guide=undefined;ownerId=undefined;manualReplay=false;},step);
  }
  return {display,clear,requestReplay};
}
