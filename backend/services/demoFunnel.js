const { createHash } = require('node:crypto');

const DAY = 86400000;
const WINDOW = 7 * DAY;
const RETENTION = 30 * DAY;
const MOSCOW_OFFSET = 3 * 60 * 60 * 1000;
const devices = new Set(['mobile', 'tablet', 'desktop']);
const placements = new Set(['hero', 'sticky', 'together', 'card', 'case', 'checkout', 'start', 'final']);
const paidProducts = new Set(['borrowed-time', 'silence']);
const tags = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
const organicEngines = new Set(['google', 'yandex']);
const stages = new Map([
  ['landing_view', null],
  ['landing_catalog_click', 'catalog_at'],
  ['landing_product_image_open', 'newspaper_at'],
  ['landing_faq_open', 'faq_at'],
  ['register_view', 'form_at'],
]);

function campaignLabel(value) {
  return typeof value === 'string' && /^[\p{L}\d _.-]{1,64}$/u.test(value) &&
    !/\d{10}/.test(value.replace(/[\s._-]/g, '')) ? value.trim() : '';
}

function visitKey(visit) {
  if (!devices.has(visit?.device) || typeof visit.id !== 'string' || !/^[a-f0-9]{32}$/.test(visit.id)) return null;
  return createHash('sha256').update(visit.id).digest('hex');
}

// One row per browser, not a clickstream. Server-only stages are derived from the
// organizer's existing records, including starts on another device and resumed games.
function moscowDay(time) {
  return new Date(time + MOSCOW_OFFSET).toISOString().slice(0, 10);
}

function dayStart(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const time = Date.parse(day + 'T00:00:00+03:00');
  return Number.isFinite(time) && moscowDay(time) === day ? time : NaN;
}

function reportPeriod(period, end) {
  if ([7, 14, 30].includes(period)) {
    return { days: period, start: end - period * DAY, before: end + 1, includeArchive: false };
  }
  if (period === 'all') {
    return { days: 'all', start: dayStart('0001-01-01'), before: end + 1, archiveFrom: '0001-01-01', archiveUntil: moscowDay(end + DAY), includeArchive: true };
  }
  if (period && typeof period === 'object') {
    const start = dayStart(period.from);
    const last = dayStart(period.to);
    if (Number.isFinite(start) && Number.isFinite(last) && start <= last && last <= end) {
      return { days: null, from: period.from, to: period.to, start,
        before: Math.min(end + 1, last + DAY), archiveFrom: period.from,
        archiveUntil: moscowDay(last + DAY), includeArchive: true };
    }
  }
  throw Object.assign(new Error('Укажите 7, 14, 30 дней, весь период или корректный диапазон дат по Москве'), { code: 'INVALID_FUNNEL_PERIOD' });
}

