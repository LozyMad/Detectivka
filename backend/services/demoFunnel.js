const { createHash } = require('node:crypto');

const DAY = 86400000;
const WINDOW = 7 * DAY;
const RETENTION = 30 * DAY;
const devices = new Set(['mobile', 'tablet', 'desktop']);
const placements = new Set(['hero', 'sticky', 'together', 'card', 'case', 'checkout', 'start', 'final']);
const tags = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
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
function createDemoFunnel({ query, now = Date.now }) {
  const cutoff = () => new Date(now() - WINDOW).toISOString();
  const prune = () => query('DELETE FROM demo_visits WHERE visited_at < $1', [new Date(now() - RETENTION).toISOString()]);

  async function init() {
    await query(`CREATE TABLE IF NOT EXISTS demo_visits (
      visit_hash TEXT PRIMARY KEY, visited_at TEXT NOT NULL, device TEXT NOT NULL,
      utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_content TEXT, utm_term TEXT,
      catalog_at TEXT, newspaper_at TEXT, faq_at TEXT, demo_details_at TEXT, paid_details_at TEXT,
      clicked_at TEXT, placement TEXT, form_at TEXT, auth_at TEXT, auth_kind TEXT, guest_at TEXT,
      account_id TEXT UNIQUE REFERENCES player_accounts(id) ON DELETE SET NULL
    )`);
    await query('CREATE INDEX IF NOT EXISTS idx_demo_visits_time ON demo_visits(visited_at)');
    await query('CREATE INDEX IF NOT EXISTS idx_demo_trip_time ON visit_attempts(room_id, user_id, attempted_at)');
    await prune();
  }

  async function record({ visit, event, product, placement } = {}) {
    const key = visitKey(visit);
    if (!key) return false;
    let column = stages.get(event);
    if (event === 'landing_case_open') {
      if (product === 'window-case') column = 'demo_details_at';
      if (product === 'silence' || product === 'borrowed-time') column = 'paid_details_at';
    }
    if (event === 'landing_demo_click' && placements.has(placement)) column = 'clicked_at';
    if (column === undefined) return false;

    const time = new Date(now()).toISOString();
    const columns = ['visit_hash', 'visited_at', 'device', ...tags];
    const values = [key, time, visit.device, ...tags.map(tag => campaignLabel(visit.campaign?.[tag]))];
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

  async function report(days = 30) {
    const end = now();
    const start = new Date(end - days * DAY).toISOString();
    const { rows } = await query(
      `SELECT v.visit_hash, v.visited_at, v.device, v.utm_source, v.utm_medium, v.utm_campaign,
         v.utm_content, v.utm_term, v.placement, v.clicked_at, v.catalog_at, v.demo_details_at,
         v.paid_details_at, v.form_at, v.auth_kind, v.guest_at, v.newspaper_at, v.faq_at,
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
       LEFT JOIN player_attempts a ON a.run_id=g.id WHERE v.visited_at >= $1`, [start]);
    return summarize(rows, days, end);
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
      visitors.set(row.visit_hash, {
        row,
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
    const { flags } = visitors.get(row.visit_hash);
    if (!withinWindow(row.room_created_at)) continue;
    flags.rooms = true;
    if (!withinWindow(row.started_at)) continue;
    flags.starts = true;
    // SQLite records trips at second precision.
    const trip = timestamp(row.trip_at);
    flags.first_trips ||= trip >= Math.floor(timestamp(row.started_at) / 1000) * 1000 &&
      trip <= Math.min(end, first + WINDOW);
    flags.completions ||= withinWindow(row.completed_at);
  }

  const total = { visits: 0 };
  const mature = { visits: 0 };
  const devices = new Map(), placements = new Map(), campaigns = new Map();
  function count(target, flags) {
    for (const [name, value] of Object.entries(flags)) target[name] = (target[name] || 0) + Number(value);
  }
  function group(map, labels, flags) {
    const id = JSON.stringify(labels);
    if (!map.has(id)) map.set(id, labels);
    count(map.get(id), flags);
  }
  for (const { row, flags, mature: settled } of visitors.values()) {
    count(total, flags);
    if (settled) count(mature, flags);
    group(devices, { device: row.device }, flags);
    if (row.placement) group(placements, { placement: row.placement }, flags);
    group(campaigns, Object.fromEntries(tags.map(tag => [tag, row[tag]])), flags);
  }
  const ranked = map => Array.from(map.values()).sort((a, b) => b.visits - a.visits);
  return { days, window_days: 7, total, mature, devices: ranked(devices), placements: ranked(placements), campaigns: ranked(campaigns) };
}

module.exports = { createDemoFunnel };
