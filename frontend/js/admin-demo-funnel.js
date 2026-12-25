(() => {
  'use strict';
  const panel = document.getElementById('demo-funnel');
  if (!panel) return;
  const period = panel.querySelector('select');
  const status = panel.querySelector('[role=status]');
  const report = panel.querySelector('.funnel-report');
  const refresh = panel.querySelector('button');
  const dates = panel.querySelector('.funnel-dates');
  const from = panel.querySelector('#demo-funnel-from');
  const to = panel.querySelector('#demo-funnel-to');
  const moscowDay = time => new Date(time + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

  function updateDates() {
    dates.hidden = period.value !== 'custom';
    if (dates.hidden) return;
    const today = moscowDay(Date.now());
    from.max = to.max = today;
    if (!from.value) from.value = moscowDay(Date.now() - 29 * 86400000);
    if (!to.value) to.value = today;
  }
  const device = { mobile: 'Телефон', tablet: 'Планшет', desktop: 'Компьютер' };
  const button = {
    hero: 'Первый экран', sticky: 'Нижняя панель', together: 'С кем играть',
    card: 'Карточка демо', case: 'Описание демо', checkout: 'Описание платного дела',
    start: 'Как начать', final: 'Финальный блок',
  };
  const steps = {
    visits: 'Первые посещения', demo_clicks: 'Переход к демо', registration_views: 'Открытие формы',
    registrations: 'Регистрация', returning: 'Вход в существующий аккаунт',
    rooms: 'Создание комнаты демо', guests: 'К команде присоединился гость',
    starts: 'Запуск таймера', first_trips: 'Первая поездка', completions: 'Завершение демо',
    catalog: 'Переход к списку дел', demo_details: 'Открытие описания демо',
    paid_details: 'Открытие платного описания', newspaper: 'Просмотр газеты', faq: 'Просмотр ответов на вопросы',
  };

  function element(tag, value) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function table(title, columns, rows) {
    const region = element('div');
    region.className = 'funnel-scroll';
    region.tabIndex = 0;
    region.setAttribute('role', 'region');
    region.setAttribute('aria-label', title);
    const grid = element('table');
    grid.append(element('caption', title));
    const head = grid.createTHead().insertRow();
    for (const column of columns) head.append(element('th', column));
    const body = grid.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      for (const value of row) tr.append(element('td', value ?? 0));
    }
    region.append(grid);
    report.append(region);
  }

  const share = (value, visits) => visits ? (value / visits).toLocaleString('ru-RU', { style: 'percent', maximumFractionDigits: 1 }) : '—';

  function render({ total, mature, devices, campaigns, placements, payment, paid_details_clicks }) {
    if (payment) {
      table('Платные дела: «Подробнее» и «Оплатить»',
        ['Дело', 'Подробнее: нажатия', 'Подробнее: посетители', 'Оплатить: нажатия', 'Оплатить: посетители'],
        [['Все платные дела', 'all'], ['Время взаймы', 'borrowed-time'], ['Ставка на молчание', 'silence']]
          .map(([label, id]) => [label, paid_details_clicks?.[id]?.clicks, paid_details_clicks?.[id]?.visitors,
            payment[id]?.clicks, payment[id]?.visitors]));
      report.append(element('p', 'Это открытия описания и переходы в Telegram, не покупки. Повторные нажатия считаются отдельно; посетитель определяется по браузеру один раз за день для каждого действия, а за период суммируются дневные итоги (по Москве).'));
    }
    if (!total.visits) {
      status.textContent = 'За этот период ещё нет данных.';
      return;
    }
    status.textContent = mature.visits
      ? `Запустили дело за 7 дней — ${share(mature.starts, mature.visits)} (${mature.starts} из ${mature.visits}). Учтены первые визиты, с которых прошло 7 дней.`
      : 'Для итоговой конверсии нужны первые визиты давностью от 7 дней. Ниже показаны промежуточные данные.';
    report.append(element('p', 'Каждый браузер учитывается один раз за 30 дней. После очистки исходных записей история остаётся в обезличенных суточных итогах. Действия организаторов за первые 7 дней привязаны к первому визиту. Гость по ссылке не считается отдельным стартом. Шаги могут проходить в разном порядке.'));
    table('Действия за 7 дней с первого визита', ['Действие', 'Посетители', 'От всех визитов'],
      Object.entries(steps).map(([id, label]) => [label, total[id], share(total[id], total.visits)]));
    for (const [title, groups, label] of [
      ['Устройства', devices, row => device[row.device]],
      ['Источник / канал / кампания / объявление / запрос', campaigns, row =>
        [row.utm_source, row.utm_medium, row.utm_campaign, row.utm_content, row.utm_term].map(s => s || '—').join(' / ')],
      ['Первое нажатие «Начать бесплатно»', placements, row => button[row.placement]],
    ]) {
      if (!groups.length) continue;
      table(title, ['Группа', 'Посетители', 'Регистрации', 'Комнаты', 'Старты', 'Доля стартов'],
        groups.map(row => [label(row), row.visits, row.registrations, row.rooms, row.starts, share(row.starts, row.visits)]));
    }
  }

  async function load() {
    if (!panel.open || panel.hidden || refresh.disabled) return;
    updateDates();
    report.replaceChildren();
    if (period.value === 'custom' && (!from.value || !to.value || from.value > to.value || to.value > moscowDay(Date.now()))) {
      status.textContent = 'Укажите корректный диапазон дат по Москве.';
      return;
    }
    const params = period.value === 'custom'
      ? new URLSearchParams({ from: from.value, to: to.value })
      : new URLSearchParams({ days: period.value });
    refresh.disabled = period.disabled = from.disabled = to.disabled = true;
    status.textContent = 'Загружаем отчёт…';
    try {
      const response = await window.gameNetwork.fetch('/api/player/admin/manage/demo-funnel?' + params, {
        headers: { Authorization: 'Bearer ' + localStorage.getItem('token') }, cache: 'no-store',
      });
      if (!response.ok) throw new Error();
      render(await response.json());
    } catch {
      status.textContent = 'Не удалось загрузить отчёт. Проверьте подключение и повторите попытку.';
    } finally {
      refresh.disabled = period.disabled = from.disabled = to.disabled = false;
    }
  }
  panel.addEventListener('toggle', load);
  refresh.addEventListener('click', load);
  period.addEventListener('change', load);
  from.addEventListener('change', load);
  to.addEventListener('change', load);
})();
