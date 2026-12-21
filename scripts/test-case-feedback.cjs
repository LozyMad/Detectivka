const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const sqlite = require('../backend/node_modules/sqlite3');

test('finished-case feedback: real cabinet, private API, admin authorization and durable submission', { timeout: 60000 }, async t => {
  const file = path.join(os.tmpdir(), 'case-feedback-' + randomUUID() + '.sqlite');
  const app = fork(path.join(__dirname, 'test-helpers/landing-server.cjs'), [], {
    env: { NODE_ENV: 'test', SQLITE_DB_PATH: file, PATH: process.env.PATH },
  });
  const closed = once(app, 'exit');
  t.after(async () => {
    if (app.connected) app.disconnect();
    await closed;
    await fs.unlink(file).catch(() => {});
  });
  const { url, admin, staff } = await Promise.race([
    once(app, 'message').then(([v]) => v),
    closed.then(() => { throw Error('Test server exited'); }),
  ]);
  const browser = await chromium.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {});
  t.after(() => browser.close());
  const user = await browser.newContext({ baseURL: url, viewport: { width: 360, height: 800 }, extraHTTPHeaders: { DNT: '1' } });
  const other = await browser.newContext({ baseURL: url, extraHTTPHeaders: { DNT: '1' } });
  const anonymous = await browser.newContext({ baseURL: url });
  const register = (ctx, email) => ctx.request.post('/api/player/register', { data: {
    username: 'Тестовый детектив', email, password: 'feedback-local-test',
    confirm_password: 'feedback-local-test', phone: '+12025550101', accept_terms: true, accept_personal: true, consent_version: "player-legal-2026-12-19-v1",
  } });
  assert.equal((await register(user, 'first@example.test')).status(), 201);
  assert.equal((await register(other, 'second@example.test')).status(), 201);
  const started = await user.request.post('/api/player/games', { data: {
    product_id: 'window-case', team_name: 'Тест формы', request_key: randomUUID(),
  } });
  assert.equal(started.status(), 201);
  const run = (await started.json()).cabinet_run;
  const endpoint = '/api/player/games/' + run.id + '/feedback';
  const adminPath = '/api/player/admin/manage/case-feedback';
  const payload = { rating: 4, discovery_source: 'Посоветовали друзья', comment: 'Хорошие улики. <strong>Это текст</strong>' };
  const submit = (ctx, data, headers) => ctx.request.post(endpoint, { data, headers });
  const list = (ctx, token) => ctx.request.get(adminPath, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  assert.equal((await submit(anonymous, payload)).status(), 401);
  assert.equal((await submit(other, payload)).status(), 404);
  assert.equal((await submit(user, payload)).status(), 409);
  assert.equal((await list(user)).status(), 401);
  assert.equal((await list(other, staff)).status(), 403);
  assert.deepEqual((await (await list(anonymous, admin)).json()).items, []);
  const db = new sqlite.Database(file);
  t.after(() => new Promise(resolve => db.close(resolve)));
  const sql = (statement, params = []) => new Promise((resolve, reject) => db.run(statement, params, e => e ? reject(e) : resolve()));
  await sql("UPDATE rooms SET state='finished' WHERE id=(SELECT room_id FROM player_runs WHERE id=?)", [run.id]);
  assert.equal((await submit(user, payload)).status(), 409); // A cancelled, never-started room cannot be rated.
  await sql("UPDATE rooms SET game_start_time=?,game_end_time=? WHERE id=(SELECT room_id FROM player_runs WHERE id=?)",
    [new Date(Date.now() - 1800000).toISOString(), new Date().toISOString(), run.id]);
  assert.equal((await submit(user, { ...payload, rating: 6 })).status(), 400);
  assert.equal((await submit(user, { ...payload, discovery_source: '  ' })).status(), 400);
  assert.equal((await submit(user, { ...payload, comment: 'x'.repeat(2001) })).status(), 400);
  assert.equal((await submit(user, payload, { 'sec-fetch-site': 'cross-site' })).status(), 403);

  const page = await user.newPage();
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Оценить дело' }).waitFor();
  await page.getByText('Друзья войдут по ссылке. Вы сами запустите таймер, когда будете готовы.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Создать новую комнату' }).click();
  const creation = page.getByRole('dialog');
  await creation.getByRole('heading', { name: 'Создание комнаты' }).waitFor();
  const description = creation.locator('.case-option .case-option-description');
  await description.waitFor();
  assert.match(await description.textContent(), /Женщина|окн|расследован/i);
  assert.equal(await creation.evaluate(d => d.scrollWidth - d.clientWidth), 0);
  await creation.getByRole('button', { name: 'Закрыть' }).click();
  await page.getByRole('button', { name: 'Оценить дело' }).click();
  await page.getByRole('dialog').getByRole('heading', { name: 'Отзыв: Свидетель' }).waitFor();
  await page.getByRole('heading', { name: 'Оцените расследование' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await page.getByRole('radio', { name: '4 из 5' }).check();
  await page.getByLabel('Как вы узнали о Детектуме?').fill(payload.discovery_source);
  await page.getByRole('textbox', { name: /Комментарий/ }).fill(payload.comment);
  await page.getByRole('button', { name: 'Отправить отзыв' }).click();
  await page.getByRole('heading', { name: 'Спасибо за оценку!' }).waitFor();
  await page.goto('/account');
  await page.getByRole('button', { name: 'Оценить дело' }).click();
  await page.getByRole('dialog').getByRole('heading', { name: 'Спасибо за оценку!' }).waitFor();
  await page.goto('/history');
  await page.getByRole('link', { name: 'Оценить дело' }).click();
  await page.getByRole('heading', { name: 'Спасибо за оценку!' }).waitFor();
  assert.equal(await page.getByText('Это текст', { exact: false }).count(), 0);
  const ownStatus = await user.request.get(endpoint);
  assert.equal(ownStatus.headers()['cache-control'], 'no-store');
  assert.deepEqual(await ownStatus.json(), { eligible: true, submitted: true });
  assert.equal((await other.request.get(endpoint)).status(), 404);
  assert.equal((await submit(user, { ...payload, rating: 1 })).status(), 200);
  const listed = await list(anonymous, admin);
  assert.equal(listed.headers()['cache-control'], 'no-store');
  const { items } = await listed.json();
  assert.equal(items.length, 1);
  assert.equal(items[0].case_title, 'Свидетель');
  for (const [k,v] of Object.entries(payload)) assert.equal(items[0][k], v);
  const apiResult = await (await user.request.get('/api/player/games/'+run.id+'/result')).json();
  assert.doesNotMatch(JSON.stringify(apiResult), /Посоветовали друзья|Это текст/);
});
