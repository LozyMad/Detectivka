// Forked only by test-landing-browser. No dotenv, project DB, payment provider or external services.
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('../../backend/node_modules/express');
if (!process.send || process.env.NODE_ENV !== 'test' || !process.env.SQLITE_DB_PATH) {
  throw new Error('Use scripts/test-landing-browser.cjs');
}

process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
process.env.DB_TYPE = 'sqlite';
process.env.PLAYER_LOCAL_MODE = '0';

const database = require('../../backend/config/database');
const { cabinet, demoFunnel } = require('../../backend/services/playerRuntime');
const { generateToken } = require('../../backend/middleware/auth');
const frontend = path.resolve(__dirname, '../../frontend');

async function serve() {
  await database.init();
  await cabinet.init();
  await demoFunnel.init();
  await require('../../backend/services/onboardingFunnelRuntime').init();
  await database.query("INSERT INTO users (username,password,is_admin,admin_level) VALUES ('staff','disabled',TRUE,'admin')");
  const { rows: [staff] } = await database.query("SELECT id FROM users WHERE username='staff'");
  await database.query("INSERT INTO scenarios (id,name,created_by) VALUES (9,'Время взаймы',1)");
  await database.query("INSERT INTO questions (scenario_id,question_text) VALUES (9,'Вопрос для проверки')");
  await database.query("INSERT INTO scenarios (id,name,created_by) VALUES (10,'Ставка на молчание',1)");
  await database.query("INSERT INTO scenarios (id,name,created_by) VALUES (3,'Человек у окна',1)");
  await database.query("INSERT INTO questions (scenario_id,question_text) VALUES (3,'Вопрос для проверки')");
  const { seedCatalog } = require('../../backend/services/playerCatalogSeed');
  await seedCatalog();
  await database.query("UPDATE player_products SET duration_seconds=1800,cover=$1 WHERE id='window-case'", ['/assets/home/window-case-cover.svg']);
  await seedCatalog();
  await require('../../backend/services/windowCaseBranding').applyWindowCaseBranding(require('../../backend/services/playerDatabase').transaction);

  const app = express();
  app.use(express.json());
  app.use('/api/player', require('../../backend/routes/player'));
  if(process.env.ONBOARDING_ANALYTICS_FIXTURE==='1'){
    app.use('/api/admin',require('../../backend/routes/admin'));
    app.use('/api/rooms',require('../../backend/routes/room'));
    app.use('/api/super-admin',require('../../backend/routes/superAdmin'));
    app.use('/api/auth',require('../../backend/routes/auth'));
    app.use('/api/scenarios',require('../../backend/routes/scenarios'));
    app.get('/admin',(_,res)=>res.sendFile(path.join(frontend,'admin.html')));
  }
  app.use(require('../../backend/middleware/legacyLogin'));
  app.use(express.static(frontend));
  app.get(['/register', '/profile', '/history', '/account', '/result', '/account-login', '/catalog', '/room', '/forgot-password'], (_, res) =>
    res.sendFile(path.join(frontend, 'player.html')));
  // Test ends at the game boundary. Never touch uploaded scenarios, the board or the working game.
  app.get('/game', (_, res) => res.send('<title>Комната открыта</title>'));
  const server = app.listen(0, '127.0.0.1', () => {
    process.send({
      url: 'http://127.0.0.1:' + server.address().port,
      admin: generateToken({ id: 1 }), staff: generateToken(staff),
    });
  });
  process.once('disconnect', () => { server.close(() => process.exit(0)); server.closeAllConnections(); });
}
serve().catch(error => {
  console.error(error);
  process.exitCode = 1;
  process.disconnect();
});
