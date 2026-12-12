const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
const { createDeployer } = require('../backend/services/autoDeploy');

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'detektum-deploy-test-'));
  t.after(() => {
    assert.ok(tmp.startsWith(path.join(os.tmpdir(), 'detektum-deploy-test-')));
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const remote = path.join(tmp, 'remote.git'),
    dev = path.join(tmp, 'dev'),
    root = path.join(tmp, 'server');
  function git(cwd, ...args) {
    return execFileSync(
      'git',
      ['-c', 'user.name=Deploy Test', '-c', 'user.email=deploy@example.test', ...args],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  }
  function write(base, file, value) {
    fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
    fs.writeFileSync(path.join(base, file), value);
  }
  fs.mkdirSync(dev);
  git(tmp, 'init', '--bare', '--initial-branch=main', remote);
  git(dev, 'init', '--initial-branch=main');
  const original = Array.from({ length: 30 }, (_, i) => `const item${i} = ${i};`).join('\n') + '\n';
  write(dev, 'frontend/game.js', original);
  write(dev, 'backend/server.js', 'module.exports = true;\n');
  write(dev, '.gitignore', 'node_modules/\nbackend/.env\n*.sqlite\n*.ignored\n');
  git(dev, 'add', '.');
  git(dev, 'commit', '-m', 'Initial');
  git(dev, 'remote', 'add', 'origin', remote);
  git(dev, 'push', '-u', 'origin', 'main');
  git(tmp, 'clone', remote, root);
  const base = git(root, 'rev-parse', 'HEAD');
  fs.mkdirSync(path.join(root, 'backend/node_modules'));
  write(root, 'backend/.env', 'PRIVATE=preserve\n');
  write(root, 'backend/game.sqlite', 'persistent test data');
  const stateDir = path.join(tmp, 'private-state');
  const manager = (options) => createDeployer({ root, stateDir, runningCommit: base, ...options });
  function release(file = 'frontend/game.js', content = original.replace('item25 = 25', 'item25 = 250')) {
    write(dev, file, content);
    git(dev, 'add', '--', file);
    git(dev, 'commit', '-m', 'Release');
    git(dev, 'push', 'origin', 'main');
    return git(dev, 'rev-parse', 'HEAD');
  }
  return {
    root,
    dev,
    tmp,
    stateDir,
    git,
    write,
    original,
    base,
    manager,
    release,
    read: (file) => fs.readFileSync(path.join(root, file), 'utf8'),
  };
}

test('real fast-forward merges overlapping server edits and preserves unrelated code, secrets, database and untracked files', async (t) => {
  const f = fixture(t);
  f.write(f.root, 'frontend/game.js', f.original.replace('item1 = 1;', 'item1 = 100;'));
  f.write(f.root, 'backend/server.js', 'module.exports = "server customization";\n');
  f.write(f.root, 'backend/services/choiceFees.js', 'module.exports = "untracked server customization";');
  const target = f.release();
  const result = await f.manager().deploy(target);
  assert.equal(result.status, 'restarting');
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), target);
  assert.match(f.read('frontend/game.js'), /item1 = 100;/);
  assert.match(f.read('frontend/game.js'), /item25 = 250;/);
  assert.equal(f.read('backend/server.js'), 'module.exports = "server customization";\n');
  assert.match(f.read('backend/services/choiceFees.js'), /untracked server customization/);
  assert.equal(f.read('backend/.env'), 'PRIVATE=preserve\n');
  assert.equal(f.read('backend/game.sqlite'), 'persistent test data');
  assert.deepEqual(result.preserved, ['frontend/game.js']);
  assert.match(fs.readFileSync(path.join(result.backup, '0-server'), 'utf8'), /item1 = 100;/);
  assert.equal(f.git(f.root, 'diff', '--cached', '--name-only'), '');
});

test('actual text conflict stops before changing HEAD or any working files', async (t) => {
  const f = fixture(t),
    local = f.original.replace('item25 = 25', 'item25 = 999');
  f.write(f.root, 'frontend/game.js', local);
  const target = f.release();
  await assert.rejects(f.manager().deploy(target), /Merge conflict.*frontend\/game.js/);
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.base);
  assert.equal(f.read('frontend/game.js'), local);
});

test('invalid JavaScript in the release is rejected before the working checkout changes', async (t) => {
  const f = fixture(t),
    target = f.release('backend/server.js', 'function {');
  await assert.rejects(f.manager().deploy(target), /syntax check failed/);
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.base);
  assert.equal(f.read('backend/server.js').replace(/\r\n/g, '\n'), 'module.exports = true;\n');
});

test('staged changes and untracked file collisions are never overwritten', async (t) => {
  const f = fixture(t);
  f.write(f.root, 'frontend/game.js', f.original + '// staged\n');
  f.git(f.root, 'add', 'frontend/game.js');
  await assert.rejects(f.manager().deploy(f.base), /staged changes/);
  f.git(f.root, 'restore', '--staged', 'frontend/game.js');
  f.write(f.root, 'backend/new.js', 'module.exports = "local";\n');
  const target = f.release('backend/new.js', 'module.exports = "upstream";\n');
  await assert.rejects(f.manager().deploy(target), /Untracked server file overlaps/);
  assert.equal(f.read('backend/new.js'), 'module.exports = "local";\n');
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.base);
});

