const assert = require('node:assert/strict');
const { test } = require('node:test');
const sqlite = require('../backend/node_modules/sqlite3');
const { createDemoFunnel } = require('../backend/services/demoFunnel');
const { browser, flush } = require('./test-helpers/browser-runtime.cjs');

const day = 86400000;
const visit = { id: 'a'.repeat(32), device: 'mobile', campaign: { utm_source: 'vk', utm_medium: 'social' } };

async function fixture(t) {
  const db = new sqlite.Database(':memory:');
  t.after(() => new Promise(resolve => db.close(resolve)));
  const query = (sql, params = []) => new Promise((resolve, reject) =>
    db.all(sql, params, (error, rows) => error ? reject(error) : resolve({rows})));
  for (const sql of [
    'PRAGMA foreign_keys=ON',
    'CREATE TABLE player_accounts (id TEXT PRIMARY KEY)',
    "INSERT INTO player_accounts VALUES ('owner'),('other')",
    'CREATE TABLE player_runs (id TEXT, room_id INTEGER, room_user_id INTEGER, account_id TEXT, product_id TEXT, created_at TEXT, is_owner INTEGER)',
    'CREATE TABLE rooms (id INTEGER, is_test INTEGER, game_start_time TEXT)',
    'CREATE TABLE visit_attempts (room_id INTEGER, user_id INTEGER, attempted_at TEXT)',
    'CREATE TABLE player_attempts (run_id TEXT, completed_at TEXT)',
  ]) await query(sql);
  let now = Date.parse('2026-12-01T10:00:00.600Z');
  const transaction = async work => {
    await query('BEGIN IMMEDIATE');
    try {
      const result = await work(query);
      await query('COMMIT');
      return result;
    } catch (error) {
      await query('ROLLBACK');
      throw error;
    }
  };
  const funnel = createDemoFunnel({ query, transaction, now: () => now });
  await funnel.init();
  const after = n => new Date(now + day*n).toISOString();
  return { funnel, query, after, advance: n => { now += day*n; }, setNow: value => { now = Date.parse(value); } };
}

test('first touch survives retries, late delivery and a switch to login', async t => {
  const { funnel, query, advance } = await fixture(t);
  const event = (event, data = {}) => funnel.record({ visit, event, ...data });
  assert.equal(await event('demo_started'), false);
  assert.equal(await event('registration_success'), false);
  assert.equal(await event('landing_demo_click', {placement:'free-form text'}), false);
  assert.equal(await event('landing_view', {visit:{id:'invalid', device:'mobile'}}), false);
  await event('landing_demo_click', {placement:'card'});
  await event('landing_view', {visit:{...visit, campaign:{utm_source:'other'}}});
  await event('landing_demo_click', {placement:'hero'});
  await event('landing_case_open', {product:'silence'});
  await event('landing_case_open', {product:'window-case'});
  await event('register_view');
  await funnel.identify(visit, 'owner', 'login');
  await funnel.identify(visit, 'other', 'register');
  const report = await funnel.report();
  assert.equal(report.total.visits, 1);
  assert.equal(report.total.registrations, 0);
  assert.equal(report.total.returning, 1);
  assert.equal(report.total.registration_views, 1);
  assert.equal(report.total.paid_details, 1);
  assert.equal(report.total.demo_details, 1);
  assert.equal(report.campaigns[0].utm_source, 'vk');
  assert.equal(report.placements[0].placement, 'card');
  assert.doesNotMatch(JSON.stringify(report), /visit_hash|owner|account_id/);
  assert.notEqual((await query('SELECT visit_hash FROM demo_visits')).rows[0].visit_hash, visit.id);
  advance(31);
  await funnel.prune();
  assert.equal((await query('SELECT * FROM demo_visits')).rows.length, 0);
  const archived = await funnel.report('all');
  assert.deepEqual(archived.funnel, { visits:1, clicks:1, accounts:1, rooms:0, starts:0 });
  assert.deepEqual(archived.daily, [{ date:'2026-12-01', visits:1, starts:0 }]);
  assert.deepEqual(archived.total, report.total);
  assert.deepEqual(archived.mature, report.total);
  assert.deepEqual(archived.devices, report.devices);
  assert.deepEqual(archived.placements, report.placements);
  assert.deepEqual(archived.campaigns, report.campaigns);
  assert.equal((await funnel.report()).total.visits, 0);
  const saved = (await query('SELECT * FROM demo_funnel_daily')).rows;
  assert.equal(saved[0].day_msk, '2026-12-01');
  assert.doesNotMatch(saved[0].summary, /visit_hash|account_id|owner|other|visited_at/);
  await funnel.prune();
  assert.equal((await query('SELECT * FROM demo_funnel_daily')).rows.length, 1);
  assert.deepEqual(await funnel.report('all'), archived);
});

