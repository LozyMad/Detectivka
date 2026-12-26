(() => {
  'use strict';
  const endpoint='/api/player/room-activity-consent';
  let current=null, host=null, busy=false;
  const blocked=()=>{try{return navigator.doNotTrack==='1'||navigator.globalPrivacyControl===true||localStorage.getItem('detektum.disableMetrics')==='1';}catch{return true;}};
  const notify=granted=>document.dispatchEvent(new CustomEvent('detectum:room-activity-consent',{detail:{granted}}));
  async function submit(granted){
    if(busy||!current||(granted&&(blocked()||current.blocked)))return;
    busy=true;notify(false);render();
    try{
      const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({granted,version:current.version,revision:current.revision})});
      if(r.status===409){const latest=await fetch(endpoint,{credentials:'same-origin',cache:'no-store'});if(latest.ok)current={...current,...await latest.json()};throw Error('choice not saved');}
      if(!r.ok)throw Error('choice not saved');
      current={...current,...await r.json(),error:false};notify(current.granted);
    }catch{current={...current,error:true};}finally{busy=false;render();}
  }
  function button(label,value){
    const b=document.createElement('button');b.type='button';b.className='button btn btn-sm btn-outline-secondary';
    b.textContent=label;b.disabled=busy;b.onclick=()=>submit(value);return b;
  }
  function render(){
    if(!current||(!current.enabled&&!current.granted))return;
    const anchor=document.getElementById('room-activity-settings');
    // New registrations retain their existing form. An undecided existing account
    // sees one independent message; every account can change this optional choice.
    if(!anchor&&(!current.show_notice||current.decided)){
      host?.remove();host=null;
      const links=document.querySelector('.footer-documents div');
      if(links&&!links.querySelector('[data-room-activity-settings]')){
        const a=document.createElement('a');a.href='/player-privacy.html#room-activity';a.dataset.roomActivitySettings='true';a.textContent='Настройки игровой статистики';links.append(a);
      }
      return;
    }
    if(!host){
      host=document.createElement('aside');host.id='roomActivityConsent';host.className='small py-2';
      host.setAttribute('aria-label','Настройки игровой статистики');
      Object.assign(host.style,{boxSizing:'border-box',maxWidth:'calc(100% - 24px)',margin:'8px auto',padding:'8px',overflowWrap:'anywhere'});
      if(anchor)anchor.append(host);
      else{
        const header=document.querySelector('.player-header')||document.getElementById('gameNavbar');
        if(header)header.after(host);else document.body.prepend(host);
      }
    }
    host.replaceChildren();
    const p=document.createElement('p');p.className='mb-2';
    p.textContent='Обновили политику конфиденциальности. События в игре помогут улучшать сценарии и находить проблемы. При согласии сведения о действиях связываются с аккаунтом и комнатой и удаляются после 30 дней. Отказ не влияет на игру.';
    const a=document.createElement('a');a.href='/player-privacy.html#room-activity';a.textContent=' Политика конфиденциальности';
    p.append(a);host.append(p);
    if(!current.granted){
      const label=document.createElement('label');
      const box=document.createElement('input');box.type='checkbox';box.className='form-check-input me-2';
      box.disabled=busy||!current.enabled||current.blocked||blocked();
      label.append(box,document.createTextNode(' Разрешаю игровую аналитику'));
      const accept=button('Подтвердить',true);accept.disabled=true;
      box.addEventListener('change',()=>{accept.disabled=!box.checked||box.disabled;});
      // No default tick and no access restriction if declined.
      host.append(label,' ',accept,' ',button('Не разрешать',false));
    }else host.append(button('Отключить игровую статистику',false));
    if(blocked()||current.blocked){const status=document.createElement('p');status.textContent='Статистика отключена настройками браузера.';host.append(status);}
    if(current.error){const status=document.createElement('p');status.setAttribute('role','status');status.textContent='Не удалось сохранить выбор. Повторите попытку.';host.append(status);}
  }
  async function load(){
    try{
      const r=await fetch(endpoint,{credentials:'same-origin',cache:'no-store'});
      if(!r.ok){const anchor=document.getElementById('room-activity-settings');if(anchor&&r.status===401){const a=document.createElement('a');a.href='/account-login';a.textContent='Войдите в аккаунт, чтобы изменить выбор.';anchor.replaceChildren(a);}return;}current=await r.json();render();
    }catch{}
  }
  document.addEventListener('DOMContentLoaded',load);
  window.addEventListener('pageshow',e=>{if(e.persisted)void load();});
})();
