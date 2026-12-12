const test = require('node:test');
const assert = require('node:assert/strict');
const { browser, flush, deferred } = require('./test-helpers/browser-runtime.cjs');

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const login = (id = 20) => ({
  token: `room-${id}-token`,
  room: { id, scenario_id: 12 },
  user: { id: id + 1, username: `Player ${id}` },
});
function load(b) {
  b.load('frontend/js/game-session.js');
  return b.window.gameSession;
}

test('two room tabs keep their identities, including after reload, while notes remain persistent', () => {
  const a = browser(),
    first = load(a);
  first.saveLogin(login(20));
  first.storage.setItem('detectum-notes-room-20-player-21', 'Keep these notes');
  const b = browser();
  b.sandbox.localStorage = a.sandbox.localStorage;
  const second = load(b);
  second.saveLogin(login(30));
  assert.equal(first.storage.getItem('token'), 'room-20-token');
  assert.equal(second.storage.getItem('token'), 'room-30-token');
  a.load('frontend/js/game-session.js');
  assert.equal(a.window.gameSession.storage.getItem('token'), 'room-20-token');
  assert.equal(a.window.gameSession.storage.getItem('detectum-notes-room-20-player-21'), 'Keep these notes');
  first.clear();
  assert.equal(
    JSON.parse(a.sandbox.localStorage.getItem('detectum-player-session-v1')).token,
    'room-30-token',
  );
});

test('successful room login retains the admin login and clears a stale test-room flag', () => {
  const b = browser();
  b.sandbox.localStorage.setItem('token', 'admin-token');
  b.sandbox.localStorage.setItem('user', JSON.stringify({ id: 99, is_admin: true }));
  b.sandbox.localStorage.removeItem('roomUser');
  b.sandbox.sessionStorage.setItem('testRoomSession', '1');
  const session = load(b);
  session.saveLogin(login());
  assert.equal(session.storage.getItem('token'), 'room-20-token');
  assert.equal(b.sandbox.localStorage.getItem('token'), 'admin-token');
  assert.equal(JSON.parse(b.sandbox.localStorage.getItem('user')).id, 99);
  assert.equal(b.sandbox.sessionStorage.getItem('testRoomSession'), null);
});

test('test-room tokens stay in their own tab and an old flag cannot select a test session at /game', () => {
  const b = browser();
  b.window.location.search = '?test-room=40';
  b.sandbox.sessionStorage.setItem('testRoomSession', '1');
  b.sandbox.sessionStorage.setItem('room', JSON.stringify({ id: 40, is_test: true }));
  b.sandbox.sessionStorage.setItem('roomUser', JSON.stringify({ id: 41, room_id: 40 }));
  b.sandbox.sessionStorage.setItem('token', 'test-token');
  const session = load(b);
  assert.equal(session.isTest, true);
  assert.equal(session.storage, b.sandbox.sessionStorage);
  session.invalidate();
  assert.equal(b.sandbox.localStorage.getItem('token'), 'fixture-token');
  b.window.location.search = '';
  b.load('frontend/js/game-session.js');
  assert.equal(b.window.gameSession.isTest, false);
  assert.equal(b.window.gameSession.storage.getItem('token'), 'fixture-token');
});

test('an old rejected response cannot invalidate a more recent successful login', async () => {
  const b = browser(),
    session = load(b);
  const old = session.storage.getItem('token');
  session.saveLogin(login());
  await session.checkResponse(json({ error: 'Invalid token' }, 403), {
    headers: { Authorization: `Bearer ${old}` },
  });
  assert.equal(session.storage.getItem('token'), 'room-20-token');
  assert.equal(session.expired, false);
});

test('permission errors and game pause do not expire a valid player session', async () => {
  const b = browser(),
    session = load(b);
  for (const error of ['Game is paused', 'Access denied', 'Game time is over']) {
    await session.checkResponse(json({ error }, 403), { headers: { Authorization: 'Bearer fixture-token' } });
  }
  assert.equal(session.storage.getItem('token'), 'fixture-token');
  assert.equal(session.expired, false);
});

