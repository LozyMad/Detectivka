// Start the public files in isolation: no live backend, sessions, or game writes.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../frontend');
const routes = {
  '/': 'index.html', '/how-to-play': 'how-to-play.html', '/corporate': 'corporate.html',
  '/register': 'player.html', '/account-login': 'player.html', '/catalog': 'player.html', '/profile': 'player.html', '/history': 'player.html', '/account': 'player.html',
  '/game': 'game.html', '/admin': 'admin.html', '/admin-login': 'admin-login.html', '/house/test': 'house.html',
};
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.mjs': 'application/javascript', '.svg': 'image/svg+xml' };

test('only the current layout is visible after a cold start or a refresh', { timeout: 90000 }, async t => {
  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/player/open-cabinet') {
      const { cabinetEntryDestination } = require('../backend/services/cabinetEntry');
      const location = await cabinetEntryDestination('', () => assert.fail('guest requires no lookup'));
      return res.writeHead(302, { location }).end();
    }
    const file = path.resolve(root, routes[pathname] || '.' + pathname);
    if (!file.startsWith(root + path.sep)) return res.writeHead(404).end();
    try {
      const contents = await fs.readFile(file);
      res.setHeader('content-type', (types[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8');
      res.end(contents);
    } catch { res.writeHead(404).end(); }
  }).listen(0, '127.0.0.1');
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, 'listening');
  const baseURL = process.env.FIRST_PAINT_TEST_URL || 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE || undefined });
  t.after(() => browser.close());

  async function pageFor(viewport, role) {
    const context = await browser.newContext({ baseURL, viewport, isMobile: viewport.width < 600, hasTouch: viewport.width < 600, reducedMotion: 'reduce', extraHTTPHeaders: { DNT: '1' } });
    t.after(() => context.close());
    if (role) await context.addInitScript(activeRole => {
      localStorage.setItem('token', 'visual-fixture-token');
      if (activeRole === 'admin') localStorage.setItem('user', JSON.stringify({ id: 1, username: 'Organizer', is_admin: true, admin_level: 'admin' }));
      else {
        localStorage.setItem('roomUser', JSON.stringify({ id: 2, room_id: 3, username: 'Player' }));
        localStorage.setItem('room', JSON.stringify({ id: 3, name: 'Visual fixture', scenario_id: 9 }));
      }
    }, role);
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(baseURL).origin) return route.abort();
      if (url.pathname === '/api/player/open-cabinet') return route.continue();
      if (url.pathname === '/api/player/session') return route.fulfill({ json: { account: null } });
      if (['/api/player/profile','/api/player/catalog'].includes(url.pathname)) {
        const account = { id: 1, username: 'Detective', email: 'fixture@example.com' };
        return route.fulfill({ json: { account, games: [], products: [], bundles: [], orders: [] } });
      }
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: [] });
      return route.continue();
    });
    return context;
  }

  async function check(route, trigger, legacy, stable, viewport, role) {
    const context = await pageFor(viewport, role);
    const page = await context.newPage();
    let release, blocked;
    await page.route(trigger, async intercepted => {
      await new Promise(resolve => { release = resolve; blocked(); });
      await intercepted.continue();
    });
    for (let i = 0; i < 2; i++) {
      const interception = new Promise(resolve => { blocked = resolve; });
      const nav = i ? page.reload({ waitUntil: 'commit' }) : page.goto(route, { waitUntil: 'commit' });
      await nav;
      await interception;
      let initialBackground;
      try {
        await page.locator('.app-startup').waitFor({ state: 'visible', timeout: 12000 });
        assert.equal(await page.locator(legacy).first().isVisible(), false, route + ' shows legacy UI before layout');
        initialBackground = await page.locator('.app-startup').evaluate(el => getComputedStyle(el).backgroundColor);
        const light = /^\/(?:register|account-login|forgot-password|reset-password)(?:\?|$)/.test(route);
        assert.equal(initialBackground, light ? 'rgb(242, 238, 229)' : 'rgb(14, 11, 9)', route);
        assert.equal(await page.locator('#app-startup-recovery').isVisible(), false);
      } finally { release?.(); }
      await page.locator('html:not(.app-first-paint)').waitFor({ state: 'attached', timeout: 12000 });
      assert.equal(await page.locator('.app-startup').isVisible(), false);
      await page.locator(stable).first().waitFor({ state: 'visible' });
      if (/^\/(?:register|account-login|forgot-password|reset-password)(?:\?|$)/.test(route)) {
        const renderedBackground = await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor);
        assert.equal(renderedBackground, initialBackground, route + ' changes the background after hydration');
      }
    }
  }

  await check('/game', '**/js/game.js?*', '#playerNavTabs', '.desktop-workspace #workspaceNavHost #playerNavTabs', { width: 1440, height: 900 }, 'player');
  await check('/game', '**/js/game.js?*', '#playerNavTabs', '.has-bottom-nav #playerBottomNav', { width: 390, height: 844 }, 'player');
  await check('/admin#rooms', '**/js/admin-workspace.js?*', '#wsPageTitle', '#rooms-tab', { width: 1440, height: 900 }, 'admin');
  await check('/register', '**/js/player/application.mjs?*', '.player-header', '#content input[type="password"]', { width: 390, height: 844 });
  await check('/register?demo=window-case', '**/js/player/application.mjs?*', '.player-header', '#content input[type="password"]', { width: 1440, height: 900 });
  for (const [url, view] of [['/profile','.cabinet-nav a[aria-current="page"]'], ['/catalog','#catalog-search'], ['/history','.cabinet-nav a[aria-current="page"]'], ['/account','#account-settings']]) {
    await check(url, '**/js/player/application.mjs?*', '.player-header', view, { width: 1440, height: 900 });
  }
  await check('/account-login', '**/js/player/application.mjs?*', '.player-header', '#content input[type="password"]', { width: 1440, height: 900 });

  const context = await pageFor({ width: 390, height: 844 }, 'player');
  const failure = await context.newPage();
  await failure.route('**/js/game.js?*', route => route.abort());
  await failure.goto('/game', { waitUntil: 'domcontentloaded' });
  await failure.locator('#app-startup-recovery button').waitFor({ state: 'visible', timeout: 16000 });
  assert.equal(await failure.locator('#playerNavTabs').isVisible(), false);

  const publicContext = await pageFor({ width: 390, height: 844 });
  const publicPage = await publicContext.newPage();
  for (const [url, content] of [['/', 'h1'], ['/how-to-play', 'main h1'], ['/corporate', 'main h1'], ['/admin-login', 'input[type="password"]'], ['/house/test', '#house-name']]) {
    await publicPage.goto(url, { waitUntil: 'domcontentloaded' });
    await publicPage.locator(content).first().waitFor({ state: 'visible' });
    assert.equal(await publicPage.locator('.app-startup').count(), 0, url + ' should not require application boot');
  }
  await publicPage.goto('/');
  const navPaths = [];
  const recordNav = request => { if (request.isNavigationRequest()) navPaths.push(new URL(request.url()).pathname); };
  publicPage.on('request', recordNav);
  const cabinetButton = publicPage.locator('.account-link');
  if (!await cabinetButton.isVisible()) await publicPage.locator('#site-menu-toggle, .menu-toggle, button[aria-controls]').first().click();
  await cabinetButton.click();
  await publicPage.waitForURL(/\/account-login\?next=/);
  await publicPage.locator('form[data-form="login"] input[type="password"]').waitFor({ state: 'visible' });
  assert.deepEqual(navPaths, ['/api/player/open-cabinet', '/account-login']);
  publicPage.off('request', recordNav);
  await publicPage.goto('/');
  await publicPage.locator('[data-demo="hero"]').click();
  await publicPage.waitForURL('**/register?demo=window-case');
  const registration = publicPage.locator('#content form');
  await registration.locator('input[type="password"]').first().waitFor({ state: 'visible' });
  assert.equal(await registration.locator('input[type="tel"][required]').count(), 1);
});
