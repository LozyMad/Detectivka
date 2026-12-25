const { randomUUID } = require('node:crypto');
const { createGuestRunArchive } = require('./playerGuestArchive');

// A signed-in invited player gets a non-owning run. It never grants a product,
// spends an attempt, changes the timer, or contributes to the owner's rating.
function createPlayerGuests({ query, cabinet, transaction }) {
  const archive = createGuestRunArchive({query});
  async function remember(accountId, identity) {
    if (!accountId || identity.shared_access?.is_owner) return null;
    const work = async q => {
    if (transaction) await q('UPDATE player_accounts SET updated_at=updated_at WHERE id=$1', [accountId]);
    await archive.assertActive(accountId, identity.room.id, q);
    await q(
      `INSERT INTO player_runs
    (id,account_id,product_id,room_id,room_user_id,attempt_number,is_owner,request_key,created_at)
    SELECT $1,$2,(SELECT p.id FROM player_products p JOIN rooms r ON r.scenario_id=p.scenario_id
      WHERE r.id=s.room_id ORDER BY p.price DESC,p.id LIMIT 1),s.room_id,s.room_user_id,0,0,$3,$4
    FROM shared_rooms s WHERE s.room_id=$5 AND s.room_user_id=$6
      AND (s.owner_account_id IS NULL OR s.owner_account_id<>$2)
    ON CONFLICT(account_id,room_id) DO NOTHING`,
      [randomUUID(), accountId, randomUUID(), new Date().toISOString(), identity.room.id, identity.user.id],
    );
    const {
      rows: [run],
    } = await q('SELECT id,is_owner FROM player_runs WHERE account_id=$1 AND room_id=$2', [
      accountId,
      identity.room.id,
    ]);
    return run ? { id: run.id, is_owner: !!run.is_owner } : null;
    };
    return transaction ? transaction(work) : work(query);
  }
  async function result(accountId, runId) {
    const {
      rows: [run],
    } = await query(
      `SELECT g.room_id,g.room_user_id FROM player_runs g
    JOIN shared_rooms s ON s.room_id=g.room_id
    WHERE g.id=$1 AND g.account_id=$2 AND g.is_owner=0 AND NOT EXISTS (SELECT 1 FROM player_guest_run_archive x WHERE x.run_id=g.id)`,
      [runId, accountId],
    );
    if (!run) return cabinet.result(accountId, runId);
    return cabinet.shared.result({ id: run.room_user_id, room_id: run.room_id });
  }
  async function profile(accountId, options) {
    const data = await cabinet.profile(accountId, options);
    for (const game of data.games.filter((g) => !g.is_owner && g.shared && g.state === 'finished')) {
      const {
        rows: [owner],
      } = await query(
        'SELECT elapsed_seconds FROM player_runs WHERE room_id=$1 AND is_owner=1 ORDER BY created_at LIMIT 1',
        [game.room_id],
      );
      if (owner) game.elapsed_seconds = owner.elapsed_seconds;
      const reviewed = await result(accountId, game.id);
      game.scoring = reviewed.scoring;
      if (reviewed.announcement_only) game.scoring = { announcement_only: true };
    }
    return data;
  }

  let initialized;
  function init() {
    if (!initialized)
      initialized = query(`CREATE TABLE IF NOT EXISTS player_room_readiness (
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      account_id TEXT NOT NULL REFERENCES player_accounts(id) ON DELETE CASCADE,
      ready INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
      PRIMARY KEY(room_id,account_id))`).catch((error) => {
        initialized = undefined;
        throw error;
      });
    return initialized;
  }
  async function memberRoom(accountId, runId) {
    const {
      rows: [room],
    } = await query(
      `SELECT g.room_id,r.state FROM player_runs g JOIN rooms r ON r.id=g.room_id
      WHERE g.id=$1 AND g.account_id=$2 AND NOT EXISTS (SELECT 1 FROM player_guest_run_archive x WHERE x.run_id=g.id)`,
      [runId, accountId],
    );
    if (!room) {
      const error = new Error('Комната не найдена');
      error.status = 404;
      throw error;
    }
    return room;
  }
  async function participants(accountId, runId) {
    const room = await memberRoom(accountId, runId);
    await init();
    const { rows } = await query(
      `SELECT a.id,a.username,g.is_owner,COALESCE(p.ready,0) AS ready
      FROM player_runs g JOIN player_accounts a ON a.id=g.account_id
      LEFT JOIN player_room_readiness p ON p.room_id=g.room_id AND p.account_id=g.account_id
      WHERE g.room_id=$1 AND NOT EXISTS (SELECT 1 FROM player_guest_run_archive x WHERE x.run_id=g.id) ORDER BY g.is_owner DESC,g.created_at,g.id`,
      [room.room_id],
    );
    return {
      can_ready: ['pending', 'paused'].includes(room.state),
      members: rows.map((row) => ({
        username: row.username,
        is_owner: !!row.is_owner,
        ready: !!row.ready,
        self: row.id === accountId,
      })),
    };
  }
  async function setReady(accountId, runId, ready) {
    if (typeof ready !== 'boolean') {
      const error = new Error('Укажите готовность к началу');
      error.status = 400;
      throw error;
    }
    const room = await memberRoom(accountId, runId);
    if (!['pending', 'paused'].includes(room.state)) {
      const error = new Error('Готовность отмечается до старта или во время паузы');
      error.status = 409;
      throw error;
    }
    await init();
    await query(
      `INSERT INTO player_room_readiness(room_id,account_id,ready,updated_at)
      VALUES($1,$2,$3,$4) ON CONFLICT(room_id,account_id)
      DO UPDATE SET ready=excluded.ready,updated_at=excluded.updated_at`,
      [room.room_id, accountId, Number(ready), new Date().toISOString()],
    );
    return participants(accountId, runId);
  }
  return { remember, result, profile, participants, setReady };
}
module.exports = { createPlayerGuests };
