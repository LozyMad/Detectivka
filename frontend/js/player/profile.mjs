import { button, date, escape, money, statuses, time } from './ui.mjs';
import { library, libraryFeature } from './library.mjs?v=cabinet20261225-witness-dossier-short1';
import { resultState, resultNotice, statistics, orders } from './cabinet.mjs';
import { gameActions } from './rooms.mjs?v=cabinet20261219';
import { accountForm, accountPasswordForm, accountMarketingForm } from './auth.mjs?v=cabinet20261219-centered5';
import { canReview } from './feedback.mjs?v=cabinet20261219';

function historyEntry(game, products) {
  const finished = game.state === 'finished';
  const started = !!game.game_start_time;
  const product = products.find(p => p.id === game.product_id);
  const fee = !finished ? '' : !started ? 'Не запускалась' : game.scoring?.fee ?? game.score ?? resultState(game).label;
  const main = finished ? button('Результат', 'result', game.id, true)
    : button(game.state === 'pending' ? 'Открыть комнату' : 'Вернуться в дело', 'enter', game.id);
  const review = canReview(game) ? button(game.feedback ? 'Отзыв сохранён' : 'Оценить дело', 'rate-case', game.id, true)
    : !finished ? button('Управление', 'game-details', game.id, true) : '';
  return `<li class="history-entry"><img class="history-cover" src="${escape(product?.cover || '/assets/landing/detectum-upcoming-cover-v1.webp')}" alt="" loading="lazy">
    <div class="history-entry-main"><h3>${escape(game.title)}</h3><p>${escape(game.team_name)} <span>·</span> ${game.created_at ? date(game.created_at) : ''}</p>
      <span class="status ${escape(game.state)}">${statuses[game.state] || escape(game.state)}</span></div>
    <div class="history-entry-result">${fee !== '' ? `<strong>${escape(fee)}</strong><small>${finished && started && (game.scoring?.fee != null || game.score != null) ? 'гонорар за дело' : finished && started ? 'результат появится здесь' : 'попытка сохранена'}</small>` : `<span class="muted">${time(game.elapsed_seconds || 0)} в игре</span>`}</div>
    <div class="history-entry-actions">${main}${review}</div></li>`;
}

export function renderHistory(document, games, products = []) {
  const status = document.getElementById('status-filter').value;
  const product = document.getElementById('game-filter').value;
  const roleFilter = document.getElementById('role-filter')?.value || '';
  const limit = Number(document.getElementById('history-body').dataset.limit || 10);
  const filtered = games.filter(g => (!status || g.state === status || resultState(g)?.id === status) && (!product || g.product_id === product) && (!roleFilter || (roleFilter === 'owner') === !!g.is_owner));
  document.getElementById('history-body').innerHTML = filtered.length ? filtered.slice(0,limit).map(g => historyEntry(g, products)).join('')
    : `<li class="empty"><h3>${games.length ? 'Таких прохождений пока нет' : 'Ваш архив ещё пуст'}</h3><p>${games.length ? 'Выберите другой фильтр.' : 'Здесь появятся ваши команды, результаты и отзывы после первой игры.'}</p><a class="button secondary" href="/profile">Выбрать дело</a></li>`;
  const more = document.getElementById('history-more');
  if (more) more.hidden = filtered.length <= limit;
}

