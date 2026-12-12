import { currentRoom, roomRecovery, requestKey } from './rooms.mjs';
import { attemptsRemaining, button, escape, formError, minutes, money } from './ui.mjs';
import { cover, resultPath } from './cabinet.mjs';
function caseCard(p, games = []) {
  const room = currentRoom(games, p.id),
    finished = games.find((g) => g.product_id === p.id && g.state === 'finished');
  let action = button('О деле', 'case', p.id, true);
  if (room)
    action = button(
      room.state === 'paused' ? 'Открыть комнату на паузе' : 'Открыть комнату',
      'enter',
      room.id,
    );
  else if (p.owned && p.attempts_left > 0)
    action = button(finished ? 'Сыграть ещё раз' : 'Создать комнату', 'new-game', p.id);
  else if (p.owned && finished)
    action = `<a class="button secondary small" href="${resultPath(finished.id)}">Прошлые прохождения</a>`;
  return `<article class="case-card cabinet-case">${cover(p, 'case-poster')}<div class="case-body"><span class="case-meta">${p.price === 0 ? 'Бесплатное демо' : p.owned ? 'Дело в библиотеке' : 'Полное расследование'} · ${minutes(p.duration_seconds)}</span><h3>${escape(p.title)}</h3><p>${escape(p.description)}</p><p class="case-meta">Сложность ${p.difficulty} из 5</p><p class="availability">${p.owned ? attemptsRemaining(p.attempts_left) : money(p.price) + ' за команду'}</p>${!p.owned && p.price > 0 ? '<p class="muted">Онлайн-оплата пока недоступна.</p>' : ''}<div class="actions">${action}${p.owned ? button('О деле', 'case', p.id, true) : ''}</div></div></article>`;
}
export function library(data, demoRequested, inner = false) {
  const cards = data.products
    .filter((p) => p.owned)
    .map((p) => caseCard(p, data.games))
    .join('');
  const body = `<div class="case-grid">${cards || '<p class="muted">Выберите расследование в каталоге.</p>'}</div>`;
  return inner ? body : `<section id="my-library"><h2>Моя библиотека</h2>${body}</section>`;
}
export function catalog() {
  return `<section id="catalog"><div class="section-heading"><h2>Каталог дел</h2><div class="tabs" role="group" aria-label="Каталог"><button type="button" data-filter="all" aria-pressed="true">Все дела</button><button type="button" data-filter="owned" aria-pressed="false">Доступные мне</button><button type="button" data-filter="new" aria-pressed="false">Другие дела</button></div></div><div class="filters"><input type="search" id="catalog-search" placeholder="Название расследования" aria-label="Поиск по названию"></div><div id="case-grid" class="case-grid"></div></section>`;
}
export function renderCatalog(document, products, filter, search, games = []) {
  const shown = products.filter(
    (p) =>
      (filter === 'all' || (filter === 'owned' ? p.owned : !p.owned)) &&
      p.title.toLocaleLowerCase('ru').includes(search.toLocaleLowerCase('ru')),
  );
  document.getElementById('case-grid').innerHTML = shown.length
    ? shown.map((p) => caseCard(p, games)).join('')
    : '<div class="empty">Ничего не найдено. ' +
      button('Сбросить поиск', 'reset-search', '', true) +
      '</div>';
  document
    .querySelectorAll('[data-filter]')
    .forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.filter === filter)));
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
    offer =
      '<p class="muted">' +
      attemptsRemaining(p.attempts_left) +
      '. Попытка используется при завершении запущенного расследования.</p>' +
      offer;
  } else
    offer = `<p class="price">${p.price === 0 ? 'Бесплатно' : money(p.price) + ' за команду'}</p>${p.price > 0 ? '<p class="notice">Онлайн-оплата пока недоступна. Начните знакомство с бесплатного дела.</p><a class="button secondary" href="/profile?demo=borrowed-time">Открыть бесплатное дело</a>' : button(account ? 'Добавить в библиотеку' : 'Войти и выбрать дело', 'checkout', p.id)}`;
  return `<div class="case-details-layout">${cover(p, 'dialog-poster')}<div><p class="case-meta">${minutes(p.duration_seconds)} · Сложность ${p.difficulty} из 5 · Для команды</p><p>${escape(p.description)}</p><p class="muted">Гонорар — игровой результат до ${p.max_fee ?? 2000}. На него влияют ответы и количество поездок. Это не денежная выплата.</p>${offer}</div></div>`;
}
export function checkout(item, isBundle, localMode) {
  if (!localMode) return '<p class="notice">Онлайн-оплата пока недоступна.</p>';
  return `<h3>${escape(item.title)}</h3><p class="price">${money(item.price)}</p><p class="notice">Тестовая покупка без списания денег.</p><form data-form="checkout" data-request-key="${requestKey()}"><input type="hidden" name="${isBundle ? 'bundle_id' : 'product_id'}" value="${escape(item.id)}">${formError}<label class="check"><input type="checkbox" name="confirm_local" required><span>Подтверждаю тестовую покупку.</span></label><button type="submit" class="button">Добавить в библиотеку</button></form>`;
}
