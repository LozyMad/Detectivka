import { demoId } from './auth.mjs?v=cabinet20261219';
import { currentRoom, roomRecovery, requestKey } from './rooms.mjs';
import { attemptsRemaining, button, escape, formError, money } from './ui.mjs';
import { canReview } from './feedback.mjs?v=cabinet20261219';
import { cover } from './cabinet.mjs';

const clockIcon = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.5 1.5"/></svg>';
const searchIcon = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5"/><path d="m13 13 4 4"/></svg>';
const fallbackCover = '/assets/landing/detectum-upcoming-cover-v1.webp';
const duration = seconds => {
  const total = Math.max(0, Math.round(Number(seconds) / 60) || 0);
  return total < 60 ? total + ' мин' : Math.floor(total / 60) + ' ч' + (total % 60 ? ' ' + total % 60 + ' мин' : '');
};

export function libraryFeature({ products = [], games = [] }) {
  const active = ['running', 'paused', 'pending'].map(state => games.find(g => g.state === state)).find(Boolean);
  if (active) return { kind: 'active', game: active, product: products.find(p => p.id === active.product_id) };
  const review = games.find(g => canReview(g) && !g.feedback);
  if (review) return { kind: 'review', game: review, product: products.find(p => p.id === review.product_id) };
  const completed = new Set(games.filter(canReview).map(g => g.product_id));
  const fresh = products.filter(p => p.owned && p.attempts_left > 0 && !completed.has(p.id));
  const next = fresh.find(p => p.id === demoId) || fresh.find(p => p.price === 0) || fresh[0];
  if (next) return { kind: 'start', product: next, first: !games.some(canReview) };
  return { kind: 'discover', product: products.find(p => !p.owned), empty: !products.some(p => p.owned) };
}

function caseState(p, games) {
  const room = currentRoom(games, p.id);
  const completed = games?.find(g => g.product_id === p.id && canReview(g));
  let action = button('О деле', 'case', p.id, true);
  if (room) action = button(room.state === 'pending' ? 'Открыть комнату' : 'Продолжить дело', 'enter', room.id);
  else if (completed) action = button('Результат', 'result', completed.id, true);
  else if (p.owned && p.attempts_left) action = button(p.price === 0 ? 'Играть бесплатно' : 'Начать дело', 'new-game', p.id);
  return { room, completed, action };
}

function caseMeta(p, label = '') {
  return `<div class="case-meta">${label ? `<span class="case-kind">${escape(label)}</span>` : ''}<span>${clockIcon}${duration(p.duration_seconds)}</span><span>Сложность ${p.difficulty}/5</span></div>`;
}

function featureCard(feature, demoRequested) {
  const { kind, product: p, game } = feature;
  let label, title, note, primary, secondary;
  if (kind === 'active') {
    label = game.state === 'pending' ? 'Ваша команда собирается' : 'Вернитесь к расследованию';
    title = game.title;
    note = `${game.team_name} · ${game.state === 'pending' ? 'таймер ещё не запущен' : game.state === 'paused' ? 'открытие комнаты сохранит паузу' : 'дело в процессе'}`;
    primary = button(game.state === 'pending' ? 'Открыть комнату' : game.state === 'paused' ? 'Открыть на паузе' : 'Продолжить дело', 'enter', game.id);
    secondary = game.invite_path ? button('Пригласить друзей', 'invite', game.id, true)
      : button('Об игре', 'game-details', game.id, true);
  } else if (kind === 'review') {
    label = 'Расследование завершено'; title = game.title;
    note = 'Как вам дело? Оценка и пара слов помогут нам сделать следующие истории лучше.';
    primary = button('Оценить дело', 'rate-case', game.id);
    secondary = p?.id === demoId && p.owned
      ? button('Сыграть ещё раз', 'case', p.id, true)
      : button('Посмотреть результат', 'result', game.id, true);
  } else if (kind === 'start') {
    label = feature.first ? 'Начните своё первое расследование' : 'Следующая история в вашей библиотеке';
    title = p.title; note = p.description;
    primary = button(p.price === 0 ? 'Играть бесплатно' : 'Начать дело', 'new-game', p.id);
    secondary = button('Подробнее о деле', 'case', p.id, true);
  } else {
    label = feature.empty ? 'Здесь начнётся ваш архив' : 'За новой историей';
    title = feature.empty ? 'Первое дело ещё впереди' : 'Какое дело будет следующим?';
    note = feature.empty ? 'Выберите расследование в каталоге. Ваши игры и результаты будут храниться здесь.' : 'Загляните в каталог: там можно выбрать историю по времени и сложности.';
    primary = '<a class="button" href="/catalog">Выбрать дело</a>';
    secondary = '';
  }
  const demoNotice = demoRequested && p?.id === demoId && p.owned
    ? '<p class="feature-demo-notice" role="status">Бесплатное демо уже в вашей библиотеке.</p>' : '';
  return `<article class="library-feature feature-${kind}" aria-label="${kind === 'active' ? 'Текущее расследование' : kind === 'review' ? 'Оценка пройденного дела' : 'Рекомендуемое действие'}">
    <img class="feature-art" src="${escape(p?.cover || fallbackCover)}" alt="" fetchpriority="high">
    <div class="feature-copy"><span class="feature-kicker">${label}</span><h3>${escape(title)}</h3>
      ${p ? caseMeta(p) : ''}<p class="feature-note">${escape(note)}</p>${demoNotice}
      <div class="feature-actions">${primary}${secondary}</div>
    </div>
  </article>`;
}

