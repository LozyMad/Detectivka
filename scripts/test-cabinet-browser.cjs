const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');

test('cabinet in a real browser with an isolated database', { timeout: 240000 }, async (t) => {
  const db = path.join(os.tmpdir(), 'cabinet-' + randomUUID() + '.sqlite');
  const app = fork(path.join(__dirname, 'test-helpers/landing-server.cjs'), [], {
    env: { NODE_ENV: 'test', SQLITE_DB_PATH: db, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH },
  });
  const closed = once(app, 'exit');
  t.after(async () => {
    if (app.connected) app.disconnect();
    await closed;
    await fs.unlink(db).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
  });
  const { url } = await Promise.race([
    once(app, 'message').then(([v]) => v),
    closed.then(() => {
      throw Error('Test server failed');
    }),
  ]);
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || (process.env.BROWSER_EXECUTABLE ? undefined : 'chrome'), executablePath: process.env.BROWSER_EXECUTABLE || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({
    baseURL: url,
    viewport: { width: 390, height: 844 },
    extraHTTPHeaders: { DNT: '1' },
    reducedMotion: 'reduce',
  });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { value: '1' }));
  const register = async (request, email) => {
    const r = await request.post('/api/player/register', {
      data: {
        username: 'Детектив',
        email,
        password: 'trial-password',
        confirm_password: 'trial-password',
        phone: '+12025550101',
        accept_terms: true, accept_personal: true, consent_version: "player-legal-2026-12-19-v1",
      },
    });
    assert.equal(r.status(), 201);
    return r.json();
  };
  await register(context.request, 'owner@cabinet.test');

  await t.test(
    'new player gets a visible start button, uncropped new posters and separate navigation',
    async () => {
      for (const [width, height] of [
        [320, 568],
        [390, 844],
        [768, 1024],
        [1366, 900],
      ]) {
        await page.setViewportSize({ width, height });
        await page.goto('/profile?demo=borrowed-time');
        await page.waitForSelector('.next-investigation');
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.locator('#catalog').count(), 0);
        assert.equal(await page.locator('.history').count(), 0);
        assert.equal(await page.locator('.welcome').count(), 0);
        assert.doesNotMatch(await page.locator('body').innerText(), /личный архив детектива/i);
        assert.equal(await page.locator('.cabinet-help').count(), 0);
        assert.equal(
          await page.locator('.player-header nav a[href="/how-to-play"]').innerText(),
          'Как устроена игра',
        );
        assert.equal(
          await page.locator('.next-poster').getAttribute('src'),
          '/assets/home/borrowed-time-640.webp',
        );
        assert.equal(
          await page
            .locator('.next-investigation [data-action=new-game]')
            .evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight),
          true,
          'First action outside ' + width + 'x' + height,
        );
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        assert.equal(await page.getAttribute('.player-header a[aria-current]', 'href'), '/profile');
      }
      await page.goto('/history');
      await page.getByText('Первая история ещё впереди').waitFor();
      assert.equal(await page.locator('#status-filter').count(), 0);
      await page.goto('/profile#my-games');
      await page.waitForURL('**/history');
    },
  );

  let invitationVisitor;
  await t.test('retired team entry opens the current invitation form for an anonymous guest', async () => {
    const anonymous = await browser.newContext({
      baseURL: url,
      viewport: { width: 390, height: 844 },
      extraHTTPHeaders: { DNT: '1' },
    });
    t.after(() => anonymous.close());
    invitationVisitor = await anonymous.newPage();
    await invitationVisitor.goto('/game-login?session=expired');
    await invitationVisitor.waitForURL('**/room?session=expired');
    await invitationVisitor.waitForSelector('[data-form=join]');
    assert.equal(await invitationVisitor.locator('[name=team_password]').count(), 0);
    assert.equal(await invitationVisitor.locator('[name=password]').count(), 0);
    assert.equal((await anonymous.request.get('/api/player/session')).status(), 401);
  });

  let game;
  await t.test('created rooms stay on pause when entered from the cabinet', async () => {
    await page.goto('/profile');
    await page.click('.next-investigation [data-action=new-game]');
    await page.waitForSelector('[data-form=new-game]');
    assert.equal(await page.locator('[name=product_id]').count(), 1);
    assert.equal(await page.inputValue('[name=product_id]:checked'), 'borrowed-time');
    await page.fill('[name=team_name]', 'Команда кабинета');
    await page.click('[data-form=new-game] [type=submit]');
    await page.waitForURL('**/game');
    const profile = await (await context.request.get('/api/player/profile')).json();
    game = profile.games[0];
    assert.equal(game.state, 'pending');
    for (const action of ['start', 'pause'])
      assert.equal(
        (
          await context.request.post('/api/player/games/' + game.id + '/control', { data: { action } })
        ).status(),
        200,
      );
    await page.goto('/profile');
    await page.waitForSelector('.active-game');
    assert.match(await page.textContent('.active-game'), /Осталось/);
    const clock = await page.textContent('[data-remaining]');
    await page.waitForTimeout(1200);
    assert.equal(await page.textContent('[data-remaining]'), clock);
    await page.click('.active-game [data-action=enter]');
    await page.waitForURL('**/game');
    const after = await (await context.request.get('/api/player/profile')).json();
    assert.equal(after.games[0].state, 'paused');

    await invitationVisitor.fill('[name=invite_url]', url + game.invite_path);
    await invitationVisitor.click('[data-form=join] [type=submit]');
    await invitationVisitor.waitForURL('**/game');
    assert.equal((await invitationVisitor.request.get('/api/player/session')).status(), 401);
  });

  await t.test('invited accounts remember membership and cannot control the timer', async () => {
    const guestContext = await browser.newContext({ baseURL: url, extraHTTPHeaders: { DNT: '1' } });
    t.after(() => guestContext.close());
    await register(guestContext.request, 'guest@cabinet.test');
    const guest = await guestContext.newPage();
    guest.on('pageerror', (e) => errors.push(e.message));
    await guest.goto(game.invite_path);
    await guest.waitForURL('**/game');
    const data = await (await guestContext.request.get('/api/player/profile')).json();
    assert.equal(data.games.length, 1);
    assert.equal(data.games[0].is_owner, false);
    assert.equal(data.products.find((p) => p.id === 'borrowed-time').attempts_used, 0);
    assert.equal(
      (
        await guestContext.request.post('/api/player/games/' + data.games[0].id + '/control', {
          data: { action: 'resume' },
        })
      ).status(),
      403,
    );
    assert.equal((await guestContext.request.get('/api/player/games/' + game.id + '/result')).status(), 404);
    await guest.goto('/profile');
    await guest.waitForSelector('.active-game');
    assert.match(await guest.textContent('.active-game'), /Вы участник команды/);

    await guest.locator('.active-game [data-action=team]').click();
    await guest.waitForSelector('#team-ready');
    const changedReady = guest.waitForResponse(
      (r) => r.url().endsWith('/readiness') && r.request().method() === 'PUT',
    );
    await guest.check('#team-ready');
    assert.equal((await changedReady).status(), 200);
    const roster = await (
      await guestContext.request.get('/api/player/games/' + data.games[0].id + '/participants')
    ).json();
    assert.equal(roster.members.length, 2);
    assert.equal(roster.members.find((m) => m.self).ready, true);
    assert.equal(roster.members.find((m) => !m.self).is_owner, true);
    assert.doesNotMatch(JSON.stringify(roster), /email|password|token/);
    await guest.locator('[data-action=close]').click();

    assert.equal(await guest.locator('.active-game [data-action=pause]').count(), 0);
    await guest.goto(game.invite_path);
    await guest.waitForURL('**/game');
    assert.equal((await (await guestContext.request.get('/api/player/profile')).json()).games.length, 1);
  });

  await t.test(
    'personal data and passwords have separate forms, and logout is directly available',
    async () => {
      await page.goto('/account');
      await page.waitForSelector('[data-form=account-details]');
      assert.equal(await page.locator('[data-form=account-security]').count(), 1);
      await page.fill('[data-form=account-details] [name=username]', 'Новое имя');
      const savedName = page.waitForResponse(
        (r) => r.url().endsWith('/api/player/account') && r.request().method() === 'PATCH',
      );
      await page.click('[data-form=account-details] [type=submit]');
      assert.equal((await savedName).status(), 200);
      await page.getByText('Данные аккаунта сохранены', { exact: true }).waitFor();
      assert.equal(
        (await (await context.request.get('/api/player/session')).json()).account.username,
        'Новое имя',
      );
      assert.equal(await page.locator('.account-menu').count(), 0);
      await page.click('.profile-link');
      await page.waitForSelector('[data-form=account-details]');
      assert.equal(await page.locator('[data-action=logout]').isVisible(), true);
      for (const [name, value] of Object.entries({
        current_password: 'trial-password',
        new_password: 'updated-password',
        confirm_password: 'updated-password',
      }))
        await page.fill('[data-form=account-security] [name=' + name + ']', value);
      const savedPassword = page.waitForResponse(
        (r) => r.url().endsWith('/api/player/account') && r.request().method() === 'PATCH',
      );
      await page.click('[data-form=account-security] [type=submit]');
      assert.equal((await savedPassword).status(), 200);
      await page.getByText('Данные аккаунта сохранены', { exact: true }).waitFor();
      const login = await context.request.post('/api/player/login', {
        data: { email: 'owner@cabinet.test', password: 'updated-password' },
      });
      assert.equal(login.status(), 200);
    },
  );

  await t.test('history, result notifications and deep linked results have distinct states', async () => {
    const data = await (await context.request.get('/api/player/profile')).json();
    const completed = {
      ...data.games[0],
      id: 'sample-result',
      state: 'finished',
      game_start_time: new Date().toISOString(),
      score: 1400,
      elapsed_seconds: 3000,
      scoring: { fee: 1400, points: 25, max_points: 35, trips: 8 },
    };
    const pending = {
      ...completed,
      id: 'sample-checking',
      score: null,
      scoring: { fee: null, ai_review: { status: 'processing' } },
    };
    const snapshot = {
      ...data,
      games: [...data.games, completed, pending],
      stats: { ...data.stats, played: 2 },
    };
    await page.route('**/api/player/profile', (r) => r.fulfill({ json: snapshot }));
    await page.route('**/api/player/games/sample-result/result', (r) =>
      r.fulfill({
        json: {
          run: completed,
          scoring: completed.scoring,
          ranked: false,
          rating_rule: 'Демо не меняет рейтинг.',
        },
      }),
    );
    await page.goto('/profile');
    await page.locator('.result-notice a').waitFor();
    await page.click('.result-notice a');
    await page.waitForURL('**/result?game=sample-result');
    await page.waitForSelector('.result-score-value');
    assert.match(await page.textContent('.result-score-value'), /1\s*400/);
    await page.goto('/profile');
    await page.waitForSelector('.active-game');
    assert.equal(await page.locator('.result-notice').count(), 0);
    await page.goto('/history');
    await page.waitForSelector('.history tbody tr');
    assert.equal(await page.locator('.history tbody tr').count(), 2);
    assert.match(await page.textContent('.history'), /Разбор готов/);
    assert.match(await page.textContent('.history'), /Проверяется автоматически/);
    await page.selectOption('#status-filter', 'ready');
    assert.equal(await page.locator('.history tbody tr').count(), 1);
    await page.selectOption('#role-filter', 'member');
    await page.getByText('Нет прохождений с выбранными фильтрами.', { exact: false }).waitFor();
    await page.click('[data-action=reset-history]');
    assert.equal(await page.locator('.history tbody tr').count(), 2);
    snapshot.games.push(...Array.from({ length: 11 }, (_, i) => ({ ...pending, id: 'old-' + i })));
    await page.goto('/history');
    await page.waitForSelector('.history tbody tr');
    assert.equal(await page.locator('.history tbody tr').count(), 10);
    await page.click('#history-more');
    assert.equal(await page.locator('.history tbody tr').count(), 13);
    assert.equal(await page.locator('#history-more').isVisible(), false);
    await page.goto('/catalog');
    await page.waitForSelector('.case-card');
    assert.equal(await page.locator('img[src="/assets/home/silence-640.webp"]').count(), 1);
    await page
      .locator('.case-card')
      .filter({ hasText: 'Ставка на молчание' })
      .getByText('О деле', { exact: true })
      .click();
    await page.getByText('Онлайн-оплата пока недоступна. Начните знакомство с бесплатного дела.').waitFor();
    await page.click('[data-action=close]');
    await page.click('.profile-link');
    await page.waitForSelector('[data-form=account-details]');
    await page.click('[data-action=logout]');
    await page.waitForURL('**/account-login');
    assert.equal((await context.request.get('/api/player/session')).status(), 401);
  });
  assert.deepEqual(errors, []);
});
