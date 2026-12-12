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
  const funnel = createDemoFunnel({ query, now: () => now });
  await funnel.init();
  const after = n => new Date(now + day*n).toISOString();
  return { funnel, query, after, advance: n => { now += day*n; } };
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
  await event('landing_case_open', {product:'borrowed-time'});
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
