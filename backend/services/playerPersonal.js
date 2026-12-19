const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const defaults = { city: '', telegram: '', vk: '' };

function text(value, label, max) {
  if (typeof value !== 'string' || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value))
    fail(400, `Проверьте поле «${label}»: максимум ${max} символов`);
  return value.trim();
}

function normalize(body, current) {
  const result = { ...defaults, ...current };
  for (const [key, label, max] of [['city', 'Город', 100], ['telegram', 'Telegram', 100], ['vk', 'VK', 150]]) {
    if (Object.hasOwn(body, key)) result[key] = text(body[key], label, max);
  }
  if (result.telegram) {
    result.telegram = result.telegram.replace(/^(?:https?:\/\/)?(?:www\.)?t\.me\//i, '').replace(/^@/, '').replace(/\/$/, '');
    if (!/^[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(result.telegram)) fail(400, 'Укажите имя Telegram, например @detective, или ссылку t.me/detective');
    result.telegram = '@' + result.telegram;
  }
  if (result.vk) {
    const name = result.vk.replace(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:vk\.com|vk\.ru)\//i, '').replace(/^@/, '').replace(/\/$/, '');
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{1,99}$/.test(name)) fail(400, 'Укажите адрес профиля VK, например vk.com/detective');
    result.vk = 'https://vk.com/' + name;
  }
  return result;
}

function createPlayerPersonal({ query }) {
  async function init() {
    await query("CREATE TABLE IF NOT EXISTS player_personal (account_id TEXT PRIMARY KEY REFERENCES player_accounts(id) ON DELETE CASCADE, city TEXT NOT NULL DEFAULT '', telegram TEXT NOT NULL DEFAULT '', vk TEXT NOT NULL DEFAULT '')");
  }
  async function read(accountId, q = query) {
    const row = (await q('SELECT city,telegram,vk FROM player_personal WHERE account_id=$1', [accountId])).rows[0];
    return { ...defaults, ...row };
  }
  async function save(q, accountId, body) {
    const values = normalize(body, await read(accountId, q));
    await q('INSERT INTO player_personal (account_id,city,telegram,vk) VALUES ($1,$2,$3,$4) ON CONFLICT(account_id) DO UPDATE SET city=excluded.city,telegram=excluded.telegram,vk=excluded.vk', [accountId,values.city,values.telegram,values.vk]);
    return values;
  }
  return { init, read, save };
}
module.exports = { createPlayerPersonal };
