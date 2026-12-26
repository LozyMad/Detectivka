(() => {
  'use strict';
  let active=false, first=false, entered=false, revision=0, hiddenAt=0;
  function blocked() {
    try{return navigator.doNotTrack==='1'||navigator.globalPrivacyControl===true||localStorage.getItem('detektum.disableMetrics')==='1'||sessionStorage.getItem('detektum.roomActivityConsentDeferred.v1')==='1';}
    catch{return true;}
  }
  function emit(event,detail={}){
    if(!active||blocked()||(event==='enter'&&entered)||(event==='answer_first'&&first))return;
    const token=window.gameSession?.storage.getItem('token');
    if(!token||window.gameSession?.isTest)return;
    if(event==='enter')entered=true;
    if(event==='answer_first')first=true;
    try{
      const key=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
      void fetch('/api/player/room-activity',{method:'POST',credentials:'same-origin',cache:'no-store',keepalive:true,
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:JSON.stringify({event,key,consent:true,...detail})}).catch(()=>{});
    }catch{}
  }
  window.roomActivity={emit};
  async function refresh(){
    const version=++revision;active=false;
    try{
      const room=JSON.parse(window.gameSession?.storage.getItem('room')||'null');
      const token=window.gameSession?.storage.getItem('token');
      if(!room?.shared||!token||window.gameSession?.isTest||blocked())return;
      const response=await fetch('/api/player/room-activity-config',{credentials:'same-origin',cache:'no-store',headers:{Authorization:'Bearer '+token}});
      const data=response.ok?await response.json():{};
      if(version!==revision)return;
      active=data.enabled===true&&data.granted===true&&!data.blocked;
      emit('enter');
    }catch{}
  }
  document.addEventListener('DOMContentLoaded',()=>{
    window.addEventListener('input',e=>{if(e.target?.classList?.contains('answer-input')&&e.target.value.trim())emit('answer_first');},true);

    document.addEventListener('detectum:room-activity-consent',e=>{revision++;active=false;if(e.detail?.granted)void refresh();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)hiddenAt=Date.now();else if(hiddenAt&&Date.now()-hiddenAt>=60000){hiddenAt=0;emit('return');}else hiddenAt=0;});
    void refresh();
  });
})();