test('an expired saved token and route survive recovery through an invitation', () => {
  const b = browser(),
    payload = Buffer.from(JSON.stringify({ exp: 500 })).toString('base64url');
  b.sandbox.localStorage.setItem('token', 'fixture.' + payload + '.signature');
  const session = load(b);
  session.saveRoute({ district: 'Ц', house: '31', apartment: '4' });
  assert.equal(session.hasExpiredToken(), true);
  session.invalidate();
  assert.equal(session.expired, true);
  assert.equal(session.recoveryPath(), '/room?session=expired');
  session.saveLogin({ ...login(14), user: { id: 15, username: 'Fixture' } });
  assert.equal(session.expired, false);
  assert.deepEqual(JSON.parse(JSON.stringify(session.restoreRoute())), {
    district: 'Ц',
    house: '31',
    apartment: '4',
  });
});

test('room completion clears the matching session and hides cached gameplay while keeping staff login', async () => {
  const b = browser(),
    session = load(b);
  session.saveLogin(login());
  b.window.location.replace = (value) => {
    b.window.location.href = value;
  };
  b.sandbox.localStorage.setItem('token', 'staff-token');
  b.sandbox.localStorage.setItem('user', JSON.stringify({ id: 99, is_admin: true }));
  await session.checkResponse(json({ code: 'ROOM_FINISHED', error: 'Игра завершена' }, 403), {
    headers: { Authorization: 'Bearer room-20-token' },
  });
  assert.equal(session.storage.getItem('token'), null);
  assert.equal(session.expired, true);
  assert.equal(b.document.body.hidden, true);
  assert.equal(b.window.location.href, '/room-finished');
  assert.equal(b.sandbox.localStorage.getItem('token'), 'staff-token');
});
test('a completed-room response for an old token cannot close a newer active room', async () => {
  const b = browser(),
    session = load(b);
  const token = session.storage.getItem('token');
  session.saveLogin(login(30));
  await session.checkResponse(json({ code: 'ROOM_FINISHED' }, 403), {
    headers: { Authorization: 'Bearer ' + token },
  });
  assert.equal(session.storage.getItem('token'), 'room-30-token');
  assert.equal(session.expired, false);
});

test('expired rooms recover through the current invitation flow without the retired credential page', () => {
  const b = browser(),
    session = load(b);
  const invite = '/room#' + 'a'.repeat(43);
  session.saveLogin({ ...login(20), shared_access: { is_owner: false, invite_path: invite } });
  assert.equal(session.recoveryPath(), invite);
  session.saveRoute({ district: 'Ц', house: '31' });
  session.invalidate();
  assert.equal(session.recoveryPath(), invite);
  assert.equal(JSON.parse(JSON.stringify(session.restoreRoute())).house, '31');
});
test('cabinet players recover through their profile and organized games keep their own entry link', () => {
  const b = browser(),
    session = load(b);
  session.saveLogin({ ...login(20), cabinet_run: { id: 'run', is_owner: true } });
  assert.equal(session.recoveryPath(), '/profile');
  b.window.location.pathname = '/house/public-game';
  session.saveLogin(login(30));
  assert.equal(session.recoveryPath(), '/house/public-game?team=30');
  b.window.location.pathname = '/game';
  b.load('frontend/js/game-session.js');
  assert.equal(b.window.gameSession.recoveryPath(), '/house/public-game?team=30');
});
test('recovery cannot navigate to a foreign site or use a malformed invitation', () => {
  const b = browser(),
    session = load(b);
  session.saveLogin({
    ...login(20),
    shared_access: { is_owner: false, invite_path: 'https://example.test/room#token' },
  });
  assert.equal(session.recoveryPath(), '/room?session=expired');
  const key = 'detectum-player-session-v1',
    value = JSON.parse(b.sandbox.sessionStorage.getItem(key));
  value.recovery_path = 'https://example.test';
  b.sandbox.sessionStorage.setItem(key, JSON.stringify(value));
  b.load('frontend/js/game-session.js');
  assert.equal(b.window.gameSession.recoveryPath(), '/room?session=expired');
});