test('only actual demo runs by the organizer count, once per visitor within the first seven days', async t => {
  const { funnel, query, after, advance } = await fixture(t);
  await funnel.record({ visit, event:'landing_view' });
  await funnel.identify(visit, 'owner', 'register');
  for (const [id, product, owner, created, started, testRoom] of [
    [1, 'silence', 1, 0, 0, 0],
    [2, 'borrowed-time', 0, 0, 0, 0],
    [3, 'borrowed-time', 1, -2, 0, 0],
    [4, 'borrowed-time', 1, 8, 8, 0],
    [5, 'borrowed-time', 1, 0, 0, 1],
  ]) {
    await query("INSERT INTO player_runs VALUES ($1,$2,42,'owner',$3,$4,$5)", [String(id),id,product,after(created),owner]);
    await query('INSERT INTO rooms VALUES ($1,$2,$3)', [id,testRoom,after(started)]);
  }
  await funnel.guestJoined(5);
  const empty = await funnel.report();
  assert.equal(empty.total.guests, 0);
  assert.equal(empty.total.starts, 0);
  assert.equal(empty.total.rooms, 0);
  for (const id of [11,12]) {
    await query("INSERT INTO player_runs VALUES ($1,$2,42,'owner','borrowed-time',$3,1)", [String(id),id,after(0)]);
    await query('INSERT INTO rooms VALUES ($1,0,NULL)',[id]);
  }
  await funnel.guestJoined(11);
  const lobby = await funnel.report();
  assert.equal(lobby.total.rooms, 1);
  assert.equal(lobby.total.guests, 1);
  assert.equal(lobby.total.starts, 0);
  await query('UPDATE rooms SET game_start_time=$1 WHERE id IN (11,12)', [after(1)]);
  await query("INSERT INTO visit_attempts VALUES (11,42,'2026-12-02 10:00:00'),(12,42,'2026-12-02 10:00:01')");
  await query("INSERT INTO player_attempts VALUES ('11',$1),('12',$2)",[after(2),after(9)]);
  advance(8);
  const report = await funnel.report();
  for (const key of ['visits','rooms','registrations','guests','starts','first_trips','completions']) {
    assert.equal(report.mature[key],1,key);
    assert.equal(report.total[key],1,key);
  }
  await funnel.record({ visit, event: 'landing_demo_click', placement: 'hero' });
  assert.equal((await funnel.report()).total.demo_clicks, 0);
  assert.equal((await funnel.report(7)).total.visits, 0);
});

