import { accountForm, accountNav, authLinks, authPage, demoId, demoProfilePath } from './auth.mjs';
import { bundles, caseDetails, catalog, checkout, renderCatalog } from './library.mjs';
import { profile, renderHistory } from './profile.mjs';
import {
  creationDialog,
  currentRoom,
  finishForm,
  joinForm,
  roomRecovery,
  updateRoomSelection,
} from './rooms.mjs';
import { button, escape, field } from './ui.mjs';

export function startPlayer(window) {
  const { document, location } = window;
  const content = document.getElementById('content');
  const dialog = document.getElementById('player-dialog');
  const nav = document.getElementById('account-nav');
  const params = new URLSearchParams(location.search);
  const demoRequested = params.get('demo') === demoId;
  const links = authLinks(demoRequested, window.demoAttribution);
  const route = location.pathname;
  const authRoute = {
    '/register': 'register',
    '/account-login': 'login',
    '/forgot-password': 'forgot',
    '/reset-password': 'reset',
  }[route];
  let account = null;
  let data;
  let catalogFilter = 'all';
  let catalogSearch = '';
  let localMode = false;
  let toastTimer, stopResultWatch, stopRoomResultWatch;

  dialog.addEventListener('close', () => stopResultWatch?.());
  window.addEventListener('pagehide', () => {
    stopResultWatch?.();
    stopRoomResultWatch?.();
  });

  function toast(message) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.classList.remove('show'), 6000);
  }

  async function api(path, body, method) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await window.fetch('/api/player' + path, {
        method: method || (body ? 'POST' : 'GET'),
        credentials: 'same-origin',
        cache: 'no-store',
        headers: body ? { 'Content-Type': 'application/json' } : {},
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
  }
  function showDialog(title, body) {
    stopResultWatch?.();
    dialog.classList.remove('result-dialog');
    dialog.innerHTML = `<div class="dialog-heading"><h2 id="dialog-title">${escape(title)}</h2>
      <button class="dialog-close" type="button" data-action="close" aria-label="Закрыть">×</button></div>${body}`;
    if (!dialog.open) dialog.showModal();
  }

  function applyFilters() {
    renderCatalog(document, data.products, catalogFilter, catalogSearch);
  }

  async function loadProfile() {
    data = await api('/profile');
    account = data.account;
    localMode = data.local_mode;
    renderNav();
    content.innerHTML = profile(data, demoRequested);
    renderHistory(document, data.games);
    applyFilters();
  }

  async function loadCatalog() {
    data = await api('/catalog');
    localMode = data.local_mode;
    const signup = account ? '' : `<a class="button" href="${escape(links.register)}">Создать аккаунт</a>`;
    const notice = localMode
      ? '<p class="notice">Локальная витрина: покупки проходят без списания денег.</p>'
      : '';
    content.innerHTML =
      `<section class="welcome catalog-welcome">
      <span class="eyebrow">Архив расследований</span>
      <h1>Выберите историю. Соберите команду. Найдите то, что другие упустили.</h1>${signup}
    </section>` +
      bundles(data) +
      catalog() +
      notice;
    applyFilters();
  }

  async function reload() {
    if (route === '/profile') await loadProfile();
    else if (route === '/catalog') await loadCatalog();
  }

  function requireLogin() {
    if (account) return true;
    location.href = demoRequested
      ? links.login
      : '/account-login?next=' + encodeURIComponent(route === '/catalog' ? '/catalog' : '/profile');
    return false;
  }

  async function newGame(id) {
    if (!requireLogin()) return;
    data = await api('/profile');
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
    if (game?.state === 'paused' && game.is_owner)
      await api('/games/' + id + '/control', { action: 'resume' });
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
    dialog.close();
    if (route !== '/profile') {
      location.href = '/profile#my-games';
      return;
    }
    await loadProfile();
    document.getElementById('my-games').scrollIntoView({ block: 'start' });
    document.getElementById('history-heading').focus({ preventScroll: true });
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
          window.detektumResults.render(r) +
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
      '<section class="room-result-page"><span class="eyebrow">' +
      (test ? 'Тестовая комната' : 'Дело закрыто') +
      '</span><h1 id="room-result-heading">Расследование завершено</h1><div id="room-result-content"><p role="status">Загружаем…</p></div><div class="actions" id="room-result-actions" hidden><button class="button secondary" type="button" data-action="room-result">Обновить результат</button><a class="button" href="' +
      back +
      '">' +
      (test ? 'В тестовую комнату' : account ? 'В кабинет' : 'Выбрать дело') +
      '</a></div></section>';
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
          document.body.classList.add('house-announcement');
          document.title = 'Расследование завершено — Детектум';
          content.innerHTML =
            '<section class="room-result-page"><h1>Расследование завершено</h1><p class="muted">Детективы, дождитесь объявления результатов организатором.</p></section>';
          return;
        }
        document.getElementById('room-result-heading').textContent = individual
          ? 'Оценка ответов'
          : 'Гонорар за расследование';
        document.getElementById('room-result-actions').hidden = false;
        document.getElementById('room-result-content').innerHTML = window.detektumResults.render(r);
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

  async function action(el) {
    const { action, id } = el.dataset;
    switch (action) {
      case 'room-result':
        return loadRoomResult();
      case 'invite':
        return invite(id);
      case 'history':
        return showHistory();
      case 'close':
        return dialog.close();
      case 'account':
        if (account) showDialog('Данные аккаунта', accountForm(account, data?.stats));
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
        if (item) showDialog(item.title, caseDetails(item, data.games, account));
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
      case 'reset-search':
        catalogFilter = 'all';
        catalogSearch = '';
        document.getElementById('catalog-search').value = '';
        return applyFilters();
      case 'logout':
        await api('/logout', {});
        window.gameSession.clear();
        location.href = links.login;
        return;
      case 'enter':
        return enter(id);
      case 'pause':
        await api('/games/' + id + '/control', { action: 'pause' });
        await reload();
        toast('Игра на паузе. Оставшееся время сохранено');
        return;
      case 'result':
        return result(id);
    }
  }

  document.addEventListener('click', (event) => {
    const el = event.target.closest('[data-action]');
    if (el && !el.disabled) {
      el.disabled = true;
      action(el)
        .catch((error) => toast(error.message))
        .finally(() => {
          el.disabled = false;
        });
    }
    const tab = event.target.closest('[data-filter]');
    if (tab) {
      catalogFilter = tab.dataset.filter;
      applyFilters();
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id !== 'catalog-search') return;
    catalogSearch = event.target.value;
    applyFilters();
  });
  document.addEventListener('change', (event) => {
    if (['status-filter', 'game-filter'].includes(event.target.id)) renderHistory(document, data.games);
    if (event.target.name === 'product_id' && event.target.type === 'radio')
      updateRoomSelection(dialog, data, event.target.value);
  });

  async function submitForm(form, message) {
    const values = Object.fromEntries(new window.FormData(form));
    const kind = form.dataset.form;
    switch (kind) {
      case 'register':
      case 'login': {
        if (kind === 'register') values.accept_terms = form.elements.accept_terms.checked;
        if (window.demoAttribution?.visit) values.visit = window.demoAttribution.visit;
        const response = await api('/' + kind, values);
        account = response.account;
        const next = params.get('next');
        location.href = demoRequested
          ? demoProfilePath
          : ['/catalog', '/profile'].includes(next)
            ? next
            : '/profile';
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
      case 'account': {
        const response = await api('/account', values, 'PATCH');
        account = response.account;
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
        await result(values.run_id);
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
        error.status === 401 && ['new-game', 'checkout', 'account', 'finish'].includes(form.dataset.form)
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

  async function openPage() {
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
        if (!account) {
          location.replace(demoRequested ? links.login : '/account-login?next=/profile');
          return;
        }
        await loadProfile();
        if (location.hash === '#my-games')
          document.getElementById('my-games').scrollIntoView({ block: 'start' });
        else if (demoRequested) document.getElementById('my-library')?.scrollIntoView?.({ block: 'start' });
        break;
      case '/room': {
        const invite_token = location.hash.slice(1);
        if (!invite_token)
          throw new Error('Откройте полную ссылку приглашения, полученную от создателя комнаты');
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
        return loadCatalog();
      case '/how-to-play':
        content.innerHTML = `
        <article class="guide">
          <span class="eyebrow">Перед первым делом</span>
          <h1>От улики — к версии</h1>
          <ol>
            <li>
              <strong>Создайте аккаунт.</strong>
              В кабинете будут храниться ваши дела и история игр.
            </li>
            <li>
              <strong>Выберите расследование.</strong>
              Начните с бесплатного демо или добавьте полное дело в библиотеку.
            </li>
            <li>
              <strong>Создайте игру.</strong>
              Задайте название комнаты и отправьте ссылку друзьям. Участникам не нужно регистрироваться. После сбора
              команды нажмите «Начать расследование».
            </li>
            <li>
              <strong>Следуйте за уликами.</strong>
              Читайте вводную, ищите адреса, посещайте места, изучайте материалы и собирайте связи на доске
              расследования.
            </li>
            <li>
              <strong>Следите за временем.</strong>
              Создатель игры может поставить её на паузу и продолжить из кабинета. Пауза может длиться сколько угодно.
              Попытка используется только при завершении дела.
            </li>
            <li>
              <strong>Отправьте общие ответы.</strong>
              После подтверждения расследование завершится и откроется экран гонорара. В демо «Время взаймы» ответы
              проверяет ИИ: оценки от 0 до 5 и разбор появятся автоматически. В остальных делах ответы проверяет
              организатор. Гонорар зависит от качества ответов и количества поездок; неверные адреса и повторные
              поездки тоже учитываются. Результаты доступны в личном кабинете после завершения и проверки.
            </li>
          </ol>
          <div class="actions">
            <a class="button" href="/profile">В кабинет</a>
            <a class="button secondary" href="/catalog">Выбрать дело</a>
          </div>
        </article>
        `;
        break;
      default:
        location.replace('/profile');
    }
  }

  async function initialize() {
    const pageTitle =
      { register: 'Регистрация', login: 'Вход', forgot: 'Восстановление доступа', reset: 'Новый пароль' }[
        authRoute
      ] || 'Личный кабинет';
    document.title = pageTitle + ' — Детектум';
    const loading = authRoute === 'register' ? 'Открываем регистрацию…' : 'Открываем архив…';
    content.innerHTML = `<div class="loading" role="status">${loading}</div>`;
    renderNav();
    try {
      try {
        const session = await api('/session');
        account = session.account;
        localMode = session.local_mode;
      } catch (error) {
        if (error.status !== 401) throw error;
        account = null;
      }
      renderNav();
      await openPage();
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
    }
  }

  return initialize();
}
