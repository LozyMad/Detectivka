const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {browser,flush,loadPlayer}=require('./test-helpers/browser-runtime.cjs');
const account={id:'qa-player',username:'Детектив'};
const demo={id:'window-case',title:'Свидетель',description:'Демо-дело',cover:'/assets/home/window-case-demo.webp?v=20261218-witness',price:0,duration_seconds:2700,difficulty:1,max_attempts:3,attempts_left:3,owned:true};

test('case descriptions open for owned and paid cases and offer a deliberate Telegram purchase path', async()=>{
 const {caseDetails,purchaseInterest}=await import('../frontend/js/player/library.mjs');
 const paid={...demo,id:'silence',title:'Дело <архив>',description:'Описание <улики>',price:2000,owned:false};
 const owned=caseDetails(demo,[],account);
 assert.match(owned,/45 мин/);assert.match(owned,/Демо-дело/);assert.match(owned,/data-action="new-game"/);
 for(const [attempts_left,expected] of [[1,'Осталась 1 попытка'],[2,'Осталось 2 попытки'],[5,'Осталось 5 попыток'],[21,'Осталась 21 попытка'],[0,'Попытки закончились']]){
  const html=caseDetails({...demo,attempts_left},[],account);
  assert.match(html,new RegExp('class="witness-attempts-short">'+expected+'</span>'));
  assert.match(html,/Попытка используется при завершении запущенного расследования/);
  if(!attempts_left)assert.match(html,/witness-attempts-exhausted/);
 }
 const details=caseDetails(paid,[],account);
 assert.match(details,/Описание &lt;улики&gt;/);assert.match(details,/Хочу поиграть/);assert.doesNotMatch(details,/data-action="checkout"/);
 assert.doesNotMatch(details,/witness-attempts/);
 const offer=purchaseInterest(paid);
 assert.match(offer,/Онлайн-оплата пока недоступна/);assert.match(offer,/href="https:\/\/t.me\/detektum"/);assert.match(offer,/Дело &lt;архив&gt;/);assert.match(offer,/Вернуться к описанию/);assert.doesNotMatch(offer,/<form/);
});

test('opening a paid case and requesting purchase shows Telegram without creating an order', async()=>{
 const paid={...demo,id:'silence',description:'Полное описание дела',price:2000,owned:false};
 const b=await playerPage('/profile',true,'window-case',[paid]);await flush();
 const dialog=b.element('player-dialog');dialog.showModal=()=>{dialog.open=true;};
 const click=action=>b.document.emit('click',{target:{closest:selector=>selector==='[data-action]'?{dataset:{action,id:paid.id}}:null}});
 click('case');await flush();assert.match(dialog.innerHTML,/Полное описание дела/);assert.match(dialog.innerHTML,/Хочу поиграть/);
 click('purchase-interest');await flush();assert.match(dialog.innerHTML,/Написать в Telegram/);assert.match(dialog.innerHTML,/Онлайн-оплата пока недоступна/);
 assert.equal(b.calls.filter(c=>c.url.includes('/orders')).length,0);
});

test('production publishes only the approved existing demo and keeps its actual scenario and content',async()=>{
 const calls=[],module={exports:{}};
 const query=async(sql,values=[])=>{calls.push({sql,values});return {rows:sql.startsWith('SELECT id,name')?[{id:9,name:'Время Взаймы',created_by:1},{id:6,name:'Ставка на молчание',created_by:1},{id:22,name:'Другой черновик',created_by:1},{id:3,name:'Человек у окна',created_by:1}]:[]};};
 vm.runInNewContext(fs.readFileSync('backend/services/playerCatalogSeed.js','utf8'),{module,process:{env:{NODE_ENV:'production',PLAYER_LOCAL_MODE:'1'}},require:name=>{if(name==='../config/database')return {query};const throwIfUsed=()=>{throw Error('Scenario content must stay unchanged');};return {create:throwIfUsed,getByScenario:throwIfUsed};}});
 await module.exports.seedCatalog();
 const inserts=calls.filter(c=>c.sql.startsWith('INSERT'));
 assert.equal(inserts.length,3);
 const item=inserts.find(c=>c.values[0]==='window-case');
 assert.equal(item.values[1],3);
 assert.equal(item.values[2],'Человек у окна');
 assert.equal(item.values[5],0);
 assert.equal(item.values[6],2700);
 assert.equal(item.values[4],'/assets/home/window-case-demo.webp');
 assert.match(item.sql,/ON CONFLICT\(id\) DO NOTHING/);
 const migration=calls.find(c=>c.sql.includes("SET price=1600 WHERE id='borrowed-time'"));
 assert.match(migration.sql,/published=1 AND price=0/);
 assert.equal(migration.values[0],3);
});

