'use strict';

const {createHash} = require('node:crypto');
const {normalize, parseWindowRubric} = require('./windowCaseGrading');
const {createWindowAwareGrader} = require('./windowCaseProvider');

const TABLE = `CREATE TABLE IF NOT EXISTS window_case_ai_config (
  scenario_id INTEGER PRIMARY KEY REFERENCES scenarios(id) ON DELETE CASCADE,
  rubric TEXT NOT NULL, enabled INTEGER NOT NULL, updated_at TEXT NOT NULL)`;
const VERSION_TTL = 15 * 60 * 1000;
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
const hash = text => createHash('sha256').update(text).digest('hex');

function createWindowCaseCalibration({query, transaction, aiGrader}) {
  const proofs = new Map(), busy = new Set();
  const one = async (q, sql, args) => (await q(sql,args)).rows[0];
  const stamp = () => new Date().toISOString();
  const bound = (q,id) => one(q,"SELECT scenario_id FROM player_products WHERE id='window-case' AND scenario_id=$1 AND published=1 AND price=0",[id]);
  const load = (q,id) => one(q,"SELECT rubric,enabled,updated_at FROM window_case_ai_config WHERE scenario_id=$1",[id]);
  const chief = admin => !!admin?.is_admin && admin.admin_level === 'super_admin';
  async function status(admin,id) {
    if (!chief(admin) || !await bound(query,id)) return null;
    const saved = await load(query,id);
    return {enabled: Number(saved?.enabled) === 1, updated_at: saved?.updated_at || null};
  }
  async function questions(q,id) {
    return (await q(`SELECT a.id,a.question_text,c.criteria FROM questions a LEFT JOIN scenario_question_criteria c
      ON c.scenario_id=a.scenario_id AND c.question_id=a.id WHERE a.scenario_id=$1 AND a.is_active=TRUE
      ORDER BY a.question_order,a.id`,[id])).rows;
  }
  function parse(rubric, rows) {
    let source, frozen, inRubricOrder;
    try {
      source = JSON.stringify(rubric);
      if (source.length > 20000) throw Error();
      frozen = parseWindowRubric(rubric).freeze(rows);
      if (frozen) inRubricOrder = rubric.questions.map(rule => frozen.find(q => rule.aliases.some(a => normalize(a) === normalize(q.question_text))));
    } catch { fail(400,'Некорректный файл рубрики.'); }
    if (!frozen) fail(409,'Вопросы или отдельные авторские критерии отличаются от рубрики. ИИ не включён.');
    return {source, inRubricOrder, fingerprint: hash(source + JSON.stringify(rows))};
  }
  async function operate(admin,id,body={}) {
    if (!chief(admin) || !await bound(query,id)) fail(404,'Настройка недоступна.');
    if (body.action === 'disable') {
      await query('UPDATE window_case_ai_config SET enabled=0,updated_at=$1 WHERE scenario_id=$2',[stamp(),id]);
      return {enabled:false};
    }
    const grader = aiGrader || createWindowAwareGrader();
    if (!grader.config.enabled) fail(409,'Проверка через Yandex AI Studio не включена на сервере.');
    const ready = parse(body.rubric,await questions(query,id));
    const key = String(admin.id) + ':' + id;
    if (body.action === 'calibrate') {
      const row = body.sample;
      if (!Array.isArray(row?.answers) || row.answers.length !== 5 || row.answers.some(a=>typeof a!=='string'||a.length>2000)
        || !row.answers.some(a=>a.trim()) || !Array.isArray(row.expected) || row.expected.length!==5
        || row.expected.some(n=>!Number.isInteger(n)||n<0||n>5)) fail(400,'Нужен бланк из пяти ответов с ожидаемыми баллами.');
      if (busy.has(key)) fail(429,'Один контрольный бланк уже проверяется.');
      const sampleDigest = hash(JSON.stringify(row.answers.map(a => a.trim())));
      const now = Date.now();
      let proof = proofs.get(key);
      if (!proof || proof.fingerprint!==ready.fingerprint || proof.model!==grader.config.modelUri || proof.expires<now) {
        proof={fingerprint:ready.fingerprint,model:grader.config.modelUri,expires:now+VERSION_TTL,samples:new Map(),attempts:0};
        proofs.set(key,proof);
      }
      if (proof.attempts>=15) fail(429,'Лимит контрольных запросов на эту рубрику. Подождите 15 минут.');
      proof.attempts++;
      busy.add(key);
      try {
        const qs = ready.inRubricOrder;
        const answers=qs.map((q,i)=>({question_id:Number(q.id),answer_text:row.answers[i]}));
        const result=await grader.grade({questions:qs,answers});
        const actual=qs.map(q=>result.grades.find(g=>g.question_id===Number(q.id)).grade);
        const manual=result.grades.some(g=>g.needs_review);
        const passed=!manual&&actual.every((n,i)=>n===row.expected[i]);
        proof.samples.set(sampleDigest,passed);
        return {passed, actual, manual, passed_count:[...proof.samples.values()].filter(Boolean).length};
      } catch (error) {
        const code = /^AI_[A-Z0-9_]+$/.test(error.code||'') ? error.code : 'AI_INTERNAL_ERROR';
        fail(502,'Yandex AI Studio не завершила контрольную проверку ('+code+').');
      } finally {busy.delete(key);}
    }
    if (body.action !== 'enable') fail(400,'Неизвестное действие.');
    const proof=proofs.get(key);
    if (!proof || proof.expires<Date.now() || proof.fingerprint!==ready.fingerprint || proof.model!==grader.config.modelUri
      || [...proof.samples.values()].filter(Boolean).length < 5 || [...proof.samples.values()].some(passed=>!passed)) {
      fail(409,'Сначала должны совпасть оценки пяти разных контрольных бланков.');
    }
    return transaction(async q=>{
      await q('UPDATE scenarios SET name=name WHERE id=$1',[id]);
      if (!await bound(q,id) || parse(body.rubric,await questions(q,id)).fingerprint!==ready.fingerprint) fail(409,'Состав вопросов изменился.');
      await q(`INSERT INTO window_case_ai_config (scenario_id,rubric,enabled,updated_at) VALUES ($1,$2,1,$3)
        ON CONFLICT(scenario_id) DO UPDATE SET rubric=excluded.rubric,enabled=1,updated_at=excluded.updated_at`,[id,ready.source,stamp()]);
      return {enabled:true};
    });
  }
  async function freeze(q,id,qs) {
    const saved = await load(q,id);
    if (Number(saved?.enabled)!==1) return null;
    try {return parseWindowRubric(JSON.parse(saved.rubric)).freeze(qs);} catch {return null;}
  }
  return {status, operate, freeze};
}

module.exports={TABLE,createWindowCaseCalibration};
