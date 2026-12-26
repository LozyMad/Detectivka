'use strict';
(() => {
  const byId=id=>document.getElementById(id);
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const status={pending:'Ожидает старта',running:'Идёт игра',paused:'На паузе',finished:'Завершена'};
  const actions={archive_guest_runs:'Гостевые участия архивированы',restore_guest_runs:'Гостевые участия восстановлены',grant_access:'Выдан доступ',add_attempts:'Добавлены попытки',start:'Игра запущена',pause:'Таймер приостановлен',resume:'Игра продолжена',add_time:'Добавлено время',finish:'Комната завершена',scoring_settings:'Обновлены условия дела',review_draft:'Сохранён черновик проверки',review_publish:'Опубликован гонорар'};
  const date=value=>value?new Date(value).toLocaleString('ru-RU'):'—';
  function registrationSource(a,detail=false){
    if(!Object.prototype.hasOwnProperty.call(a,'registration_source'))return '';
    if(a.registration_source_unavailable)return 'Источник: статистика недоступна';
    const r=a.registration_source;
    if(!r)return 'Источник регистрации: нет сохранённой метки';
    const values=[r.utm_source,r.utm_medium,r.utm_campaign,r.utm_content,r.utm_term];
    const engine=r.utm_medium==='organic'&&['google','yandex'].includes(r.utm_source)&&!values.slice(2).some(Boolean)
      ? ({google:'Google',yandex:'Яндекс'})[r.utm_source] : '';
    const source=engine?engine+' · органический поиск':values.some(Boolean)?values.map(v=>v||'—').join(' / '):'не отмечен';
    const prefix=r.auth_kind==='register'?'Источник регистрации':'Источник визита при входе (не регистрации)';
    const device={mobile:'телефон',tablet:'планшет',desktop:'компьютер'}[r.device];
    return prefix+': '+source+(detail?' · первый визит '+date(r.visited_at)+(device?' · '+device:''):'');
  }
  const clock=seconds=>seconds==null?'Не запущен':`${Math.floor(Math.max(0,seconds)/3600)}:${String(Math.floor(Math.max(0,seconds)%3600/60)).padStart(2,'0')}:${String(Math.max(0,seconds)%60).padStart(2,'0')}`;
  const badge=r=>`<span class="pa-badge ${escape(r.state)}">${escape(status[r.state]||r.state)}</span>`;
  let initialized=false,view='players',page=1,pages=1,selected=null,listSequence=0,detailSequence=0,searchTimer;
  let routeId=null,contextVersion=0;
  const pending=new Map();
  async function request(path,options={}){
    const response=await window.gameNetwork.fetch('/api/player/admin/manage'+path,{...options,headers:{'Authorization':'Bearer '+localStorage.getItem('token'),...(options.body?{'Content-Type':'application/json'}:{}),...options.headers}});
    const data=await response.json();
    if(!response.ok){if(response.status===401||(response.status===403&&String(data.code||'').startsWith('AUTH_'))){localStorage.removeItem('token');localStorage.removeItem('user');location.href='/admin-login?session=expired';}throw new Error(data.error||'Не удалось выполнить действие');}return data;
  }
  function message(id,text){byId(id).textContent=text||'';byId(id).hidden=!text;}
  function journal(items){return items.length?items.map(j=>`<div class="pa-journal"><strong>${escape(actions[j.action]||j.action)}</strong><p>${escape(j.reason)}</p><small>${escape(j.admin_name)} · ${escape(date(j.created_at))}${j.room_id?' · комната №'+escape(j.room_id):''}${j.payload.amount?' · +'+escape(j.payload.amount)+' попыток':''}${j.payload.minutes?' · +'+escape(j.payload.minutes)+' мин':''}</small></div>`).join(''):'<p class="pa-muted">Действий пока нет.</p>';}
  async function list(){
    if(routeId&&view!=='players')return;
    const seq=++listSequence;byId('paList').classList.add('pa-loading');message('paError','');
    try{
      const qs=new URLSearchParams({page:String(page),q:byId('paSearch').value});
      const data=await request(view==='journal'?'/journal':view==='settings'?'/scoring/settings':'/'+view+'?'+qs);if(view==='settings'){data.items=data.items.filter(r=>r.name.toLocaleLowerCase('ru').includes(byId('paSearch').value.toLocaleLowerCase('ru')));data.total=data.items.length;}if(seq!==listSequence)return;
      pages=data.pages||1;byId('paCount').textContent=view==='journal'?'Последние 100 действий':`${view==='players'?'Игроков':'Дел'}: ${data.total}`;
      byId('paList').innerHTML=view==='journal'?journal(data.items):view==='settings'?data.items.map(r=>`<div class="pa-row"><div><strong>${escape(r.name)}</strong><small>Гонорар до ${Number(r.max_fee).toLocaleString('ru-RU')} · норматив поездок: ${r.standard_trips}</small></div><button class="btn btn-sm btn-outline-primary" data-pa-open="settings" data-id="${r.id}">Настроить</button></div>`).join(''):data.items.map(a=>`<div class="pa-row ${routeId===String(a.id)?'selected':''}"><div><strong>${escape(a.username)}</strong><small>${escape(a.email)}</small><small>Телефон: ${escape(a.phone||'Не указан')}</small><small>Комнат создано: ${escape(a.games_count)} · регистрация ${escape(date(a.created_at))}</small>${registrationSource(a)?'<small>'+escape(registrationSource(a))+'</small>':''}</div><button class="btn btn-sm btn-outline-primary" data-pa-open="players" data-id="${escape(a.id)}">Открыть</button></div>`).join('');
      if(!data.items.length)byId('paList').innerHTML='<div class="pa-empty">По этим условиям ничего не найдено.</div>';
      byId('paPage').textContent=`${page} / ${pages}`;byId('paPrev').disabled=page<=1;byId('paNext').disabled=page>=pages;byId('paPage').parentElement.hidden=pages<=1;
    }catch(e){if(seq===listSequence)message('paError',e.message);}finally{if(seq===listSequence)byId('paList').classList.remove('pa-loading');}
  }
  function windowAiCard(data){
    if(!data.window_ai)return '';
    return `<section class="pa-section"><h5>ИИ-проверка демодела</h5><p>Для новых комнат: <strong>${data.window_ai.enabled?'включена':'выключена'}</strong>. Используется действующая модель Yandex AI Studio.</p><form class="pa-form" data-pa-form="window-ai" data-id="${Number(data.scenario.id)}"><label>Рубрика (JSON)<input type="file" name="rubric" class="form-control" accept=".json,application/json"></label><label>Контрольные бланки (JSON)<input type="file" name="samples" class="form-control" accept=".json,application/json"></label><p class="pa-muted">Пять запросов к модели. Используйте только контрольные примеры без данных игроков. Рубрика не публикуется в игре.</p><div class="d-flex flex-wrap gap-2"><button type="submit" class="btn btn-outline-primary" value="calibrate">Проверить пять бланков</button><button type="submit" class="btn btn-primary" value="enable" disabled>Включить для новых комнат</button>${data.window_ai.enabled?'<button type="submit" class="btn btn-outline-secondary" value="disable">Выключить для новых комнат</button>':''}</div><pre data-window-ai-results role="status" style="white-space:pre-wrap"></pre></form></section>`;
  }
  async function submitWindowAi(form,clicked){
    const action=clicked?.value;
    if(!['calibrate','enable','disable'].includes(action))return;
    const out=form.querySelector('[data-window-ai-results]');
    const path='/scoring/settings/'+encodeURIComponent(form.dataset.id)+'/window-ai';
    const post=payload=>request(path,{method:'POST',timeoutMs:65000,body:JSON.stringify(payload)});
    const buttons=[...form.querySelectorAll('button')],enable=form.querySelector('[value=enable]');
    let allowEnable=false;
    for(const button of buttons)button.disabled=true;
    async function read(input,max){
      const file=input.files[0];if(!file||file.size>max)throw new Error('Выберите подходящий JSON-файл.');
      try{return JSON.parse(await file.text());}catch{throw new Error('Не удалось прочитать JSON-файл.');}
    }
    try{
      if(action==='disable'){await post({action});message('paNotice','ИИ отключён для новых комнат.');await detail('settings',form.dataset.id);return;}
      const rubric=await read(form.elements.rubric,50000);
      if(action==='enable'){await post({action,rubric});message('paNotice','ИИ-проверка включена для новых комнат «Свидетель».');await detail('settings',form.dataset.id);return;}
      const rows=await read(form.elements.samples,50000);
      if(!Array.isArray(rows)||rows.length!==5)throw new Error('Нужно ровно пять контрольных бланков.');
      out.textContent='Проверяю 5 контрольных бланков…';
      const lines=[];
      for(let i=0;i<rows.length;i++){
        const result=await post({action,rubric,sample:rows[i]});
        lines.push(`Бланк ${i+1}: ${result.passed?'совпал':'не совпал'} · ${result.actual.join(', ')} (ожидалось ${rows[i].expected.join(', ')})${result.manual?' · ручная проверка':''}`);
        out.textContent=lines.join('\n');
        if(i===rows.length-1)allowEnable=result.passed_count===5;
      }
    }catch(error){out.textContent+=(out.textContent?'\n':'')+error.message;}
    finally{for(const button of buttons)button.disabled=false;enable.disabled=!allowEnable;}
  }
  function settingsCard(data){return `<div class="pa-top"><div><span class="pa-eyebrow">Условия новых комнат</span><h4>${escape(data.scenario.name)}</h4></div><button class="btn btn-sm btn-outline-secondary" data-pa-close>Закрыть</button></div><div class="pa-scoring"><p class="pa-muted pa-section">Гонорар = максимум × (баллы / ${data.questions.length*5})${Number(data.formula_version)>=2?'':'²'} × min(1, √(норматив / поездки)). При 0 поездок гонорар равен 0.</p><form class="pa-form" data-pa-form="settings" data-id="${data.scenario.id}" data-revision="${data.revision}"><div class="scoring-grid"><label>Максимальный гонорар<input class="form-control" name="max_fee" type="number" min="1" max="1000000" required value="${data.max_fee}"></label><label>Норматив поездок<input class="form-control" name="standard_trips" type="number" min="1" max="10000" required value="${data.standard_trips}"></label></div><p class="pa-muted small">Настройки применяются к новым комнатам. У созданных комнат сохраняются их формула, вопросы и критерии.</p><h5>Критерии ответов · 0–5 баллов</h5>${data.questions.map((q,i)=>`<label class="pa-criteria"><strong>${i+1}. ${escape(q.question_text)}</strong><textarea class="form-control" data-criterion="${q.id}" maxlength="5000" rows="3" placeholder="Что требуется для полного ответа и за что снижать оценку">${escape(q.criteria)}</textarea></label>`).join('')||'<p class="pa-muted">Сначала добавьте вопросы в сценарий.</p>'}<label>Причина изменения<textarea class="form-control" name="reason" required minlength="3" maxlength="500" rows="2" placeholder="Например: уточнение критериев проверки"></textarea></label><button type="submit" class="btn btn-primary">Сохранить условия дела</button></form>${windowAiCard(data)}</div>`;}
  async function submitSettings(form){
    const fields={max_fee:Number(form.elements.max_fee.value),standard_trips:Number(form.elements.standard_trips.value),revision:Number(form.dataset.revision),reason:form.elements.reason.value,criteria:[...form.querySelectorAll('[data-criterion]')].map(el=>({question_id:Number(el.dataset.criterion),text:el.value}))};
    const path='/scoring/settings/'+form.dataset.id,signature=path+JSON.stringify(fields);if(!pending.has(signature))pending.set(signature,crypto.randomUUID());fields.request_key=pending.get(signature);const button=form.querySelector('[type=submit]');button.disabled=true;message('paError','');
    try{await request(path,{method:'PUT',body:JSON.stringify(fields)});pending.delete(signature);message('paNotice','Условия сохранены для новых комнат.');await detail('settings',form.dataset.id);await list();}catch(e){message('paError',e.message);}finally{if(button.isConnected)button.disabled=false;}
  }
  function playerCard(data){
    const {account:a,products,games}=data;
    return `<div class="pa-top"><div><span class="pa-eyebrow">Карточка игрока</span><h4>${escape(a.username)}</h4><p class="pa-muted">${escape(a.email)}<br>Телефон: ${escape(a.phone||'Не указан')}<br>На сайте с ${escape(date(a.created_at))}${registrationSource(a,true)?'<br>'+escape(registrationSource(a,true)):''}</p></div><button class="btn btn-sm btn-outline-secondary" data-pa-close>Закрыть</button></div>
    <div class="pa-section"><h5>Дела и попытки</h5><div class="pa-cases">${products.map(p=>`<div class="pa-case"><strong>${escape(p.title)}</strong><p>${p.owned?'Доступ открыт':'Нет доступа'}${!p.published?' · скрыто в каталоге':''}</p><p>${p.owned?'Осталось '+p.attempts_left+' из '+(Number(p.max_attempts)+p.extra)+' · завершено '+p.used+(p.extra?' · дополнительно выдано '+p.extra:''):'Базово '+p.max_attempts+' попытки'}</p></div>`).join('')||'<p class="pa-muted">Дела не найдены.</p>'}</div></div>
    ${data.can_grant&&products.length?`<div class="pa-section"><h5>Выдать доступ или попытки</h5><form class="pa-form" data-pa-form="grant" data-id="${escape(a.id)}"><label>Дело<select class="form-select" name="product_id" required>${products.map(p=>`<option value="${escape(p.id)}" data-owned="${p.owned}">${escape(p.title)}</option>`).join('')}</select></label><label>Действие<select class="form-select" name="action"><option value="grant_access">Выдать доступ к делу</option><option value="add_attempts">Добавить попытки</option></select></label><label data-pa-amount hidden>Количество попыток<input class="form-control" name="amount" type="number" min="1" max="10" value="1"></label><label>Причина<textarea class="form-control" name="reason" required minlength="3" maxlength="500" rows="2" placeholder="Например: компенсация технического сбоя"></textarea></label><p class="pa-muted small">Ручная выдача доступа не создаёт оплаченный заказ. Добавление попыток сохраняет историю прохождений.</p><button class="btn btn-primary" type="submit">Сохранить выдачу</button></form></div>`:'<p class="pa-muted pa-section">Доступы и дополнительные попытки выдаёт главный администратор.</p>'}
    <div class="pa-section"><h5>Комнаты и результаты</h5>${data.can_grant&&games.some(g=>!g.is_owner&&!g.guest_archived_at)?`<button class="btn btn-sm btn-outline-secondary" data-pa-archive="${escape(a.id)}">Архивировать гостевые участия…</button><p class="pa-muted small">Скрывает гостевые участия из истории и списка участников; не удаляет игры, ответы и результаты.</p>`:''}${games.length?games.map(g=>`<div class="pa-row"><div><strong>${escape(g.name)}</strong><small>${escape(g.title)} · ${g.attempt_number?'попытка '+g.attempt_number:'участник'}${g.result_status==='graded'?' · '+g.score+' гонорара':g.result_status==='pending_review'?' · ожидает проверки':''}</small>${badge(g)}${g.guest_archived_at?`<small>Архивное участие · ${escape(date(g.guest_archived_at))}</small>`:''}</div>${g.guest_archived_at&&data.can_grant?`<button class="btn btn-sm btn-outline-secondary" data-pa-restore="${escape(a.id)}" data-run="${escape(g.run_id)}">Восстановить</button>`:''}${g.is_shared?`<button class="btn btn-sm btn-outline-primary" data-pa-open="rooms" data-id="${escape(g.id)}">Комната</button>`:'<small>Отдельная команда</small>'}</div>`).join(''):'<p class="pa-muted">Игрок ещё не создавал комнаты.</p>'}</div>
    <div class="pa-section"><h5>История действий</h5>${journal(data.journal)}</div>`;
  }
  let presenceTimer;
  function refreshPresence(id, section) {
    clearTimeout(presenceTimer);
    const run = async () => {
      if (!section?.isConnected || selected?.type !== 'rooms' || String(selected.id) !== String(id)) return;
      if (!document.hidden) {
        try {
          const data = await request('/rooms/'+encodeURIComponent(id)+'/presence');
          if (!section.isConnected) return;
          section.innerHTML = `<h5>Участники комнаты</h5><p>${data.finished ? 'Комната завершена.' : 'Сейчас в игре: '+escape(data.browsers)+' брауз. · '+escape(data.active_accounts)+' акк. · '+escape(data.guests)+' гостевых подключ.'}</p>
          ${data.members.map(member => `<p><button class="btn btn-sm btn-outline-primary" data-pa-open="players" data-id="${escape(member.id)}">${escape(member.username)}</button>${member.is_owner?' · создатель':''}${data.finished?'': ' · активных браузеров: '+escape(member.browsers)}</p>`).join('') || '<p class="pa-muted">Нет зарегистрированных участников.</p>'}
          ${data.finished?'':'<p class="pa-muted small">Сигнал за последние 60 секунд. Это браузеры, не физические устройства.</p>'}`;
          if (data.finished) return;
        } catch (_) { if(section.isConnected) section.innerHTML='<h5>Участники комнаты</h5><p class="pa-muted">Не удалось обновить подключения.</p>'; }
      }
      if(section.isConnected && selected?.type === 'rooms' && String(selected.id) === String(id)) presenceTimer=setTimeout(run,15000);
    };
    void run();
  }
  function activityTimeline(data){
    if(!data)return '<div class="pa-section"><h5>Хронология игры</h5><p class="pa-muted">Хронология недоступна.</p></div>';
    const types={enter:'Вход в комнату',return:'Возвращение в комнату',paused_state:'Комната на паузе',briefing_open:'Открыт брифинг',material_open:'Открыт материал',file_open:'Открыт файл',tab_open:'Вкладка',answer_first:'Начато заполнение ответов',submit:'Отправлены ответы',pause:'Пауза',resume:'Продолжение игры',finish:'Завершение игроком',trip:'Поездка',start:'Запуск игры',ended_state:'Комната завершена'};
    const tabs={game:'Поездки',questions:'Вопросы',addressbook:'Адресная книга',board:'Доска',applications:'Материалы'};
    const members=data.participants.map(p=>`<button class="btn btn-sm btn-outline-secondary" data-pa-open="players" data-id="${escape(p.account_id)}">Участник ${p.participant}${p.is_owner?' (владелец)':''}</button>`).join(' ');
    const rows=data.items.map(e=>`<tr><td>${escape(date(e.time))}</td><td>${escape(types[e.type]||e.type)}</td><td>${e.participant?'Участник '+e.participant:'Команда / неизвестно'}</td><td>${escape(tabs[e.detail]||e.detail)}${e.type==='trip'?(e.found?' · адрес найден':' · адрес не найден'):''}</td></tr>`).join('');
    return `<div class="pa-section"><h5>Хронология игры</h5><p class="pa-muted small">Поездки относятся к команде. Открытие не доказывает прочтение. ${data.recording?'':'Сбор новых событий отключён.'} Новые события хранятся до 30 дней.</p><div>${members}</div>${rows?`<div class="table-responsive"><table class="table table-sm"><thead><tr><th>Время</th><th>Событие</th><th>Участник</th><th>Детали</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<p class="pa-muted">Событий пока нет.</p>'}${data.truncated?'<p class="pa-muted">Показаны последние 1000 событий.</p>':''}</div>`;
  }
  function roomCard(data){
    const {room:r,owner,run}=data;
    const options=(r.state==='pending'?['start','add_time']:r.state==='running'?['pause','add_time','finish']:r.state==='paused'?['resume','add_time','finish']:[])
      .filter(action=>action!=='add_time'||Number(r.duration_seconds)>0);
    const names={start:'Начать игру',pause:'Приостановить таймер',resume:'Продолжить игру',add_time:'Добавить время',finish:'Завершить комнату'};
    return `<div class="pa-top"><div><span class="pa-eyebrow">Общая комната №${escape(r.id)}</span><h4>${escape(r.name)}</h4><p class="pa-muted">${escape(r.title)}</p>${badge(r)}</div><button class="btn btn-sm btn-outline-secondary" data-pa-close>Закрыть</button></div>
    <div class="pa-section"><p>${owner?`Создатель: <button class="btn btn-sm btn-outline-primary" data-pa-open="players" data-id="${escape(owner.id)}">${escape(owner.username)}</button>`:'Создана организатором'}</p><p>Длительность: ${Math.round(r.duration_seconds/60)} мин${run?' · попытка '+run.attempt_number:''}<br>Осталось: <strong data-pa-seconds="${escape(r.remaining_seconds)}" data-pa-running="${r.state==='running'}" data-pa-at="${Date.now()}">${clock(r.remaining_seconds)}</strong></p>${data.invite_path?`<label>Ссылка для команды<div class="pa-invite"><input class="form-control" readonly data-pa-link value="${escape(location.origin+data.invite_path)}"><button class="btn btn-outline-primary" data-pa-copy type="button">Копировать</button></div></label>`:'<p class="pa-muted">Вход в завершённую комнату закрыт.</p>'}</div>
    <div class="pa-section" data-pa-presence><h5>Участники комнаты</h5><p class="pa-muted">Проверяем подключения…</p></div>
    ${activityTimeline(data.activity)}
    ${options.length?`<div class="pa-section"><h5>Управление игрой</h5><form class="pa-form" data-pa-form="control" data-id="${escape(r.id)}" data-pa-consumes="${!!run}"><label>Действие<select class="form-select" name="action">${options.map(a=>`<option value="${a}">${names[a]}</option>`).join('')}</select></label><label data-pa-minutes hidden>Добавить минут<input class="form-control" name="minutes" type="number" min="1" max="240" value="15"></label><label>Причина<textarea class="form-control" name="reason" required minlength="3" maxlength="500" rows="2" placeholder="Комментарий для журнала действий"></textarea></label><p class="pa-muted small" data-pa-finish hidden>Завершение закроет игру для всей команды${run?' и спишет одну попытку у создателя':''}. Организатор может завершить комнату даже без отправленных ответов.</p><button class="btn btn-primary" type="submit">Выполнить действие</button></form></div>`:'<p class="pa-muted pa-section">Комната завершена. История и результат сохранены.</p>'}
    ${data.scoring&&r.state==='finished'&&r.game_start_time?`<div class="pa-section"><h5>Гонорар команды</h5><p>${data.scoring.fee==null?'Ожидает проверки':Number(data.scoring.fee).toLocaleString('ru-RU')+' из '+Number(data.scoring.max_fee).toLocaleString('ru-RU')}</p><p class="pa-muted">Ответы: ${data.scoring.points==null?'не опубликованы':data.scoring.points+' из '+data.scoring.max_points} · поездки: ${data.scoring.trips??0}</p><a class="btn btn-sm btn-outline-primary" href="/player-reviews.html?room=${r.id}">Проверить ответы</a></div>`:''}
    <div class="pa-section"><h5>${data.answers_submitted?'Отправленные ответы':'Черновики ответов'}</h5>${data.questions.map(q=>`<div class="pa-answer"><strong>${escape(q.question_text)}</strong><p>${escape(q.answer_text||'Ответ пока не заполнен')}</p></div>`).join('')||'<p class="pa-muted">Вопросы не добавлены.</p>'}</div><div class="pa-section"><h5>Общие заметки</h5><div class="pa-notes">${escape(data.notes||'Заметок пока нет.')}</div></div><div class="pa-section"><h5>История действий</h5>${journal(data.journal)}</div>`;
  }
  async function detail(type,id,scroll=false){
    const seq=++detailSequence;message('paError','');
    try{const data=await request((type==='settings'?'/scoring/settings/':'/'+type+'/')+encodeURIComponent(id));if(seq!==detailSequence)return;selected={type,id};byId('paDetail').innerHTML=type==='players'?playerCard(data):type==='settings'?settingsCard(data):roomCard(data);byId('paDetail').querySelectorAll('form').forEach(updateForm);if(type==='rooms')refreshPresence(id,byId('paDetail').querySelector('[data-pa-presence]'));if(scroll&&window.innerWidth<1150)byId('paDetail').scrollIntoView({behavior:'smooth',block:'start'});}
    catch(e){if(seq===detailSequence)message('paError',e.message);}
  }
  function updateForm(form){
    if(['settings','window-ai'].includes(form.dataset.paForm))return;
    const action=form.elements.action.value;
    const own=form.elements.product_id?.selectedOptions[0]?.dataset.owned==='true';
    if(form.dataset.paForm==='grant'){
      const access=form.elements.action.querySelector('[value=grant_access]');access.disabled=own;
      form.elements.action.querySelector('[value=add_attempts]').disabled=!own;
      if(own&&action==='grant_access')form.elements.action.value='add_attempts';
      if(!own&&action==='add_attempts')form.elements.action.value='grant_access';
      form.querySelector('[data-pa-amount]').hidden=form.elements.action.value!=='add_attempts';
      form.elements.amount.disabled=form.elements.action.value!=='add_attempts';
    }else{form.querySelector('[data-pa-minutes]').hidden=action!=='add_time';form.elements.minutes.disabled=action!=='add_time';form.querySelector('[data-pa-finish]').hidden=action!=='finish';}
  }
  async function submit(form){
    const kind=form.dataset.paForm;if(kind==='settings')return submitSettings(form);const fields=Object.fromEntries(new FormData(form));
    if(kind==='grant'&&fields.action==='add_attempts')fields.amount=Number(fields.amount);else delete fields.amount;
    if(kind==='control'&&fields.action==='add_time')fields.minutes=Number(fields.minutes);else delete fields.minutes;
    if(fields.action==='finish'){if(!confirm('Завершить игру для всей команды? '+(form.dataset.paConsumes==='true'?'Это спишет одну попытку у создателя. ':'')+'Действие нельзя отменить.'))return;fields.confirmed=true;}
    const path=kind==='grant'?'/players/'+encodeURIComponent(form.dataset.id)+'/grants':'/rooms/'+encodeURIComponent(form.dataset.id)+'/control';
    const signature=path+JSON.stringify(fields);if(!pending.has(signature))pending.set(signature,crypto.randomUUID());fields.request_key=pending.get(signature);
    const context=contextVersion,button=form.querySelector('[type=submit]');button.disabled=true;message('paError','');message('paNotice','');
    try{await request(path,{method:'POST',body:JSON.stringify(fields)});pending.delete(signature);if(kind==='control')window.loadRooms(true);if(context!==contextVersion)return;message('paNotice','Изменение сохранено и записано в журнал.');await detail(selected.type,selected.id);await list();}
    catch(e){if(context===contextVersion)message('paError',e.message);}finally{if(button.isConnected)button.disabled=false;}
  }
  function init(){
    if(initialized)return;initialized=true;const panel=byId('paWorkspace');
    panel.addEventListener('click',async event=>{
      const target=event.target.closest('button');if(!target)return;
      if(target.dataset.paArchive||target.dataset.paRestore){
        const id=target.dataset.paArchive||target.dataset.paRestore;
        const path='/players/'+encodeURIComponent(id)+'/guest-archive';
        const context=contextVersion;target.disabled=true;
        try{
          const restore=Boolean(target.dataset.paRestore);
          let fields={confirmed:true,request_key:crypto.randomUUID()};
          if(!restore){
            const preview=await request(path);
            if(context!==contextVersion)return;
            if(!preview.guest_runs.length){message('paNotice','Нет гостевых участий, подходящих для архива.');return;}
            const rows=preview.guest_runs.map(row=>'№'+row.room_id+' · '+(status[row.state]||row.state)).join('\n');
            if(!confirm('Скрыть '+preview.guest_runs.length+' гостевых участий из истории и состава комнат?\n'+rows+'\nСобственные игры ('+preview.owner_count+'), заблокированные участия ('+preview.blocked_nonowners+'), чужие ответы и результаты сохраняются.'))return;
            fields.digest=preview.digest;
          }else{
            if(!confirm('Восстановить это гостевое участие?'))return;
            fields.run_ids=[target.dataset.run];
          }
          const reason=prompt('Причина изменения (для журнала организатора)');
          if(reason==null)return;
          if(context!==contextVersion)return;
          fields.reason=reason;
          await request(path+(restore?'/restore':''),{method:'POST',body:JSON.stringify(fields)});
          if(context!==contextVersion)return;
          message('paNotice','Изменение сохранено и записано в журнал.');await detail('players',id);
        }catch(error){if(context===contextVersion)message('paError',error.message);}
        finally{if(target.isConnected)target.disabled=false;}
        return;
      }
      if(target.dataset.paOpen)window.adminWorkspace.openPlayerPanel(target.dataset.paOpen,target.dataset.id);
      if(target.hasAttribute('data-pa-close'))window.adminWorkspace.closePlayerPanel(view);
      if(target.hasAttribute('data-pa-copy')){const input=panel.querySelector('[data-pa-link]');try{await navigator.clipboard.writeText(input.value);message('paNotice','Ссылка скопирована.');}catch(_){input.focus();input.select();message('paNotice','Скопируйте выделенную ссылку.');}}
    });
    panel.addEventListener('change',e=>{if(e.target.closest('form'))updateForm(e.target.closest('form'));});
    panel.addEventListener('submit',e=>{const form=e.target.closest('[data-pa-form]');if(form){e.preventDefault();if(form.dataset.paForm==='window-ai')submitWindowAi(form,e.submitter);else submit(form);}});
    byId('paRefresh').addEventListener('click',async()=>{await list();if(routeId)await detail(view,routeId);});
    byId('paSearch').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{page=1;list();},300);});
    byId('paPrev').addEventListener('click',()=>{if(page>1){page--;list();}});byId('paNext').addEventListener('click',()=>{if(page<pages){page++;list();}});
    setInterval(()=>{if(document.hidden||!panel.getClientRects().length)return;panel.querySelectorAll('[data-pa-seconds]').forEach(el=>{const n=Number(el.dataset.paSeconds);if(el.dataset.paSeconds==='')return;const remaining=el.dataset.paRunning==='true'?Math.max(0,n-Math.floor((Date.now()-Number(el.dataset.paAt))/1000)):n;el.textContent=clock(remaining);});},1000);
  }
  function detach(){
    if(!initialized)return;
    clearTimeout(searchTimer);clearTimeout(presenceTimer);
    contextVersion++;listSequence++;detailSequence++;
    selected=null;routeId=null;
  }
  function mount(host,type,id){
    init();
    const panel=byId('paWorkspace');
    const nextId=id?String(id):null;
    if(panel.parentElement===host&&view===type&&routeId===nextId&&nextId)return;
    detach();
    if(panel.parentElement!==host||view!==type){page=1;byId('paSearch').value='';}
    view=type;routeId=nextId;
    host.append(panel);
    const detailOnly=Boolean(routeId&&view!=='players');
    panel.querySelector('.pa-layout').classList.toggle('ws-pa-single',detailOnly||view==='journal');
    panel.querySelector('.pa-list').hidden=detailOnly;
    byId('paDetail').hidden=view==='journal';
    byId('paSearch').closest('.pa-filters').hidden=detailOnly||view==='journal';
    byId('paSearch').placeholder=view==='settings'?'Название дела':'Имя или email игрока';
    byId('paList').classList.remove('pa-loading');
    byId('paDetail').innerHTML='<div class="pa-empty">'+(routeId?'Загружаем карточку…':'Выберите запись из списка.')+'</div>';
    message('paError','');message('paNotice','');
    list();
    if(routeId)detail(view,routeId,true);
  }
  window.adminPlayers={mount,detach};
})();