test('migration archives only complete Moscow days without changing the rolling boundary', async t => {
  const { funnel, query, setNow } = await fixture(t);
  // Visits one millisecond apart fall on two different Moscow calendar dates.
  setNow('2026-12-01T20:59:59.999Z');
  await funnel.record({ visit, event:'landing_demo_click', placement:'card' });
  await funnel.identify(visit, 'owner', 'register');
  setNow('2026-12-01T21:00:00.000Z');
  const second = { ...visit, id: 'b'.repeat(32) };
  await funnel.record({ visit:second, event:'landing_demo_click', placement:'card' });
  await funnel.identify(second, 'other', 'login');
  const gameTime = '2026-12-03T09:00:00.000Z';
  await query("INSERT INTO player_runs VALUES ('old-run',11,42,'owner','window-case',$1,1)", [gameTime]);
  await query('INSERT INTO rooms VALUES (11,0,$1)', [gameTime]);
  await query("INSERT INTO visit_attempts VALUES (11,42,'2026-12-03 09:00:10')");
  await query("INSERT INTO player_attempts VALUES ('old-run','2026-12-03T09:20:00.000Z')");

  setNow('2026-12-31T21:00:00.000Z');
  const beforeArchive = await funnel.report('all');
  const rolling = await funnel.report(30);
  assert.equal(beforeArchive.total.visits, 2);
  assert.deepEqual(beforeArchive.funnel, { visits:2, clicks:2, accounts:2, rooms:1, starts:1 });
  assert.equal(rolling.total.visits, 1);
  assert.equal(rolling.total.returning, 1);

  // Calling init exercises the production migration and startup cleanup path.
  await funnel.init();
  assert.equal((await query('SELECT * FROM demo_visits')).rows.length, 1);
  assert.deepEqual((await query('SELECT day_msk FROM demo_funnel_daily')).rows.map(r => r.day_msk), ['2026-12-01']);
  assert.deepEqual(await funnel.report('all'), beforeArchive);
  assert.deepEqual(await funnel.report(30), rolling);
  const december1 = await funnel.report({ from:'2026-12-01', to:'2026-12-01' });
  const december2 = await funnel.report({ from:'2026-12-02', to:'2026-12-02' });
  assert.equal(december1.total.visits, 1);
  assert.equal(december1.total.registrations, 1);
  // A game started and completed on a later day remains attributed to the first visit.
  for (const key of ['rooms', 'starts', 'first_trips', 'completions']) assert.equal(december1.total[key], 1, key);
  assert.equal(december2.total.visits, 1);
  assert.equal(december2.total.returning, 1);
  assert.equal(december2.total.starts, 0);
  assert.equal(beforeArchive.campaigns.length, 1);
  assert.equal(beforeArchive.campaigns[0].visits, 2);
  assert.equal(beforeArchive.devices[0].visits, 2);
  assert.equal(beforeArchive.placements[0].visits, 2);
  await funnel.prune();
  assert.deepEqual(await funnel.report('all'), beforeArchive);

  // On the next cleanup the second day joins the historic totals, with no overlap.
  setNow('2027-01-01T21:00:00.000Z');
  await funnel.prune();
  assert.equal((await query('SELECT * FROM demo_visits')).rows.length, 0);
  assert.equal((await query('SELECT * FROM demo_funnel_daily')).rows.length, 2);
  assert.deepEqual(await funnel.report('all'), beforeArchive);
  await query("DELETE FROM player_accounts WHERE id='owner'");
  await query("DELETE FROM rooms WHERE id=11");
  assert.deepEqual(await funnel.report('all'), beforeArchive);
});

test('a failure during raw deletion rolls back the archive and leaves data available for retry', async t => {
  const { funnel, query, advance } = await fixture(t);
  await funnel.record({ visit, event:'landing_view' });
  advance(31);
  const expected = await funnel.report('all');
  await query("CREATE TRIGGER fail_cleanup BEFORE DELETE ON demo_visits BEGIN SELECT RAISE(ABORT, 'test cleanup failure'); END");
  await assert.rejects(funnel.prune(), /test cleanup failure/);
  assert.equal((await query('SELECT * FROM demo_funnel_daily')).rows.length, 0);
  assert.equal((await query('SELECT * FROM demo_visits')).rows.length, 1);
  assert.deepEqual(await funnel.report('all'), expected);
  await query('DROP TRIGGER fail_cleanup');
  await funnel.prune();
  assert.equal((await query('SELECT * FROM demo_funnel_daily')).rows.length, 1);
  assert.equal((await query('SELECT * FROM demo_visits')).rows.length, 0);
  assert.deepEqual(await funnel.report('all'), expected);
});

test('date ranges reject invalid dates and include both Moscow calendar endpoints', async t => {
  const { funnel, setNow } = await fixture(t);
  setNow('2026-12-01T20:59:59.999Z');
  await funnel.record({ visit, event:'landing_view' });
  setNow('2026-12-01T21:00:00.000Z');
  await funnel.record({ visit:{ ...visit, id:'b'.repeat(32) }, event:'landing_view' });
  setNow('2026-12-02T21:00:00.000Z');
  await funnel.record({ visit:{ ...visit, id:'c'.repeat(32) }, event:'landing_view' });
  const range = await funnel.report({ from:'2026-12-01', to:'2026-12-02' });
  assert.equal(range.total.visits, 2);
  assert.equal(range.from, '2026-12-01');
  assert.equal(range.to, '2026-12-02');
  assert.equal(range.mature.visits, 0);
  assert.equal((await funnel.report({ from:'2026-12-03', to:'2026-12-03' })).total.visits, 1);
  for (const invalid of [0, 90, '31', null, {}, { from:'2026-02-30', to:'2026-12-01' },
    { from:'2026-12-02', to:'2026-12-01' }, { from:'2026-12-01', to:'2027-01-01' },
    { from:['2026-12-01'], to:'2026-12-01' }]) {
    await assert.rejects(funnel.report(invalid), { code:'INVALID_FUNNEL_PERIOD' });
  }
});

