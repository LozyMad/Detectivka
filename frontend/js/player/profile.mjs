import { button, date, escape, minutes, time } from './ui.mjs';
import { library } from './library.mjs';
import { currentRoom, gameActions } from './rooms.mjs';
import { cover, resultNotice, resultPath, resultState, role, statistics, orders } from './cabinet.mjs';
import { accountForm } from './auth.mjs';
function heading(title, note, actions = '') {
  return `<header class="cabinet-heading"><div><h1>${title}</h1><p class="muted">${note}</p></div>${actions ? '<div class="actions">' + actions + '</div>' : ''}</header>`;
}
function activeCard(g) {
  const remaining = Math.max(0, g.remaining_seconds ?? g.duration_seconds - g.elapsed_seconds);
  const status = {
    pending: 'Комната готова',
    running: 'Расследование идёт',
    paused: 'Расследование на паузе',
  }[g.state];
  return `<article class="panel active-game" data-room-card="${escape(g.id)}"><div class="active-heading"><span class="eyebrow">${status}</span><span class="role-badge">${role(g)}</span></div><h3>${escape(g.title)}</h3><p class="muted">Команда «${escape(g.team_name)}»</p>${g.state === 'pending' ? '<p>Пригласите друзей. Отсчёт начнётся после нажатия «Начать расследование» в комнате.</p>' : `<p class="room-time"><span>Осталось</span> <strong data-remaining="${remaining}" data-room-state="${g.state}" data-snapshot="${Date.now()}">${time(remaining)}</strong></p>`}${g.state === 'paused' ? '<p class="muted">Открытие комнаты сохранит паузу. Продолжить отсчёт можно внутри игры.</p>' : ''}<div class="actions">${gameActions(g)}</div></article>`;
}
function nextCase(p, games) {
  const replay = games.some((g) => g.product_id === p.id && g.state === 'finished' && g.game_start_time);
  return `<section class="panel next-investigation">${cover(p, 'next-poster', true)}<div><span class="eyebrow">${replay ? 'Новое прохождение' : 'Готово к расследованию'}</span><h2>${escape(p.title)}</h2><p>${escape(p.description)}</p><p class="case-meta">${minutes(p.duration_seconds)} · ${p.price === 0 ? 'Бесплатно для всей команды' : 'Дело в вашей библиотеке'}</p><div class="actions">${button(replay ? 'Создать новую комнату' : 'Создать комнату', 'new-game', p.id)}${button('О деле', 'case', p.id, true)}</div><p class="muted">Друзья войдут по ссылке. Вы сами запустите таймер, когда будете готовы.</p></div></section>`;
}
function latestFeedback(games) {
  const game = games.find((g) => g.state === 'finished' && g.game_start_time);
  if (!game) return '';
  return `<section class="panel cabinet-feedback-card" aria-labelledby="cabinet-feedback-title">
    <div><h2 id="cabinet-feedback-title">Оцените пройденное дело</h2>
    <p class="muted">«${escape(game.title)}» · ${escape(game.team_name)}</p></div>
    <div class="actions">${button('Оценить дело', 'rate-case', game.id)}
    <a class="button secondary small" href="/history">Все прохождения</a></div>
  </section>`;
}
export function profile(data) {
  const active = data.games.filter((g) => g.state !== 'finished');
  const priority = { running: 0, pending: 1, paused: 2 };
  active.sort((a, b) => priority[a.state] - priority[b.state]);
  const available = data.products.filter(
    (p) => p.owned && p.attempts_left > 0 && !currentRoom(data.games, p.id),
  );
  const next = active.length ? null : available.find((p) => p.price === 0) || available[0];
  const others = data.products.filter(
    (p) => p.owned && !active.some((g) => g.product_id === p.id) && p.id !== next?.id,
  );
  const current = active.length
    ? `
    <section class="current-rooms">
      <div class="section-heading">
        <h2>${active.length === 1 ? 'Текущая комната' : 'Текущие комнаты'}</h2>
        <a href="/history">Завершённые прохождения</a>
      </div>
      <div class="active-rooms">${active.map(activeCard).join('')}</div>
    </section>`
    : '';
  const otherCases = others.length
    ? `
    <section id="my-library" class="scroll-target">
      <div class="section-heading">
        <h2>${active.length || next ? 'Другие дела в библиотеке' : 'Моя библиотека'}</h2>
        <a class="button secondary small" href="/catalog">Каталог дел</a>
      </div>
      ${library({ ...data, products: others }, false, true)}
    </section>`
    : '<div id="my-library" class="library-shortcut"><a href="/catalog">Выбрать другое расследование в каталоге →</a></div>';
  return (
    heading(
      'Привет, ' + escape(data.account.username),
      active.length ? 'Ваши комнаты и доступные расследования.' : 'Соберите друзей и начните расследование.',
      button('Войти по приглашению', 'join', '', true),
    ) +
    current +
    '<div id="result-notices" aria-live="polite">' +
    resultNotice(data.games) +
    '</div>' +
    latestFeedback(data.games) +
    (next ? nextCase(next, data.games) : '') +
    otherCases +
    (data.stats.played
      ? `<details class="progress-details"><summary>Мои результаты · ${data.stats.played} завершено</summary>${statistics(data)}<a href="/history">Открыть историю расследований</a></details>`
      : '')
  );
}