function createDemoFunnel({ query, transaction, postgres = false, now = Date.now }) {
  // Never fall back to non-atomic cleanup: data must first be safely archived.
  if (typeof transaction !== 'function') throw new TypeError('Demo funnel requires database transactions');
  const cutoff = () => new Date(now() - WINDOW).toISOString();

  async function selectRows(q, start, before) {
    const { rows } = await q(
      `SELECT v.visit_hash, v.visited_at, v.device, v.utm_source, v.utm_medium, v.utm_campaign,
         v.utm_content, v.utm_term, v.placement, v.clicked_at, v.catalog_at, v.demo_details_at,
         v.paid_details_at, v.form_at, v.auth_at, v.auth_kind, v.guest_at, v.newspaper_at, v.faq_at,
         CASE WHEN r.id IS NOT NULL THEN g.created_at END AS room_created_at,
         r.game_start_time AS started_at, a.completed_at,
         CASE WHEN r.game_start_time IS NOT NULL THEN (
           SELECT MIN(t.attempted_at) FROM visit_attempts t
           WHERE t.room_id=r.id AND t.user_id=g.room_user_id
         ) END AS trip_at
       FROM demo_visits v
       LEFT JOIN player_runs g ON g.account_id=v.account_id AND g.is_owner=1
         AND g.product_id IN ('borrowed-time','window-case') AND g.created_at>=v.visited_at
       LEFT JOIN rooms r ON r.id=g.room_id AND r.is_test=FALSE
       LEFT JOIN player_attempts a ON a.run_id=g.id
       WHERE v.visited_at >= $1 AND v.visited_at < $2`,
      [new Date(start).toISOString(), new Date(before).toISOString()]);
    return rows;
  }

  async function prune() {
    const end = now();
    // Move only whole Moscow days beyond the existing 30-day rolling window.
    // Such cohorts are mature (seven-day attribution is already complete).
    const before = dayStart(moscowDay(end - RETENTION));
    return transaction(async q => {
      // Serialize pruning across PostgreSQL processes; SQLite uses BEGIN IMMEDIATE.
      if (postgres) {
        await q('LOCK TABLE demo_funnel_daily IN EXCLUSIVE MODE');
        await q('LOCK TABLE demo_visits IN SHARE ROW EXCLUSIVE MODE');
      }
      // Keep only short-lived, day-scoped browser fingerprints for click deduplication.
      // Daily anonymous counts remain available permanently.
      await q('DELETE FROM demo_payment_seen WHERE day_msk < $1', [moscowDay(before)]);
      const { rows: oldest } = await q('SELECT MIN(visited_at) AS first_visit, COUNT(*) AS visits FROM demo_visits WHERE visited_at < $1', [new Date(before).toISOString()]);
      if (!oldest[0]?.first_visit) return;
      const first = timestamp(oldest[0].first_visit);
      if (!Number.isFinite(first)) throw new Error('Invalid demo visit date');
      if (first >= before) return;
      const rows = await selectRows(q, dayStart(moscowDay(first)), before);
      const byDay = new Map();
      for (const row of rows) {
        const day = moscowDay(timestamp(row.visited_at));
        if (!byDay.has(day)) byDay.set(day, []);
        byDay.get(day).push(row);
      }
      // The archive is aggregate-only: no hash, account ID or exact visit timestamp.
      // Deliberately fail on a duplicate day rather than overwrite or double-count it.
      // Archive insertion and raw deletion commit together, or neither does.
      let archivedVisits = 0;
      for (const [day, dailyRows] of byDay) {
        const summary = summarize(dailyRows, null, end);
        if (summary.total.visits !== summary.mature.visits) throw new Error('Cannot archive an unfinished cohort');
        await q('INSERT INTO demo_funnel_daily (day_msk, summary) VALUES ($1, $2)', [day, JSON.stringify(summary)]);
        archivedVisits += summary.total.visits;
      }
      if (archivedVisits !== Number(oldest[0].visits)) throw new Error('Demo archive count mismatch');
      if (archivedVisits) await q('DELETE FROM demo_visits WHERE visited_at < $1', [new Date(before).toISOString()]);
    });
  }

  async function init() {
    await query(`CREATE TABLE IF NOT EXISTS demo_visits (
      visit_hash TEXT PRIMARY KEY, visited_at TEXT NOT NULL, device TEXT NOT NULL,
      utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_content TEXT, utm_term TEXT,
      catalog_at TEXT, newspaper_at TEXT, faq_at TEXT, demo_details_at TEXT, paid_details_at TEXT,
      clicked_at TEXT, placement TEXT, form_at TEXT, auth_at TEXT, auth_kind TEXT, guest_at TEXT,
      account_id TEXT UNIQUE REFERENCES player_accounts(id) ON DELETE SET NULL
    )`);
    await query('CREATE TABLE IF NOT EXISTS demo_funnel_daily (day_msk TEXT PRIMARY KEY, summary TEXT NOT NULL)');
    await query(`CREATE TABLE IF NOT EXISTS demo_payment_daily (
      day_msk TEXT NOT NULL, product TEXT NOT NULL, clicks INTEGER NOT NULL,
      visitors INTEGER NOT NULL, PRIMARY KEY (day_msk, product)
    )`);
    await query(`CREATE TABLE IF NOT EXISTS demo_payment_seen (
      day_msk TEXT NOT NULL, product TEXT NOT NULL, visitor_hash TEXT NOT NULL,
      PRIMARY KEY (day_msk, product, visitor_hash)
    )`);
    await query('CREATE INDEX IF NOT EXISTS idx_demo_visits_time ON demo_visits(visited_at)');
    await query('CREATE INDEX IF NOT EXISTS idx_demo_trip_time ON visit_attempts(room_id, user_id, attempted_at)');
    await prune();
  }

  async function recordPaidAction(key, product, prefix = '') {
    if (!paidProducts.has(product)) return false;
    const day = moscowDay(now());
    // Different days cannot be linked using the stored digest alone.
    const dailyKey = createHash('sha256').update(day + ':' + key).digest('hex');
    await transaction(async q => {
      for (const label of ['all', product].map(value => prefix + value)) {
        const { rows } = await q(`INSERT INTO demo_payment_seen (day_msk, product, visitor_hash)
          VALUES ($1, $2, $3) ON CONFLICT(day_msk, product, visitor_hash) DO NOTHING
          RETURNING visitor_hash`, [day, label, dailyKey]);
        await q(`INSERT INTO demo_payment_daily (day_msk, product, clicks, visitors)
          VALUES ($1, $2, 1, $3) ON CONFLICT(day_msk, product) DO UPDATE SET
          clicks=demo_payment_daily.clicks+1, visitors=demo_payment_daily.visitors+excluded.visitors`,
          [day, label, rows.length ? 1 : 0]);
      }
    });
    return true;
  }

  async function paymentReport(q, range, end) {
    // Report whole Moscow days, including today, instead of attributing clicks
    // to the date of the person's first visit.
    const from = range.archiveFrom || moscowDay(end - (range.days - 1) * DAY);
    const until = range.archiveUntil || moscowDay(end + DAY);
    const { rows } = await q(`SELECT product, SUM(clicks) AS clicks, SUM(visitors) AS visitors
      FROM demo_payment_daily WHERE day_msk >= $1 AND day_msk < $2 GROUP BY product`, [from, until]);
    const counts = prefix => Object.fromEntries(['all', ...paidProducts].map(product => {
      const row = rows.find(row => row.product === prefix + product);
      return [product, { clicks: Number(row?.clicks || 0), visitors: Number(row?.visitors || 0) }];
    }));
    return { payment: counts(''), paid_details_clicks: counts('details:') };
  }

  async function record({ visit, event, product, placement } = {}) {
    const key = visitKey(visit);
    if (!key) return false;
    if (event === 'landing_payment_click') return recordPaidAction(key, product);
    let column = stages.get(event);
    if (event === 'landing_case_open') {
      if (product === 'window-case') column = 'demo_details_at';
      if (paidProducts.has(product)) {
        await recordPaidAction(key, product, 'details:');
        column = 'paid_details_at';
      }
    }
    if (event === 'landing_demo_click' && placements.has(placement)) column = 'clicked_at';
    if (column === undefined) return false;

    const time = new Date(now()).toISOString();
    const columns = ['visit_hash', 'visited_at', 'device', ...tags];
    const campaign = tags.map(tag => campaignLabel(visit.campaign?.[tag]));
    // Reuse the existing report dimensions without sending/storing a referrer
    // URL or adding synthetic UTM parameters to any player-facing links.
    if (!campaign.some(Boolean) && organicEngines.has(visit.searchEngine)) {
      campaign[0] = visit.searchEngine;
      campaign[1] = 'organic';
    }
    const values = [key, time, visit.device, ...campaign];
    const fields = [];
    if (column) {
      fields.push(column);
      values.push(time);
      if (column === 'clicked_at') {
        fields.push('placement');
        values.push(placement);
      }
    }
    // A navigation can deliver the click before the view. Preserve the first values in either order.
    const updates = fields.map(name => `${name}=excluded.${name}`).join(', ');
    const action = fields.length
      ? `UPDATE SET ${updates}
         WHERE demo_visits.${column} IS NULL AND demo_visits.visited_at >= $${values.length + 1}`
      : 'NOTHING';
    const placeholders = values.map((_, i) => '$' + (i + 1));
    await query(`INSERT INTO demo_visits (${columns.concat(fields).join(', ')})
      VALUES (${placeholders.join(', ')}) ON CONFLICT(visit_hash) DO ${action}`,
      fields.length ? [...values, cutoff()] : values);
    return true;
  }

  async function identify(visit, accountId, kind) {
    const key = visitKey(visit);
    if (!key || !accountId || !['register', 'login', 'return'].includes(kind)) return;
    await query(`UPDATE demo_visits SET account_id=$1, auth_at=$2, auth_kind=$3
      WHERE visit_hash=$4 AND visited_at >= $5 AND auth_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM demo_visits WHERE account_id=$1)`,
      [accountId, new Date(now()).toISOString(), kind, key, cutoff()]);
  }

  async function guestJoined(roomId) {
    await query(`UPDATE demo_visits SET guest_at=$1
      WHERE guest_at IS NULL AND visited_at >= $2 AND account_id IN (
        SELECT g.account_id FROM player_runs g JOIN rooms r ON r.id=g.room_id AND r.is_test=FALSE
        WHERE g.room_id=$3 AND g.is_owner=1 AND g.product_id IN ('borrowed-time','window-case')
          AND g.created_at>=demo_visits.visited_at
      )`,
      [new Date(now()).toISOString(), cutoff(), roomId]);
  }

  async function report(period = 30) {
    const end = now();
    const range = reportPeriod(period, end);
    return transaction(async q => {
      // Raw rows and historic aggregates must be read in one consistent snapshot.
      // Otherwise a concurrent cleanup could make a day's counts disappear or double.
      if (postgres) await q('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const live = summarize(await selectRows(q, range.start, range.before), range.days, end);
      const paidActions = await paymentReport(q, range, end);
      if (!range.includeArchive) return { ...live, ...paidActions };
      const { rows } = await q(
        'SELECT day_msk, summary FROM demo_funnel_daily WHERE day_msk >= $1 AND day_msk < $2 ORDER BY day_msk',
        [range.archiveFrom, range.archiveUntil]);
      const archived = rows.map(row => {
        const summary = JSON.parse(row.summary);
        // Older summaries have no ordered transitions, but retain daily totals.
        const { visits, starts = 0 } = summary.total;
        return { ...summary, daily: [{ date: row.day_msk, visits, starts }] };
      });
      const merged = mergeSummaries([...archived, live], range.days);
      if (range.from) Object.assign(merged, { from: range.from, to: range.to });
      return { ...merged, ...paidActions };
    });
  }

  return { init, prune, record, identify, guestJoined, report };
}

function timestamp(value) {
  if (!value) return NaN;
  if (value instanceof Date) return value.getTime();
  // SQLite CURRENT_TIMESTAMP is UTC without an explicit timezone.
  return Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value) ? value.replace(' ', 'T') + 'Z' : value);
}