test('no URL, token or raw contact is accepted in a campaign field', async t => {
  const { funnel, query } = await fixture(t);
  await funnel.record({ event:'landing_view', visit:{ ...visit, campaign:{
    utm_source:'qa@example.test',utm_medium:'https://example.test',utm_campaign:'Вечер 1',
    utm_content:'7 999 111-22-33', utm_term:'x'.repeat(100), extra:'token',
  }}});
  const data = (await query('SELECT * FROM demo_visits')).rows[0];
  assert.equal(data.utm_campaign,'Вечер 1');
  for (const tag of ['utm_source','utm_medium','utm_content','utm_term']) assert.equal(data[tag],'');
  assert.equal(data.extra,undefined);
});

test('storage failure, privacy settings and analytics failures never block a plain demo link', async () => {
  for (const mode of ['unavailable','disabled','offline']) {
    const b = browser(() => Promise.reject(new Error('offline')));
    const link = b.element('demo');
    link.href = '/register?demo=borrowed-time';
    link.dataset.demo = 'hero';
    b.document.querySelectorAll = () => [link];
    b.window.location = { pathname: '/', origin:'https://example.test', search:'?utm_source=vk&email=x@example.com' };
    Object.assign(b.sandbox,{location:b.window.location, innerWidth:390, crypto:require('node:crypto').webcrypto, CustomEvent:class{} });
    b.window.dispatchEvent = () => {};
    if (mode === 'disabled') b.sandbox.navigator.globalPrivacyControl = true;
    if (mode === 'unavailable') b.sandbox.localStorage.getItem = () => { throw Error('disabled'); };
    b.load('frontend/js/demo-attribution.js');
    link.emit('click');
    await flush();
    assert.match(link.href,/^\/register\?demo=borrowed-time/);
    assert.doesNotMatch(link.href,/example.com/);
    assert.equal(b.calls.length,mode==='offline'?2:0);
    if (mode === 'disabled') assert.doesNotMatch(link.href,/utm/);
  }
});

test('admin funnel controls request all history and validated custom dates', async () => {
  const b = browser(() => new Response(JSON.stringify({ total:{ visits:0 }, mature:{ visits:0 }, devices:[], campaigns:[], placements:[] })));
  b.clock.now = Date.parse('2026-12-24T21:30:00Z');
  const panel = b.element('demo-funnel');
  panel.hidden = false;
  const select = b.element('period');
  const from = b.element('from');
  const to = b.element('to');
  const dates = b.element('dates');
  const status = b.element('status');
  const refresh = b.element('refresh');
  const report = b.element('report');
  const onboardingReport=b.element('onboarding-report');
  const selectors = new Map([['select',select],['#demo-funnel-from',from],['#demo-funnel-to',to],
    ['.funnel-dates',dates],['[role=status]',status],['button',refresh],['#demo-funnel-report',report],['#onboarding-funnel-report',onboardingReport]]);
  panel.querySelector = selector => selectors.get(selector);
  select.value = '30';
  b.load('frontend/js/admin-demo-funnel.js');
  b.run('window.adminDemoFunnel.load()');
  await flush();
  assert.match(b.calls.at(-1).url, /days=30$/);
  select.value = 'all';
  select.emit('change');
  await flush();
  assert.match(b.calls.at(-1).url, /days=all$/);
  assert.equal(dates.hidden, true);
  select.value = 'custom';
  select.emit('change');
  await flush();
  assert.equal(dates.hidden, false);
  assert.equal(to.value, '2026-12-25');
  assert.equal(from.value, '2026-11-26');
  assert.match(b.calls.at(-1).url, /from=2026-11-26&to=2026-12-25$/);
  from.value = '2026-12-27';
  const count = b.calls.length;
  from.emit('change');
  await flush();
  assert.equal(b.calls.length, count);
  assert.match(status.textContent, /корректный диапазон/);
  from.value = '2026-11-01';
  to.value = '2026-11-30';
  refresh.emit('click');
  await flush();
  assert.match(b.calls.at(-1).url, /from=2026-11-01&to=2026-11-30$/);
});


