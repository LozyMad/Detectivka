import { button, date, escape, minutes, money, statuses, time } from './ui.mjs';
import { bundles, catalog, library } from './library.mjs';
import { currentRoom, gameActions } from './rooms.mjs';
import { demoId } from './auth.mjs';

function historyRow(game) {
  const started = !!game.game_start_time;
  const finished = game.state === 'finished';
  const score = game.scoring;
  const fee = !finished ? '—' : !started ? 'Не запускалась' : score?.fee ?? game.score ?? 'Ожидает проверки';
  const points = score?.points == null ? '' : score.points + ' из ' + score.max_points + ' за ответы · ';
  const summary = finished && started && score ? `<small>${points}поездки: ${score.trips ?? 0}${game.ranked ? ' · в рейтинге' : ''}</small>` : '';
  return `<tr>
    <td class="game-name">${escape(game.title)}<small>${escape(game.team_name)} · ${date(game.created_at)}</small></td>
    <td data-label="Попытка">${game.is_owner ? game.attempt_number + '/' + (game.max_attempts || '—') : 'Участник команды'}</td>
    <td data-label="Время">${time(game.elapsed_seconds)}</td>
    <td data-label="Гонорар">${fee}${summary}</td>
    <td data-label="Статус"><span class="status ${escape(game.state)}">${statuses[game.state] || escape(game.state)}</span></td>
    <td><div class="actions">${gameActions(game)}</div></td>
  </tr>`;
}

export function renderHistory(document, games) {
  const status = document.getElementById('status-filter').value;
  const product = document.getElementById('game-filter').value;
  const filtered = games.filter(g => (!status || g.state === status) && (!product || g.product_id === product));
  const empty = games.length ? 'Нет игр с выбранными фильтрами' : 'Ваша первая история ещё впереди. Выберите демо или присоединитесь к команде.';
  document.getElementById('history-body').innerHTML = filtered.length ? filtered.map(historyRow).join('')
    : `<tr><td colspan="6"><div class="empty">${empty}</div></td></tr>`;
}

function history(products) {
  const options = products.map(p => `<option value="${escape(p.id)}">${escape(p.title)}</option>`);
  return `<section id="my-games" class="scroll-target">
    <div class="section-heading">
      <div class="section-title"><span class="eyebrow">Журнал расследований</span>
      <h2 id="history-heading" tabindex="-1">История игр</h2></div>
      <div class="actions">${button('Присоединиться', 'join', '', true)}${button('Создать игру', 'new-game')}</div>
    </div>
    <div class="filters">
      <select id="status-filter" aria-label="Статус игры">
        <option value="">Все статусы</option>
        ${Object.entries(statuses).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}
      </select>
      <select id="game-filter" aria-label="Дело"><option value="">Все дела</option>${options.join('')}</select>
    </div>
    <div class="table-wrap">
      <table class="history"><thead><tr><th>Дело и дата</th><th>Попытка</th><th>Время игры</th><th>Гонорар</th>
        <th>Статус</th><th>Действия</th></tr></thead><tbody id="history-body"></tbody>
      </table>
    </div>
    <p class="muted history-note">В рейтинг входит первое завершённое прохождение каждого платного дела:
      до 2000 рейтинговых баллов за дело. Демо и повторные прохождения не меняют рейтинг. Гонорар появится после проверки.</p>
  </section>`;
}

function welcome({ account, stats, games }) {
  const rank = stats.rank ? stats.rank + ' / ' + stats.total_players : '—';
  const active = games.find(g => g.state !== 'finished');
  return `<section class="welcome">
    <span class="eyebrow">Личный кабинет</span><h1>Привет, ${escape(account.username)}</h1>
    <p class="muted">Город хранит тайны. Здесь — ваши расследования, команда и все пройденные дела.</p>
    <div class="stats">
      <div class="stat"><strong>${rank}</strong><span>Место в рейтинге</span></div>
      <div class="stat"><strong>${stats.played}</strong><span>Игр завершено</span></div>
      <div class="stat"><strong>${stats.purchased}</strong><span>Дел куплено</span></div>
      <div class="stat"><strong>${stats.rating}</strong><span>Общий рейтинг · без демо</span></div>
    </div>
  </section>` + (active ? `<section class="panel active-game">
    <span class="eyebrow">${statuses[active.state]}</span><h3>${escape(active.title)}</h3>
    <p>Команда ${escape(active.team_name)} · ${time(active.elapsed_seconds)} в игре</p>
    <div class="actions">${gameActions(active)}</div>
  </section>` : '');
}

function quickLinks({ products, games }) {
  const demo = products.find(p => p.id === demoId && p.owned && p.price === 0 && p.attempts_left > 0);
  const suggestDemo = demo && !currentRoom(games, demo.id);
  const suggestion = suggestDemo ?
    `<span class="eyebrow">Первое знакомство · ${minutes(demo.duration_seconds)}</span><h3>${escape(demo.title)}</h3>
      <p>Освойте поездки, улики и ответы в бесплатном расследовании.</p>${button('Играть в демо', 'new-game', demo.id)}` :
    '<h3>Выберите дело</h3><p>Ваша библиотека — в каталоге ниже.</p><a class="button" href="#catalog">Открыть каталог</a>';
  return `<section class="quick-grid">
    <article class="panel">${suggestion}</article>
    <article class="panel"><span class="eyebrow">Готовимся к расследованию</span><h3>Как устроена игра</h3>
      <p>От первой улики до итоговой версии: краткий гид по платформе.</p>
      <a class="button secondary small" href="/how-to-play">Как играть</a>
    </article>
  </section>`;
}

function purchases(orders) {
  if (!orders.length) return '';
  const items = orders.map(o => `<li><span>${escape(o.title)}
    <small class="muted"> · ${date(o.created_at)}</small><br>
    <small class="muted">Тестовая покупка · без списания денег</small></span><strong>${money(o.amount)}</strong></li>`);
  return `<section><h2>Мои покупки</h2><ul class="orders">${items.join('')}</ul></section>`;
}

export function profile(data, demoRequested) {
  const notice = data.local_mode
    ? '<p class="notice">Локальный режим: покупки тестовые, деньги не списываются. Восстановление пароля работает через ссылку на странице.</p>' : '';
  return welcome(data) + library(data, demoRequested) + quickLinks(data) + history(data.products)
    + bundles(data) + catalog() + purchases(data.orders) + notice;
}
