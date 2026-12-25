// Run with Playwright available on NODE_PATH. Set BROWSER_CHANNEL=chrome for a system installation.
const { chromium, webkit } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { test } = require('node:test');

async function inView(page, selector) {
  return page.locator(selector).first().evaluate(element => {
    const rect = element.getBoundingClientRect();
    const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return rect.width > 0 && rect.top >= 0 && rect.bottom <= innerHeight && element.contains(top);
  });
}

async function landingServer(t) {
  const file = path.join(os.tmpdir(), 'detektum-landing-' + randomUUID() + '.sqlite');
  const app = fork(path.join(__dirname, 'test-helpers/landing-server.cjs'), [], {
    env: { NODE_ENV: 'test', SQLITE_DB_PATH: file, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH },
  });
  const closed = once(app, 'exit');
  t.after(async () => {
    if (app.connected) app.disconnect();
    await closed;
    await fs.unlink(file).catch(err => { if (err.code !== 'ENOENT') throw err; });
  });
  return Promise.race([
    once(app, 'message').then(([server]) => server),
    closed.then(() => { throw new Error('Temporary SQLite server failed to start'); }),
  ]);
}

test('landing, organizer and invited player in an isolated browser and SQLite database', { timeout: 480000 }, async t => {
  const { url, admin, staff } = await landingServer(t);
  const browser = process.env.BROWSER_CHANNEL === 'webkit'
    ? await webkit.launch()
    : await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined, executablePath: process.env.BROWSER_EXECUTABLE || undefined });
  t.after(() => browser.close());
  const errors = [];
  const newPage = async (width, height, dpr, options = {}) => {
    const mobile = width < 720;
    const page = await browser.newPage({
      viewport: { width, height }, deviceScaleFactor: dpr, isMobile: mobile, hasTouch: mobile,
      baseURL: url, reducedMotion: 'reduce', ...options,
    });
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', r => {
      if (r.status() >= 400 && new URL(r.url()).pathname !== '/api/player/session') errors.push(r.status() + ' ' + r.url());
    });
    await page.route('**/*', route => {
      const host = new URL(route.request().url()).origin;
      if (host === url) return route.continue();
      errors.push('Unexpected request outside the test server');
      return route.abort();
    });
    return page;
  };

  const dimensions = [[320,568,2],[360,800,2],[375,667,2],[390,844,3],[412,915,2],[768,1024,2],[844,390,2],[1366,768,1],[1440,900,1]];
  for (const [width, height, dpr] of dimensions) {
    await t.test(`${width}×${height} @${dpr}x — first screen, deep link, dialogs and menu`, async () => {
      const page = await newPage(width, height, dpr);
      await page.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { value: '1' }));
      const resources = new Map();
      page.on('response', response => resources.set(new URL(response.url()).pathname, Number(response.headers()['content-length'] || 0)));
      await page.goto('/');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForLoadState('networkidle');
      const bytes = [...resources.values()].reduce((a,b) => a+b, 0);
      t.diagnostic(`${width}×${height} — ${bytes} bytes, ${resources.size} requests before scrolling`);
      assert.ok(bytes < 2000000, 'Initial resources exceed 2 MB');
      assert.ok(!resources.has('/assets/home/borrowed-time-960.webp') && !resources.has('/assets/home/silence-960.webp'));
      assert.ok(!resources.has('/assets/home/newspaper-full.jpg'));
      assert.equal(resources.has('/api/player/demo-events'), false);
      assert.ok(await inView(page, '[data-demo=hero]'), 'Demo CTA must fit on the first screen');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      if (width <= 900) {
        await page.click('.menu-toggle');
        await page.waitForSelector('nav.is-open');
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.menu-toggle').getAttribute('aria-expanded'), 'false');
      }
      if (width <= 700) {
        await page.locator('#experience').evaluate(el => el.scrollIntoView({ block: 'center' }));
        await page.waitForSelector('.mobile-cta:visible');
        assert.ok(await inView(page, '[data-demo=sticky]'));
      }
      await page.goto('/#demo');
      const poster = await page.locator('#demo').evaluate(paper => {
        const image = paper.previousElementSibling;
        const card = paper.parentElement.getBoundingClientRect();
        const art = image.getBoundingClientRect();
        return {
          topGap: art.top - card.top,
          bottomGap: card.bottom - art.bottom,
          joinGap: paper.getBoundingClientRect().top - art.bottom,
          height: art.height, width: art.width,
          fit: getComputedStyle(image).objectFit,
        };
      });
      assert.ok(Math.abs(poster.topGap) < 1, 'Demo poster meets the top of the card');
      if (width > 720) {
        assert.ok(Math.abs(poster.bottomGap) < 1 && poster.fit === 'cover', 'Demo poster fills the desktop card');
        assert.ok(poster.width / poster.height >= 0.54, 'Cover text is not clipped horizontally');
      } else {
        assert.ok(Math.abs(poster.joinGap) < 1, 'Demo poster meets the caption on mobile');
        assert.ok(Math.abs(poster.height - 1.5 * poster.width) < 1, 'Mobile cover keeps its original ratio');
      }

      await page.waitForSelector('.mobile-cta', {state:'hidden'});
      assert.ok(await inView(page, '[data-demo=card]'), 'Card CTA must be visible after #demo');
      await page.click('[data-case=window-case]');
      await page.waitForSelector('dialog[open] [data-demo=case]');
      if (width <= 720) assert.equal(await page.locator('dialog[open] img').getAttribute('src'), null);
      else await page.locator('dialog[open] img').evaluate(img => img.decode());
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.activeElement.matches('[data-case=window-case]'));
      await page.click('[data-case=silence]');
      await page.waitForSelector('dialog[open] [data-demo=checkout]');
      await page.click('dialog[open] .dialog-close');
      await page.click('.press-excerpt');
      await page.waitForSelector('#image-preview[open]');
      await page.locator('#image-preview-content').evaluate(img => img.decode());
      if (width <= 1180) {
        await page.click('[data-image-zoom-in]');
        assert.equal(await page.locator('[data-image-zoom-value]').textContent(), '150%');
      }
      await page.keyboard.press('Escape');
      if (width <= 700) {
        await page.click('[data-step="2"]');
        await page.waitForSelector('[data-step="2"][aria-current=step]');
      }
      await page.close();
    });
  }

  await t.test('ordinary links work when JavaScript is unavailable', async () => {
    const page = await newPage(390, 844, 1, { javaScriptEnabled: false });
    await page.goto('/');
    assert.ok(await page.locator('.header nav').isVisible());
    assert.equal(await page.locator('[data-case]:visible').count(), 0);
    assert.equal(await page.locator('[data-demo=card]').getAttribute('href'), '/register?demo=window-case');
    await page.close();
  });

  await t.test('registration shows a loading state, a retry, and keeps the selected case after a failed session check', async () => {
    const page = await newPage(375, 667, 2);
    let sendError;
    const blocked = new Promise(resolve => { sendError = resolve; });
    await page.route('**/api/player/session', async route => {
      await blocked;
      await route.fulfill({ status: 503, json: { error: 'Временно недоступно' } });
    }, {times: 1});
    await page.goto('/register?demo=window-case', {waitUntil:'domcontentloaded'});
    await page.getByText('Открываем регистрацию…').waitFor();
    assert.match(await page.getAttribute('#account-nav a','href'), /demo=window-case/);
    sendError();
    await page.getByText('Не удалось открыть регистрацию').waitFor();
    await page.click('#retry-load');
    await page.waitForSelector('[data-form=register]');
    assert.match(await page.textContent('h1'),/Свидетель/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await page.close();
  });

  await t.test('failure to load a player module offers a reload without losing the demo', async () => {
    const page = await newPage(390,844,2);
    await page.route('**/player/rooms.mjs',route=>route.abort(),{times:1});
    await page.goto('/register?demo=window-case');
    await page.click('#reload-player');
    await page.waitForSelector('[data-form=register]');
    assert.match(await page.textContent('h1'),/Свидетель/);
    await page.close();
  });

  await t.test('can disable analytics, keep playing and remove the browser key', async () => {
    const page = await newPage(390,844,2);
    const seen = [];
    await page.route('**/api/player/demo-events',route=>{
      seen.push(route.request().postDataJSON().event);
      return route.fulfill({ status:204 });
    });
    await page.goto('/?utm_source=vk');
    await page.waitForLoadState('networkidle');
    assert.deepEqual(seen,['landing_view']);
    await page.goto('/player-privacy.html');
    await page.uncheck('#demo-metrics-enabled');
    assert.equal(await page.evaluate(() => localStorage.getItem('detektum.firstVisit.v1')),null);
    await page.goto('/?utm_source=vk');
    await page.click('[data-demo=hero]');
    await page.waitForSelector('[data-form=register]');
    assert.equal(new URL(page.url()).search,'?demo=window-case');
    assert.deepEqual(seen,['landing_view']);
    await page.close();
  });

  await t.test('direct registration, existing session, invitation, actual start and aggregate attribution', async () => {
    const page = await newPage(390, 844, 3);
    const urlPath = '/api/player/admin/manage/demo-funnel';
    const stats = async () => {
      const r = await page.request.get(urlPath, { headers: { Authorization: 'Bearer ' + admin } });
      assert.equal(r.status(), 200);
      return r.json();
    };
    assert.equal((await page.request.get(urlPath)).status(), 401);
    assert.equal((await page.request.get(urlPath, { headers:{ Authorization: 'Bearer ' + staff } })).status(),403);
    assert.equal((await page.request.get(urlPath + '?days=90', { headers:{ Authorization: 'Bearer ' + admin } })).status(),400);
    const catalog = await (await page.request.get('/api/player/catalog')).json();
    assert.equal(catalog.products.find(p => p.id === 'window-case').cover, '/assets/home/window-case-demo.webp?v=20261218-witness');
    assert.deepEqual(catalog.products.map(p => [p.id, p.scenario_id, p.price, p.duration_seconds]), [
      ['window-case', 3, 0, 2700], ['borrowed-time', 9, 1600, 5400], ['silence', 10, 2000, 7200],
    ]);
    await page.goto('/?utm_source=vk&utm_medium=social&utm_campaign=trial&utm_term=abc%40example.test');
    await page.click('[data-case=silence]');
    await page.keyboard.press('Escape');
    await page.click('[data-case=window-case]');
    await page.keyboard.press('Escape');
    await page.click('[data-demo=hero]');
    await page.waitForSelector('[data-form=register]');
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await inView(page, '[data-form=register] [type=submit]'));
    assert.equal(new URL(page.url()).searchParams.get('utm_source'), 'vk');
    assert.equal(new URL(page.url()).searchParams.has('utm_term'), false);
    await page.click('#account-nav a');
    await page.waitForSelector('[data-form=login]');
    assert.equal(new URL(page.url()).searchParams.get('demo'), 'window-case');
    await page.click('.auth-links a[href^="/register"]');
    await page.waitForSelector('[data-form=register]');
    for (const [name,value] of Object.entries({
      username:'Детектив', email:'tester@example.test', password:'trial-password', confirm_password:'trial-password',
    })) await page.fill('[name=' + name + ']', value);
    const phone = page.getByRole('textbox', { name: 'Номер телефона' });
    assert.equal(await phone.getAttribute('type'), 'tel');
    assert.equal(await phone.getAttribute('autocomplete'), 'tel');
    assert.notEqual(await phone.getAttribute('required'), null);
    await page.check('[name=accept_terms]');
    await page.check('[name=accept_personal]');
    await page.click('[data-form=register] [type=submit]');
    assert.equal(await phone.evaluate(el => el.validity.valueMissing), true);
    await phone.fill('+12025550101');
    await page.click('[type=submit]');
    await page.waitForSelector('.library-feature [data-action=new-game]');
    await page.locator('.player-guide__skip').click();
    assert.equal(new URL(page.url()).hash, '');
    assert.ok(await inView(page, '.library-feature [data-action=new-game]'));
    assert.equal((await stats()).total.starts, 0);
    await page.click('.library-feature [data-action=new-game]');
    await page.waitForSelector('[data-form=new-game]');
    assert.equal(await page.inputValue('[name=product_id]:checked'), 'window-case');
    await page.fill('[name=team_name]','Команда проверки');
    const created = page.waitForResponse(r => r.url().endsWith('/api/player/games'));
    await page.click('[data-form=new-game] [type=submit]');
    const response = await created;
    assert.equal(response.status(), 201);
    await page.waitForURL('**/game');
    const profile = await (await page.request.get('/api/player/profile')).json();
    assert.equal(profile.games.length, 1);
    const [game] = profile.games;
    assert.equal(game.state, 'pending');
    assert.equal(game.duration_seconds, 2700);
    assert.equal((await stats()).total.rooms, 1);
    assert.equal((await stats()).total.starts, 0);
    const guest = await newPage(1366,768,1);
    await guest.goto(game.invite_path);
    await guest.waitForURL('**/game');
    const control = '/api/player/games/' + game.id + '/control';
    for (const action of ['start','pause','resume']) {
      const result = await page.request.post(control, { data: { action } });
      assert.equal(result.status(), 200);
    }
    await page.goto('/register?demo=window-case');
    await page.waitForSelector('.library-feature [data-action=enter]');
    const report = await stats();
    for (const key of ['visits','demo_clicks','demo_details','paid_details','registration_views','registrations','rooms','guests','starts']) {
      assert.equal(report.total[key],1,key);
    }
    assert.equal(report.total.first_trips,0);
    assert.deepEqual(report.funnel, {visits:1,clicks:1,accounts:1,rooms:1,starts:1});
    assert.equal(report.total.completions,0);
    assert.equal(report.campaigns[0].utm_source,'vk');
    assert.equal(report.placements[0].placement,'hero');
    assert.doesNotMatch(JSON.stringify(report),/tester@example|visit_hash|account_id|invite_token|trial-password/);
    await guest.close();
    await page.close();
  });
  await t.test('superadmin panel loads, changes the period and recovers after a failed request', async () => {
    const page = await newPage(1366,768,1);
    // The isolated server only implements the player API.
    await page.route(requestUrl => requestUrl.origin !== url, route => route.abort());
    await page.route('**/api/**', route => route.request().url().includes('/demo-funnel?')
      ? route.fallback()
      : route.fulfill({json:{rooms:[],scenarios:[],users:[],players:[],items:[],total:0,houses:[]}}));
    await page.route('**/report-preview', route => route.fulfill({contentType:'text/html',body:'<title>Отчёт</title>'}));
    await page.goto('/report-preview');
    await page.evaluate(token => {
      localStorage.setItem('token',token);
      localStorage.setItem('user',JSON.stringify({id:1,is_admin:true,admin_level:'super_admin'}));
    },admin);
    await page.goto('/admin.html#players');
    await page.waitForSelector('#playerManagement-tab');
    assert.equal(await page.isVisible('#demo-funnel'),false);
    await page.click('[data-ws-nav=analytics]');
    await page.waitForSelector('.funnel-chart');
    assert.equal(await page.locator('.funnel-track').count(),5);
    await page.click('.funnel-switch button:nth-child(2)');
    assert.match(await page.textContent('.funnel-report'), /vk \/ social \/ trial/);
    await page.click('.funnel-switch button:nth-child(3)');
    await page.getByText('Первый экран', {exact:true}).waitFor();
    assert.equal(await page.locator('#demo-funnel table').count(),3);
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    const changed = page.waitForResponse(r => r.url().endsWith('demo-funnel?days=14'));
    await page.selectOption('#demo-funnel select','14');
    assert.equal((await changed).status(),200);
    await page.waitForSelector('#demo-funnel button:enabled');
    await page.route('**/demo-funnel?days=14',route => route.fulfill({status:200,body:'invalid response'}),{times:1});
    await page.click('#demo-funnel button');
    await page.getByText(/Не удалось загрузить отчёт/).waitFor();
    await page.click('#demo-funnel button');
    await page.waitForSelector('.funnel-chart');
    await page.close();
  });
  assert.deepEqual(errors, []);
});