test('the published window case is renamed and gets its new poster within a single catalog transaction',async()=>{
 const {applyWindowCaseBranding}=require('../backend/services/windowCaseBranding');
 const calls=[];
 let transactions=0;
 await applyWindowCaseBranding(async work=>{transactions++;await work(async(sql,values)=>{calls.push({sql,values});});});
 assert.equal(transactions,1);
 assert.equal(calls.length,2);
 assert.match(calls[0].sql,/SET title=\$1, cover=\$2, difficulty=1 WHERE id='window-case'/);
 assert.deepEqual(calls[0].values,[demo.title,demo.cover]);
 assert.match(calls[1].sql,/id=\(SELECT scenario_id FROM player_products WHERE id='window-case'\)/);
 assert.deepEqual(calls[1].values,[demo.title]);
});

async function playerPage(route,loggedIn=false,slug='window-case',extraProducts=[]){
 const profile={account,products:[demo,...extraProducts],bundles:[],games:[],orders:[],local_mode:false,stats:{rank:0,total_players:1,played:0,purchased:0,rating:0}};
 const b=browser(call=>{
  if(call.url.endsWith('/session'))return new Response(JSON.stringify(loggedIn?{account}:{error:'Войдите'}),{status:loggedIn?200:401});
  if(call.url.endsWith('/profile'))return new Response(JSON.stringify(profile));
  if(call.url.endsWith('/register')||call.url.endsWith('/login'))return new Response(JSON.stringify({account}));
  throw Error('Unexpected request '+call.url);
 });
 Object.assign(b.window.location,{pathname:route,search:'?demo='+slug,hash:'',replace(value){this.href=value;}});
 b.sandbox.location=b.window.location;
 b.sandbox.FormData=class{constructor(form){return new Map(Object.entries(form.values));}};
 await loadPlayer(b);
 return b;
}

test('guest sees free demo registration and can switch to login without losing the chosen case',async()=>{
 const b=await playerPage('/register');await flush();
 const html=b.element('content').innerHTML;
 assert.match(html,/Создать аккаунт/);
 assert.match(html,/После регистрации.*в вашей библиотеке бесплатно/);
 assert.match(html,/\/account-login\?demo=window-case/);
 assert.equal(b.window.location.href,'');
});

test('old campaign URLs still open the new demo',async()=>{
 const b=await playerPage('/register',false,'borrowed-time');await flush();
 assert.match(b.element('content').innerHTML,/«Свидетель»/);
 assert.match(b.element('content').innerHTML,/demo=window-case/);
});

test('logged in player goes straight from the demo CTA to the library',async()=>{
 for(const route of ['/register','/account-login']){
  const b=await playerPage(route,true);await flush();
  assert.equal(b.window.location.href,'/profile?demo=window-case');
  assert.equal(b.calls.filter(c=>c.url.endsWith('/register')||c.url.endsWith('/login')).length,0);
 }
});

test('successful registration and login both land in the demo library without creating a game',async()=>{
 for(const kind of ['register','login']){
  const b=await playerPage(kind==='register'?'/register':'/account-login');await flush();
  const submit={disabled:false},message={innerHTML:''};
  const form={dataset:{form:kind},values:{username:'Детектив',email:'qa@example.test',password:'qa-password',confirm_password:'qa-password',...(kind==='register'?{phone:'+12025550101',consent_version:'player-legal-2026-12-19-v1'}:{})},elements:{accept_terms:{checked:true},accept_personal:{checked:true},accept_marketing:{checked:false}},querySelector:selector=>selector==='[type=submit]'?submit:message};
  b.document.emit('submit',{target:form,preventDefault(){}});await flush();
  assert.equal(b.window.location.href,'/profile?demo=window-case');
  assert.equal(b.calls.filter(c=>c.url.includes('/games')).length,0);
 }
});