test('payment clicks count all clicks and unique browsers per Moscow day, independently of first visits', async t => {
  const { funnel, query, setNow } = await fixture(t);
  const event = (product, who = visit) => funnel.record({ visit: who, event:'landing_payment_click', product });
  assert.equal(await event('window-case'), false);
  assert.equal(await event('borrowed-time'), true);
  await event('borrowed-time');
  await event('silence');
  await event('silence', { ...visit, id:'b'.repeat(32) });
  const firstDay = await funnel.report({ from:'2026-12-01', to:'2026-12-01' });
  assert.deepEqual(firstDay.payment, {
    all:{ clicks:4, visitors:2 }, 'borrowed-time':{ clicks:2, visitors:1 }, silence:{ clicks:2, visitors:2 },
  });
  assert.equal(firstDay.total.visits, 0);
  setNow('2026-12-01T21:00:00Z');
  await event('borrowed-time');
  const secondDay = await funnel.report({ from:'2026-12-02', to:'2026-12-02' });
  assert.deepEqual(secondDay.payment.all, { clicks:1, visitors:1 });
  assert.deepEqual((await funnel.report('all')).payment.all, { clicks:5, visitors:3 });
  setNow('2027-01-05T10:00:00Z');
  await funnel.init();
  assert.equal((await query('SELECT * FROM demo_payment_seen')).rows.length, 0);
  assert.deepEqual((await funnel.report('all')).payment.all, { clicks:5, visitors:3 });
  assert.deepEqual((await funnel.report(30)).payment.all, { clicks:0, visitors:0 });
  assert.doesNotMatch(JSON.stringify((await funnel.report('all')).payment), /visitor_hash|visit_hash|account_id/);
});

test('each payment link click sends the case ID without changing the Telegram destination', async () => {
  const b = browser(() => Promise.resolve(new Response('{}')));
  const link = b.element('pay');
  link.href = 'https://t.me/detektum';
  link.dataset.pay = 'silence';
  b.document.querySelectorAll = selector => selector === 'a[data-pay]' ? [link] : [];
  b.window.location = { pathname: '/', origin:'https://example.test', search:'?utm_source=vk' };
  Object.assign(b.sandbox,{location:b.window.location, innerWidth:390, crypto:require('node:crypto').webcrypto, CustomEvent:class{} });
  b.window.dispatchEvent = () => {};
  b.load('frontend/js/demo-attribution.js');
  b.window.demoAttribution.track('landing_case_open', {product:'silence'});
  b.window.demoAttribution.track('landing_case_open', {product:'silence'});
  link.emit('click');
  link.emit('click');
  await flush();
  const events = b.calls.map(call => JSON.parse(call.options.body));
  assert.equal(events.filter(event => event.event === 'landing_case_open' && event.product === 'silence').length, 2);
  assert.equal(events.filter(event => event.event === 'landing_payment_click' && event.product === 'silence').length, 2);
  assert.equal(link.href, 'https://t.me/detektum');
  b.sandbox.localStorage.setItem('detektum.disableMetrics', '1');
  link.emit('click');
  assert.equal(b.calls.length, events.length);
});


test('paid description clicks and payment clicks remain separate and history survives cleanup', async t => {
  const { funnel, setNow } = await fixture(t);
  const event = (event, product, who = visit) => funnel.record({ visit: who, event, product });
  await event('landing_case_open', 'window-case');
  await event('landing_case_open', 'borrowed-time');
  await event('landing_case_open', 'borrowed-time');
  await event('landing_case_open', 'silence');
  await event('landing_case_open', 'silence', { ...visit, id:'b'.repeat(32) });
  await event('landing_payment_click', 'borrowed-time');
  const firstDay = await funnel.report({ from:'2026-12-01', to:'2026-12-01' });
  assert.deepEqual(firstDay.paid_details_clicks, {
    all:{ clicks:4, visitors:2 }, 'borrowed-time':{ clicks:2, visitors:1 }, silence:{ clicks:2, visitors:2 },
  });
  assert.deepEqual(firstDay.payment, {
    all:{ clicks:1, visitors:1 }, 'borrowed-time':{ clicks:1, visitors:1 }, silence:{ clicks:0, visitors:0 },
  });
  assert.equal(firstDay.total.paid_details, 2);
  assert.equal(firstDay.total.demo_details, 1);
  setNow('2027-01-05T10:00:00Z');
  await funnel.init();
  const archived = await funnel.report('all');
  assert.deepEqual(archived.paid_details_clicks, firstDay.paid_details_clicks);
  assert.deepEqual(archived.payment, firstDay.payment);
});

