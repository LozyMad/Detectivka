const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, execFileSync, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);

const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const split = (value) => value.split('\0').filter(Boolean);
const protectedPath = (file) =>
  /(^|\/)(?:\.env(?:\..*)?|node_modules|uploads|backups|database\.sqlite(?:-.*)?)($|\/)|\.(?:sqlite3?|db)(?:-wal|-shm)?$/i.test(
    file,
  );

function bootCommit(root) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function createDeployer({
  root,
  stateDir = path.resolve(root, '../..', '.detektum-deploy'),
  runningCommit = bootCommit(root),
  command = execute,
} = {}) {
  let busy = false;
  let pendingRestart = false;
  const git = async (...args) =>
    (
      await command('git', args, {
        cwd: root,
        encoding: 'utf8',
        timeout: 60000,
        maxBuffer: 32 * 1024 * 1024,
      })
    ).stdout;
  const stateFile = path.join(stateDir, 'state.json');
  function writeState(state) {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(stateFile + '.tmp', JSON.stringify({ ...state, updatedAt: new Date().toISOString() }), {
      mode: 0o600,
    });
    fs.renameSync(stateFile + '.tmp', stateFile);
  }
  function readState() {
    try {
      return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    } catch {
      return null;
    }
  }
  function acquire() {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const lock = path.join(stateDir, 'lock.json');
    try {
      fs.writeFileSync(lock, JSON.stringify({ pid: process.pid }), { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const owner = JSON.parse(fs.readFileSync(lock, 'utf8'));
      if (!Number.isInteger(owner.pid) || owner.pid < 1)
        throw new Error('Invalid deployment lock. Inspect ' + lock);
      try {
        process.kill(owner.pid, 0);
      } catch (check) {
        if (check.code !== 'ESRCH') throw check;
        fs.unlinkSync(lock);
        fs.writeFileSync(lock, JSON.stringify({ pid: process.pid }), { flag: 'wx', mode: 0o600 });
        return () => fs.unlinkSync(lock);
      }
      throw new Error('Another deployment is running');
    }
    return () => fs.unlinkSync(lock);
  }
  function filePath(file) {
    const result = path.resolve(root, file);
    if (!result.startsWith(path.resolve(root) + path.sep)) throw new Error('Unsafe deployment path');
    return result;
  }
  function readRegular(file) {
    const full = filePath(file);
    if (!fs.lstatSync(full).isFile()) throw new Error('Cannot automatically merge non-regular file: ' + file);
    return fs.readFileSync(full);
  }
  async function checkSyntax(file, contents, backup, suffix) {
    if (!/\.(?:js|cjs|mjs)$/.test(file)) return;
    const scratch = path.join(backup, `${suffix}${path.extname(file)}`);
    fs.writeFileSync(scratch, contents, { mode: 0o600 });
    try {
      await command(process.execPath, ['--check', scratch], { timeout: 30000 });
    } catch {
      throw new Error('JavaScript syntax check failed: ' + file);
    }
  }
  async function deploy(requestedCommit) {
    if (busy || pendingRestart)
      throw Object.assign(new Error('Deployment or restart already in progress'), { status: 409 });
    if (requestedCommit && !/^[a-f0-9]{40}$/.test(requestedCommit))
      throw Object.assign(new Error('Invalid commit SHA'), { status: 400 });
    busy = true;
    let unlock,
      backup,
      target,
      stage = 'preflight';
    try {
      unlock = acquire();
      if ((await git('symbolic-ref', '--short', 'HEAD')).trim() !== 'main')
        throw new Error('Server checkout must be on main');
      if ((await git('diff', '--cached', '--name-only', '-z')).length)
        throw new Error('Server index contains staged changes');
      const base = (await git('rev-parse', 'HEAD')).trim();
      stage = 'fetch';
      await git('fetch', '--no-tags', 'origin', 'main');
      const remote = (await git('rev-parse', 'origin/main')).trim();
      target = requestedCommit || remote;
      try {
        await git('merge-base', '--is-ancestor', target, remote);
      } catch {
        throw new Error('Requested commit is not available on origin/main');
      }
      // Old queued jobs are verified against the version they requested, never silently replaced by latest main.
      try {
        await git('merge-base', '--is-ancestor', base, target);
      } catch {
        throw new Error('Server history cannot fast-forward to the requested commit');
      }
      if (base === target && runningCommit === target && readState()?.stage !== 'dependencies') {
        writeState({ status: 'deployed', commit: target });
        return { ok: true, commit: target, status: 'deployed' };
      }
      stage = 'merge';
      const changed = split(await git('diff', '--name-only', '-z', base, target));
      if (changed.some(protectedPath)) throw new Error('Release contains a protected runtime path');
      const dirty = split(await git('diff', '--name-only', '-z', 'HEAD'));
      const collisions = dirty.filter((file) => changed.includes(file));
      const untracked = split(await git('ls-files', '--others', '--exclude-standard', '-z'));
      for (const local of untracked) {
        if (
          changed.some(
            (file) => file === local || file.startsWith(local + '/') || local.startsWith(file + '/'),
          )
        ) {
          throw new Error('Untracked server file overlaps release: ' + local);
        }
      }
      backup = fs.mkdtempSync(path.join(stateDir, 'release-'));
      fs.chmodSync(backup, 0o700);
      const saved = new Map(),
        merged = new Map(),
        fingerprints = new Map();
      // Snapshot all tracked local edits, including ones unaffected by this release.
      fs.writeFileSync(path.join(backup, 'server.patch'), await git('diff', '--binary', 'HEAD'), {
        mode: 0o600,
      });
      fs.writeFileSync(
        path.join(backup, 'manifest.json'),
        JSON.stringify({ base, target, dirty, collisions }),
        { mode: 0o600 },
      );
      for (const file of dirty) {
        try {
          fingerprints.set(file, digest(readRegular(file)));
        } catch (error) {
          if (error.code === 'ENOENT' && !collisions.includes(file)) fingerprints.set(file, null);
          else throw error;
        }
      }
      for (const [index, file] of collisions.entries()) {
        const ours = readRegular(file);
        // Restrict reconciliation to ordinary text files. Git handles all other paths without discarding data.
        const baseEntry = await git('ls-tree', base, '--', file);
        const nextEntry = await git('ls-tree', target, '--', file);
        if (!baseEntry.startsWith('100644 ') || !nextEntry.startsWith('100644 '))
          throw new Error('Manual merge required: ' + file);
        const before = await git('show', `${base}:${file}`),
          next = await git('show', `${target}:${file}`);
        if (
          ours.includes(0) ||
          before.includes('\0') ||
          next.includes('\0') ||
          !Buffer.from(ours.toString('utf8')).equals(ours)
        ) {
          throw new Error('Manual binary merge required: ' + file);
        }
        const files = ['server', 'base', 'incoming'].map((label) => path.join(backup, `${index}-${label}`));
        fs.writeFileSync(files[0], ours, { mode: 0o600 });
        fs.writeFileSync(files[1], before, { mode: 0o600 });
        fs.writeFileSync(files[2], next, { mode: 0o600 });
        let contents;
        try {
          contents = await git('merge-file', '-p', ...files);
        } catch {
          throw new Error('Merge conflict. Working site was not changed: ' + file);
        }
        await checkSyntax(file, contents, backup, 'merged-' + index);
        saved.set(file, ours);
        merged.set(file, contents);
      }
      for (const [index, file] of changed.entries()) {
        if (merged.has(file) || !/\.(?:js|cjs|mjs)$/.test(file)) continue;
        if (!(await git('ls-tree', target, '--', file)).startsWith('100644 ')) continue;
        await checkSyntax(file, await git('show', `${target}:${file}`), backup, 'incoming-' + index);
      }
      stage = 'update';
      if (
        (await git('rev-parse', 'HEAD')).trim() !== base ||
        (await git('diff', '--cached', '--name-only', '-z')).length
      ) {
        throw new Error('Server checkout changed during deployment');
      }
      const currentDirty = split(await git('diff', '--name-only', '-z', 'HEAD'));
      if (currentDirty.slice().sort().join('\0') !== dirty.slice().sort().join('\0'))
        throw new Error('Server edits changed during deployment');
      for (const [file, hash] of fingerprints) {
        let current = null;
        try {
          current = digest(readRegular(file));
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        if (current !== hash) throw new Error('Server file changed during deployment: ' + file);
      }
      // Only overlapping files are temporarily restored, after a complete backup and conflict-free merge.
      try {
        if (collisions.length) await git('restore', '--source=HEAD', '--worktree', '--', ...collisions);
        await git('merge', '--ff-only', target);
      } catch (error) {
        for (const [file, original] of saved) fs.writeFileSync(filePath(file), original);
        throw error;
      }
      for (const [file, contents] of merged) fs.writeFileSync(filePath(file), contents);
      stage = 'dependencies';
      if (
        changed.some((file) => /^backend\/package(?:-lock)?\.json$/.test(file)) ||
        !fs.existsSync(path.join(root, 'backend/node_modules')) ||
        readState()?.stage === 'dependencies'
      ) {
        await command(
          process.platform === 'win32' ? 'npm.cmd' : 'npm',
          ['ci', '--omit=dev', '--include=optional'],
          {
            cwd: path.join(root, 'backend'),
            timeout: 180000,
            maxBuffer: 8 * 1024 * 1024,
          },
        );
      }
      pendingRestart = true;
      writeState({ status: 'restarting', commit: target, base, backup });
      return { ok: true, status: 'restarting', commit: target, preserved: collisions, backup };
    } catch (error) {
      const reason = error.message && !error.cmd ? error.message : 'Deployment command failed';
      if (unlock) writeState({ status: 'failed', stage, commit: target, error: reason, backup });
      throw Object.assign(new Error(reason), { stage, backup, status: error.status || 500 });
    } finally {
      if (unlock) unlock();
      busy = false;
    }
  }
  function restart() {
    const child = spawn(process.execPath, [path.join(root, 'deploy/timeweb/restart.cjs'), stateFile], {
      cwd: root,
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', (error) =>
      writeState({ ...readState(), status: 'failed', stage: 'restart', error: error.message }),
    );
    child.unref();
  }
  function verification(expectedCommit, addressBook) {
    let state = readState();
    const valid =
      !expectedCommit || (/^[a-f0-9]{40}$/.test(expectedCommit) && runningCommit === expectedCommit);
    // PM2 may stop the old worker's descendants after accepting the restart.
    // The new healthy HTTP worker is the authoritative completion signal.
    if (valid && addressBook.ready && state?.status === 'restarting' && state.commit === runningCommit) {
      state = { ...state, status: 'deployed' };
      writeState(state);
    }
    return {
      ok: !!(runningCommit && valid && addressBook.ready && state?.status !== 'failed'),
      runningCommit,
      expectedCommit: expectedCommit || null,
      address_book: addressBook,
      deployment: state && { status: state.status, stage: state.stage, error: state.error },
    };
  }
  return { deploy, restart, verification, runningCommit };
}

module.exports = { createDeployer, bootCommit };
