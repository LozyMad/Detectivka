import { demoId } from './auth.mjs';
import { currentRoom, roomRecovery, requestKey } from './rooms.mjs';
import { attemptsRemaining, button, escape, formError, minutes, money } from './ui.mjs';

function demoPrompt(demo, games) {
  const room = currentRoom(games, demo.id);
  if (!room && !demo.attempts_left) {
    return `<div class="notice">Бесплатные попытки закончились. ${button('История игр', 'history', '', true)}</div>`;
  }
  const action = room ? button('Вернуться в комнату', 'enter', room.id) : button('Создать комнату', 'new-game', demo.id);
  const note = room ? `Комната «${escape(room.team_name)}» уже создана.`
    : 'Пригласите друзей по ссылке. Таймер вы запустите сами, когда соберётесь.';
  return `<div class="notice demo-prompt">
    <strong role="status">Демо «Время взаймы» уже в вашей библиотеке.</strong>
    <p>${note}</p>
    <div class="actions">${action}${room?.invite_path ? button('Пригласить', 'invite', room.id, true) : ''}
      <a class="button secondary small" href="/profile">Сыграть позже</a>
    </div>
  </div>`;
}

function caseCard(p, games) {
  const room = currentRoom(games, p.id);
  let action = button('Открыть', 'case', p.id, true);
  if (room) action = button('Вернуться в комнату', 'enter', room.id);
  else if (games && p.attempts_left) action = button(p.price === 0 ? 'Играть бесплатно' : 'Играть', 'new-game', p.id);

  const price = p.owned ? `<span class="attempts-remaining">${attemptsRemaining(p.attempts_left)}</span>`
    : `<span class="price">${p.price === 0 ? 'Бесплатно' : money(p.price)}<small>за команду · ${p.max_attempts} попытки</small></span>`;
  return `<article class="case-card">
    <div class="case-cover"><img src="${escape(p.cover)}" alt="" loading="lazy">
      <span class="badge">${p.price === 0 ? 'Демо · бесплатно' : p.owned ? 'В библиотеке' : 'Полное расследование'}</span>
    </div>
    <div class="case-body">
      <div class="case-meta">${minutes(p.duration_seconds)} · Сложность ${p.difficulty} из 5</div>
      <h3>${escape(p.title)}</h3><p>${escape(p.description)}</p>
      <div class="case-bottom">${price}${action}</div>
    </div>
  </article>`;
}

export function library({ products, games }, demoRequested) {
  const owned = products.filter(p => p.owned);
  const demo = owned.find(p => p.id === demoId);
  const cards = owned.length ? owned.map(p => caseCard(p, games)).join('') : '<p class="muted">Добавьте расследование из каталога.</p>';
  return `<section id="my-library" class="scroll-target">
    <div class="section-heading">
      <div class="section-title"><span class="eyebrow">Ваши расследования</span><h2>Моя библиотека</h2></div>
      <a class="button secondary small" href="/catalog">Каталог дел</a>
    </div>
    ${demoRequested && demo ? demoPrompt(demo, games) : ''}
    <div class="case-grid">${cards}</div>
  </section>`;
}

export function catalog() {
  return `<section id="catalog" class="scroll-target">
    <div class="section-heading">
      <div class="section-title"><span class="eyebrow">Архив дел</span><h2>Каталог дел</h2></div>
      <div class="tabs" role="group" aria-label="Каталог">
        <button type="button" data-filter="all" aria-pressed="true">Все</button>
        <button type="button" data-filter="owned" aria-pressed="false">Мои</button>
        <button type="button" data-filter="new" aria-pressed="false">Не купленные</button>
      </div>
    </div>
    <div class="filters"><input type="search" id="catalog-search" placeholder="Найти расследование" aria-label="Поиск по каталогу"></div>
    <div id="case-grid" class="case-grid"></div>
  </section>`;
}

export function renderCatalog(document, products, filter, search) {
  const shown = products.filter(p => (filter === 'all' || (filter === 'owned' ? p.owned : !p.owned))
    && p.title.toLocaleLowerCase('ru').includes(search.toLocaleLowerCase('ru')));
  document.getElementById('case-grid').innerHTML = shown.length ? shown.map(p => caseCard(p)).join('')
    : `<div class="empty">Ничего не найдено.<br>${button('Сбросить поиск', 'reset-search', '', true)}</div>`;
  document.querySelectorAll('[data-filter]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.filter === filter)));
}

export function bundles({ products, bundles }) {
  if (!bundles.length) return '';
  const cards = bundles.map(bundle => {
    const titles = bundle.product_ids.map(id => `<li>${escape(products.find(p => p.id === id)?.title || 'Расследование')}</li>`);
    return `<article class="panel bundle">
      <span class="badge discount">−${bundle.discount}%</span><h3>${escape(bundle.title)}</h3>
      <p>${escape(bundle.description)}</p><ul>${titles.join('')}</ul>
      <div class="case-bottom"><span class="price">${money(bundle.price)} <s>${money(bundle.original_price)}</s></span>
        ${button('Открыть набор', 'bundle', bundle.id)}
      </div>
    </article>`;
  });
  return `<section><div class="section-heading"><h2>Наборы дел</h2><span class="muted">Несколько расследований вместе</span></div>
    <div class="bundle-grid">${cards.join('')}</div></section>`;
}

export function caseDetails(p, games, account) {
  let offer;
  if (p.owned) {
    const room = currentRoom(games, p.id);
    let next;
    if (room) next = roomRecovery(room);
    else if (p.attempts_left) next = button('Создать игру', 'new-game', p.id);
    else next = '<p class="notice">Все попытки использованы.</p>' + button('История игр', 'history', '', true);
    offer = `<p class="muted">В библиотеке · ${attemptsRemaining(p.attempts_left)}.</p>${next}`;
  } else {
    offer = `<p class="price">${p.price === 0 ? 'Бесплатно' : money(p.price)}</p>
      ${button(account ? 'Добавить в библиотеку' : 'Войти и выбрать дело', 'checkout', p.id)}`;
  }
  return `<img class="dialog-cover" src="${escape(p.cover)}" alt="">
    <div class="case-meta">${minutes(p.duration_seconds)} · Сложность ${p.difficulty} из 5${p.owned ? '' : ' · ' + p.max_attempts + ' попытки'}</div>
    <p>${escape(p.description)}</p>
    <p class="fee-explanation">Гонорар до ${p.max_fee ?? 2000}. Учитываются все отправленные адреса, включая неверные и повторные.</p>
    ${offer}`;
}

export function checkout(item, isBundle, localMode) {
  const summary = `<h3>${escape(item.title)}</h3><p class="price">${money(item.price)}</p>`;
  if (!localMode) return summary + '<p class="notice">Платёжный сервис пока не подключён.</p>';
  return summary + `<p class="notice">Тестовая покупка на localhost. Деньги не списываются, банковские данные не требуются. Дело появится в вашей библиотеке.</p>
    <form data-form="checkout" data-request-key="${requestKey()}">
      <input type="hidden" name="${isBundle ? 'bundle_id' : 'product_id'}" value="${escape(item.id)}">${formError}
      <label class="check"><input type="checkbox" name="confirm_local" required><span>Подтверждаю тестовую покупку без списания денег.</span></label>
      <button type="submit" class="button">Добавить в библиотеку</button>
    </form>`;
}
