'use strict';

(() => {
  const panel = document.getElementById('caseFeedback-tab');
  const list = panel.querySelector('[data-feedback-list]');
  const status = panel.querySelector('[data-feedback-status]');
  const previous = panel.querySelector('[data-feedback-prev]');
  const next = panel.querySelector('[data-feedback-next]');
  const refresh = panel.querySelector('[data-feedback-refresh]');
  let page = 1;
  let busy = false;

  function cell(row, text, multiline = false) {
    const node = row.insertCell();
    node.textContent = text;
    if (multiline) {
      node.style.whiteSpace = 'pre-wrap';
      node.style.overflowWrap = 'anywhere';
      node.style.minWidth = '12rem';
    }
  }

  async function load(requested = 1) {
    if (busy) return;
    busy = true;
    previous.disabled = next.disabled = refresh.disabled = true;
    status.textContent = 'Загружаем отзывы…';
    try {
      const response = await window.gameNetwork.fetch('/api/player/admin/manage/case-feedback?page=' + requested, {
        cache: 'no-store',
        headers: { Authorization: 'Bearer ' + localStorage.getItem('token') },
      });
      if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ?
        'Отзывы доступны только главному администратору.' : 'Не удалось загрузить отзывы.');
      const data = await response.json();
      page = data.page;
      list.replaceChildren();
      for (const item of data.items) {
        const row = list.insertRow();
        cell(row, new Date(item.created_at).toLocaleString('ru-RU'));
        cell(row, item.case_title);
        cell(row, item.username + ' · комната №' + item.room_id);
        cell(row, item.rating + ' / 5');
        cell(row, item.discovery_source, true);
        cell(row, item.comment || '—', true);
      }
      status.textContent = data.items.length ? 'Страница ' + page : 'Отзывов пока нет.';
      previous.disabled = page <= 1;
      next.disabled = !data.has_more;
    } catch (error) {
      list.replaceChildren();
      status.textContent = error.message || 'Не удалось загрузить отзывы.';
    } finally {
      busy = false;
      refresh.disabled = false;
    }
  }

  previous.onclick = () => load(page - 1);
  next.onclick = () => load(page + 1);
  refresh.onclick = () => load(page);
  window.adminCaseFeedback = { load };
})();
