(() => {
  'use strict';
  const endpoint='/api/player/room-activity-consent';
  const policy='/player-privacy.html#room-activity';
  const deferredKey='detektum.roomActivityConsentDeferred.v1';
  const cabinetPaths=new Set(['/profile','/account','/catalog','/history','/result']);
  let current=null, host=null, busy=false, checked=false, modalAllowed=false, previousFocus=null, watcher=null, openTimer=null, waitingDialog=null;
  const blocked=()=>{try{return navigator.doNotTrack==='1'||navigator.globalPrivacyControl===true||localStorage.getItem('detektum.disableMetrics')==='1';}catch{return true;}};
  const deferred=()=>{try{return sessionStorage.getItem(deferredKey)==='1';}catch{return false;}};
  function deferChoice(value){try{if(value)sessionStorage.setItem(deferredKey,'1');else sessionStorage.removeItem(deferredKey);}catch{}}
  const notify=granted=>document.dispatchEvent(new CustomEvent('detectum:room-activity-consent',{detail:{granted}}));
  const section=()=>document.getElementById('room-activity-settings');
  function addSettings(note=''){
    const links=document.querySelector('.footer-documents div');
    const gameMenu=document.getElementById('gameTutorialLaunch');
    if(links&&!links.querySelector('[data-room-activity-settings]')){
      const a=document.createElement('a');a.href=policy;a.dataset.roomActivitySettings='true';a.textContent='Настройки игровой статистики';links.append(a);
    }
    // Never open a blocking dialog in /game, even if the player is still in the lobby.
    // The timer keeps running when the settings open in another tab.
    if(gameMenu&&current?.show_notice&&!current.decided&&!document.querySelector('[data-room-activity-settings]')){
      const a=document.createElement('a');a.href=policy;a.target='_blank';a.rel='noopener noreferrer';a.dataset.roomActivitySettings='true';a.textContent='Статистика';a.className='btn btn-outline-light btn-sm me-2 room-activity-game-link';
      gameMenu.before(a);
    }
    if(note&&links){
      const p=document.createElement('p');p.className='room-activity-deferred-status';p.setAttribute('role','status');p.textContent=note;links.closest('details')?.before(p);
    }
  }
  function stopWaiting(){
    watcher?.disconnect();watcher=null;
    clearTimeout(openTimer);openTimer=null;
    if(waitingDialog){waitingDialog.removeEventListener('close',scheduleOpen);waitingDialog=null;}
  }
  function removeHost(){
    stopWaiting();
    if(host?.tagName==='DIALOG'&&host.open){
      host.close();
      if(previousFocus?.isConnected&&previousFocus!==document.body)previousFocus.focus({preventScroll:true});
    }
    host?.remove();host=null;previousFocus=null;
  }
  function scheduleOpen(){
    if(!host||host.tagName!=='DIALOG'||host.open||!modalAllowed||!cabinetPaths.has(location.pathname))return;
    if(document.body.classList.contains('player-booting')||document.documentElement.classList.contains('app-first-paint')){
      if(!watcher){
        watcher=new MutationObserver(scheduleOpen);
        const config={attributes:true,attributeFilter:['class']};
        watcher.observe(document.body,config);watcher.observe(document.documentElement,config);
      }
      return;
    }
    watcher?.disconnect();watcher=null;
    clearTimeout(openTimer);
    openTimer=setTimeout(()=>{
      if(!host||host.tagName!=='DIALOG'||host.open||!modalAllowed)return;
      const other=document.querySelector('dialog[open]:not(#roomActivityConsent)');
      if(other){
        if(waitingDialog!==other){waitingDialog?.removeEventListener('close',scheduleOpen);waitingDialog=other;other.addEventListener('close',scheduleOpen,{once:true});}
        return;
      }
      waitingDialog=null;previousFocus=document.activeElement;
      host.showModal();
      host.querySelector('h2')?.focus({preventScroll:true});
    },120);
  }
  async function submit(granted){
    if(busy||!current||(granted&&(blocked()||current.blocked)))return;
    const wasUndecidedModal=host?.tagName==='DIALOG'&&!current.decided&&!current.granted;
    busy=true;notify(false);render();
    try{
      const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({granted,version:current.version,revision:current.revision})});
      if(r.status===409){const latest=await fetch(endpoint,{credentials:'same-origin',cache:'no-store'});if(latest.ok)current={...current,...await latest.json()};throw Error('choice not saved');}
      if(!r.ok)throw Error('choice not saved');
      current={...current,...await r.json(),error:false};deferChoice(false);checked=false;notify(current.granted);
    }catch{
      // An explicit refusal must never strand a player behind an unavailable analytics endpoint.
      // Keep collection off in this tab, and offer the settings to retry saving the choice.
      if(!granted&&wasUndecidedModal&&!current.granted){
        deferChoice(true);
        modalAllowed=false;
        addSettings('Не удалось сохранить отказ. В этой вкладке игровая статистика отключена; выбор можно сохранить позже в настройках.');
      }else current={...current,error:true};
    }finally{busy=false;render();}
  }
  function button(label,value,modal){
    const b=document.createElement('button');b.type='button';
    b.className=modal?'room-activity-action '+(value?'room-activity-accept':'room-activity-decline'):'button btn btn-sm btn-outline-secondary';
    b.textContent=label;b.disabled=busy;b.onclick=()=>submit(value);return b;
  }
  function render(){
    if(!current||(!current.enabled&&!current.granted)){removeHost();return;}
    const anchor=section();
    const modal=!anchor&&modalAllowed&&cabinetPaths.has(location.pathname)&&current.show_notice&&!current.decided&&!deferred();
    if(!anchor&&!modal){removeHost();addSettings();return;}
    if(!host){
      host=document.createElement(modal?'dialog':'aside');host.id='roomActivityConsent';
      if(modal){
        host.className='room-activity-modal';
        host.setAttribute('aria-labelledby','roomActivityTitle');host.setAttribute('aria-describedby','roomActivityDescription');
        host.addEventListener('cancel',e=>e.preventDefault());
        document.body.append(host);
      }else{
        host.className='small py-2';
        host.setAttribute('aria-label','Настройки игровой статистики');
        Object.assign(host.style,{boxSizing:'border-box',maxWidth:'calc(100% - 24px)',margin:'8px auto',padding:'8px',overflowWrap:'anywhere'});
        anchor.append(host);
      }
    }
    const selectedFocus=host.contains(document.activeElement)?document.activeElement?.dataset.activityControl:null;
    host.replaceChildren();
    if(modal){
      const eyebrow=document.createElement('span');eyebrow.className='room-activity-eyebrow';eyebrow.textContent='Детектум · Обновление';
      const title=document.createElement('h2');title.id='roomActivityTitle';title.tabIndex=-1;title.textContent='Обновили политику конфиденциальности';
      host.append(eyebrow,title);
    }
    const p=document.createElement('p');p.id='roomActivityDescription';p.className=modal?'room-activity-description':'mb-2';
    p.textContent=modal?'События в игре помогают улучшать сценарии и находить проблемы. При согласии мы сохраняем сведения о действиях с идентификатором аккаунта и комнаты до 30 дней.':'Обновили политику конфиденциальности. События в игре помогут улучшать сценарии и находить проблемы. При согласии сведения о действиях связываются с аккаунтом и комнатой и удаляются после 30 дней. Отказ не влияет на игру.';
    const a=document.createElement('a');a.href=policy;a.textContent='Политика конфиденциальности';a.dataset.activityControl='policy';
    if(modal){a.target='_blank';a.rel='noopener noreferrer';a.className='room-activity-policy';host.append(p,a);}
    else{p.append(' ',a);host.append(p);}
    if(!current.granted){
      const label=document.createElement('label');
      const box=document.createElement('input');box.type='checkbox';box.dataset.activityControl='checkbox';box.className=modal?'room-activity-checkbox':'form-check-input me-2';
      box.disabled=busy||!current.enabled||current.blocked||blocked();
      box.checked=checked&&!box.disabled;
      if(modal)label.className='room-activity-option';
      label.append(box,document.createTextNode(' Разрешаю игровую аналитику'));
      const accept=button('Подтвердить',true,modal);accept.dataset.activityControl='accept';accept.disabled=busy||!box.checked||box.disabled;
      box.addEventListener('change',()=>{checked=box.checked;accept.disabled=!box.checked||box.disabled;});
      const decline=button('Не разрешать',false,modal);decline.dataset.activityControl='decline';
      if(modal){
        const note=document.createElement('p');note.className='room-activity-note';note.textContent='Отказ не влияет на игру. Выбор можно изменить позже.';
        const actions=document.createElement('div');actions.className='room-activity-actions';actions.append(decline,accept);
        host.append(label,note,actions);
      }else host.append(label,' ',accept,' ',decline);
    }else host.append(button('Отключить игровую статистику',false,modal));
    if(blocked()||current.blocked){const status=document.createElement('p');status.className='room-activity-note';status.textContent='Статистика отключена настройками браузера.';host.append(status);}
    if(current.error){const status=document.createElement('p');status.setAttribute('role','status');status.className='room-activity-error';status.textContent='Не удалось сохранить выбор. Повторите попытку.';host.append(status);}
    if(selectedFocus&&!busy)host.querySelector('[data-activity-control="'+selectedFocus+'"]')?.focus({preventScroll:true});
    if(modal)scheduleOpen();
  }
  async function load(){
    try{
      const r=await fetch(endpoint,{credentials:'same-origin',cache:'no-store'});
      if(!r.ok){const anchor=section();if(anchor&&r.status===401){const a=document.createElement('a');a.href='/account-login';a.textContent='Войдите в аккаунт, чтобы изменить выбор.';anchor.replaceChildren(a);}return;}
      current=await r.json();
      modalAllowed=false;
      if(current.enabled&&current.show_notice&&!current.decided&&!deferred()&&cabinetPaths.has(location.pathname)){
        // A running/paused room may need urgent attention even when the owner
        // visits the cabinet. Do not trap that player behind analytics.
        const profile=await fetch('/api/player/profile',{credentials:'same-origin',cache:'no-store',headers:{'X-Detectum-View':'overview'}});
        if(profile.ok){
          const snapshot=await profile.json();
          modalAllowed=Array.isArray(snapshot.games)&&!snapshot.games.some(g=>['running','paused'].includes(g.state));
        }
      }
      render();
    }catch{render();}
  }
  document.addEventListener('DOMContentLoaded',load);
  window.addEventListener('pageshow',e=>{if(e.persisted)void load();});
})();
