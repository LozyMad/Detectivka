import { escape, date } from './ui.mjs';
export const supportLink =
  '<a href="https://t.me/detektum" target="_blank" rel="noopener">Написать в Telegram @detektum</a>';
export const resultPath = (id) => '/result?game=' + encodeURIComponent(id);
export function resultState(game) {
  if (game.state !== 'finished') return null;
  if (!game.game_start_time) return { id: 'cancelled', label: 'Закрыта до старта' };
  if (game.scoring?.announcement_only) return { id: 'announcement', label: 'Ожидает объявления' };
  if (game.scoring?.fee != null || game.score != null) return { id: 'ready', label: 'Разбор готов' };
  return {
    id: 'checking',
    label:
      game.scoring?.ai_review?.status === 'processing' ? 'Проверяется автоматически' : 'Ожидает проверки',
  };
}
export function role(game) {
  return game.is_owner ? 'Вы создали комнату' : 'Вы участник команды';
}
export function cover(p, className = '', eager = false) {
  const known = ['borrowed-time', 'silence'].includes(p.id);
  const src = known ? '/assets/home/' + p.id + '-640.webp' : p.cover;
  const set = known
    ? `srcset="/assets/home/${p.id}-384.webp 384w, /assets/home/${p.id}-640.webp 640w, /assets/home/${p.id}-960.webp 960w" sizes="(max-width: 700px) 112px, 180px"`
    : '';
  return `<img class="${className}" src="${escape(src)}" ${set} width="640" height="960" loading="${eager ? 'eager' : 'lazy'}" decoding="async" alt="Постер «${escape(p.title)}»">`;
}
export function unreadGames(games) {
  let read = [];
  try {
    read = JSON.parse(localStorage.getItem('detektum.resultsRead.v1') || '[]');
    if (!Array.isArray(read)) read = [];
  } catch {}
  return games.filter((g) => resultState(g)?.id === 'ready' && !read.includes(g.id));
}
export function markResultRead(id) {
  try {
    let read = JSON.parse(localStorage.getItem('detektum.resultsRead.v1') || '[]');
    if (!Array.isArray(read)) read = [];
    localStorage.setItem('detektum.resultsRead.v1', JSON.stringify([...new Set([...read, id])].slice(-150)));
  } catch {}
}
export function resultNotice(games) {
  const unread = unreadGames(games);
  if (!unread.length) return '';
  return `<aside class="notice result-notice" aria-label="Готовые результаты"><div><strong>Готов разбор «${escape(unread[0].title)}»</strong><p>Посмотрите оценки и сравните свои ответы с разгадкой.${unread.length > 1 ? ' Ещё готовых разборов — ' + (unread.length - 1) + '.' : ''}</p></div><a class="button small" href="${resultPath(unread[0].id)}">Посмотреть разбор</a></aside>`;
}
export function statistics({ stats, products }) {
  return `<div class="stats cabinet-stats"><div class="stat"><strong>${stats.played}</strong><span>Расследований завершено</span></div><div class="stat"><strong>${products.filter((p) => p.owned).length}</strong><span>Дел в библиотеке</span></div><div class="stat"><strong>${stats.rating}</strong><span>Рейтинговых баллов</span></div><div class="stat"><strong>${stats.rank ? stats.rank + ' из ' + stats.total_players : 'Пока без места'}</strong><span>Место среди игроков</span></div></div><details class="rating-explanation"><summary>Как считается рейтинг</summary><p>В личный рейтинг создателя комнаты входит первое завершённое прохождение каждого платного дела. За дело можно получить до 2000 рейтинговых баллов. Демо и повторные прохождения рейтинг не меняют. Командный гонорар и баллы за отдельные ответы показаны в разборе.</p></details>`;
}
export function help() {
  return `<aside class="cabinet-help"><a href="/how-to-play">Как устроена игра</a><a href="/profile?join=1">Войти по приглашению</a><a href="/game-login">Вход команды по логину и паролю</a>${supportLink}</aside>`;
}
export function orders(data) {
  if (!data.orders.length) return '';
  return `<section class="account-section"><h2>История покупок</h2><ul class="orders">${data.orders.map((o) => `<li><span>${escape(o.title)}<small>${date(o.created_at)} · ${data.local_mode ? 'Тестовая покупка без списания' : escape({ paid: 'Оплачено', completed: 'Завершено', pending: 'Ожидает оплаты', cancelled: 'Отменено', test: 'Тестовая покупка' }[o.status] || 'Доступ оформлен')}</small></span><strong>${Number(o.amount).toLocaleString('ru-RU')} ₽</strong></li>`).join('')}</ul><p class="muted">Бесплатное демо и доступ, выданный организатором, находятся в вашей библиотеке.</p></section>`;
}