test('organic source is a first-touch fallback, never a rewrite; archived totals match', async t => {
  const { funnel, query, advance } = await fixture(t);
  const organic = (key, searchEngine, campaign) => ({
    id: key.repeat(32), device: 'mobile', searchEngine, campaign,
  });
  const google = organic('a', 'google');
  const yandex = organic('b', 'yandex');
  const marked = organic('c', 'google', { utm_source: 'vk', utm_medium: 'social' });
  const unknown = { ...organic('d', 'google.com'), referrer: 'https://google.com/search?q=private' };
  const landing = visit => funnel.record({ visit, event: 'landing_view' });
  for (const visit of [google, yandex, marked, unknown]) assert.equal(await landing(visit), true);
  await landing({ ...google, ...organic('a', 'yandex', { utm_source: 'other' }) });
  await landing({ ...unknown, searchEngine: 'yandex' });
  await funnel.identify(google, 'owner', 'register');
  const columns = (await query('SELECT utm_source, utm_medium, utm_term FROM demo_visits ORDER BY utm_source')).rows;
  assert.deepEqual(columns, [
    { utm_source: '', utm_medium: '', utm_term: '' },
    { utm_source: 'google', utm_medium: 'organic', utm_term: '' },
    { utm_source: 'vk', utm_medium: 'social', utm_term: '' },
    { utm_source: 'yandex', utm_medium: 'organic', utm_term: '' },
  ]);
  assert.doesNotMatch(JSON.stringify((await query('SELECT * FROM demo_visits')).rows), /private|google\.com/);
  const before = await funnel.report('all');
  assert.equal(before.total.visits, 4);
  assert.equal(before.campaigns.find(row => row.utm_source === 'google').registrations, 1);
  advance(31);
  await funnel.prune();
  const after = await funnel.report('all');
  assert.deepEqual(after.campaigns, before.campaigns);
  assert.deepEqual(after.total, before.total);
});

function attributionBrowser(referrer, search = '') {
  const b = browser();
  b.document.referrer = referrer;
  b.window.location = { pathname: '/', origin:'https://detektum.ru', search };
  Object.assign(b.sandbox,{location:b.window.location, innerWidth:390, crypto:require('node:crypto').webcrypto, CustomEvent:class{} });
  b.window.dispatchEvent = () => {};
  b.load('frontend/js/demo-attribution.js');
  return b;
}

test('organic browser analytics classifies search referrers without transmitting the referrer or query', () => {
  for (const [url, expected] of [
    ['https://www.google.com/search?q=private-query', 'google'],
    ['https://www.google.co.uk/', 'google'],
    ['https://www.yandex.ru/search/?text=private-query', 'yandex'],
    ['https://ya.ru/', 'yandex'],
    ['', undefined],
    ['https://www.detektum.ru/', undefined],
    ['https://www.google.com.other.invalid/search', undefined],
    ['https://google.zz/search', undefined],
    ['https://mail.google.com/', undefined],
    ['https://passport.yandex.ru/', undefined],
    ['https://google.com@evil.example/search', undefined],
    ['https://evil@google.com/search', undefined],
    ['ftp://google.com/search', undefined],
    ['https://google.com:5242/search', undefined],
    ['https://google.com/maps', undefined],
    ['https://google.com/aclk', undefined],
    ['https://google.com/search?q=private-query&gclid=ad', undefined],
  ]) {
    const b = attributionBrowser(url);
    assert.equal(b.window.demoAttribution.visit.searchEngine, expected, url);
    const call = b.calls[0];
    assert.equal(JSON.parse(call.options.body).visit.searchEngine, expected, url);
    assert.equal(call.options.referrerPolicy, 'no-referrer');
    assert.doesNotMatch(call.options.body, /private-query|referrer/);
    const next = new URL(b.window.demoAttribution.withCampaign('/register?demo=window-case'), 'https://detektum.ru');
    assert.equal(next.search, '?demo=window-case');
  }
});

test('organic browser fallback respects explicit or paid tags and never overwrites a stored visit', () => {
  const from = 'https://www.google.com/search?q=private-query';
  for (const search of ['?utm_medium=email', '?utm_source=', '?gclid=1', '?dclid=1', '?gbraid=1', '?wbraid=1', '?yclid=1']) {
    assert.equal(attributionBrowser(from, search).window.demoAttribution.visit.searchEngine, undefined, search);
  }
  for (const [first, next, engine] of [
    ['', 'https://yandex.ru/', undefined],
    [from, 'https://yandex.ru/', 'google'],
  ]) {
    const b = attributionBrowser(first);
    const firstId = b.window.demoAttribution.visit.id;
    b.document.referrer = next;
    b.window.location.search = '?utm_source=vk';
    b.load('frontend/js/demo-attribution.js');
    assert.equal(b.window.demoAttribution.visit.id, firstId);
    assert.equal(b.window.demoAttribution.visit.searchEngine, engine);
    assert.equal(b.window.demoAttribution.visit.campaign.utm_source, undefined);
  }
});