test('profile shows the free demo inside a distinct library with a play action',async()=>{
 const b=await playerPage('/profile',true);await flush();
 const html=b.element('content').innerHTML;
 assert.match(html,/id="my-library"/);
 assert.match(html,/Начните своё первое расследование/);
 assert.match(html,/class="library-feature feature-start"/);
 assert.match(html,/data-action="new-game" data-id="window-case">Играть бесплатно/);
 assert.match(html,/45 мин/);
});

test('catalog discovers an existing room before creation and opens the same paused run without resuming its timer',async()=>{
 for(const state of ['pending','running','paused']){
  const game={id:'existing-run',product_id:demo.id,is_owner:true,state,title:demo.title,team_name:'Команда'};
  const profile={account,products:[demo],bundles:[],games:[game],orders:[],stats:{}};
  const b=browser(call=>{
   if(call.url.endsWith('/session'))return new Response(JSON.stringify({account}));
   if(call.url.endsWith('/catalog'))return new Response(JSON.stringify({account,products:[demo],bundles:[],games:[game]}));
   if(call.url.endsWith('/profile'))return new Response(JSON.stringify(profile));
   if(call.url.endsWith('/existing-run/control'))return new Response(JSON.stringify({game}));
   if(call.url.endsWith('/existing-run/enter'))return new Response(JSON.stringify({room:{id:42},cabinet_run:{id:game.id}}));
   throw Error('Unexpected request '+call.url);
  });
  Object.assign(b.window.location,{pathname:'/catalog',search:'',hash:''});b.sandbox.location=b.window.location;
  const dialog=b.element('player-dialog');dialog.showModal=()=>{dialog.open=true;};
  let saved;b.window.gameSession={saveLogin:result=>{saved=result;}};
  await loadPlayer(b);await flush();
  const click=(action,id)=>b.document.emit('click',{target:{closest:selector=>selector==='[data-action]'?{dataset:{action,id}}:null}});
  click('new-game',demo.id);await flush();
  assert.match(dialog.innerHTML,/Ваша комната/);
  assert.match(dialog.innerHTML,/История игр/);
  assert.match(dialog.innerHTML,/data-action="enter" data-id="existing-run"/);
  assert.equal(b.calls.filter(c=>c.url==='/api/player/games').length,0);
  click('enter',game.id);await flush();
  assert.equal(b.window.location.href,'/game');assert.equal(saved.room.id,42);
  const controls=b.calls.filter(c=>c.url.endsWith('/control'));
  assert.equal(controls.length,0);
  if(controls.length)assert.equal(JSON.parse(controls[0].options.body).action,'resume');
  assert.equal(b.calls.filter(c=>c.url==='/api/player/games').length,0);
 }
});

test('library next action prioritizes a running game over a lobby and does not start an unowned or exhausted case', async()=>{
 const {libraryFeature,library}=await import('../frontend/js/player/library.mjs');
 const pending={id:'lobby',state:'pending',product_id:demo.id,title:demo.title};
 const running={...pending,id:'running',state:'running',is_owner:true};
 assert.equal(libraryFeature({products:[demo],games:[pending,running]}).game.id,'running');
 assert.equal(libraryFeature({products:[{...demo,owned:false}],games:[]}).kind,'discover');
 assert.equal(libraryFeature({products:[{...demo,attempts_left:0}],games:[]}).kind,'discover');
 const empty=library({products:[],games:[]},false);
 assert.match(empty,/Первое дело ещё впереди/);assert.match(empty,/href="\/catalog"/);assert.doesNotMatch(empty,/data-action="new-game"/);
});

test('a completed unreviewed case prompts a private review; cancelled and reviewed runs do not prompt again', async()=>{
 const {libraryFeature}=await import('../frontend/js/player/library.mjs');
 const game={id:'finished',product_id:demo.id,title:demo.title,state:'finished',game_start_time:'2026-12-19T10:00:00Z'};
 assert.equal(libraryFeature({products:[demo],games:[game]}).kind,'review');
 assert.equal(libraryFeature({products:[demo],games:[{...game,game_start_time:null}]}).kind,'start');
 assert.equal(libraryFeature({products:[demo],games:[{...game,feedback:{rating:5}}]}).kind,'discover');
});

