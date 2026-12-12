// Send the PM2 restart after the HTTP response has finished. The new worker confirms completion.
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const stateFile = process.argv[2];
const before = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
let state;
try {
  execFileSync('pm2', ['restart', 'detectivka'], { timeout: 60000, stdio: 'pipe' });
  state = { ...before, status: 'restarted', updatedAt: new Date().toISOString() };
} catch {
  state = {
    ...before,
    status: 'failed',
    stage: 'restart',
    error: 'PM2 restart failed',
    updatedAt: new Date().toISOString(),
  };
  process.exitCode = 1;
}
const current = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
if (current.commit === before.commit && current.status === 'restarting') {
  fs.writeFileSync(stateFile + '.restart', JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(stateFile + '.restart', stateFile);
}
