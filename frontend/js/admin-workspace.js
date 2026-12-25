/* Navigation and presentation only: existing forms, identities and API handlers stay in place. */
(() => {
 'use strict';
 const byId=id=>document.getElementById(id);
 const sections={
  overview:['overview','Обзор','Текущие игры и задачи организатора.'],
  rooms:['games','Комнаты','Приглашения, состояние игр и управление временем.'],
  houses:['games','Дома агентств','Мероприятия с общим таймером и таблицей команд.'],
  playerManagement:['players','Игроки','Аккаунты, доступы к делам и история прохождений.'],
  analytics:['analytics','Статистика','От лендинга до старта демо. Воронка, конверсия и источники переходов.'],
  journal:['players','Журнал действий','Изменения доступов, управление комнатами и публикация результатов.'],
  reviews:['results','Проверка и гонорары','Проверка завершённых общих комнат и команд из домов.'],
  caseFeedback:['results','Отзывы об играх','Оценки, комментарии и ответы о том, как игроки узнали о Детектуме.'],
  answers:['results','Ответы и поездки','Ответы отдельных команд и тестовых комнат.'],
  scenarios:['cases','Список дел','Редактирование сценариев и игровых материалов.'],
  statistics:['cases','Поездки','Удачные и неудачные поездки по районам дела.'],
  scoring:['cases','Формула и критерии','Правила оценки ответов и расчёта гонорара.'],
  addressBook:['cases','Справочник города','Имена, организации и адреса в общей адресной книге.'],
  backup:['cases','Импорт дела','Восстановление дела из ZIP, папки или таблицы Excel.'],
  enquiries:['enquiries','Заявки','Корпоративные обращения, контакты и договорённости.'],
  users:['access','Доступы','Служебные учётные записи и доступ организаторов к делам.'],
  permissions:['access','Доступ к делам','Выдача и отзыв доступа организатора к сценариям.']
 };
 const groupTitles={overview:'Обзор',games:'Игры',players:'Игроки',analytics:'Статистика',results:'Результаты',cases:'Дела',enquiries:'Заявки',access:'Доступы'};
 const groupTabs={games:['rooms','houses'],results:['reviews','answers','caseFeedback'],players:['playerManagement','journal'],cases:['scenarios','statistics','scoring','addressBook']};
 const paths={overview:'overview',analytics:'analytics',rooms:'games',houses:'games/houses',reviews:'results',answers:'results/answers',caseFeedback:'results/feedback',playerManagement:'players',journal:'players/journal',scenarios:'cases',statistics:'cases/trips',scoring:'cases/criteria',addressBook:'cases/address-book',backup:'cases/import',enquiries:'enquiries',users:'access',permissions:'access/organizers'};
 const legacyPaths={rooms:'rooms',houses:'houses',reviews:'reviews',answers:'answers','player-management':'playerManagement',scenarios:'scenarios',statistics:'statistics',addressBook:'addressBook',backup:'backup',users:'users',permissions:'permissions'};
 const routeEntries=Object.entries(paths).sort((a,b)=>b[1].length-a[1].length);
 const casePanes=['case','scenes','internet'];
 const roomStates={running:'Идёт игра',pending:'Ожидает старта',paused:'На паузе',finished:'Завершена'};
 let active={tab:'overview',id:null,pane:'library'};
 let rooms=[],cases=[],houses=[],roomsLoaded=false,housesLoaded=false;
 let showTab,reviewScript=null,overviewRequest=null,roomCardKey=null,scenesCase=null,internetCase=null,statsCase=null;
 const paneGroups=new Map();
 function allowed(tab){return Object.prototype.hasOwnProperty.call(sections,tab)&&canOpenAdminTab(tab);}
 function routeValue(tab,id=null,pane='library'){
  const suffix=id?'/'+encodeURIComponent(id):'';
  return '#'+paths[tab]+suffix+(tab==='scenarios'&&!['library','case'].includes(pane)?'/'+pane:'');
 }
 function defaultTab(group){return groupTabs[group]?.find(allowed)||(group==='access'?'users':group);}
 function parseRoute(){
  const raw=location.hash.slice(1);
  const [first,second]=raw.split('/');
  if(Object.prototype.hasOwnProperty.call(legacyPaths,first)){
   const tab=legacyPaths[first];
   return {tab,id:null,pane:tab==='scenarios'&&casePanes.includes(second)?second:'library'};
  }
  const match=routeEntries.find(([,path])=>raw===path||raw.startsWith(path+'/'));
  if(!match)return {tab:'overview',id:null,pane:'library'};
  const [tab,path]=match;
  const [record,sub]=raw.slice(path.length+1).split('/');
  if(tab==='scenarios'){
   if(casePanes.includes(record))return {tab,id:null,pane:record};
   return {tab,id:/^\d+$/.test(record)?record:null,pane:casePanes.includes(sub)?sub:record?'case':'library'};
  }
  const id=tab==='playerManagement'||tab==='houses'
   ? (/^[\w-]{1,80}$/.test(record)?record:null)
   : (/^\d+$/.test(record)?record:null);
  return {tab,id,pane:'library'};
 }
 function selectPane(group,id){
  const item=paneGroups.get(group);if(!item||!item.panels.has(id))return;
  for(const [key,panel]of item.panels)panel.hidden=key!==id;
  item.nav.querySelectorAll('button').forEach(button=>{button.setAttribute('aria-selected',String(button.dataset.wsPane===id));button.tabIndex=button.dataset.wsPane===id?0:-1;});
 }
 function makePanes(host,group,items){
  const nav=document.createElement('div');nav.className='ws-editor-tabs';nav.setAttribute('role','tablist');nav.setAttribute('aria-label',group==='scenario'?'Редактор сценариев':'Разделы настройки дела');
  const panels=new Map();
  items.forEach(([id,label,nodes])=>{
   const panel=document.createElement('div');panel.className='ws-subpanel';panel.id='ws-'+group+'-'+id;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby','ws-tab-'+group+'-'+id);
   nodes.forEach(node=>panel.append(node));panels.set(id,panel);
   const button=document.createElement('button');button.type='button';button.id='ws-tab-'+group+'-'+id;button.dataset.wsPane=id;button.textContent=label;button.setAttribute('role','tab');button.setAttribute('aria-controls',panel.id);button.addEventListener('click',()=>selectPane(group,id));
   nav.append(button);
  });
  host.append(nav,...panels.values());paneGroups.set(group,{nav,panels});
  nav.addEventListener('keydown',event=>{const buttons=[...nav.querySelectorAll('button')],index=buttons.indexOf(document.activeElement);if(index<0||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;buttons[next].click();buttons[next].focus();});
  selectPane(group,items[0][0]);return panels;
 }
 function disclosure(formId,title,description){
  const form=byId(formId);if(!form)return null;
  const container=form.closest('.form-section')||form.closest('.card');if(!container)return null;
  const details=document.createElement('details');details.className='ws-disclosure';details.id='ws-form-'+formId;
  const summary=document.createElement('summary');summary.append(document.createTextNode(title));if(description){const small=document.createElement('small');small.textContent=description;summary.append(small);}
  container.before(details);details.append(summary,container);
  return details;
 }
 function reveal(id){
  const node=typeof id==='string'?byId(id):id;if(!node)return;
  for(const [group,item]of paneGroups)for(const [key,panel]of item.panels)if(panel.contains(node))selectPane(group,key);
  let parent=node.parentElement;while(parent){if(parent.tagName==='DETAILS')parent.open=true;parent=parent.parentElement;}
  node.scrollIntoView({block:'center',behavior:'smooth'});
 }
 function buildScenarioEditor(){
  const host=byId('scenarios-tab'),children=[...host.children];
  const addresses=children.findIndex(n=>n.tagName==='H4'&&n.textContent.includes('Адреса'));
  const internet=children.findIndex(n=>n.tagName==='H4'&&n.textContent.includes('Интернет'));
  if(addresses<0||internet<0)throw Error('Scenario editor sections not found');
  children.filter(n=>n.tagName==='HR').forEach(n=>n.remove());
  const panels=makePanes(host,'scenario',[
   ['library','Список дел',children.slice(0,addresses).filter(n=>n.tagName!=='HR')],
   ['case','Карточка дела',[]],
   ['scenes','Сцены и приложения',children.slice(addresses,internet).filter(n=>n.tagName!=='HR')],
   ['internet','Интернет-страницы',children.slice(internet).filter(n=>n.tagName!=='HR')]
  ]);
  paneGroups.get('scenario').nav.hidden=true;
  const library=panels.get('library'),table=byId('scenariosTable').closest('.card');library.prepend(table);
  const search=document.createElement('input');search.type='search';search.id='wsScenarioSearch';search.className='form-control';search.placeholder='Найти дело по названию';search.setAttribute('aria-label','Поиск сценария');table.before(search);
  const tools=document.createElement('div');tools.className='ws-list-tools';
  tools.innerHTML='<a href="#cases/import" class="btn btn-outline-primary" data-ws-link>Импортировать дело</a>';
  search.before(tools);tools.prepend(search);
  search.addEventListener('input',()=>filterTable('scenariosTable',search.value));
  panels.get('case').innerHTML='<div class="ws-record"><p id="wsCaseDescription"></p><div class="ws-actions"><button type="button" class="btn btn-primary" id="wsEditCase">Настройки, вопросы и брифинг</button><button type="button" class="btn btn-outline-primary" id="wsExportCase">Скачать ZIP-пакет</button></div></div>';
  byId('wsEditCase').onclick=()=>editScenario(Number(active.id));
  byId('wsExportCase').onclick=()=>exportScenarios(active.id);
  disclosure('addScenarioForm','Создать сценарий','Новое дело с отдельными сценами и вопросами.');
  disclosure('copyScenarioForm','Сделать копию сценария','Исходное дело сохранится; копия будет самостоятельным сценарием.');
  const addressForm=disclosure('addAddressForm','Добавить игровую сцену','Район, адрес, текст посещения и приложения.');
  const addressTable=byId('addressesTable').closest('.card');if(addressForm)panels.get('scenes').append(addressForm);
  const sceneSearch=document.createElement('input');sceneSearch.type='search';sceneSearch.id='wsSceneSearch';sceneSearch.className='form-control mb-3';sceneSearch.placeholder='Поиск по адресу или тексту сцены';sceneSearch.setAttribute('aria-label','Поиск сцен');addressTable.before(sceneSearch);
  const directory=document.createElement('a');directory.href='#cases/address-book';directory.dataset.wsLink='';directory.className='btn btn-outline-secondary mb-3';directory.textContent='Открыть справочник города';
  sceneSearch.before(directory);
  sceneSearch.addEventListener('input',()=>filterTable('addressesTable',sceneSearch.value));
  new MutationObserver(()=>filterTable('addressesTable',sceneSearch.value)).observe(byId('addressesTable'),{childList:true});
  const internetRow=byId('internetPageScenario').closest('.row');if(internetRow)panels.get('internet').prepend(internetRow);
  const internetForm=disclosure('internetPageForm','Создать или изменить интернет-страницу','Блочный редактор и HTML. Существующие страницы находятся в списке выше.');
  if(internetForm)panels.get('internet').append(internetForm);
  const form=byId('editScenarioForm'),fields=[...form.children];
  const briefing=fields.find(n=>n.contains(byId('scenarioBriefingFiles'))),questions=fields.find(n=>n.contains(byId('editScenarioQuestions')));
  if(briefing&&questions)makePanes(form,'settings',[
   ['general','Название и обложка',fields.filter(n=>n!==briefing&&n!==questions)],['briefing','Брифинг и документы',[briefing]],['questions','Вопросы',[questions]]
  ]);
  if(questions){const hint=document.createElement('p');hint.className='form-text';hint.textContent='Изменение текста сохраняется при выходе из поля. Добавление и удаление вопросов применяются сразу.';questions.prepend(hint);}
  byId('editScenarioModal').addEventListener('show.bs.modal',()=>selectPane('settings','general'));
  const addressEditor=byId('editAddressForm'),addressFields=[...addressEditor.children];
  const applicationStart=addressFields.findIndex(n=>/^H[1-6]$/.test(n.tagName)&&n.textContent.includes('Приложения'));
  if(applicationStart>=0){makePanes(addressEditor,'address',[
   ['scene','Адрес и текст сцены',addressFields.slice(0,applicationStart)],['files','Приложения',addressFields.slice(applicationStart)]
  ]);byId('editAddressModal').addEventListener('show.bs.modal',()=>selectPane('address','scene'));}
  const editPage=window.editInternetPage;if(editPage)window.editInternetPage=function(...args){const result=editPage(...args);reveal('internetPageForm');return result;};
 }
 function filterTable(id,value){const query=value.trim().toLocaleLowerCase('ru');byId(id)?.querySelectorAll('tr').forEach(row=>{row.hidden=!!query&&!row.textContent.toLocaleLowerCase('ru').includes(query);});}
 function refreshOverview(){
  const host=byId('wsCurrentRooms');host.replaceChildren();
  const currentRooms=rooms.filter(r=>!r.archived_at&&!r.is_test&&r.state!=='finished');
  const currentHouses=houses.filter(h=>h.state!=='finished');
  byId('wsRunning').textContent=roomsLoaded?String(currentRooms.length):'—';
  byId('wsHouses').textContent=housesLoaded?String(currentHouses.length):'—';
  const badge=byId('enquiriesBadge');
  byId('wsEnquiryCount').textContent=badge.hasAttribute('aria-label')?badge.textContent:'—';
  const current=[...currentHouses.map(h=>({record:h,tab:'houses'})),...currentRooms.map(r=>({record:r,tab:'rooms'}))];
  if(!current.length){
   const empty=document.createElement('p');empty.className='ws-empty';
   empty.textContent=roomsLoaded&&housesLoaded?'Текущих комнат и домов нет.':'Комнаты и дома загружаются. При сбое откройте раздел «Игры».';
   host.append(empty);return;
  }
  const priority={running:0,paused:1,pending:2};
  current.sort((a,b)=>(priority[a.record.state]??3)-(priority[b.record.state]??3));
  for(const {record,tab} of current.slice(0,8)){
   const row=document.createElement('a');row.className='ws-room-row';row.href=routeValue(tab,record.id);row.dataset.wsLink='';
   row.innerHTML='<i aria-hidden="true" class="fas '+(tab==='houses'?'fa-building':'fa-door-open')+'"></i><div><strong></strong><small></small></div><span class="ws-status"></span>';
   row.querySelector('strong').textContent=record.name;
   row.querySelector('small').textContent=(tab==='houses'?'Дом агентств':'Комната')+' · '+(record.scenario_name||'Дело №'+record.scenario_id);
   const status=row.querySelector('.ws-status');status.classList.add(record.state);status.textContent=roomStates[record.state]||'—';
   host.append(row);
  }
 }
 function loadOverview(){
  if(overviewRequest)return;
  const get=async path=>{const response=await authFetch(path);if(!response.ok)throw Error();return response.json();};
  overviewRequest=Promise.allSettled([
   get('/api/houses').then(data=>{houses=data.items;housesLoaded=true;refreshOverview();}),
   get('/api/player/admin/manage/scoring/reviews?summary=1').then(data=>{byId('wsReviewCount').textContent=String(data.pending);})
  ]).finally(()=>{overviewRequest=null;});
 }
 function filterRooms(){
  const search=byId('wsRoomSearch').value.trim().toLocaleLowerCase('ru');
  const state=byId('wsRoomState').value,type=byId('wsRoomType').value;
  const records=new Map(rooms.map(room=>[Number(room.id),room]));
  let visible=0;
  for(const row of byId('roomsTable').rows){
   const room=records.get(Number(row.firstElementChild?.textContent));
   if(!room)continue;
   const matchesState=state==='archived'?Boolean(room.archived_at):!room.archived_at&&(!state||room.state===state);
   const matchesType=type==='any'||(type==='test'?room.is_test:!room.is_test&&(type==='live'||(type==='shared'?room.is_shared:!room.is_shared)));
   row.hidden=!matchesState||!matchesType||!row.textContent.toLocaleLowerCase('ru').includes(search);
   if(!row.hidden)visible++;
  }
  byId('wsRoomEmpty').hidden=!roomsLoaded||!rooms.length||Boolean(visible);
 }
 function buildRoomWorkspace(){
  const panel=byId('rooms-tab'),table=byId('roomsTable').closest('.card');panel.prepend(table);
  const create=disclosure('createRoomForm','Создать комнату','Команда войдёт по ссылке. Таймер запускается отдельно, когда все готовы.');
  const teams=disclosure('addRoomUserForm','Команды с отдельным входом','Для комнат со входом по названию команды и паролю. Для общей комнаты достаточно ссылки.');
  if(create)panel.insertBefore(create,table);
  const filters=document.createElement('div');
  filters.className='ws-review-filters';
  filters.innerHTML='<label>Поиск комнаты<input id="wsRoomSearch" class="form-control" type="search" placeholder="Название, дело или номер"></label><label>Статус<select id="wsRoomState" class="form-select"><option value="">Все вне архива</option><option value="running">Идут сейчас</option><option value="pending">Ожидают старта</option><option value="paused">На паузе</option><option value="finished">Завершены</option><option value="archived">Архив</option></select></label><label>Тип<select id="wsRoomType" class="form-select"><option value="live">Игровые</option><option value="shared">Общие</option><option value="separate">С отдельным входом</option><option value="test">Тестовые</option><option value="any">Все типы</option></select></label>';
  table.before(filters);
  table.insertAdjacentHTML('beforeend','<p id="wsRoomEmpty" class="ws-empty" hidden>По этим фильтрам комнат нет.</p>');
  const list=document.createElement('div');list.id='wsRoomList';
  list.append(...panel.children);
  const card=document.createElement('div');card.id='wsRoomDetail';card.hidden=true;
  card.innerHTML='<div class="ws-record" id="wsRoomSummary"></div><div id="wsSharedRoom" class="player-admin"></div>';
  card.append(teams);
  panel.append(list,card);
  byId('wsRoomSearch').addEventListener('input',filterRooms);
  byId('wsRoomState').addEventListener('change',filterRooms);
  byId('wsRoomType').addEventListener('change',filterRooms);
  const view=window.viewRoomUsers;if(view)window.viewRoomUsers=function(...args){reveal('addRoomUserForm');return view(...args);};
 }
 function renderRoomCard(){
  const id=active.tab==='rooms'?active.id:null;
  byId('wsRoomList').hidden=Boolean(id);
  byId('wsRoomDetail').hidden=!id;
  if(!id){roomCardKey=null;return;}
  const room=rooms.find(item=>String(item.id)===id);
  const key=JSON.stringify([id,room?.state,room?.archived_at,room?.scenario_id,room?.name,roomsLoaded]);
  if(roomCardKey===key)return;
  const sameRoom=roomCardKey!==null&&byId('wsRoomSummary').dataset.room===id;
  roomCardKey=key;
  const summary=byId('wsRoomSummary'),shared=byId('wsSharedRoom'),teams=byId('ws-form-addRoomUserForm');
  summary.dataset.room=id;
  summary.replaceChildren();
  const back=document.createElement('a');back.href='#games';back.dataset.wsLink='';back.className='ws-back';back.textContent='← Все комнаты';summary.append(back);
  shared.hidden=!room?.is_shared;
  teams.hidden=!room||room.is_shared||room.is_test;
  if(!room){summary.append(document.createTextNode(roomsLoaded?'Комната не найдена или недоступна.':'Загружаем комнату…'));return;}
  const heading=document.createElement('h2');heading.textContent=room.name;
  const meta=document.createElement('p');meta.textContent=['Комната №'+id,room.scenario_name,room.is_test?'Тестовая':room.is_shared?'Общая':roomStates[room.state],room.archived_at?'В архиве':null].filter(Boolean).join(' · ');
  const actions=document.createElement('div');actions.className='ws-actions';
  const controls=byId('roomsTable').querySelector('[data-ws-room="'+id+'"]')?.closest('tr')?.querySelector('.room-actions-controls');
  if(controls)actions.append(controls.cloneNode(true));
  if(!room.is_shared){
   const answers=document.createElement('a');answers.href=routeValue('answers',id);answers.dataset.wsLink='';
   answers.className='btn btn-sm btn-outline-primary';answers.textContent='Ответы и поездки';actions.append(answers);
  }
  summary.append(heading,meta,actions);
  if(!sameRoom)teams.open=false;
  if(room.is_shared)window.adminPlayers.mount(shared,'rooms',id);
  if(!teams.hidden&&!sameRoom){
   const select=byId('roomSelectForUsers');select.value=id;
   if(teams.open)loadRoomUsers(id);
  }
 }
 function loadReviews(id){
  if(!reviewScript){
   const script=document.createElement('script');
   script.src='/js/player-reviews.js?v=workspace2';
   reviewScript=new Promise((resolve,reject)=>{
    script.onload=resolve;script.onerror=reject;document.body.append(script);
   }).catch(()=>{
    script.remove();reviewScript=null;
    byId('review-error').textContent='Не удалось загрузить проверку. Откройте раздел повторно.';
    byId('review-error').hidden=false;
   });
  }
  reviewScript.then(()=>{
   if(active.tab!=='reviews'||active.id!==id)return;
   window.adminReviews?.clear();
   if(id)window.adminReviews?.open(Number(id));
   window.adminReviews?.loadList();
  });
 }
 function commandSearch(){
  const trigger=document.createElement('button');trigger.type='button';trigger.className='ws-command-trigger';trigger.setAttribute('aria-label','Найти раздел');trigger.innerHTML='<i class="fas fa-search" aria-hidden="true"></i><span>Найти раздел</span><kbd>Ctrl K</kbd>';
  const dialog=document.createElement('dialog');dialog.className='ws-command-dialog';dialog.setAttribute('aria-labelledby','wsCommandTitle');
  dialog.innerHTML='<div class="ws-command-heading"><h2 id="wsCommandTitle">Куда перейти?</h2><button type="button" class="btn btn-outline-secondary btn-sm" aria-label="Закрыть поиск">×</button></div><label class="visually-hidden" for="wsCommandInput">Поиск раздела</label><input type="search" id="wsCommandInput" class="form-control" placeholder="Например: брифинг, таймер, игрок…" autocomplete="off"><div class="ws-command-results"></div>';
  document.body.append(dialog);document.querySelector('.navbar-brand').after(trigger);
  const input=dialog.querySelector('input'),results=dialog.querySelector('.ws-command-results');
  const aliases={rooms:'таймер время пригласить создать комнату пауза',scenarios:'брифинг документы вопросы сцены приложения копия обложка',playerManagement:'доступ аккаунт попытки игроки журнал',reviews:'оценки баллы результат гонорар ответы',backup:'xlsx excel zip загрузить скачать пакет',addressBook:'справочник имена организации адреса',users:'администратор учётные записи'};
  function render(){results.replaceChildren();const query=input.value.trim().toLocaleLowerCase('ru');const found=Object.entries(sections).filter(([id,[group,title,description]])=>allowed(id)&&(!query||[groupTitles[group],title,description,aliases[id]].join(' ').toLocaleLowerCase('ru').includes(query)));if(!found.length){const empty=document.createElement('p');empty.className='ws-empty';empty.textContent='Такой раздел не найден.';results.append(empty);}for(const [id,[group,title]]of found){const button=document.createElement('button');button.type='button';const name=document.createElement('strong'),meta=document.createElement('small');name.textContent=title;meta.textContent=groupTitles[group];button.append(name,meta);button.addEventListener('click',()=>{dialog.close();switchTab(id);byId('adminWorkspaceHeader').focus({preventScroll:false});});results.append(button);}}
  function open(){input.value='';render();dialog.showModal();input.focus();}
  trigger.addEventListener('click',open);input.addEventListener('input',render);dialog.querySelector('button').addEventListener('click',()=>dialog.close());
  document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();if(!dialog.open)open();}});
 }
 function addLink(nav,title,href,selected){
  const link=document.createElement('a');link.textContent=title;link.href=href;link.dataset.wsLink='';
  if(selected)link.setAttribute('aria-current','page');
  nav.append(link);
 }
 function renderNavigation(){
  const {tab,id,pane}=active,[group,title,description]=sections[tab],caseEntry=cases.find(item=>String(item.id)===id);
  const isCase=group==='cases'&&Boolean(id);
  byId('wsPageTitle').textContent=isCase&&caseEntry?caseEntry.name:groupTitles[group];
  byId('wsPageDescription').textContent=description;
  document.querySelectorAll('[data-ws-nav]').forEach(link=>{
   const selected=link.dataset.wsNav===group;link.classList.toggle('active',selected);
   if(selected)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
  });
  const nav=byId('wsSubnav');nav.replaceChildren();
  if(isCase){
   addLink(nav,'← Все дела',routeValue(defaultTab('cases')),false);
   if(allowed('scenarios')){
    addLink(nav,'Карточка',routeValue('scenarios',id),tab==='scenarios'&&pane==='case');
    addLink(nav,'Сцены и приложения',routeValue('scenarios',id,'scenes'),tab==='scenarios'&&pane==='scenes');
    addLink(nav,'Интернет-страницы',routeValue('scenarios',id,'internet'),tab==='scenarios'&&pane==='internet');
   }
   addLink(nav,'Поездки',routeValue('statistics',id),tab==='statistics');
   addLink(nav,'Гонорар и критерии',routeValue('scoring',id),tab==='scoring');
  }else if(tab==='permissions'){
   addLink(nav,'← Учётные записи',routeValue('users'),false);
  }else{
   const tabs=groupTabs[group]?.filter(allowed)||[];
   tabs.forEach(item=>addLink(nav,sections[item][1],routeValue(item),item===tab));
  }
  nav.hidden=!nav.childElementCount;
 }
 function selectCaseValue(select,id){
  if(![...select.options].some(option=>option.value===id))return false;
  select.value=id;return true;
 }
 function renderCase(){
  const {tab,id,pane}=active;
  if(tab==='statistics'){
   const select=byId('statsScenarioSelect');
   if(id&&selectCaseValue(select,id)&&statsCase!==id){statsCase=id;loadStatistics();}
   return;
  }
  if(tab!=='scenarios')return;
  selectPane('scenario',pane);
  const entry=cases.find(item=>String(item.id)===id);
  if(pane==='case'){
   byId('wsCaseDescription').textContent=entry?.description||(!entry?'Дело отсутствует или ещё загружается.':'');
   byId('wsCaseDescription').hidden=Boolean(entry&&!entry.description);
   byId('wsEditCase').disabled=!entry;byId('wsExportCase').disabled=!entry;
  }
  if(!id)return;
  if(pane==='scenes'&&scenesCase!==id&&selectCaseValue(byId('viewAddressScenario'),id)){
   scenesCase=id;
   const formHasDraft=['addressHouseNumber','addressApartment','addressDescription'].some(name=>byId(name)?.value);
   if(!formHasDraft)selectCaseValue(byId('addressScenario'),id);
   loadAddressesForScenario();
  }
  if(pane==='internet'&&internetCase!==id&&selectCaseValue(byId('internetPageScenario'),id)){
   internetCase=id;
   byId('internetPageScenario').dispatchEvent(new Event('change',{bubbles:true}));
  }
 }
 function navigate(tab,id=null,pane='library',replace=false){
  if(!allowed(tab)){
   const group=sections[tab]?.[0];
   tab=group==='cases'?defaultTab('cases'):'overview';id=null;pane='library';
  }
  id=id?String(id):null;
  if(tab==='scenarios'&&id&&pane==='library')pane='case';
  const next=routeValue(tab,id,pane);
  if(location.hash!==next)history[replace?'replaceState':'pushState']({},'',next);
  const previous=active;
  if(previous.tab===tab&&previous.id===id&&previous.pane===pane&&byId(tab+'-tab').style.display==='block')return;
  active={tab,id,pane};
  if(previous.tab==='answers')teamAnswersLoad++;
  if(previous.tab!==tab||previous.id!==id)window.adminPlayers.detach();
  if(previous.tab==='reviews'&&tab!=='reviews')window.adminReviews?.clear();
  if(tab!=='rooms'||previous.id!==id)roomCardKey=null;
  if(previous.tab!==tab||byId(tab+'-tab').style.display!=='block')showTab(tab);
  renderNavigation();
  renderRoomCard();
  renderCase();
  if(tab==='overview'){refreshOverview();loadOverview();}
  if(tab==='houses')window.adminHouses?.load(id);
  if(tab==='analytics')window.adminDemoFunnel.load();
  if(tab==='playerManagement'||tab==='journal'||tab==='scoring'){
   const type=tab==='playerManagement'?'players':tab==='scoring'?'settings':'journal';
   window.adminPlayers.mount(byId(tab+'-tab'),type,id);
  }
  if(tab==='reviews')loadReviews(id);
  if(tab==='caseFeedback')window.adminCaseFeedback?.load();
  if(tab==='answers'){
   byId('answersContent').style.display='none';
   if(id){
    byId('answersRoomSelect').value=id;
    loadRoomAnswers(id);
   }
  }
  if(innerWidth<992)window.closeSidebar?.();
 }
 function openRoute(){
  const {tab,id,pane}=parseRoute();
  const oldReview=tab==='reviews'&&!id?new URLSearchParams(location.search).get('room'):null;
  if(oldReview&&/^\d+$/.test(oldReview)){
   const url=new URL(location.href);url.searchParams.delete('room');history.replaceState({},'',url);
   navigate(tab,oldReview,pane,true);return;
  }
  navigate(tab,id,pane,true);
 }
 function init(){
  if(!currentUser?.is_admin)return;
  byId('wsLocalBadge').hidden=!['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  buildScenarioEditor();buildRoomWorkspace();disclosure('addUserForm','Добавить учётную запись');
  byId('users-tab').prepend(byId('usersTable').closest('.card'));
  byId('exportScenarioSelect').closest('.card').hidden=true;
  byId('statsScenarioSelect').addEventListener('change',event=>{
   if(active.id)navigate('statistics',event.target.value);
   else loadStatistics();
  });
  byId('viewAddressScenario').addEventListener('change',event=>{scenesCase=event.target.value;});
  byId('internetPageScenario').addEventListener('change',event=>{internetCase=event.target.value;});
  byId('permissions-tab').insertAdjacentHTML('afterbegin','<div class="ws-record"><h2 id="wsAccountTitle">Доступ к делам</h2></div>');
  showTab=window.switchTab;
  window.switchTab=tab=>navigate(tab);
  const renderRooms=window.displayRooms;
  window.displayRooms=items=>{
   rooms=items;roomsLoaded=Array.isArray(roomsCache);
   renderRooms(items);filterRooms();renderRoomCard();refreshOverview();
  };
  const renderScenarios=window.displayScenarios;
  window.displayScenarios=items=>{
   cases=items;renderScenarios(items);populateScenarioDropdowns();
   filterTable('scenariosTable',byId('wsScenarioSearch').value);
   if(sections[active.tab][0]==='cases')renderNavigation();
   renderCase();
  };
  document.addEventListener('click',event=>{
   const go=event.target.closest('[data-ws-go]');if(go){navigate(go.dataset.wsGo);return;}
   const room=event.target.closest('[data-ws-room]');if(room){navigate('rooms',room.dataset.wsRoom);return;}
   const entry=event.target.closest('[data-ws-case]');if(entry){navigate('scenarios',entry.dataset.wsCase);return;}
   const account=event.target.closest('[data-ws-account]');if(account){navigate('permissions',account.dataset.wsAccount);return;}
   if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return;
   const group=event.target.closest('[data-ws-nav]');
   if(group){event.preventDefault();navigate(defaultTab(group.dataset.wsNav));return;}
   const review=event.target.closest('a[href^="/player-reviews.html"]');
   if(review){event.preventDefault();navigate('reviews',new URL(review.href).searchParams.get('room'));return;}
   const link=event.target.closest('[data-ws-link]');
   if(link&&link.hash===location.hash)event.preventDefault();
  });
  document.addEventListener('invalid',event=>reveal(event.target),true);
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&byId('sidebar').classList.contains('show'))window.closeSidebar?.();});
  const newEnquiries=byId('enquiriesBadge');
  new MutationObserver(refreshOverview).observe(newEnquiries,{childList:true,attributes:true,attributeFilter:['aria-label']});
  window.addEventListener('hashchange',openRoute);
  commandSearch();
  openRoute();
  document.documentElement?.classList.remove('app-first-paint');
 }
 window.adminWorkspace={
  reveal,
  openScenes(id){navigate('scenarios',id,'scenes');},
  openHouse(id){navigate('houses',id);},
  openReview(id){navigate('reviews',id);},
  openPlayerPanel(type,id){navigate(type==='rooms'?'rooms':type==='settings'?'scoring':'playerManagement',id);},
  closePlayerPanel(type){navigate(type==='rooms'?'rooms':type==='settings'?'scoring':'playerManagement');},
  selectedAccount(){return active.tab==='permissions'?active.id:null;},
  selectedAnswersRoom(){return active.tab==='answers'?active.id:null;}
 };
 document.addEventListener('DOMContentLoaded',init);
})();
