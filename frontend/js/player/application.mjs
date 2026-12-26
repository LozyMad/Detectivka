import { waitingCabinet, completedCabinet } from './waiting-result.mjs?v=20261219-result2';
import { showCaseFeedback } from './case-feedback.mjs?v=cabinet20261219';
import { accountNav, authLinks, authPage, demoId, demoProfilePath } from './auth.mjs?v=cabinet20261219-centered5';
import { bundles, caseDetails, purchaseInterest, catalog, checkout, renderCatalog, renderLibrary, libraryFeature } from './library.mjs?v=cabinet20261225-witness-dossier-short1';
import { profile, renderHistory, historyPage, accountPage, accountStatistics, accountOrders, cabinetFrame } from './profile.mjs?v=cabinet20261225-witness-dossier-short1';
import { markResultRead, resultNotice, resultPath } from './cabinet.mjs';
import {
  creationDialog,
  currentRoom,
  finishForm,
  joinForm,
  roomRecovery,
  updateRoomSelection,
  gameActions,
} from './rooms.mjs?v=cabinet20261219';
import { button, escape, field, statuses, time } from './ui.mjs';
import { createOnboarding, markNewPlayer, clearPendingNewPlayer } from './onboarding.mjs?v=metrics1';

export function startPlayer(window) {
  const { document, location } = window;
  const onboarding=createOnboarding(window,openWitnessDossier);
  document.body?.classList?.add('player-workspace');
  const content = document.getElementById('content');
  const dialog = document.getElementById('player-dialog');
  const nav = document.getElementById('account-nav');
  let params = new URLSearchParams(location.search);
  let demoRequested = [demoId, 'borrowed-time'].includes(params.get('demo'));
  let links = authLinks(demoRequested, window.demoAttribution);
  let route = location.pathname;
  const authRoute = {
    '/register': 'register',
    '/account-login': 'login',
    '/forgot-password': 'forgot',
    '/reset-password': 'reset',
  }[route];
  if (authRoute) document.body.classList.add('registration-page');
  let account = null;
  let data;
  let sectionEpoch = 0;
  let waitingSection = false;
  const sectionViews = new Map([
    ['/profile', ['my-library', 'Библиотека']],
    ['/catalog', ['catalog', 'Каталог дел']],
    ['/history', ['my-games', 'История игр']],
    ['/account', ['account-settings', 'Мой профиль']],
  ]);
  const snapshots = new Map();
  const sectionRequests = new Map();
  let catalogFilter = 'all';
  let catalogSearch = '';
  let libraryFilter = 'all', librarySearch = '';
  let localMode = false;
  let toastTimer, stopResultWatch, stopRoomResultWatch;
  let clockTimer,
    refreshTimer,
    teamTimer,
    departed = false;

  dialog.addEventListener('close', () => stopResultWatch?.());
  window.addEventListener('pagehide', () => {
    // Mobile's first-card marker survives pagehide/reload; keep its anonymous step flags too.
    onboarding.clear(true);
    stopResultWatch?.();
    stopRoomResultWatch?.();
    departed = true;
    snapshots.clear();
    sectionRequests.clear();
    window.clearTimeout(clockTimer);
    window.clearTimeout(refreshTimer);
    window.clearTimeout(teamTimer);
  });

  function toast(message) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.classList.remove('show'), 6000);
  }

  async function api(path, body, method, view) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await window.fetch('/api/player' + path, {
        method: method || (body ? 'POST' : 'GET'),
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(view ? { 'X-Detectum-View': view } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) {
        const error = new Error(result?.error || 'Не удалось выполнить действие');
        error.status = response.status;
        error.code = result?.code;
        throw error;
      }
      return result;
    } catch (error) {
      if (error.status) throw error;
      throw new Error('Не удалось связаться с сервером. Проверьте соединение и повторите действие');
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function renderNav() {
    nav.innerHTML = accountNav(account, links);
    document.querySelectorAll('.player-header nav a').forEach((link) => {
      const current = link.getAttribute('href') === route;
      if (current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }
  function showDialog(title, body) {
    onboarding.clear();
    dialog.dataset.caseId='';
    stopResultWatch?.();
    dialog.classList.remove('result-dialog');
    dialog.dataset.team = '';
    window.clearTimeout(teamTimer);
    dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">${escape(title)}</h2>
      <button class="dialog-close" type="button" data-action="close" aria-label="Закрыть">×</button></div>${body}`;
    if (!dialog.open) dialog.showModal();
  }

  function applyFilters() {
    renderCatalog(document, data.products, catalogFilter, catalogSearch, data.games);
  }

  const profileRequest = (path = route) => api('/profile', undefined, undefined, path === '/account' ? undefined : 'overview');
  const catalogRequest = () => api('/catalog', undefined, undefined, 'catalog');
  const snapshotKey = path => path === '/catalog' ? 'catalog' : path === '/account' ? 'account' : 'overview';
  const recent = snapshot => snapshot && Date.now() - snapshot.at < 10000;
  function remember(path, payload) {
    if (!payload?.account || departed) return;
    const snap = {payload, at: Date.now()};
    snapshots.set(snapshotKey(path), snap);
    if (path === '/account') snapshots.set('overview', snap);
  }
  function loadSnapshot(path) {
    const key = snapshotKey(path);
    if (sectionRequests.has(key)) return sectionRequests.get(key);
    const request = (path === '/catalog' ? catalogRequest() : profileRequest(path)).finally(() => {
      if (sectionRequests.get(key) === request) sectionRequests.delete(key);
    });
    sectionRequests.set(key, request);
    return request;
  }

  async function loadProfile(payload) {
    const epoch = sectionEpoch, path = route;
    const loaded = payload || await profileRequest(path);
    if (epoch !== sectionEpoch || departed) return;
    remember(path, loaded);
    paintProfile(loaded);
  }

  function paintProfile(payload) {
    waitingSection = false;
    data = payload;
    account = data.account;
    localMode = data.local_mode;
    renderNav();
    content.innerHTML =
      route === '/history'
        ? historyPage(data)
        : route === '/account'
          ? accountPage(data)
          : profile(data, demoRequested);
    if (route === '/history' && document.getElementById('history-body')) renderHistory(document, data.games, data.products);
    document.body.classList.add('cabinet-page');
    if (route === '/profile') {
      renderLibrary(document, data, libraryFilter, librarySearch);
      onboarding.display({route,accountId:account?.id,params,hasGames:!!data.games.length,featuredWitness:libraryFeature(data).product?.id===demoId});
    }
    updateClocks();
  }

  async function loadCatalog(payload) {
    const epoch = sectionEpoch;
    const loaded = payload || await catalogRequest();
    if (epoch !== sectionEpoch || departed) return;
    remember('/catalog', loaded);
    paintCatalog(loaded);
  }

  function paintCatalog(payload) {
    waitingSection = false;
    data = payload;
    account = data.account?.id === account?.id ? {...account,...data.account} : data.account || null;
    localMode = data.local_mode;
    renderNav();
    const signup = account ? '' : `<a class="button" href="${escape(links.register)}">Создать аккаунт</a>`;
    const notice = localMode
      ? '<p class="notice">Локальная витрина: покупки проходят без списания денег.</p>'
      : '';
    content.innerHTML =
      `<section class="welcome catalog-welcome">
      <span class="eyebrow">Архив расследований</span>
      <h1>Выберите историю. Соберите команду. Найдите то, что другие упустили.</h1>${signup}
    </section>` +
      catalog() + bundles(data) + notice;
    if (account) {
      document.body.classList.add('cabinet-page');
      content.innerHTML = cabinetFrame('catalog', content.innerHTML);
    }
    applyFilters();
  }

  function paintSection(payload) {
    if (route === '/catalog') paintCatalog(payload);
    else paintProfile(payload);
  }

  function resetPrivateSection() {
    onboarding.clear();
    sectionEpoch++;
    snapshots.clear();
    sectionRequests.clear();
    account = null;
    data = undefined;
    content.replaceChildren();
    location.reload();
  }

  function openSection(path, push = true) {
    if (!account || !window.history?.pushState || !sectionViews.has(path)) return false;
    if (path === route && push && !waitingSection) return true;
    if (push && path !== route) window.history.pushState(null, '', path);
    const [active, title] = sectionViews.get(path);
    const expectedId = account.id;
    const epoch = ++sectionEpoch;
    route = path;
    if(route!=='/profile')onboarding.clear();
    params = new URLSearchParams(location.search);
    demoRequested = [demoId, 'borrowed-time'].includes(params.get('demo'));
    links = authLinks(demoRequested, window.demoAttribution);
    document.title = title + ' — Детектум';
    window.clearTimeout(clockTimer);
    window.clearTimeout(refreshTimer);
    if (dialog.open) dialog.close();
    window.scrollTo?.(0, 0);
    const exact = snapshots.get(snapshotKey(path));
    const overview = snapshots.get('overview');
    const cached = exact || (path === '/account' || path === '/catalog' ? overview : null);
    const usable = cached?.payload.account?.id === expectedId;
    if (usable) paintSection(cached.payload);
    else {
      waitingSection = true;
      document.body.classList.add('cabinet-page');
      content.innerHTML = cabinetFrame(active, `<h1>${title}</h1><p class="muted" role="status">Загружаем раздел…</p>`);
    }
    const finish = () => {
      if (!waitingSection && ['/profile', '/history'].includes(path)) startUpdates();
    };
    if (usable && recent(exact)) {
      finish();
      return true;
    }
    loadSnapshot(path).then(payload => {
      if (epoch !== sectionEpoch || departed) return;
      if (payload.account?.id !== expectedId) {
        resetPrivateSection();
        return;
      }
      remember(path, payload);
      if (path === '/account' && usable) {
        // Update the two summaries without replacing the form being edited.
        data = payload;
        document.getElementById('account-statistics').innerHTML = accountStatistics(payload);
        document.getElementById('account-orders').innerHTML = accountOrders(payload);
      } else if (waitingSection || (!dialog.open && !document.activeElement?.matches?.('input,select,textarea,button,summary'))) {
        paintSection(payload);
      }
      finish();
    }).catch(error => {
      if (epoch !== sectionEpoch || departed) return;
      if (error.status === 401) {
        resetPrivateSection();
      } else if (waitingSection) {
        content.innerHTML = cabinetFrame(active, `<h1>${title}</h1><p role="alert">Не удалось загрузить раздел.</p><button class="button" type="button" data-action="retry-section">Повторить</button>`);
      } else {
        if (path === '/account' && !data.stats) {
          document.getElementById('account-statistics').textContent = 'Не удалось загрузить результаты.';
          document.getElementById('account-orders').textContent = 'Не удалось загрузить покупки.';
        }
        toast('Не удалось обновить раздел');
        finish();
      }
    });
    return true;
  }

  async function reload() {
    if (['/profile', '/history', '/account'].includes(route)) await loadProfile();
    else if (route === '/catalog') await loadCatalog();
  }

  function requireLogin() {
    if (account) return true;
    location.href = demoRequested
      ? links.login
      : '/account-login?next=' + encodeURIComponent(location.pathname + location.search);
    return false;
  }

  async function newGame(id) {
    if (!requireLogin()) return;
    const epoch = sectionEpoch;
    const loaded = route === '/catalog' ? await catalogRequest() : await profileRequest();
    if (epoch !== sectionEpoch || departed) return;
    data = loaded;
    showDialog(...creationDialog(data, id));
  }

  function launch(result) {
    window.gameSession.saveLogin(result);
    if (result.cabinet_run)
      window.sessionStorage.setItem(
        'detectum-cabinet-game-' + result.room.id,
        JSON.stringify(result.cabinet_run),
      );
    location.href = '/game';
  }

  async function enter(id) {
    const game = data?.games?.find((g) => g.id === id);

    launch(await api('/games/' + id + '/enter', {}));
  }

  async function invite(id) {
    const game = data?.games?.find((g) => g.id === id);
    if (!game?.invite_path) return;
    const link = new URL(game.invite_path, location.origin).href;
    try {
      await window.navigator.clipboard.writeText(link);
      toast('Ссылка скопирована. Друзьям не нужна регистрация');
    } catch {
      showDialog(
        'Пригласить друзей',
        field('Ссылка комнаты', 'invite_url', 'text', link, 'readonly') +
          '<p class="muted">Скопируйте ссылку и отправьте друзьям. Все будут играть в одной комнате.</p>',
      );
    }
  }

  async function showHistory() {
    if (!openSection('/history')) location.href = '/history';
  }

  async function result(id) {
    showDialog('Гонорар за расследование', '<p role="status">Получаем результат…</p>');
    dialog.classList.add('result-dialog');
    stopResultWatch = window.detektumResults.watch({
      load: () => api('/games/' + id + '/result'),
      isActive: () => dialog.open,
      onResult: (r) => {
        dialog.innerHTML =
          '<div class="dialog-heading"><h2 id="dialog-title">Гонорар за расследование</h2><button class="dialog-close" type="button" data-action="close" aria-label="Закрыть">×</button></div>' +
          waitingCabinet(r, { signedIn: !!account }) + window.detektumResults.render(r) +
          '<div class="actions">' +
          (r.scoring?.fee == null && !r.cancelled ? button('Обновить результат', 'result', id, true) : '') +
          button('В кабинет', 'close') +
          '</div>';
      },
      onError: (error) => {
        const status = dialog.querySelector('[data-result-status]');
        if (status) status.textContent = error.message;
        else {
          dialog.innerHTML =
            '<div class="dialog-heading"><h2 id="dialog-title">Не удалось получить результат</h2></div><p role="alert">' +
            escape(error.message) +
            '</p>' +
            button('Обновить результат', 'result', id, true) +
            button('В кабинет', 'close');
        }
      },
    });
  }
  async function loadRoomResult() {
    stopRoomResultWatch?.();
    let identity;
    try {
      identity = JSON.parse(window.sessionStorage.getItem('detectum-room-result') || 'null');
    } catch (_) {}
    if (!identity?.token) {
      content.innerHTML =
        '<section class="welcome"><h1>Результат расследования</h1><p>Откройте результат из завершённой игры или истории в личном кабинете.</p><a class="button" href="/profile#my-games">История игр</a></section>';
      return;
    }
    const individual = identity.mode === 'individual' || identity.mode === 'test';
    const test = identity.mode === 'test' && Number.isSafeInteger(Number(identity.room_id));
    const back = test
      ? '/game?test-room=' + Number(identity.room_id)
      : account
        ? '/profile#my-games'
        : '/catalog';
    content.innerHTML =
      '<section class="room-result-page result-screen"><span class="eyebrow">' +
      (test ? 'Тестовая комната' : 'Дело закрыто') +
      '</span><h1 id="room-result-heading">Расследование завершено</h1><div id="room-result-content"><p role="status">Загружаем…</p></div><div class="actions" id="room-result-actions" hidden><button class="button secondary" type="button" data-action="room-result">Обновить результат</button><a class="button" href="' +
      back +
      '">' +
      (test ? 'В тестовую комнату' : account ? 'В кабинет' : 'Выбрать дело') +
      '</a></div></section>';
    if (!test) {
      document.body.classList.add('cabinet-page');
      content.innerHTML = cabinetFrame('my-games', content.innerHTML);
    }
    stopRoomResultWatch = window.detektumResults.watch({
      isActive: () => route === '/room-result',
      load: async () => {
        const response = await window.fetch(
          individual ? '/api/game/individual/ai-review' : '/api/game/shared/result',
          {
            headers: { Authorization: 'Bearer ' + identity.token },
            cache: 'no-store',
            signal: AbortSignal.timeout?.(20000),
          },
        );
        const value = await response.json();
        if (!response.ok) throw new Error(value.error || 'Не удалось получить результат');
        return value;
      },
      onResult: (r) => {
        if (r.announcement_only) {
          document.body.classList.remove('cabinet-page');
          document.body.classList.add('house-announcement');
          document.title = 'Расследование завершено — Детектум';
          content.innerHTML =
            '<section class="room-result-page"><h1>Расследование завершено</h1><p class="muted">Детективы, дождитесь объявления результатов организатором.</p></section>';
          return;
        }
        document.getElementById('room-result-heading').textContent = 'Результат расследования';
        document.title = 'Результат расследования — Детектум';
        document.getElementById('room-result-actions').hidden = false;
        document.getElementById('room-result-content').innerHTML = completedCabinet(r, { signedIn: !!account, test }) + waitingCabinet(r, { signedIn: !!account, test }) + window.detektumResults.render(r);
      },
      onError: (error) => {
        document.getElementById('room-result-actions').hidden = false;
        const host = document.getElementById('room-result-content'),
          status = host.querySelector('[data-result-status]');
        if (status) status.textContent = error.message;
        else host.innerHTML = '<p class="error" role="alert">' + escape(error.message) + '</p>';
      },
    });
  }

  function showCaseDossier(item){
    const canReplay=!!account?.id&&item.id===demoId;
    const replay=canReplay?'<button class="player-onboarding-replay" type="button" data-action="replay-onboarding" data-id="window-case">Повторить онбординг</button>':'';
    showDialog(item.title,replay+caseDetails(item,data.games,account));
    if(canReplay)dialog.dataset.caseId=item.id;
  }
  function openWitnessDossier(){
    const item=data?.products?.find(p=>p.id===demoId);
    if(account?.id&&item){showCaseDossier(item);return dialog.open&&dialog.dataset.caseId===demoId;}
    return false;
  }

  async function action(el) {
    const { action, id } = el.dataset;
    switch (action) {
      case 'rate-case': {
        if (!requireLogin()) return;
        const game = data.games.find((g) => g.id === id && g.state === 'finished' && g.game_start_time);
        if (!game) return;
        showDialog('Отзыв: ' + game.title, '<section class="case-feedback case-feedback-dialog"></section>');
        return showCaseFeedback(dialog.querySelector('.case-feedback'), api, id, false, true, () => reload().catch(() => {}));
      }
      case 'reset-library':
        libraryFilter = 'all'; librarySearch = '';
        document.getElementById('library-search').value = '';
        return renderLibrary(document, data, libraryFilter, librarySearch);
      case 'game-details': {
        const game = data.games.find(g => g.id === id);
        if (game) showDialog('Игра команды', '<p>' + escape(game.title) + '</p><dl class="run-facts"><div><dt>Команда</dt><dd>' + escape(game.team_name) + '</dd></div><div><dt>Статус</dt><dd>' + escape(statuses[game.state]) + '</dd></div><div><dt>Время в игре</dt><dd>' + time(game.elapsed_seconds || 0) + '</dd></div></dl><div class="actions">' + gameActions(game) + '</div>');
        return;
      }
      case 'room-result':
        return loadRoomResult();
      case 'team':
        return showTeam(id);
      case 'invite':
        return invite(id);
      case 'history':
        return showHistory();
      case 'cabinet-result':
        return cabinetResult();
      case 'more-history':
        document.getElementById('history-body').dataset.limit =
          Number(document.getElementById('history-body').dataset.limit || 10) + 10;
        return renderHistory(document, data.games, data.products);
      case 'reset-history':
        for (const id of ['status-filter', 'game-filter', 'role-filter'])
          document.getElementById(id).value = '';
        return renderHistory(document, data.games, data.products);
      case 'close':
        return dialog.close();
      case 'account':
        if (account && !openSection('/account')) location.href = '/account';
        return;
      case 'new-game':
        return newGame(id);
      case 'join':
        if (requireLogin()) showDialog('Войти по приглашению', joinForm());
        return;
      case 'finish':
        return showDialog('Завершить расследование?', finishForm(id));
      case 'case': {
        const item = data.products.find((p) => p.id === id);
        if(item)showCaseDossier(item);
        return;
      }
      case 'replay-onboarding': {
        if(!account?.id||id!==demoId||!dialog.open||dialog.dataset.caseId!==demoId)return;
        dialog.close();
        el.remove();
        onboarding.requestReplay(account.id);
        libraryFilter='all';librarySearch='';
        if(route==='/profile')paintProfile(data);
        else if(!openSection('/profile'))onboarding.clear();
        return;
      }
      case 'purchase-interest': {
        const item = data.products.find(p => p.id === id && !p.owned && p.price > 0);
        if (item) showDialog('Купить дело', purchaseInterest(item));
        return;
      }
      case 'checkout':
      case 'bundle': {
        if (!requireLogin()) return;
        const isBundle = action === 'bundle';
        const item = (isBundle ? data.bundles : data.products).find((p) => p.id === id);
        if (item) showDialog('Покупка дела', checkout(item, isBundle, localMode));
        return;
      }
      case 'password': {
        const input = el.closest('form').elements[id];
        const reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        el.textContent = reveal ? 'Скрыть' : 'Показать';
        el.setAttribute('aria-label', el.textContent + ' пароль');
        return;
      }
      case 'retry-section':
        return openSection(route, false);
      case 'reset-search':
        catalogFilter = 'all';
        catalogSearch = '';
        document.getElementById('catalog-search').value = '';
        return applyFilters();
      case 'logout':
        await api('/logout', {});
        sectionEpoch++; snapshots.clear(); sectionRequests.clear(); account = null;
        window.gameSession.clear();
        location.href = links.login;
        return;
      case 'enter':
        return enter(id);
      case 'pause':
        await api('/games/' + id + '/control', { action: 'pause' });
        dialog.close();
        await reload();
        toast('Игра на паузе. Оставшееся время сохранено');
        return;
      case 'result':
        return result(id);
    }
  }

  window.addEventListener('pageshow', event => {
    if (!event.persisted || !sectionViews.has(route)) return;
    departed = false;
    sectionEpoch++;
    account = null;
    initialize();
  });
  window.addEventListener('popstate', () => {
    if (location.pathname === route) return;
    if (!openSection(location.pathname, false)) location.reload();
  });
  document.addEventListener('click', (event) => {
    const section = event.target.closest('a[data-cabinet-link]');
    if (section && !event.defaultPrevented && (!event.button || event.button === 0)
      && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
      && openSection(section.getAttribute('href'))) {
      event.preventDefault();
      return;
    }
    const el = event.target.closest('[data-action]');
    if (el && !el.disabled) {
      el.disabled = true;
      action(el)
        .catch((error) => toast(error.message))
        .finally(() => {
          el.disabled = false;
        });
    }
    const libraryTab = event.target.closest('[data-library-filter]');
    if (libraryTab) {
      libraryFilter = libraryTab.dataset.libraryFilter;
      renderLibrary(document, data, libraryFilter, librarySearch);
    }
    const tab = event.target.closest('[data-filter]');
    if (tab) {
      catalogFilter = tab.dataset.filter;
      applyFilters();
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'library-search') {
      librarySearch = event.target.value;
      return renderLibrary(document, data, libraryFilter, librarySearch);
    }
    if (event.target.name === 'email' && event.target.closest('[data-form="account"]')) {
      const form = event.target.closest('form'), changed = event.target.value.trim().toLowerCase() !== account.email;
      form.querySelector('[data-email-confirmation]').hidden = !changed;
      form.elements.current_password.required = changed;
    }
    const profileForm = event.target.closest('[data-form="account"]');
    if (profileForm) {
      const dirty = ['username','city','email','phone','telegram','vk'].some(key => profileForm.elements[key].value !== String(account[key] || ''));
      profileForm.querySelector('[data-profile-status]').textContent = dirty ? 'Есть несохранённые изменения' : '';
    }
    if (event.target.id !== 'catalog-search') return;
    catalogSearch = event.target.value;
    applyFilters();
  });
  document.addEventListener('change', (event) => {
    if (['status-filter', 'game-filter', 'role-filter'].includes(event.target.id))
      renderHistory(document, data.games, data.products);
    if (event.target.name === 'product_id' && event.target.type === 'radio')
      updateRoomSelection(dialog, data, event.target.value);
  });

  async function submitForm(form, message) {
    const values = Object.fromEntries(new window.FormData(form));
    const kind = form.dataset.form;
    switch (kind) {
      case 'register':
      case 'login': {
        if (kind === 'register') {
          values.accept_terms = form.elements.accept_terms.checked;
          values.accept_personal = form.elements.accept_personal.checked;
          values.accept_marketing = form.elements.accept_marketing.checked;
        }
        if (window.demoAttribution?.visit) values.visit = window.demoAttribution.visit;
        const response = await api('/' + kind, values);
        account = response.account;
        const next = demoRequested ? demoProfilePath : safeNext(params.get('next'));
        if(kind==='register')markNewPlayer(window,account?.id,next,params);
        else clearPendingNewPlayer(window);
        location.href = next;
        break;
      }
      case 'forgot': {
        const response = await api('/forgot-password', values);
        const reset = response.reset_url
          ? `<br><a href="${escape(response.reset_url)}">Открыть ссылку восстановления</a>`
          : '';
        message.innerHTML = `<p class="notice">${escape(response.message)}${reset}</p>`;
        break;
      }
      case 'reset': {
        values.token = location.hash.slice(1);
        await api('/reset-password', values);
        const login = new URL(links.login, location.origin);
        login.searchParams.set('reset', 'success');
        location.href = login.pathname + login.search;
        break;
      }
      case 'account-marketing': {
        const response = await api('/account/marketing', {granted: form.elements.accept_marketing.checked, consent_version: values.consent_version}, 'PATCH');
        account = response.account;
        snapshots.clear();
        await reload();
        toast('Настройки рекламных сообщений сохранены');
        break;
      }
      case 'account':
      case 'account-details':
      case 'account-security': {
        const response = await api('/account', values, 'PATCH');
        account = response.account;
        snapshots.clear();
        dialog.close();
        await reload();
        renderNav();
        toast('Данные аккаунта сохранены');
        break;
      }
      case 'checkout':
        values.confirm_local = form.elements.confirm_local.checked;
        values.request_key = form.dataset.requestKey;
        await api('/orders', values);
        dialog.close();
        await reload();
        toast('Дело добавлено в библиотеку');
        break;
      case 'new-game': {
        values.request_key = form.dataset.requestKey;
        try {
          launch(await api('/games', values));
        } catch (error) {
          if (error.status === 409) {
            const updated = await api('/profile').catch(() => null);
            const current = currentRoom(updated?.games, values.product_id);
            if (current) {
              data = updated;
              return showDialog('Ваша комната', roomRecovery(current));
            }
          }
          throw error;
        }
        break;
      }
      case 'join': {
        const invitation = new URL(values.invite_url);
        if (invitation.pathname !== '/room' || !invitation.hash)
          throw new Error('Вставьте полную ссылку комнаты');
        if (invitation.origin !== location.origin) {
          location.href = invitation.href;
          return;
        }
        await joinRoom(invitation.hash.slice(1));
        break;
      }
      case 'finish':
        await api('/games/' + values.run_id + '/control', { action: 'finish', confirmed: true });
        dialog.close();
        await reload();
        location.href = resultPath(values.run_id);
    }
  }

  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!form.dataset.form) return;
    event.preventDefault();
    const submit = form.querySelector('[type=submit]');
    if (submit.disabled) return;
    submit.disabled = true;
    const message = form.querySelector('.form-message');
    message.innerHTML = '';
    try {
      await submitForm(form, message);
    } catch (error) {
      const login =
        error.status === 401 &&
        ['new-game', 'checkout', 'account', 'account-details', 'account-security', 'account-marketing', 'finish'].includes(
          form.dataset.form,
        )
          ? `<a href="${escape(links.login)}">Войти снова</a>`
          : '';
      message.innerHTML = `<p class="error">${escape(error.message)}</p>${login}`;
      message.scrollIntoView?.({ block: 'nearest' });
    } finally {
      submit.disabled = false;
    }
  });

  async function joinRoom(invite_token) {
    const body = { invite_token };
    if (window.demoAttribution?.disabled) body.disable_metrics = true;
    launch(await api('/invite/join', body));
  }

  async function openPage(payload) {
    if (authRoute) {
      if (demoRequested && account && ['register', 'login'].includes(authRoute)) {
        window.demoAttribution?.track('demo_return');
        location.replace(demoProfilePath);
        return;
      }
      if (authRoute === 'forgot') localMode = (await api('/catalog')).local_mode;
      content.innerHTML = authPage(authRoute, demoRequested, links, localMode);
      if (authRoute === 'register') window.demoAttribution?.track('register_view');
      if (params.get('reset') === 'success') toast('Пароль изменён. Войдите с новым паролем');
      return;
    }
    switch (route) {
      case '/profile':
      case '/history':
      case '/account':
      case '/result':
        if (route === '/profile' && location.hash === '#my-games') {
          location.replace('/history');
          return;
        }
        if (!account) {
          location.replace(
            demoRequested
              ? links.login
              : '/account-login?next=' + encodeURIComponent(location.pathname + location.search),
          );
          return;
        }
        if (route === '/result') {
          await cabinetResult();
          break;
        }
        await loadProfile(payload);
        if (params.get('join') === '1') showDialog('Войти по приглашению', joinForm());
        break;
      case '/room': {
        const invite_token = location.hash.slice(1);
        if (!invite_token) {
          content.innerHTML = `<header class="cabinet-heading"><div><h1>Войти по приглашению</h1><p class="muted">${params.get('session') === 'expired' ? 'Сеанс игры завершился. Откройте приглашение снова или вставьте ссылку ниже.' : 'Вставьте ссылку, которую отправил создатель комнаты. Регистрация для участия не нужна.'}</p></div></header><section class="account-section">${joinForm()}</section>`;
          return;
        }
        await joinRoom(invite_token);
        break;
      }
      case '/room-result':
        return loadRoomResult();
      case '/room-finished':
        content.innerHTML = `<section class="welcome catalog-welcome">
          <span class="eyebrow">Дело закрыто</span><h1>Расследование завершено</h1>
          <p class="muted">Вход в эту комнату закрыт. Чтобы пройти дело ещё раз, создайте новую комнату с доступной попыткой.</p>
          <a class="button" href="${account ? '/profile' : '/catalog'}">${account ? 'В личный кабинет' : 'Выбрать дело'}</a>
        </section>`;
        break;
      case '/catalog':
        return loadCatalog(payload);
      default:
        location.replace('/profile');
    }
  }

  async function initialize() {
    document.body.classList.add('player-booting');
    const pageTitle =
      { register: 'Регистрация', login: 'Вход', forgot: 'Восстановление доступа', reset: 'Новый пароль' }[
        authRoute
      ] || 'Личный кабинет';
    document.title =
      ({
        '/history': 'История расследований',
        '/account': 'Мой профиль',
        '/result': 'Разбор расследования',
        '/catalog': 'Каталог дел',
      }[route] || pageTitle) + ' — Детектум';
    const loading = authRoute === 'register' ? 'Открываем регистрацию…' : 'Открываем архив…';
    content.innerHTML = `<div class="loading" role="status">${loading}</div>`;
    renderNav();
    try {
      let payload;
      try {
        if (['/profile', '/history', '/account'].includes(route)) {
          payload = await profileRequest(); // /profile already authenticates the same cookie.
        } else if (route === '/catalog') {
          payload = await catalogRequest();
        } else {
          payload = await api('/session');
        }
        account = payload.account || null;
        localMode = payload.local_mode;
      } catch (error) {
        if (error.status !== 401) throw error;
        account = null;
      }
      renderNav();
      await openPage(payload);
      if (account && ['/profile', '/history'].includes(route)) startUpdates();
      if (account && route === '/catalog') {
        const owner = account.id;
        window.requestIdleCallback?.(() => {
          if (departed || account?.id !== owner || snapshots.has('overview')) return;
          loadSnapshot('/profile').then(p => {
            if (account?.id === owner && p.account?.id === owner) remember('/profile', p);
          }).catch(() => {});
        });
      }
    } catch (error) {
      if (error.code === 'ROOM_FINISHED') {
        window.gameSession.clear();
        location.replace('/room-finished');
        return;
      }
      const target = authRoute === 'register' ? 'регистрацию' : authRoute ? 'форму входа' : 'кабинет';
      content.innerHTML = `<section class="empty" role="alert">
        <h2>Не удалось открыть ${target}</h2><p>${escape(error.message)}</p>
        <button class="button" type="button" id="retry-load">Повторить</button>
      </section>`;
      document.getElementById('retry-load').onclick = initialize;
    } finally {
      // Keep the neutral shell while navigating to the login or another route.
      if (!content.firstElementChild?.classList.contains('loading')) {
        document.body.classList.remove('player-booting');
        document.documentElement?.classList.remove('app-first-paint');
      }
    }
  }

  function safeNext(raw) {
    try {
      const u = new URL(raw || '/profile', 'https://detektum.invalid');
      if (
        u.origin === 'https://detektum.invalid' &&
        ['/profile', '/catalog', '/account', '/history', '/result'].includes(u.pathname)
      )
        return u.pathname + u.search;
    } catch {}
    return '/profile';
  }
  async function cabinetResult() {
    stopResultWatch?.();
    const id = params.get('game');
    if (!id) throw new Error('Откройте результат из истории расследований');
    document.body.classList.add('cabinet-page');
    content.innerHTML = `<header class="cabinet-heading"><div><span class="eyebrow">История расследований</span><h1>Разбор расследования</h1></div><a class="button secondary" href="/history">К истории</a></header><section class="panel result-page"><div id="cabinet-result-content" role="status">Загружаем результат…</div><button class="button secondary" data-action="cabinet-result" hidden id="result-retry">Обновить результат</button></section><section id="case-feedback" class="panel case-feedback" hidden aria-label="Оценка расследования"></section>`;
    content.innerHTML = cabinetFrame('my-games', content.innerHTML);
    showCaseFeedback(document.getElementById('case-feedback'), api, id, location.hash === '#case-feedback');
    stopResultWatch = window.detektumResults.watch({
      load: () => api('/games/' + encodeURIComponent(id) + '/result'),
      isActive: () => !departed && route === '/result',
      onResult: (value) => {
        const host = document.getElementById('cabinet-result-content');
        if (value.announcement_only) {
          host.innerHTML =
            '<h2>Расследование завершено</h2><p>Дождитесь объявления результатов организатором.</p>';
        } else {
          host.classList.add('result-screen');
          host.innerHTML = completedCabinet(value, { signedIn: true }) + waitingCabinet(value, { signedIn: true }) + window.detektumResults.render(value);
          if (value.scoring?.fee != null || value.run?.score != null) markResultRead(id);
        }
        document.getElementById('result-retry').hidden = !(value.scoring?.fee == null && !value.cancelled);
      },
      onError: (error) => {
        document.getElementById('cabinet-result-content').innerHTML =
          '<p class="error">' + escape(error.message) + '</p>';
        document.getElementById('result-retry').hidden = false;
      },
    });
  }
  function updateClocks() {
    window.clearTimeout(clockTimer);
    const clocks = document.querySelectorAll('[data-remaining]');
    for (const node of clocks) {
      const seconds = Math.max(
        0,
        Number(node.dataset.remaining) -
          (node.dataset.roomState === 'running'
            ? Math.floor((Date.now() - Number(node.dataset.snapshot)) / 1000)
            : 0),
      );
      const m = Math.floor(seconds / 60),
        s = String(seconds % 60).padStart(2, '0');
      node.textContent = m + ' мин ' + s + ' сек';
    }
    if (clocks.length && !departed) clockTimer = window.setTimeout(updateClocks, 1000);
  }
  async function refreshCabinet() {
    if (departed || document.hidden || dialog.open || waitingSection || !data || !account) return;
    const path = route, epoch = sectionEpoch, expectedId = account.id;
    try {
      const latest = await profileRequest(path);
      if (epoch !== sectionEpoch || departed) return;
      if (latest.account?.id !== expectedId) { resetPrivateSection(); return; }
      remember(path, latest);
      const changed =
        JSON.stringify(latest.games.map((g) => [g.id, g.state])) !==
        JSON.stringify(data.games.map((g) => [g.id, g.state]));
      data = latest;
      if (route === '/profile') {
        if (changed && !document.activeElement?.matches?.('input,select,textarea,button')) {
          content.innerHTML = profile(data, demoRequested);
          renderLibrary(document, data, libraryFilter, librarySearch);
          onboarding.display({route,accountId:account?.id,params,hasGames:!!data.games.length,featuredWitness:libraryFeature(data).product?.id===demoId});
          updateClocks();
        } else {
          const notice = document.getElementById('result-notices');
          if (notice) notice.innerHTML = resultNotice(data.games);
          const byId = new Map(data.games.map((g) => [g.id, g]));
          for (const node of document.querySelectorAll('[data-remaining]')) {
            const g = byId.get(node.closest('[data-room-card]').dataset.roomCard);
            if (g) {
              node.dataset.remaining = g.remaining_seconds;
              node.dataset.roomState = g.state;
              node.dataset.snapshot = Date.now();
            }
          }
        }
      } else if (route === '/history' && document.getElementById('history-body'))
        renderHistory(document, data.games, data.products);
    } catch (error) {
      if (error.status === 401 && epoch === sectionEpoch && !departed) resetPrivateSection();
    }
  }
  function startUpdates() {
    window.clearTimeout(refreshTimer);
    const epoch = sectionEpoch;
    const next = async () => {
      await refreshCabinet();
      if (!departed && epoch === sectionEpoch) refreshTimer = window.setTimeout(next, 30000);
    };
    refreshTimer = window.setTimeout(next, 30000);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && account && ['/profile', '/history'].includes(route)) refreshCabinet();
  });
  async function showTeam(id) {
    showDialog('Команда комнаты', '<p role="status">Загружаем участников…</p>');
    dialog.dataset.team = id;
    const load = async () => {
      try {
        const team = await api('/games/' + encodeURIComponent(id) + '/participants');
        if (!dialog.open || dialog.dataset.team !== id) return;
        renderTeam(id, team);
      } catch (error) {
        if (dialog.open && dialog.dataset.team === id) toast(error.message);
      }
      if (!departed && dialog.open && dialog.dataset.team === id) teamTimer = window.setTimeout(load, 10000);
    };
    await load();
  }
  function renderTeam(id, team) {
    const self = team.members.find((m) => m.self);
    dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">Команда комнаты</h2><button class="dialog-close" type="button" data-action="close" aria-label="Закрыть">×</button></div><ul class="room-members">${team.members.map((m) => `<li><div><strong>${escape(m.username)}${m.self ? ' · вы' : ''}</strong><small>${m.is_owner ? 'Создатель комнаты' : 'Участник'}</small></div><span class="status ${m.ready ? 'ready' : ''}">${m.ready ? 'Готов к началу' : 'Готовность не отмечена'}</span></li>`).join('')}</ul>${team.can_ready && self ? `<label class="check"><input type="checkbox" id="team-ready" ${self.ready ? 'checked' : ''}><span>Я готов к началу расследования</span></label>` : ''}<p class="muted">Здесь показаны участники с аккаунтами. Друзья могут играть без регистрации. Договоритесь о старте и с теми, кто вошёл без аккаунта.</p><div class="actions">${button('Пригласить друзей', 'invite', id, true)}</div>`;
  }
  document.addEventListener('change', async (event) => {
    if (event.target.id !== 'team-ready') return;
    const id = dialog.dataset.team;
    event.target.disabled = true;
    try {
      const team = await api(
        '/games/' + encodeURIComponent(id) + '/readiness',
        { ready: event.target.checked },
        'PUT',
      );
      if (dialog.open && dialog.dataset.team === id) {
        renderTeam(id, team);
        document.getElementById('team-ready')?.focus();
      }
    } catch (error) {
      event.target.disabled = false;
      event.target.checked = !event.target.checked;
      toast(error.message);
    }
  });
  dialog.addEventListener('close', () => {
    if(!dialog.open){dialog.dataset.caseId='';dialog.querySelector?.('.player-onboarding-replay')?.remove();}
    dialog.dataset.team = '';
    window.clearTimeout(teamTimer);
  });

  return initialize();
}