test('completed Witness always opens the dossier for another play and leaves results in history', async()=>{
 const {library,caseDetails}=await import('../frontend/js/player/library.mjs');
 const game={id:'played',product_id:demo.id,title:demo.title,state:'finished',game_start_time:'2026-12-19T10:00:00Z'};
 const paid={...demo,id:'silence',title:'Ставка на молчание',price:2000};
 for(const attempts_left of [0,2]){
  const product={...demo,attempts_left};const data={products:[product],games:[game]};
  const html=library(data,false);
  assert.match(html,/data-action="rate-case" data-id="played">Оценить дело<.*data-action="case" data-id="window-case">Сыграть ещё раз</);
  assert.doesNotMatch(html,/Посмотреть результат/);
  const reviewed=library({...data,games:[{...game,feedback:{rating:5}}]},false);
  assert.match(reviewed,/data-action="case" data-id="window-case">Сыграть ещё раз</);
  assert.doesNotMatch(reviewed,/Оценить дело/);
  const details=caseDetails(product,[],account);
  if(attempts_left===0){
   assert.match(details,/Попытки закончились/);assert.doesNotMatch(details,/data-action="new-game"/);
  }else assert.match(details,/data-action="new-game" data-id="window-case">Создать комнату</);
  for(const state of ['pending','running','paused']){
   const current={...game,id:'current',state};
   const active=library({...data,games:[current,game]},false);
   assert.match(active,/data-action="enter" data-id="current"/);
   assert.doesNotMatch(active,/Сыграть ещё раз/);
  }
 }
 const paidHtml=library({products:[paid],games:[{...game,title:paid.title,product_id:paid.id}]},false);
 assert.match(paidHtml,/Посмотреть результат/);assert.doesNotMatch(paidHtml,/Сыграть ещё раз/);
});

test('the current case appears once by default and remains reachable when filtering the library', async()=>{
 const {renderLibrary}=await import('../frontend/js/player/library.mjs');
 const b=browser();const game={id:'same-room',product_id:demo.id,title:demo.title,team_name:'Команда',state:'paused',is_owner:true};
 const data={products:[demo],games:[game]};
 renderLibrary(b.document,data,'all','');
 assert.equal(b.element('library-feature').hidden,false);assert.doesNotMatch(b.element('library-grid').innerHTML,/data-action="enter"/);
 renderLibrary(b.document,data,'active','');
 assert.equal(b.element('library-feature').hidden,true);assert.match(b.element('library-grid').innerHTML,/data-action="enter" data-id="same-room"/);assert.doesNotMatch(b.element('library-grid').innerHTML,/data-action="new-game"/);
});
test('catalog retains search and library tabs without the sort dropdown',async()=>{
 const {catalog}=await import('../frontend/js/player/library.mjs');
 const html=catalog();
 assert.match(html,/class="catalog-search-row"/);
 assert.match(html,/id="catalog-search"/);
 assert.match(html,/data-filter="owned"/);
 assert.doesNotMatch(html,/catalog-sort/);
});
test('published cabinet covers match the public landing card assets',()=>{
 const source=fs.readFileSync('backend/services/playerCabinet.js','utf8');
 const landing=fs.readFileSync('frontend/index.html','utf8');
 for(const id of ['window-case','borrowed-time','silence']){
  const path=source.match(new RegExp("\\['"+id+"', '([^']+)'\\]"))?.[1];
  assert.ok(path,id);
  assert.ok(landing.includes(path),path);
  assert.ok(fs.existsSync('frontend'+path.split('?')[0]),path);
 }
});
test('the first paint uses the new palette and hides the generic cabinet navigation',()=>{
 const html=fs.readFileSync('frontend/player.html','utf8');
 const css=fs.readFileSync('frontend/css/player-cabinet.css','utf8');
 assert.match(html,/<body class="player-workspace player-booting">/);
 assert.match(html,/class="loading" role="status"/);
 assert.match(css,/\.player-booting \.player-header \.header-inner > nav,[^}]+display: none;/);
});
test('neutral boot shell remains while profile loads and ends on success or error',async()=>{
 for(const success of [true,false]){
  let releaseProfile;
  const wait=new Promise(resolve=>{releaseProfile=resolve;});
  const b=browser(call=>{
   if(call.url.endsWith('/session'))return new Response(JSON.stringify({account}));
   if(call.url.endsWith('/profile'))return wait;
   throw Error('Unexpected request '+call.url);
  });
  Object.assign(b.window.location,{pathname:'/profile',search:'',hash:''});b.sandbox.location=b.window.location;
  const opening=loadPlayer(b);await flush();
  assert.ok(b.document.body.classList.contains('player-booting'));
  assert.match(b.element('content').innerHTML,/Открываем архив/);
  const payload=success?{account,products:[demo],bundles:[],games:[],orders:[],stats:{}}:{error:'Временно недоступно'};
  releaseProfile(new Response(JSON.stringify(payload),{status:success?200:503}));
  await opening;
  assert.ok(!b.document.body.classList.contains('player-booting'));
  assert.match(b.element('content').innerHTML,success?/Моя библиотека/:/Не удалось открыть кабинет/);
 }
});
test('each cabinet screen starts with one data request and keeps the login redirect',async()=>{
 const payload={account,products:[demo],bundles:[],games:[],orders:[],stats:{}};
 for(const [route,endpoint,view] of [
  ['/profile','/profile','overview'],['/history','/profile','overview'],
  ['/account','/profile',undefined],['/catalog','/catalog','catalog']
 ]){
  const b=browser(()=>new Response(JSON.stringify(payload)));
  Object.assign(b.window.location,{pathname:route,search:'',hash:''});b.sandbox.location=b.window.location;
  await loadPlayer(b);
  assert.deepEqual(b.calls.map(c=>c.url),['/api/player'+endpoint],route);
  assert.equal(b.calls[0].options.headers['X-Detectum-View'],view);
 }
 const b=browser(()=>new Response('{}',{status:401}));
 let redirected;
 Object.assign(b.window.location,{pathname:'/profile',search:'',hash:'',replace:url=>{redirected=url;}});
 await loadPlayer(b);
 assert.equal(redirected,'/account-login?next=%2Fprofile');
 assert.deepEqual(b.calls.map(c=>c.url),['/api/player/profile']);
});

