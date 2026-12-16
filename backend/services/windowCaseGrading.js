'use strict';

const fs = require('node:fs');

const VERSION = 'window-case-2026-12-16-v1';
const TITLE = 'Человек у окна';
const normalize = text => String(text || '').toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const nonempty = text => typeof text === 'string' && !!text.trim();

function readWindowRubric(env = process.env) {
  if (env.AI_GRADING_ENABLED !== '1' || env.AI_WINDOW_CASE_ENABLED !== '1') return null;
  try {
    const scenarioId = Number(env.AI_WINDOW_CASE_SCENARIO_ID);
    if (!Number.isSafeInteger(scenarioId) || scenarioId < 1) throw Error();
    const {version, questions} = JSON.parse(fs.readFileSync(env.AI_WINDOW_CASE_RUBRIC_PATH, 'utf8'));
    return {scenarioId, ...parseWindowRubric({version, questions})};
  } catch {
    // A bad private rubric must not take down the site or change another case.
    console.warn('[AI grading] AI_WINDOW_CASE_CONFIG_INVALID; window case will use manual review.');
    return null;
  }
}

function parseWindowRubric({version, questions}) {
  if (version !== VERSION || !Array.isArray(questions) || questions.length !== 5) throw Error();
  const aliases = new Map();
  for (const [index, rule] of questions.entries()) {
    if (!nonempty(rule.answer) || !nonempty(rule.note) || !Array.isArray(rule.aliases) || !rule.aliases.length || !Array.isArray(rule.items) || !rule.items.length) throw Error();
    const names = new Set();
    for (const item of rule.items) {
      if (!/^[a-z][a-z0-9_]*$/.test(item.id) || names.has(item.id)
        || !Number.isInteger(item.points) || item.points < 1 || !nonempty(item.text)) throw Error();
      names.add(item.id);
    }
    if (rule.items.reduce((sum, item) => sum + item.points, 0) !== 5) throw Error();
    for (const alias of rule.aliases) {
      const key = normalize(alias);
      if (!nonempty(alias) || !key || aliases.has(key)) throw Error();
      aliases.set(key, index);
    }
  }
  return {
    freeze(questionsInRoom) {
      if (questionsInRoom.length !== questions.length) return null;
      const seen = new Set();
      const result = questionsInRoom.map(question => {
        const index = aliases.get(normalize(question.question_text));
        if (index == null || seen.has(index) || String(question.criteria || '').trim()) return null;
        seen.add(index);
        const {answer, note, items} = questions[index];
        return {...question, ai_rule: {version, answer, items, note}};
      });
      return result.every(Boolean) ? result : null;
    }
  };
}

// Keep the full answer and aliases in the scoring snapshot; only shorten player-facing output.
function playerFacingAnswer(question) {
  const rule = question?.ai_rule;
  const answer = rule?.answer || question?.auto_answers?.[0] || null;
  if (rule?.version === VERSION && rule.items?.length === 1 && rule.items[0].id === 'identity' && typeof answer === 'string') {
    return answer.split(',', 1)[0].trim().replace(/\.$/, '');
  }
  return answer;
}

module.exports = {readWindowRubric, parseWindowRubric, playerFacingAnswer, normalize, VERSION, TITLE};
