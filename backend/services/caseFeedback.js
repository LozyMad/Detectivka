'use strict';

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const eligible = "r.state='finished' AND r.game_start_time IS NOT NULL AND COALESCE(r.is_test,FALSE)=FALSE";

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function createCaseFeedback({ query }) {
  let schema;
  function init() {
    if (!schema) {
      schema = (async () => {
        await query(`CREATE TABLE IF NOT EXISTS player_case_feedback (
          run_id TEXT PRIMARY KEY REFERENCES player_runs(id) ON DELETE CASCADE,
          rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
          comment TEXT NOT NULL, discovery_source TEXT NOT NULL, created_at TEXT NOT NULL
        )`);
        await query('CREATE INDEX IF NOT EXISTS player_case_feedback_date_idx ON player_case_feedback(created_at DESC, run_id DESC)');
      })().catch(error => {
        schema = null;
        throw error;
      });
    }
    return schema;
  }

  async function status(accountId, runId) {
    if (!UUID.test(runId)) fail(404, 'Прохождение не найдено');
    // Prove run ownership before touching or disclosing feedback. No reviews or comments leave the admin API.
    const { rows: [run] } = await query(`SELECT CASE WHEN ${eligible} THEN 1 ELSE 0 END AS can_rate
      FROM player_runs g JOIN rooms r ON r.id=g.room_id WHERE g.id=$1 AND g.account_id=$2 AND NOT EXISTS (SELECT 1 FROM player_guest_run_archive x WHERE x.run_id=g.id)`, [runId, accountId]);
    if (!run) fail(404, 'Прохождение не найдено');
    if (!Number(run.can_rate)) return { eligible: false, submitted: false };
    await init();
    const { rows } = await query('SELECT 1 FROM player_case_feedback WHERE run_id=$1', [runId]);
    return { eligible: true, submitted: rows.length > 0 };
  }

  async function submit(accountId, runId, body) {
    const current = await status(accountId, runId);
    if (!current.eligible) fail(409, 'Оценка доступна только после завершения расследования');
    if (current.submitted) return { submitted: true };
    const rating = body?.rating;
    const comment = typeof body?.comment === 'string' ? body.comment.trim() : null;
    const discovery = typeof body?.discovery_source === 'string' ? body.discovery_source.trim() : '';
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail(400, 'Выберите оценку от 1 до 5');
    if (comment === null || comment.length > 2000) fail(400, 'Комментарий должен быть не длиннее 2000 символов');
    if (!discovery || discovery.length > 250) fail(400, 'Напишите, как вы узнали о Детектуме (до 250 символов)');
    if ([comment, discovery].some(text => text.includes(String.fromCharCode(0)))) fail(400, 'В тексте есть недопустимый символ');
    await query(`INSERT INTO player_case_feedback(run_id,rating,comment,discovery_source,created_at)
      SELECT g.id,$1,$2,$3,$4 FROM player_runs g JOIN rooms r ON r.id=g.room_id
      WHERE g.id=$5 AND g.account_id=$6 AND ${eligible} AND NOT EXISTS (SELECT 1 FROM player_guest_run_archive x WHERE x.run_id=g.id)
      ON CONFLICT(run_id) DO NOTHING`, [rating, comment, discovery, new Date().toISOString(), runId, accountId]);
    if (!(await status(accountId, runId)).submitted) fail(409, 'Не удалось сохранить оценку. Проверьте статус расследования');
    return { submitted: true };
  }

  async function list(pageValue) {
    await init();
    const page = Number(pageValue ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) fail(400, 'Некорректный номер страницы');
    const pageSize = 25;
    const { rows } = await query(`SELECT f.rating,f.comment,f.discovery_source,f.created_at,r.id AS room_id,
      COALESCE(p.title,s.name) AS case_title,a.username
      FROM player_case_feedback f JOIN player_runs g ON g.id=f.run_id
      JOIN player_accounts a ON a.id=g.account_id JOIN rooms r ON r.id=g.room_id
      JOIN scenarios s ON s.id=r.scenario_id LEFT JOIN player_products p ON p.id=g.product_id
      ORDER BY f.created_at DESC,f.run_id DESC LIMIT $1 OFFSET $2`, [pageSize + 1, (page - 1) * pageSize]);
    return { items: rows.slice(0, pageSize), page, has_more: rows.length > pageSize };
  }

  async function submittedRuns(accountId) {
    await init();
    const { rows } = await query('SELECT f.run_id FROM player_case_feedback f JOIN player_runs g ON g.id=f.run_id WHERE g.account_id=$1', [accountId]);
    return new Set(rows.map(row => row.run_id));
  }
  return { init, status, submit, list, submittedRuns };
}

module.exports = { createCaseFeedback };