function summarize(rows, days, end) {
  const visitors = new Map();
  for (const row of rows) {
    const first = timestamp(row.visited_at);
    const withinWindow = date => timestamp(date) >= first && timestamp(date) <= Math.min(end, first + WINDOW);
    if (!visitors.has(row.visit_hash)) {
      const clicked = withinWindow(row.clicked_at);
      visitors.set(row.visit_hash, {
        row,
        funnel: {
          visits: true, clicks: clicked,
          accounts: clicked && withinWindow(row.auth_at) && timestamp(row.auth_at) >= timestamp(row.clicked_at),
          rooms: false, starts: false,
        },
        flags: {
          visits: true, catalog: !!row.catalog_at, newspaper: !!row.newspaper_at, faq: !!row.faq_at,
          paid_details: !!row.paid_details_at, demo_details: !!row.demo_details_at,
          demo_clicks: !!row.clicked_at, registration_views: !!row.form_at,
          registrations: row.auth_kind === 'register', returning: ['login', 'return'].includes(row.auth_kind),
          rooms: false, guests: !!row.guest_at, starts: false, first_trips: false, completions: false,
        },
        mature: first + WINDOW <= end,
      });
    }
    const { flags, funnel } = visitors.get(row.visit_hash);
    if (!withinWindow(row.room_created_at)) continue;
    flags.rooms = true;
    const afterAccount = funnel.accounts && timestamp(row.room_created_at) >= timestamp(row.auth_at);
    funnel.rooms ||= afterAccount;
    if (!withinWindow(row.started_at)) continue;
    flags.starts = true;
    funnel.starts ||= afterAccount && timestamp(row.started_at) >= timestamp(row.room_created_at);
    // SQLite records trips at second precision.
    const trip = timestamp(row.trip_at);
    flags.first_trips ||= trip >= Math.floor(timestamp(row.started_at) / 1000) * 1000 &&
      trip <= Math.min(end, first + WINDOW);
    flags.completions ||= withinWindow(row.completed_at);
  }

  const total = { visits: 0 };
  const mature = { visits: 0 };
  const funnel = { visits: 0, clicks: 0, accounts: 0, rooms: 0, starts: 0 };
  const daily = new Map();
  const devices = new Map(), placements = new Map(), campaigns = new Map();
  function count(target, flags) {
    for (const [name, value] of Object.entries(flags)) target[name] = (target[name] || 0) + Number(value);
  }
  function group(map, labels, flags) {
    const id = JSON.stringify(labels);
    if (!map.has(id)) map.set(id, labels);
    count(map.get(id), flags);
  }
  for (const { row, flags, funnel: path, mature: settled } of visitors.values()) {
    count(total, flags);
    count(funnel, path);
    const date = moscowDay(timestamp(row.visited_at));
    if (!daily.has(date)) daily.set(date, { date, visits: 0, starts: 0 });
    count(daily.get(date), { visits: true, starts: flags.starts });
    if (settled) count(mature, flags);
    group(devices, { device: row.device }, flags);
    if (row.placement) group(placements, { placement: row.placement }, flags);
    group(campaigns, Object.fromEntries(tags.map(tag => [tag, row[tag]])), flags);
  }
  const ranked = map => Array.from(map.values()).sort((a, b) => b.visits - a.visits);
  return { days, window_days: 7, total, mature, funnel, daily: [...daily.values()], devices: ranked(devices), placements: ranked(placements), campaigns: ranked(campaigns) };
}

