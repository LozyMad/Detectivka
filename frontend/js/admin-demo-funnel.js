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

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  const number = (value = 0) => value.toLocaleString('ru-RU');
  const share = (value, visits) => visits ? (value / visits).toLocaleString('ru-RU', {
    style: 'percent', maximumFractionDigits: 1,
  }) : '—';

  function card(title) {
    const node = element('section', undefined, 'funnel-card');
    node.append(element('h2', title));
    return node;
  }

  function metrics(total, mature) {
    const grid = element('div', undefined, 'funnel-metrics');
    for (const [label, value, detail] of [
      ['Первые визиты', number(total.visits), 'Один визит на браузер за 30 дней'],
      ['Нажали «Начать бесплатно»', number(total.demo_clicks), share(total.demo_clicks, total.visits) + ' от визитов'],
      ['Запустили демо', number(total.starts), share(total.starts, total.visits) + ' от визитов'],
      ['Конверсия за полные 7 дней', share(mature.starts, mature.visits), mature.visits
        ? number(mature.starts) + ' из ' + number(mature.visits) + ' визитов давностью от 7 дней'
        : 'Пока нет визитов давностью от 7 дней'],
    ]) {
      const tile = element('div', undefined, 'funnel-card');
      tile.append(element('span', label), element('strong', value), element('small', detail));
      grid.append(tile);
    }
    return grid;
  }

  function journey(funnel) {
    const node = card('Воронка до старта демо');
    if (!funnel.visits) {
      node.append(element('p', 'Для этих дат сохранились только суточные итоги. Последовательность переходов недоступна.'));
      return node;
    }
    const stages = [
      ['visits', 'Первый визит'], ['clicks', 'Начать бесплатно'],
      ['accounts', 'Регистрация или вход'], ['rooms', 'Создание комнаты'], ['starts', 'Запуск таймера'],
    ];
    const list = element('ol');
    let previous = null;
    let biggestLoss = 0;
    let lossStage;
    for (const [key, label] of stages) {
      const count = funnel[key];
      const row = element('li');
      const track = element('div', undefined, 'funnel-track');
      const fill = element('div');
      fill.style.width = count / funnel.visits * 100 + '%';
      track.append(fill);
      const lost = previous - count;
      const change = previous === null ? 'Все визиты' : previous
        ? share(count, previous) + ' дальше · −' + number(lost) : '—';
      row.append(element('span', label), element('strong', number(count)), track, element('small', change));
      list.append(row);
      if (lost > biggestLoss) {
        biggestLoss = lost;
        lossStage = label;
      }
      previous = count;
    }
    node.append(list);
    if (lossStage) {
      node.append(element('p', 'Больше всего посетителей остановились перед этапом «' + lossStage + '» — ' +
        number(biggestLoss) + '.', 'funnel-loss'));
    }
    node.append(element('small', 'Каждый этап учитывает только прошедших предыдущий. Полосы показывают долю от всех визитов.'));
    return node;
  }

  function trend(daily) {
    daily.sort((a, b) => a.date.localeCompare(b.date));
    const first = Date.parse(daily[0].date);
    const last = Date.parse(daily.at(-1).date);
    const days = (last - first) / 86400000 + 1;
    const interval = Math.ceil(days / 31);
    const bins = Array.from({ length: Math.ceil(days / interval) }, (_, index) => {
      const start = first + index * interval * 86400000;
      const end = Math.min(last, start + (interval - 1) * 86400000);
      return { date: new Date(start).toISOString().slice(0, 10), end: new Date(end).toISOString().slice(0, 10), visits: 0, starts: 0 };
    });
    for (const day of daily) {
      const bin = bins[Math.floor((Date.parse(day.date) - first) / 86400000 / interval)];
      bin.visits += day.visits;
      bin.starts += day.starts;
    }
    daily = bins;
    const node = card('Визиты и старты по датам');
    const legend = element('div', undefined, 'funnel-legend');
    legend.append(element('span', 'Визиты'), element('span', 'Старты'));
    const chart = element('div', undefined, 'funnel-chart');
    const max = Math.max(...daily.map(day => day.visits), 1);
    const date = value => value.split('-').reverse().join('.');
    const readout = element('p', 'Выберите столбец, чтобы увидеть числа.');
    for (const day of daily) {
      const column = element('button');
      column.type = 'button';
      const label = date(day.date) + (day.date === day.end ? '' : ' – ' + date(day.end)) + ' · Визиты — ' + number(day.visits) + ' · Старты — ' + number(day.starts);
      column.setAttribute('aria-label', label);
      for (const key of ['visits', 'starts']) {
        const bar = element('span');
        bar.style.height = day[key] / max * 100 + '%';
        column.append(bar);
      }
      const show = () => { readout.textContent = label; };
      column.addEventListener('pointerenter', show);
      column.addEventListener('focus', show);
      column.addEventListener('click', show);
      chart.append(column);
    }
    const axis = element('div', undefined, 'funnel-axis');
    axis.append(element('span', date(daily[0].date)), element('span', date(daily.at(-1).end)));
    node.append(legend, chart, axis, readout, element('small',
      'По дате первого визита (Москва). Крайние дни могут быть неполными. Старты учитываются за 7 дней после визита.'));
    return node;
  }

  function table(title, columns, rows) {
    const region = element('div', undefined, 'funnel-scroll');
    region.tabIndex = 0;
    region.setAttribute('role', 'region');
    region.setAttribute('aria-label', title);
    const grid = element('table');
    grid.setAttribute('aria-label', title);
    const head = grid.createTHead().insertRow();
    for (const column of columns) head.append(element('th', column));
    const body = grid.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      row.forEach((value, index) => {
        const cell = element('td', value);
        cell.dataset.label = columns[index];
        tr.append(cell);
      });
    }
    region.append(grid);
    return region;
  }

  function breakdown({ devices, campaigns, placements }) {
    const node = card('Конверсия по группам');
    const groups = [
      ['Устройства', devices, row => device[row.device]],
      ['Источники', campaigns, row => {
        const tags = [row.utm_source, row.utm_medium, row.utm_campaign, row.utm_content, row.utm_term];
        const engine = row.utm_medium === 'organic' && ['google', 'yandex'].includes(row.utm_source) && !tags.slice(2).some(Boolean)
          ? { google: 'Google', yandex: 'Яндекс' }[row.utm_source] : '';
        return engine ? engine + ' · органический поиск' : tags.some(Boolean) ? tags.map(s => s || '—').join(' / ') : 'Источник не отмечен';
      }],
      ['Кнопки демо', placements, row => button[row.placement]],
    ];
    const controls = element('div', undefined, 'funnel-switch');
    const content = element('div');
    for (const [title, rows, label] of groups) {
      const toggle = element('button', title);
      toggle.type = 'button';
      toggle.addEventListener('click', () => {
        for (const item of controls.children) item.setAttribute('aria-pressed', item === toggle);
        content.replaceChildren();
        if (!rows.length) {
          content.append(element('p', 'За этот период нет нажатий на кнопки демо.'));
          return;
        }
        if (rows === campaigns) content.append(element('small', 'Источник / канал / кампания / объявление / запрос'));
        if (rows === placements) content.append(element('small', 'По первому нажатию «Начать бесплатно».'));
        content.append(table(title, ['Группа', 'Визиты', 'Регистрации', 'Комнаты', 'Старты', 'Доля стартов'],
          rows.map(row => [label(row), number(row.visits), number(row.registrations), number(row.rooms),
            number(row.starts), share(row.starts, row.visits)])));
      });
      controls.append(toggle);
    }
    node.append(controls, content);
    controls.firstElementChild.click();
    return node;
  }

  function render(data) {
    const { total, mature, funnel, daily } = data;
    const paid = card('Платные дела');
    paid.append(table('Платные дела', ['Дело', 'Подробнее: нажатия', 'Подробнее: посетители', 'Оплатить: нажатия', 'Оплатить: посетители'],
      [['Все платные дела', 'all'], ['Время взаймы', 'borrowed-time'], ['Ставка на молчание', 'silence']]
        .map(([label, id]) => [label, data.paid_details_clicks?.[id]?.clicks ?? 0, data.paid_details_clicks?.[id]?.visitors ?? 0,
          data.payment?.[id]?.clicks ?? 0, data.payment?.[id]?.visitors ?? 0])));
    paid.append(element('small', '«Подробнее» открывает описание, «Оплатить» ведёт в Telegram. Повторные нажатия считаются отдельно. Посетители учитываются один раз за день для каждого действия, затем дневные итоги суммируются.'));
    if (!total.visits) {
      report.append(paid);
      status.textContent = 'За этот период ещё нет данных.';
      return;
    }
    const charts = element('div', undefined, 'funnel-charts');
    charts.append(journey(funnel), trend(daily));
    const actions = card('Все действия за 7 дней с первого визита');
    actions.append(table('Все действия', ['Действие', 'Посетители', 'От визитов'],
      Object.entries(steps).map(([id, label]) => [label, number(total[id]), share(total[id], total.visits)])));
    status.textContent = 'Действия организаторов за первые 7 дней с визита. В общих показателях учтены все старты, включая запуски через кабинет. Гости по ссылке отдельно не учитываются.';
    if (funnel.visits && funnel.visits < total.visits) {
      charts.firstElementChild.append(element('p', 'Воронка охватывает ' + number(funnel.visits) + ' из ' +
        number(total.visits) + ' визитов. Для остальных сохранились только суточные итоги.'));
    }
    report.replaceChildren(metrics(total, mature), charts, paid, breakdown(data), actions);
  }

  async function load() {
    if (panel.hidden || refresh.disabled) return;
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
  window.adminDemoFunnel = { load };
  refresh.addEventListener('click', load);
  period.addEventListener('change', load);
  from.addEventListener('change', load);
  to.addEventListener('change', load);
})();