function navigation(selected = 'my-library') {
  const icons = [
    '<path d="M4 5h6v15H4zM14 5h6v15h-6zM4 9h6M14 9h6"/>',
    '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    '<path d="M3 11a9 9 0 1 1 2.5 7M3 4v7h7M12 7v5l3 2"/>',
    '<circle cx="12" cy="8" r="4"/><path d="M4 22v-2a8 8 0 0 1 16 0v2"/>',
  ];
  return `<nav class="cabinet-nav" aria-label="Личный кабинет">${[['my-library','Библиотека'],['catalog','Каталог'],['my-games','История'],['account-settings','Профиль']].map(([id,label],i) => `<a href="${({'my-library':'/profile',catalog:'/catalog','my-games':'/history','account-settings':'/account'})[id]}" data-cabinet-link="${id}" ${id === selected ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${icons[i]}</svg><span>${label}</span></a>`).join('')}
    <a class="cabinet-help" href="/how-to-play"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.2 2.4c-.7.3-.7.9-.7 1.6M12 16.5h.01"/></svg><span>Как играть</span></a></nav>`;
}

export function cabinetFrame(selected, body) {
  return `<div class="cabinet-layout">${navigation(selected)}<div class="cabinet-workspace cabinet-panel">${body}</div></div>`;
}

export function profile(data, demoRequested) {
  const feature = libraryFeature(data);
  const others = data.games.filter(g => g.state !== 'finished' && g.id !== feature.game?.id);
  const additional = others.length ? `<details class="additional-rooms"><summary>Другие текущие комнаты · ${others.length}</summary>${others.map(g => `<article class="additional-room"><h3>${escape(g.title)}</h3><p class="muted">${escape(g.team_name)}</p><div class="actions">${gameActions(g)}</div></article>`).join('')}</details>` : '';
  return `<h1 class="sr-only">Кабинет игрока</h1>` + cabinetFrame('my-library', library(data, demoRequested) + additional + `<div id="result-notices" aria-live="polite">${resultNotice(data.games)}</div>`);
}

export function historyPage(data) {
  const options = [...new Map(data.games.map(g => [g.product_id,g.title])).entries()].map(([id,title]) => `<option value="${escape(id)}">${escape(title)}</option>`).join('');
  return cabinetFrame('my-games', `<section id="my-games" class="scroll-target"><div class="section-heading"><h1>История игр</h1></div><div class="history-toolbar"><p>Ваши команды, результаты и впечатления.</p><details class="history-filters"><summary>Фильтры</summary><div class="filters"><label><span>Состояние</span><select id="status-filter"><option value="">Все статусы</option><option value="running">Идёт игра</option><option value="paused">На паузе</option><option value="pending">Ожидает начала</option><option value="ready">Разбор готов</option><option value="checking">На проверке</option><option value="announcement">Ожидает объявления</option><option value="cancelled">Закрыта до старта</option></select></label><label><span>Дело</span><select id="game-filter"><option value="">Все дела</option>${options}</select></label><label><span>Моя роль</span><select id="role-filter"><option value="">Любая</option><option value="owner">Создатель комнаты</option><option value="member">Участник</option></select></label></div></details></div><ol id="history-body" class="history-list" data-limit="10" aria-label="Прохождения"></ol><button type="button" class="button secondary" data-action="more-history" id="history-more" hidden>Показать ещё</button><p class="muted form-hint">Отзыв о деле и результат проверки ответов сохраняются отдельно.</p></section>`);
}

export function accountStatistics(data) {
  return data.stats ? statistics(data) : '<p class="muted" role="status">Загружаем результаты…</p>';
}

export function accountOrders(data) {
  return Array.isArray(data.orders) ? orders(data) || '<p class="muted">Покупок пока нет.</p>'
    : '<p class="muted" role="status">Загружаем покупки…</p>';
}

export function accountPage(data) {
  const initials = data.account.username.trim().split(/\s+/).slice(0,2).map(part => [...part][0]).join('').toLocaleUpperCase('ru');
  return cabinetFrame('account-settings', `<section id="account-settings" class="profile-page">
    <div class="section-heading"><h1>Мой профиль</h1></div>
    <div class="profile-account-banner"><span class="profile-account-avatar" aria-hidden="true">${escape(initials || 'Д')}</span><div class="profile-account-name"><strong>${escape(data.account.username)}</strong><p>${escape(data.account.email)}</p></div><a class="profile-data-note" href="/player-privacy.html" target="_blank" rel="noopener"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/></svg><span>Данные профиля<br>не публикуются</span></a></div>
    <div class="profile-settings-layout"><div class="profile-form-card">${accountForm(data.account)}</div>
      <aside class="profile-sidebar" aria-label="Настройки аккаунта">
        <details class="profile-side-card"><summary><span>Пароль и безопасность</span></summary><div class="profile-side-content">${accountPasswordForm(data.account)}</div></details>
        <details class="profile-side-card"><summary><span>Новости и предложения</span></summary><div class="profile-side-content">${accountMarketingForm(data.account)}</div></details><details class="profile-side-card"><summary><span>Результаты расследований</span></summary><div class="profile-side-content" id="account-statistics">${accountStatistics(data)}</div></details>
        <details class="profile-side-card"><summary><span>История покупок</span></summary><div class="profile-side-content" id="account-orders">${accountOrders(data)}</div></details>
        <div class="profile-signout">${button('Выйти из аккаунта','logout','',true)}</div>
      </aside>
    </div></section>`);
}
