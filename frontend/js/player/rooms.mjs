import { cover } from './cabinet.mjs';
import { attemptsRemaining, button, escape, field, formError, minutes, statuses } from './ui.mjs';

export function requestKey() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join(
    '',
  );
}

export function currentRoom(games, productId) {
  return games?.find((game) => game.product_id === productId && game.is_owner && game.state !== 'finished');
}

export function roomRecovery(game) {
  const action = game.state === 'paused' ? 'Открыть комнату на паузе' : 'Вернуться в комнату';
  return `<div class="room-recovery">
    <span class="eyebrow">${escape(statuses[game.state] || game.state)}</span>
    <h3>${escape(game.title)}</h3>
    <p>Комната «${escape(game.team_name)}» уже создана. Вернитесь к расследованию — прогресс сохранён, новая попытка не используется.</p>
    <div class="actions">${button(action, 'enter', game.id)}${button('История игр', 'history', '', true)}</div>
  </div>`;
}

function productOption(product, selected) {
  return `<label class="case-option">
    ${cover(product)}
    <span><strong>${escape(product.title)}</strong>
      <small>${minutes(product.duration_seconds)} · ${attemptsRemaining(product.attempts_left)}</small></span>
    <input type="radio" name="product_id" value="${escape(product.id)}" required ${selected ? 'checked' : ''}>
  </label>`;
}

export function creationDialog({ products, games, account }, id) {
  const existing = currentRoom(games, id);
  if (existing) return ['Ваша комната', roomRecovery(existing)];
  const available = products.filter((p) => p.owned && (p.attempts_left > 0 || currentRoom(games, p.id)));
  if (!available.length) {
    return [
      'Нет доступных попыток',
      `<p class="muted">Добавьте новое дело в библиотеку или присоединитесь к команде.</p>
      <div class="actions">${button('История игр', 'history')}<a class="button secondary" href="/catalog">Открыть каталог</a></div>`,
    ];
  }
  const selected = available.find((p) => p.id === id) || (available.length === 1 ? available[0] : null);
  return [
    'Создание комнаты',
    `<p class="muted">Пригласите друзей по ссылке. Таймер запустится только после нажатия «Начать расследование». Попытка используется при завершении дела.</p>
    <form data-form="new-game" data-request-key="${requestKey()}">
      ${formError}<div id="existing-room"></div>
      <div>${selected ? productOption(selected, true) : available.map((p) => productOption(p, false)).join('')}</div>
      <p id="selected-case-description" class="muted">${escape(selected?.description || 'Выберите дело, чтобы увидеть описание.')}</p>
      ${field('Название команды', 'team_name', 'text', '', 'required placeholder="Например, Частные детективы" minlength="2" maxlength="40" autocomplete="off"')}

      <p class="muted">Друзья смогут войти по ссылке без регистрации. Прогресс будет общим для всей комнаты.</p>
      <div class="actions"><button class="button" type="submit" ${selected ? '' : 'disabled'}>Создать комнату</button></div>
    </form>`,
  ];
}

export function updateRoomSelection(dialog, { games, products }, productId) {
  const game = currentRoom(games, productId);
  dialog.querySelector('#existing-room').innerHTML = game ? roomRecovery(game) : '';
  dialog.querySelector('[type=submit]').disabled = !!game;
  dialog.querySelector('#selected-case-description').textContent =
    products.find((p) => p.id === productId)?.description || '';
}

export function joinForm() {
  return `<p class="muted">Вставьте ссылку, которую отправил создатель комнаты. Вход в чужую команду не использует ваши попытки.</p>
    <form data-form="join">${formError}
    ${field('Ссылка комнаты', 'invite_url', 'url', '', 'required placeholder="https://detektum.ru/room#…"')}
    <button class="button" type="submit">Открыть комнату</button></form>`;
}

export function finishForm(id) {
  return `<p>Завершение использует одну попытку. Начать это прохождение заново будет нельзя.</p>
    <form data-form="finish">${formError}<input type="hidden" name="run_id" value="${escape(id)}">
      <div class="actions"><button class="button" type="submit">Завершить и посмотреть результат</button>
      ${button('Вернуться', 'close', '', true)}</div>
    </form>`;
}

export function gameActions(game) {
  if (game.state === 'finished') return button('Результат', 'result', game.id, true);
  const label =
    game.state === 'pending'
      ? 'Открыть комнату'
      : game.state === 'paused'
        ? 'Открыть комнату на паузе'
        : 'Вернуться в игру';
  const actions = [button(label, 'enter', game.id)];
  if (game.is_owner) {
    if (game.state === 'running') actions.push(button('Пауза', 'pause', game.id, true));
  }
  actions.push(button('Команда', 'team', game.id, true));
  if (game.invite_path) actions.push(button('Пригласить', 'invite', game.id, true));
  return actions.join('');
}