function libraryCard(p, games) {
  const { room, completed, action } = caseState(p, games);
  const state = room ? (room.state === 'paused' ? 'На паузе' : room.state === 'pending' ? 'Комната готова' : 'В процессе')
    : completed ? 'Пройдено' : p.price === 0 ? 'Демо · бесплатно' : '';
  const witnessReplay = p.id === demoId && completed && !room;
  const needsReview = completed && !completed.feedback && !(p.id === demoId && room);
  const replay = witnessReplay ? button('Сыграть ещё раз', 'case', p.id, true) : '';
  const mainAction = needsReview ? button('Оценить дело', 'rate-case', completed.id) : replay || action;
  const secondary = needsReview ? replay || button('Результат', 'result', completed.id, true) : '';
  const reviewStatus = completed?.feedback ? '<span class="tile-review-saved">Спасибо за отзыв</span>' : '';
  return `<article class="library-tile">
    <button class="tile-cover" type="button" data-action="case" data-id="${escape(p.id)}" aria-label="О деле «${escape(p.title)}»"><img src="${escape(p.cover)}" alt="" loading="lazy"></button>
    <div class="tile-content"><span class="tile-state">${state}</span><h3><button class="case-title-button" type="button" data-action="case" data-id="${escape(p.id)}">${escape(p.title)}</button></h3>
      ${caseMeta(p)}<div class="tile-actions">${mainAction}${secondary}</div>${reviewStatus}
    </div>
  </article>`;
}

function caseCard(p, games) {
  const { room, completed, action } = caseState(p, games);
  const price = !p.owned ? `<span class="price">${p.price === 0 ? 'Бесплатно' : money(p.price)}<small>за команду</small></span>` : '<span class="catalog-owned">В библиотеке</span>';
  const badge = p.price === 0 ? 'Демо' : room ? 'В процессе' : completed ? 'Пройдено' : '';
  return `<article class="case-card"><button class="case-cover" type="button" data-action="case" data-id="${escape(p.id)}" aria-label="О деле «${escape(p.title)}»"><img src="${escape(p.cover)}" alt="" loading="lazy"></button>
    <div class="case-body">${caseMeta(p,badge)}<h3><button class="case-title-button" type="button" data-action="case" data-id="${escape(p.id)}">${escape(p.title)}</button></h3><p>${escape(p.description)}</p><div class="case-bottom">${price}${action}</div></div></article>`;
}

function sortedLibrary(products, games) {
  const priority = p => currentRoom(games, p.id) ? 0 : games.some(g => g.product_id === p.id && canReview(g)) ? 2 : 1;
  return products.filter(p => p.owned).sort((a,b) => priority(a) - priority(b));
}

function shelfProducts(data, feature, filter, search) {
  const hasFilters = filter !== 'all' || !!search.trim();
  return sortedLibrary(data.products, data.games).filter(p => {
    const active = !!currentRoom(data.games, p.id);
    const finished = data.games.some(g => g.product_id === p.id && canReview(g));
    return (hasFilters || p.id !== feature.product?.id) && p.title.toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru')) &&
      (filter === 'all' || (filter === 'active' ? active : filter === 'finished' ? finished && !active : !finished && !active));
  });
}