function enableTabNavigation(b, path='/profile'){
 const changes=[];
 Object.assign(b.window.location,{pathname:path,search:'',hash:'',reload:()=>changes.push('reload')});
 b.window.history={pushState:(_s,_t,url)=>{changes.push(url);b.window.location.pathname=url;b.window.location.search='';}};
 const choose=(url, mods={})=>{
  let intercepted=false;
  b.document.emit('click',{button:0,...mods,target:{closest:selector=>selector==='a[data-cabinet-link]'?{getAttribute:()=>url}:null},preventDefault:()=>{intercepted=true;}});
  return intercepted;
 };
 return {choose,changes};
}
test('cabinet tabs render from memory immediately, ignore a late response and support Back',async()=>{
 const payload={account:{...account,email:'qa@example.test'},products:[demo],bundles:[],games:[],orders:[],stats:{}};
 let endCatalog;
 const slowCatalog=new Promise(resolve=>{endCatalog=resolve;});
 const b=browser(call=>call.url.endsWith('/catalog')?slowCatalog:new Response(JSON.stringify(payload)));
 const {choose,changes}=enableTabNavigation(b);
 await loadPlayer(b);
 assert.equal(choose('/catalog'),true);
 assert.match(b.element('content').innerHTML,/Каталог дел/);
 assert.doesNotMatch(b.element('content').innerHTML,/Открываем архив|Загружаем раздел/);
 assert.ok(!b.document.body.classList.contains('player-booting'));
 assert.equal(choose('/history'),true);
 assert.match(b.element('content').innerHTML,/История игр/);
 assert.equal(b.calls.filter(c=>c.url.endsWith('/profile')).length,1);
 endCatalog(new Response(JSON.stringify(payload)));
 await flush();
 assert.match(b.element('content').innerHTML,/История игр/);
 assert.equal(choose('/account'),true);
 assert.match(b.element('content').innerHTML,/Мой профиль/);
 await flush();
 assert.equal(choose('/profile',{ctrlKey:true}),false);
 b.window.location.pathname='/history';b.window.emit('popstate');
 assert.match(b.element('content').innerHTML,/История игр/);
 assert.deepEqual(changes,['/catalog','/history','/account']);
});
test('cold tab shows only an inline wait and keeps navigation usable; lost login clears the screen',async()=>{
 const payload={account:{...account,email:'qa@example.test'},products:[demo],bundles:[],games:[]};
 let endProfile;
 const pending=new Promise(resolve=>{endProfile=resolve;});
 const b=browser(call=>call.url.endsWith('/profile')?pending:new Response(JSON.stringify(payload)));
 const {choose,changes}=enableTabNavigation(b,'/catalog');
 await loadPlayer(b);
 assert.equal(choose('/history'),true);
 assert.match(b.element('content').innerHTML,/aria-label="Личный кабинет"/);
 assert.match(b.element('content').innerHTML,/Загружаем раздел/);
 assert.doesNotMatch(b.element('content').innerHTML,/Открываем архив/);
 endProfile(new Response('{}',{status:401}));await flush();
 assert.deepEqual(changes,['/history','reload']);
});
test('loading account summaries in the background does not replace the editable form',async()=>{
 const payload={account:{...account,email:'qa@example.test'},products:[demo],bundles:[],games:[]};
 let finishAccount;
 const delayed=new Promise(resolve=>{finishAccount=resolve;});
 const b=browser(call=>call.options.headers['X-Detectum-View']==='overview'
   ?new Response(JSON.stringify(payload)):delayed);
 const {choose}=enableTabNavigation(b);
 await loadPlayer(b);
 assert.equal(choose('/account'),true);
 const old=b.element('content').innerHTML;
 assert.match(old,/data-form="account"/);
 assert.match(old,/Загружаем результаты/);
 finishAccount(new Response(JSON.stringify({...payload,stats:{played:1,purchased:0,rating:0},orders:[]})));
 await flush();
 assert.equal(b.element('content').innerHTML,old);
 assert.match(b.element('account-orders').innerHTML,/Покупок пока нет/);
 assert.doesNotMatch(b.element('account-statistics').innerHTML,/Загружаем/);
});