function mergeSummaries(summaries, days) {
  const total = { visits: 0 };
  const mature = { visits: 0 };
  const funnel = { visits: 0, clicks: 0, accounts: 0, rooms: 0, starts: 0 };
  const daily = new Map();
  const grouping = { devices: { labels: ['device'], rows: new Map() },
    placements: { labels: ['placement'], rows: new Map() },
    campaigns: { labels: tags, rows: new Map() } };
  function addCounts(target, source) {
    for (const [key, value] of Object.entries(source)) {
      if (typeof value === 'number') target[key] = (target[key] || 0) + value;
    }
  }
  for (const summary of summaries) {
    addCounts(total, summary.total);
    addCounts(mature, summary.mature);
    if (summary.funnel) addCounts(funnel, summary.funnel);
    for (const day of summary.daily) {
      if (!daily.has(day.date)) daily.set(day.date, { date: day.date });
      addCounts(daily.get(day.date), day);
    }
    for (const [group, { labels, rows }] of Object.entries(grouping)) {
      for (const data of summary[group]) {
        const groupLabels = Object.fromEntries(labels.map(label => [label, data[label]]));
        const key = JSON.stringify(groupLabels);
        if (!rows.has(key)) rows.set(key, groupLabels);
        addCounts(rows.get(key), data);
      }
    }
  }
  const ranked = rows => [...rows.values()].sort((a, b) => b.visits - a.visits);
  return { days, window_days: 7, total, mature, funnel, daily: [...daily.values()],
    devices: ranked(grouping.devices.rows), placements: ranked(grouping.placements.rows), campaigns: ranked(grouping.campaigns.rows) };
}

module.exports = { createDemoFunnel, reportPeriod };
