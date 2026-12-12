export function escape(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, (char) => entities[char]);
}

export const money = (value) => Number(value).toLocaleString('ru-RU') + ' ₽';
export const minutes = (value) => Math.floor(Number(value) / 60) + ' мин';
export const time = (value) =>
  minutes(value) + ' ' + String(Math.floor(Number(value) % 60)).padStart(2, '0') + ' сек';
export const date = (value) => new Date(value).toLocaleDateString('ru-RU');
export const statuses = {
  running: 'Идёт игра',
  paused: 'На паузе',
  finished: 'Завершена',
  pending: 'Ожидает начала',
};
export const formError = '<div class="form-message" role="alert"></div>';

export function attemptsRemaining(value) {
  const n = Math.max(0, Math.trunc(Number(value) || 0));
  const last = n % 10,
    teen = n % 100;
  if (last === 1 && teen !== 11) return n + ' попытка осталась';
  if (last >= 2 && last <= 4 && (teen < 12 || teen > 14)) return n + ' попытки осталось';
  return n + ' попыток осталось';
}

// Labels and attributes below are template constants. Escape interpolated product and player data.
export function button(label, action, value = '', secondary = false) {
  return `<button type="button" class="button small${secondary ? ' secondary' : ''}" data-action="${action}" data-id="${escape(value)}">${label}</button>`;
}

export function field(label, name, type = 'text', value = '', attributes = '') {
  return `<label class="field">
    <span>${label}</span>
    <input name="${name}" type="${type}" value="${escape(value)}" ${attributes}>
  </label>`;
}

export function password(label, name, autocomplete = 'new-password', required = true) {
  const minimum = autocomplete === 'current-password' ? 1 : 8;
  const hint = minimum === 8 && name !== 'confirm_password' ? ' · от 8 символов' : '';
  return `<div class="field">
    <label for="auth-${name}">${label}${hint}</label>
    <span class="password-row">
      <input id="auth-${name}" name="${name}" type="password" minlength="${minimum}" maxlength="72"
        autocomplete="${autocomplete}" ${required ? 'required' : ''}>
      <button type="button" data-action="password" data-id="${name}" aria-controls="auth-${name}"
        aria-label="Показать пароль">Показать</button>
    </span>
  </div>`;
}