test('only the requested valid main commit may be deployed', async (t) => {
  const f = fixture(t),
    deployer = f.manager();
  await assert.rejects(deployer.deploy('main; rm -rf /'), /Invalid commit/);
  f.git(f.dev, 'checkout', '-b', 'unpublished');
  f.write(f.dev, 'backend/branch.js', 'module.exports = true;');
  f.git(f.dev, 'add', '.');
  f.git(f.dev, 'commit', '-m', 'Unpublished branch');
  const other = f.git(f.dev, 'rev-parse', 'HEAD');
  f.git(f.dev, 'push', 'origin', 'unpublished');
  await assert.rejects(deployer.deploy(other));
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.base);
});

test('runtime data added to a release is refused', async (t) => {
  const f = fixture(t);
  f.write(f.dev, 'backend/.env', 'PRIVATE=upstream');
  f.git(f.dev, 'add', '-f', 'backend/.env');
  f.git(f.dev, 'commit', '-m', 'Bad release');
  f.git(f.dev, 'push', 'origin', 'main');
  await assert.rejects(f.manager().deploy(f.git(f.dev, 'rev-parse', 'HEAD')), /protected runtime path/);
  assert.equal(f.read('backend/.env'), 'PRIVATE=preserve\n');
});

test('unexpected Git merge failure restores temporarily prepared server files', async (t) => {
  const f = fixture(t),
    local = f.original.replace('item1 = 1;', 'item1 = 100;');
  f.write(f.root, 'frontend/game.js', local);
  const target = f.release();
  const command = async (binary, args, options) => {
    if (args[0] === 'merge') throw new Error('Simulated Git failure');
    return execute(binary, args, options);
  };
  await assert.rejects(f.manager({ command }).deploy(target), /Simulated Git failure/);
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.base);
  assert.equal(f.read('frontend/game.js'), local);
});

test('dependency failures are retried and an unconfirmed restart cannot verify successfully', async (t) => {
  const f = fixture(t),
    target = f.release('backend/package.json', '{"name":"fixture"}');
  let installs = 0;
  const command = async (binary, args, options) => {
    if (/^npm(?:\.cmd)?$/.test(binary)) {
      installs++;
      throw new Error('Test installation failed');
    }
    return execute(binary, args, options);
  };
  await assert.rejects(f.manager({ command }).deploy(target), /installation failed/);
  await assert.rejects(f.manager({ command }).deploy(target), /installation failed/);
  assert.equal(installs, 2);
  const manager = f.manager();
  assert.equal(manager.verification(target, { ready: true }).ok, false);
  assert.equal(manager.verification(f.base, { ready: true }).ok, false);
});

test('verification confirms boot SHA, not merely files on disk, and no-op deployments need no restart', async (t) => {
  const f = fixture(t),
    target = f.release();
  const old = f.manager();
  await old.deploy(target);
  assert.equal(old.verification(target, { ready: true }).ok, false);
  const restarted = f.manager({ runningCommit: target });
  assert.equal(restarted.verification(target, { ready: true }).ok, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.stateDir, 'state.json'), 'utf8')).status, 'deployed');
  assert.equal(restarted.verification(target, { ready: false }).ok, false);
  assert.equal(restarted.verification('not-a-sha', { ready: true }).ok, false);
  assert.equal((await restarted.deploy(target)).status, 'deployed');
});

test('parallel deployments are rejected and a server edit during preflight aborts before updating', async (t) => {
  const f = fixture(t),
    target = f.release();
  const local = f.original.replace('item1 = 1;', 'item1 = 100;');
  f.write(f.root, 'frontend/game.js', local);
  let edited = false;
  const command = async (binary, args, options) => {
    const result = await execute(binary, args, options);
    if (!edited && args[0] === '--check') {
      f.write(f.root, 'frontend/game.js', local + '// edited meanwhile\n');
      edited = true;
    }
    return result;
  };
  const manager = f.manager({ command });
  const first = manager.deploy(target);
  await assert.rejects(manager.deploy(target), /already in progress/);
  await assert.rejects(first, /Server file changed/);
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.base);
  assert.match(f.read('frontend/game.js'), /edited meanwhile/);
});

test('a live deployment lock cannot be stolen by another manager', async (t) => {
  const f = fixture(t),
    target = f.release();
  fs.mkdirSync(f.stateDir);
  const lock = path.join(f.stateDir, 'lock.json');
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid }));
  const state = JSON.stringify({ status: 'restarting', commit: f.base });
  fs.writeFileSync(path.join(f.stateDir, 'state.json'), state);
  await assert.rejects(f.manager().deploy(target), /Another deployment is running/);
  assert.equal(fs.readFileSync(path.join(f.stateDir, 'state.json'), 'utf8'), state);
  assert.equal(f.git(f.root, 'rev-parse', 'HEAD'), f.base);
  fs.unlinkSync(lock);
  assert.equal((await f.manager().deploy(target)).commit, target);
});