function historyRow(g) {
  const result = resultState(g);
  return `<tr><td class="game-name">${escape(g.title)}<small>${escape(g.team_name)} · ${date(g.created_at)}</small><small>${role(g)}</small></td><td data-label="Попытка">${g.is_owner ? g.attempt_number + '/' + (g.max_attempts || '—') : 'Участник'}</td><td data-label="Время игры">${time(g.elapsed_seconds)}</td><td data-label="Гонорар">${g.scoring?.fee ?? g.score ?? '—'}</td><td data-label="Результат"><span class="status ${result.id}">${result.label}</span></td><td><a class="button secondary small" href="${resultPath(g.id)}">${result.id === 'ready' ? 'Посмотреть разбор' : result.id === 'cancelled' ? 'Подробнее' : 'Статус проверки'}</a>${g.game_start_time ? ` <a class="button secondary small history-feedback-link" href="${resultPath(g.id)}#case-feedback">Оценить дело</a>` : ''}</td></tr>`;
}
export function renderHistory(document, games) {
  const status = document.getElementById('status-filter')?.value || '',
    product = document.getElementById('game-filter')?.value || '',
    roleFilter = document.getElementById('role-filter')?.value || '';
  const selected = games.filter(
    (g) =>
      g.state === 'finished' &&
      (!status || resultState(g).id === status) &&
      (!product || g.product_id === product) &&
      (!roleFilter || (roleFilter === 'owner') === !!g.is_owner),
  );
  const limit = Number(document.getElementById('history-body').dataset.limit || 10);
  document.getElementById('history-body').innerHTML = selected.length
    ? selected.slice(0, limit).map(historyRow).join('')
    : '<tr><td colspan="6"><div class="empty">Нет прохождений с выбранными фильтрами. ' +
      button('Сбросить фильтры', 'reset-history', '', true) +
      '</div></td></tr>';
  const more = document.getElementById('history-more');
  if (more) more.hidden = selected.length <= limit;
}
export function historyPage(data) {
  const finished = data.games.filter((g) => g.state === 'finished');
  const title = heading(
    'История расследований',
    'Завершённые прохождения, результаты и разбор ответов.',
    '<a class="button secondary" href="/profile">Мои расследования</a>',
  );
  if (!finished.length)
    return (
      title +
      '<section class="empty"><h2>Первая история ещё впереди</h2><p>Откройте доступное дело или присоединитесь к друзьям. Текущие комнаты находятся в разделе «Мои расследования».</p><a class="button" href="/profile">К расследованиям</a></section>'
    );
  const options = [...new Map(finished.map((g) => [g.product_id, g.title])).entries()]
    .map(([id, title]) => `<option value="${escape(id)}">${escape(title)}</option>`)
    .join('');
  return (
    title +
    `<section id="my-games"><h2 id="history-heading" class="visually-hidden">Завершённые прохождения</h2><div class="filters"><label><span>Результат</span><select id="status-filter"><option value="">Все результаты</option><option value="ready">Разбор готов</option><option value="checking">На проверке</option><option value="announcement">Ожидает объявления</option><option value="cancelled">Закрыта до старта</option></select></label><label><span>Дело</span><select id="game-filter"><option value="">Все дела</option>${options}</select></label><label><span>Моя роль</span><select id="role-filter"><option value="">Любая</option><option value="owner">Создатель комнаты</option><option value="member">Участник</option></select></label></div><div class="table-wrap"><table class="history"><thead><tr><th>Дело и команда</th><th>Попытка</th><th>Время игры</th><th>Гонорар</th><th>Результат</th><th>Действие</th></tr></thead><tbody id="history-body" data-limit="10"></tbody></table></div><div class="actions"><button type="button" class="button secondary" data-action="more-history" id="history-more" hidden>Показать ещё</button></div></section>`
  );
}
export function accountPage(data) {
  return (
    heading(
      'Мой профиль',
      'Личные данные, безопасность и статистика расследований.',
      button('Выйти из аккаунта', 'logout', '', true),
    ) +
    `<section class="account-section"><h2>Личные данные</h2>${accountForm(data.account, data.stats, 'details')}</section><section class="account-section"><h2>Сменить пароль</h2>${accountForm(data.account, data.stats, 'security')}</section><section class="account-section"><h2>Мои результаты</h2>${statistics(data)}</section>` +
    latestFeedback(data.games) +
    orders(data)
  );
}