export function library(data, demoRequested) {
  const feature = libraryFeature(data);
  const owned = data.products.filter(p => p.owned);
  const shelf = shelfProducts(data, feature, 'all', '');
  const joinIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M14 4h6v16h-6M3 12h12m-4-4 4 4-4 4"/></svg>';
  return `<section id="my-library" class="scroll-target">
    <div class="section-heading"><div class="section-title"><h2>Моя библиотека <span class="section-count" aria-label="Дел в библиотеке: ${owned.length}">${owned.length}</span></h2></div>
      <button class="button secondary invitation-button" type="button" data-action="join" aria-label="Войти по приглашению" title="Войти по приглашению">${joinIcon}<span>Войти по приглашению</span></button></div>
    <div id="library-feature">${featureCard(feature, demoRequested)}</div>
    <div class="library-collection" id="library-collection" ${owned.length && (owned.length > 1 || !feature.product?.owned) ? '' : 'hidden'}>
      <div class="collection-heading"><h3 id="library-collection-heading">${feature.product?.owned ? 'Ещё в библиотеке' : 'Все ваши дела'}</h3>
        <details class="library-tools" id="library-tools" ${owned.length > 6 ? 'open' : ''}><summary>${searchIcon}<span>Поиск и фильтры</span></summary>
          <div class="library-tools-content"><label class="search-field">${searchIcon}<span class="sr-only">Поиск в библиотеке</span><input type="search" id="library-search" placeholder="Найти дело"></label>
            <div class="filter-chips" role="group" aria-label="Дела в библиотеке">${[['all','Все'],['new','Не начаты'],['active','В процессе'],['finished','Пройдены']].map(([id,label]) => `<button type="button" data-library-filter="${id}" aria-pressed="${id === 'all'}">${label}</button>`).join('')}</div></div></details></div>
      <p id="library-count" class="sr-only" role="status" aria-live="polite"></p><div id="library-grid" class="library-shelf">${shelf.map(p => libraryCard(p, data.games)).join('')}</div>
    </div><a class="library-discover" href="/catalog">Выбрать новое дело в каталоге <span aria-hidden="true">→</span></a>
  </section>`;
}

