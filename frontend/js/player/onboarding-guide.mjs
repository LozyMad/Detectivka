// Player-facing, three-step welcome. This module does not create games or call APIs.
const steps = [
  { title:'Добро пожаловать, детектив', target:'library', corner:'left', text:'Вы как раз вовремя. Есть дело, которое можно взять даже без напарника. Давайте покажу.', button:'С чего начать' },
  { title:'Ваше первое расследование', target:'feature', corner:'right', text:'«Свидетель» — бесплатное дело. Выделите 45 минут: играйте самостоятельно, с партнёром или с друзьями.', button:'Как начать?' },
  { title:'Подробнее о деле', target:'details', corner:'bottom', text:'За этой кнопкой описание дела. Когда будете готовы, создайте игровую комнату.', button:'Открыть досье', done:true },
];

export function createGuide(window, getDetails, getCard, openDossier, onDismiss, startStep = 0) {
  const d=window.document;
  const panel=d.createElement('aside');
  panel.className='player-guide guide-d';
  panel.setAttribute('aria-labelledby','player-guide-title');
  panel.innerHTML=`<img class="player-guide__portrait" src="/assets/home/detective-onboarding.png?v=1" alt="" width="1393" height="1129">
  <div class="player-guide__body"><p class="player-guide__label"><span></span></p><h2 id="player-guide-title"></h2>
  <p class="player-guide__speech" aria-live="polite"></p>
  <div class="player-guide__actions"><button type="button" class="player-guide__next"></button><button type="button" class="player-guide__skip"></button></div></div>
  <button type="button" class="player-guide__close" aria-label="Скрыть приветствие">×</button>`;
  const next=panel.querySelector('.player-guide__next'), skip=panel.querySelector('.player-guide__skip');
  let step=startStep, highlighted, raf=0, active=true;

  const layout=d.querySelector('.cabinet-layout');
  const rail=d.createElement('div');
  rail.className='player-guide-rail';
  const sceneMedia=window.matchMedia('(min-width:761px) and (min-height:500px)');
  let introScene=false;
  function mount(){
    const centered=step===0&&sceneMedia.matches;
    if(centered===introScene&&panel.isConnected)return;
    introScene=centered;
    if(centered){
      rail.remove();layout.classList.remove('has-player-guide');
      panel.classList.add('guide-d-intro');d.body.append(panel);
    }else{
      panel.classList.remove('guide-d-intro');rail.append(panel);
      layout.classList.add('has-player-guide');
      layout.insertBefore(rail,layout.querySelector('.cabinet-workspace'));
      if(step>0)panel.classList.add('guide-d-context');
    }
  }
  mount();

  // The guide is a real grid region, not an overlay. On narrow viewports
  // the region becomes a separate in-flow shelf; the same steps remain.
  const medium=window.matchMedia('(min-width: 1110px) and (min-height: 500px)');
  function place(){
    if(!active)return;
    mount();
    if(introScene)return;
    const details=getDetails();
    const target=steps[step].target==='library'
      ? d.querySelector('.cabinet-nav [href="/profile"]')
      : steps[step].target==='feature' ? getCard() : details;
    if(highlighted!==target){highlighted?.classList.remove('player-guide-target');highlighted=target;if(step>0)highlighted?.classList.add('player-guide-target');}
    panel.dataset.anchor=steps[step].corner;
    if(!medium.matches)return;
    // Use the visible space under sticky navigation and align with the
    // relevant target. Clamping keeps the whole guide inside the viewport.
    const H=window.innerHeight;
    const r=target?.getBoundingClientRect();
    const nav=d.querySelector('.cabinet-nav')?.getBoundingClientRect();
    const header=d.querySelector('.player-header')?.getBoundingClientRect();
    const safeTop=Math.max(16,header?.bottom+10||16,nav?.bottom+10||16);
    const maxTop=Math.max(safeTop,H-panel.offsetHeight-16);
    const t=Math.max(safeTop,Math.min((r?.top||safeTop)+12,maxTop));
    panel.style.setProperty('--guide-top',t+'px');
  }
  function schedule(){if(!raf)raf=window.requestAnimationFrame(()=>{raf=0;place();});}
  const ro=typeof window.ResizeObserver==='function'?new window.ResizeObserver(schedule):null;
  ro?.observe(panel);
  ro?.observe(layout);
  function clear(){active=false;if(raf)window.cancelAnimationFrame(raf);ro?.disconnect();window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule);d.removeEventListener('keydown',escape);highlighted?.classList.remove('player-guide-target');panel.remove();rail.remove();layout.classList.remove('has-player-guide');}
  function dismiss(focus=true){const hadFocus=panel.contains(d.activeElement);clear();onDismiss();if(focus&&hadFocus)getDetails()?.focus({preventScroll:true});}
  function escape(event){if(event.key==='Escape'&&!d.querySelector('dialog[open]'))dismiss();}
  function paint(){
    const s=steps[step];
    panel.dataset.step=String(step+1);
    panel.querySelector('h2').textContent=s.title;
    panel.querySelector('.player-guide__speech').textContent=s.text;
    panel.querySelector('.player-guide__label span').textContent=(step+1)+' / '+steps.length;
    next.textContent=s.button;
    skip.textContent='Пропустить';
    place();
  }
  next.onclick=()=>{const s=steps[step];if(s.done){dismiss(false);openDossier();return;}step++;paint();next.focus({preventScroll:true});};
  skip.onclick=()=>dismiss();
  panel.querySelector('.player-guide__close').onclick=()=>dismiss();
  d.addEventListener('keydown',escape);window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,{passive:true});
  paint();panel.classList.add('guide-ready');
  return {clear,step:()=>step,isCurrent:()=>panel.isConnected&&layout===d.querySelector('.cabinet-layout')};
}
