// Player-facing, three-step welcome. This module does not create games or call APIs.
const steps = [
  { title:'Добро пожаловать, детектив', target:'library', corner:'left', text:'Вы как раз вовремя. Есть дело, которое можно взять даже без напарника. Давайте покажу.', button:'С чего начать' },
  { title:'Ваше первое расследование', target:'feature', corner:'right', text:'«Свидетель» — бесплатное дело. Выделите 45 минут: играйте самостоятельно, с партнёром или с друзьями.', button:'Как начать?' },
  { title:'Подробнее о деле', target:'details', corner:'bottom', text:'За этой кнопкой описание дела. Когда будете готовы, создайте игровую комнату.', button:'Открыть досье', done:true },
];

import {mobileIntroQuery,desktopGuideQuery} from './onboarding-metrics.mjs?v=1';
export {mobileIntroQuery};

export function createGuide(window, getDetails, getCard, openDossier, onDismiss, startStep = 0, onFirstAdvance = ()=>{}, onMetric = ()=>{}) {
  const d=window.document;
  const panel=d.createElement('aside');
  panel.className='player-guide guide-d';
  panel.setAttribute('aria-labelledby','player-guide-title');
  panel.innerHTML=`<img class="player-guide__portrait" src="/assets/home/detective-onboarding.webp?v=2" alt="" width="1024" height="830">
  <div class="player-guide__body"><p class="player-guide__label"><span></span></p><h2 id="player-guide-title"></h2>
  <p class="player-guide__speech" aria-live="polite"></p>
  <div class="player-guide__actions"><button type="button" class="player-guide__next"></button><button type="button" class="player-guide__skip"></button></div></div>
  <button type="button" class="player-guide__close" aria-label="Скрыть приветствие">×</button>`;
  const next=panel.querySelector('.player-guide__next'), skip=panel.querySelector('.player-guide__skip'), close=panel.querySelector('.player-guide__close');
  let step=startStep, highlighted, raf=0, active=true;

  const layout=d.querySelector('.cabinet-layout');
  const rail=d.createElement('div');
  rail.className='player-guide-rail';
  const sceneMedia=window.matchMedia('(min-width:761px) and (min-height:500px)');
  const mobileMedia=window.matchMedia(mobileIntroQuery);
  let mode='', mobileIntro;
  function releaseMobile(){
    if(!mobileIntro)return;
    if(mobileIntro.open)mobileIntro.close();
    mobileIntro.remove();mobileIntro=undefined;
  }
  function mount(){
    const nextMode=step===0&&mobileMedia.matches?'mobile':step===0&&sceneMedia.matches?'intro':'rail';
    if(nextMode===mode&&panel.isConnected)return;
    mode=nextMode;
    const locked=mode==='mobile';
    skip.hidden=locked;close.hidden=locked;
    panel.classList.toggle('guide-d-intro',mode==='intro');
    if(locked){
      rail.remove();layout.classList.remove('has-player-guide');
      mobileIntro=d.createElement('dialog');
      mobileIntro.className='player-guide-mobile-intro';
      mobileIntro.setAttribute('aria-labelledby','player-guide-title');
      mobileIntro.setAttribute('aria-describedby','player-guide-intro-speech');
      mobileIntro.setAttribute('aria-modal','true');
      panel.querySelector('.player-guide__speech').id='player-guide-intro-speech';
      // Native modal makes the background inert, including keyboard/assistive
      // technology. Escape/backdrop must not dismiss this first step.
      mobileIntro.addEventListener('cancel',event=>event.preventDefault());
      mobileIntro.append(panel);d.body.append(mobileIntro);mobileIntro.showModal();
      next.focus({preventScroll:true});
    }else{
      releaseMobile();
      if(mode==='intro'){
        rail.remove();layout.classList.remove('has-player-guide');
        d.body.append(panel);
      }else{
        rail.append(panel);
        layout.classList.add('has-player-guide');
        layout.insertBefore(rail,layout.querySelector('.cabinet-workspace'));
        if(step>0)panel.classList.add('guide-d-context');
      }
    }
  }
  mount();

  // The guide is a real grid region, not an overlay. On narrow viewports
  // the region becomes a separate in-flow shelf; the same steps remain.
  const medium=window.matchMedia(desktopGuideQuery);
  function place(){
    if(!active)return;
    mount();
    if(mode!=='rail')return;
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
  function visibleStep(){
    if(!active||!panel.isConnected||d.visibilityState==='hidden')return;
    if(d.querySelector('dialog[open]:not(.player-guide-mobile-intro)'))return;
    const rect=panel.getBoundingClientRect();
    const style=window.getComputedStyle?.(panel);
    if(style?.display==='none'||style?.visibility==='hidden'||style?.opacity==='0')return;
    if(rect.right<=0||rect.bottom<=0||rect.left>=window.innerWidth||rect.top>=window.innerHeight||rect.width<=0||rect.height<=0)return;
    onMetric('step'+(step+1));
  }
  function schedule(){if(!raf)raf=window.requestAnimationFrame(()=>{raf=0;place();visibleStep();});}
  const whenVisible=typeof window.IntersectionObserver==='function'?new window.IntersectionObserver(schedule):null;
  whenVisible?.observe(panel);
  const firstPaint=typeof window.MutationObserver==='function'?new window.MutationObserver(schedule):null;
  firstPaint?.observe(d.documentElement,{attributes:true,attributeFilter:['class']});
  firstPaint?.observe(d.body,{attributes:true,attributeFilter:['class']});
  const ro=typeof window.ResizeObserver==='function'?new window.ResizeObserver(schedule):null;
  ro?.observe(panel);
  ro?.observe(layout);
  function clear(){active=false;if(raf)window.cancelAnimationFrame(raf);ro?.disconnect();whenVisible?.disconnect();firstPaint?.disconnect();d.removeEventListener('visibilitychange',schedule);d.removeEventListener('close',schedule,true);window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule);d.removeEventListener('keydown',escape);highlighted?.classList.remove('player-guide-target');releaseMobile();panel.remove();rail.remove();layout.classList.remove('has-player-guide');}
  function dismiss(focus=true){const hadFocus=panel.contains(d.activeElement);clear();onDismiss();if(focus&&hadFocus)getDetails()?.focus({preventScroll:true});}
  function explicitSkip(clicked=false){if(clicked)onMetric('step'+(step+1));else visibleStep();onMetric('skip'+(step+1));dismiss();}
  function escape(event){
    if(mode==='mobile'){
      if(event.key==='Escape'||event.key==='Tab'){event.preventDefault();next.focus({preventScroll:true});}
      return;
    }
    if(event.key==='Escape'&&!d.querySelector('dialog[open]'))explicitSkip();
  }
  function paint(){
    const s=steps[step];
    panel.dataset.step=String(step+1);
    panel.querySelector('h2').textContent=s.title;
    panel.querySelector('.player-guide__speech').textContent=s.text;
    panel.querySelector('.player-guide__label span').textContent=(step+1)+' / '+steps.length;
    next.textContent=s.button;
    skip.textContent='Пропустить';
    place();schedule();
  }
  next.onclick=()=>{onMetric('step'+(step+1));const s=steps[step];if(s.done){onMetric('dossier_cta');dismiss(false);if(openDossier()===true)onMetric('dossier_open');return;}if(step===0)onFirstAdvance();step++;paint();next.focus({preventScroll:true});};
  skip.onclick=()=>{if(mode!=='mobile')explicitSkip(true);};
  close.onclick=()=>{if(mode!=='mobile')explicitSkip(true);};
  d.addEventListener('keydown',escape);window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,{passive:true});
  d.addEventListener('visibilitychange',schedule);d.addEventListener('close',schedule,true);
  paint();panel.classList.add('guide-ready');schedule();
  return {clear,step:()=>step,isCurrent:()=>panel.isConnected&&layout===d.querySelector('.cabinet-layout')};
}
