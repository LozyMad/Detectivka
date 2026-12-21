'use strict';

const crypto = require('node:crypto');
const VERSION = 'player-legal-2026-12-19-v1';
const fingerprint = account => crypto.createHash('sha256').update(JSON.stringify([
  account.email || '', account.phone || '', account.telegram || '', account.vk || ''
])).digest('hex');

function createPlayerConsents({ query }) {
  async function init() {
    await query(`CREATE TABLE IF NOT EXISTS player_consent_events (
      account_id TEXT NOT NULL REFERENCES player_accounts(id) ON DELETE CASCADE,
      purpose TEXT NOT NULL, revision INTEGER NOT NULL, document_version TEXT NOT NULL,
      granted INTEGER NOT NULL CHECK(granted IN (0,1)), confirmed_at TEXT NOT NULL,
      contact_fingerprint TEXT NOT NULL DEFAULT '', PRIMARY KEY(account_id,purpose,revision)
    )`);
  }
  async function latest(q, id, purpose) {
    return (await q('SELECT * FROM player_consent_events WHERE account_id=$1 AND purpose=$2 ORDER BY revision DESC LIMIT 1', [id,purpose])).rows[0];
  }
  async function record(q, account, purpose, granted) {
    // Call while the account row is locked, or while registering a new account.
    const prior = await latest(q, account.id, purpose);
    const contact = purpose === 'marketing' && granted ? fingerprint(account) : '';
    if (prior && prior.document_version === VERSION && Number(prior.granted) === Number(granted) && prior.contact_fingerprint === contact) return;
    await q('INSERT INTO player_consent_events (account_id,purpose,revision,document_version,granted,confirmed_at,contact_fingerprint) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [account.id,purpose,(Number(prior?.revision)||0)+1,VERSION,Number(granted),new Date().toISOString(),contact]);
  }
  async function view(q, account) {
    const marketing = await latest(q, account.id, 'marketing');
    const personal = await latest(q, account.id, 'personal');
    return {
      personal_consent: Boolean(personal && Number(personal.granted) && personal.document_version === VERSION),
      marketing_consent: Boolean(marketing && Number(marketing.granted) && marketing.document_version === VERSION && marketing.contact_fingerprint === fingerprint(account))
    };
  }
  async function revokeIfContactsChanged(q, account) {
    const prior = await latest(q, account.id, 'marketing');
    if (prior && Number(prior.granted) && prior.contact_fingerprint !== fingerprint(account)) await record(q, account, 'marketing', false);
  }
  return { init, record, view, revokeIfContactsChanged };
}

module.exports = { createPlayerConsents, VERSION };