export function renderLibrary(document, data, filter = 'all', search = '') {
  const feature = libraryFeature(data);
  const hasFilters = filter !== 'all' || !!search.trim();
  const shown = shelfProducts(data, feature, filter, search);
  document.getElementById('library-feature').hidden = hasFilters;
  document.getElementById('library-collection-heading').textContent = hasFilters ? 'Найденные дела' : feature.product?.owned ? 'Ещё в библиотеке' : 'Все ваши дела';
  const tools = document.getElementById('library-tools');
  if (hasFilters) tools.open = true;
  document.getElementById('library-grid').innerHTML = shown.length ? shown.map(p => libraryCard(p, data.games)).join('')
    : hasFilters ? `<div class="empty"><h3>Таких дел пока нет</h3><p>Попробуйте другой запрос или фильтр.</p>${button('Сбросить фильтры', 'reset-library', '', true)}</div>`
      : '<p class="shelf-note">Следующие расследования будут появляться здесь.</p>';
  document.getElementById('library-count').textContent = `Найдено дел: ${shown.length}`;
  document.querySelectorAll('[data-library-filter]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.libraryFilter === filter)));
}

export function catalog() {
  return `<section id="catalog" class="scroll-target">
    <div class="section-heading">
      <div class="section-title"><span class="eyebrow">Архив дел</span><h2>Каталог дел</h2></div>
      <div class="tabs" role="group" aria-label="Каталог">
        <button type="button" data-filter="all" aria-pressed="true">Все</button>
        <button type="button" data-filter="owned" aria-pressed="false">В библиотеке</button>
        <button type="button" data-filter="new" aria-pressed="false">Новые для вас</button>
      </div>
    </div>
    <div class="catalog-search-row"><label class="search-field">${searchIcon}<input type="search" id="catalog-search" placeholder="Найти дело" aria-label="Поиск по каталогу"></label></div>
    <div id="case-grid" class="case-grid" aria-live="polite"></div>
  </section>`;
}

export function renderCatalog(document, products, filter, search, games) {
  const shown = products.filter(p => (filter === 'all' || (filter === 'owned' ? p.owned : !p.owned))
    && p.title.toLocaleLowerCase('ru').includes(search.trim().toLocaleLowerCase('ru')));
  document.getElementById('case-grid').innerHTML = shown.length ? shown.map(p => caseCard(p, games)).join('')
    : filter === 'new' && !search.trim() ? '<div class="empty"><h3>Все доступные дела уже у вас</h3><p>Выберите расследование в своей библиотеке.</p><a class="button secondary" href="/profile#my-library">Моя библиотека</a></div>'
      : `<div class="empty">Ничего не найдено.<br>${button('Сбросить поиск', 'reset-search', '', true)}</div>`;
  document.querySelectorAll('[data-filter]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.filter === filter)));
}

export function bundles({ products, bundles, local_mode }) {
  if (!bundles.length) return '';
  return `<section><h2>Наборы дел</h2><div class="bundle-grid">${bundles.map((b) => `<article class="panel bundle"><span class="badge discount">−${Number(b.discount)}%</span><h3>${escape(b.title)}</h3><p>${escape(b.description)}</p><ul>${b.product_ids.map((id) => '<li>' + escape(products.find((p) => p.id === id)?.title || 'Расследование') + '</li>').join('')}</ul><p class="price">${money(b.price)}</p>${local_mode ? button('Открыть набор', 'bundle', b.id) : '<p class="muted">Онлайн-оплата пока недоступна.</p>'}</article>`).join('')}</div></section>`;
}
export function caseDetails(p, games, account) {
  let offer;
  if (p.owned) {
    const room = currentRoom(games, p.id);
    offer = room
      ? roomRecovery(room)
      : p.attempts_left
        ? button('Создать комнату', 'new-game', p.id)
        : '<p class="notice">Попытки закончились. Результаты прежних прохождений сохранены.</p><a class="button secondary" href="/history">Открыть историю</a>';
    const count = attemptsRemaining(p.attempts_left);
    const explanation = '. Попытка используется при завершении запущенного расследования.';
    if (p.id === demoId) {
      const short = p.attempts_left
        ? count.replace(/^(.*) (осталась|осталось)$/, (_, amount, verb) => verb[0].toUpperCase() + verb.slice(1) + ' ' + amount)
        : 'Попытки закончились';
      offer = `<p class="muted witness-attempts${!p.attempts_left && !room ? ' witness-attempts-exhausted' : ''}"><span class="witness-attempts-long">${count}${explanation}</span><span class="witness-attempts-short">${short}</span></p>` + offer;
    } else {
      offer = '<p class="muted">' + count + explanation + '</p>' + offer;
    }
  } else
    offer = `<p class="price">${p.price === 0 ? 'Бесплатно' : money(p.price) + ' за команду'}</p>${p.price > 0 ? button('Хочу поиграть', 'purchase-interest', p.id) : button(account ? 'Добавить в библиотеку' : 'Войти и выбрать дело', 'checkout', p.id)}`;
  return `<div class="case-details-layout">${cover(p, 'dialog-poster')}<div><p class="case-meta">${duration(p.duration_seconds)} · Сложность ${p.difficulty} из 5 · Для команды</p><p>${escape(p.description)}</p>${offer}</div></div>`;
}
export function purchaseInterest(p) {
  return `<h3>${escape(p.title)}</h3><p class="price">${money(p.price)} <small>за команду</small></p><p>Онлайн-оплата пока недоступна. Хотите написать нам в Telegram, чтобы купить дело?</p><p><a href="/player-purchase-terms.html" target="_blank" rel="noopener">Условия платного доступа</a></p><p class="muted">Укажите название дела «${escape(p.title)}» — мы поможем с покупкой и доступом к игре.</p><div class="actions"><a class="button" href="https://t.me/detektum" target="_blank" rel="noopener noreferrer">Написать в Telegram</a>${button('Вернуться к описанию', 'case', p.id, true)}</div>`;
}
export function checkout(item, isBundle, localMode) {
  if (!localMode) return '<p class="notice">Онлайн-оплата пока недоступна.</p>';
  return `<h3>${escape(item.title)}</h3><p class="price">${money(item.price)}</p><p class="notice">Тестовая покупка без списания денег.</p><form data-form="checkout" data-request-key="${requestKey()}"><input type="hidden" name="${isBundle ? 'bundle_id' : 'product_id'}" value="${escape(item.id)}">${formError}<label class="check"><input type="checkbox" name="confirm_local" required><span>Подтверждаю тестовую покупку.</span></label><button type="submit" class="button">Добавить в библиотеку</button></form>`;
}
