const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const legacyLogin = require('../backend/middleware/legacyLogin');

test('legacy entry URLs redirect directly to the cabinet and keep query parameters', async (t) => {
  const server = http.createServer((req, res) => {
    req.path = new URL(req.url, 'http://localhost').pathname;
    req.originalUrl = req.url;
    res.redirect = (status, target) => {
      res.writeHead(status, { Location: target });
      res.end();
    };
    legacyLogin(req, res, () => {
      res.writeHead(204);
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const method of ['GET', 'HEAD'])
    for (const route of ['/login', '/login/', '/login.html', '/enter', '/enter/', '/enter.html']) {
      const response = await fetch(origin + route + '?demo=borrowed-time&utm_source=vk&next=%2Fhistory', {
        method,
        redirect: 'manual',
      });
      assert.equal(response.status, 301);
      assert.equal(
        response.headers.get('location'),
        '/profile?demo=borrowed-time&utm_source=vk&next=%2Fhistory',
      );
    }
  for (const route of ['/api/auth/login', '/api/room/login', '/account-login', '/admin-login', '/profile']) {
    assert.equal((await fetch(origin + route, { redirect: 'manual' })).status, 204, route);
  }
  for (const route of ['/game-login', '/game-login/', '/game-login.html']) {
    const r = await fetch(origin + route + '?session=expired', { redirect: 'manual' });
    assert.equal(r.status, 301);
    assert.equal(r.headers.get('location'), '/room?session=expired');
  }
  assert.equal((await fetch(origin + '/login', { method: 'POST', redirect: 'manual' })).status, 204);
});

test('the retired HTML is removed and active controllers do not send users to the old selector', () => {
  assert.equal(fs.existsSync('frontend/enter.html'), false);
  assert.equal(fs.existsSync('frontend/game-login.html'), false);
  assert.equal(fs.existsSync('frontend/js/game-auth.js'), false);
  for (const file of ['frontend/js/game.js', 'frontend/js/admin.js']) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /location(?:\.href)?\s*=\s*['"]\/login['"]/);
  }
});