test('profile editing and password changes use separate forms without duplicate password controls',async()=>{
 const {accountForm,accountPasswordForm}=await import('../frontend/js/player/auth.mjs');
 const owner={...account,email:'qa@example.test',city:'Казань',telegram:'@detective_team',vk:'https://vk.com/detective.test'};
 const details=accountForm(owner),security=accountPasswordForm(owner);
 assert.match(details,/data-form="account"/);assert.match(details,/data-email-confirmation hidden/);
 assert.match(details,/name="city"[^>]*value="Казань"/);
 assert.doesNotMatch(details,/name="new_password"|name="confirm_password"|id="auth-current_password"/);
 assert.match(security,/data-form="account-security"/);assert.match(security,/type="hidden" name="email" value="qa@example.test"/);
 assert.doesNotMatch(security,/name="phone"|name="city"|name="telegram"|name="vk"/);
});

test('email confirmation appears only while email changes; ordinary contacts remain editable without a password',async()=>{
 const owner={...account,email:'qa@example.test',phone:'+12025550101',city:'',telegram:'',vk:''};
 const payload={account:owner,products:[demo],bundles:[],games:[],orders:[],stats:{played:0,rating:0}};
 const b=browser(call=>new Response(JSON.stringify(call.url.endsWith('/session')?{account:owner}:payload)));
 b.window.location.pathname='/account';b.sandbox.location=b.window.location;
 await loadPlayer(b);await flush();
 const confirmation={hidden:true},status={textContent:''};
 const form={elements:Object.fromEntries(['username','city','email','phone','telegram','vk'].map(key=>[key,{value:owner[key]||''}])),querySelector:s=>s==='[data-email-confirmation]'?confirmation:status};
 form.elements.current_password={required:false};
 const change=(name,value)=>{form.elements[name].value=value;b.document.emit('input',{target:{name,value,closest:()=>form}});};
 change('email','new@example.test');assert.equal(confirmation.hidden,false);assert.equal(form.elements.current_password.required,true);assert.match(status.textContent,/несохранённые/);
 change('email',owner.email);assert.equal(confirmation.hidden,true);assert.equal(form.elements.current_password.required,false);assert.equal(status.textContent,'');
 change('city','Казань');assert.equal(form.elements.current_password.required,false);assert.match(status.textContent,/несохранённые/);
});
