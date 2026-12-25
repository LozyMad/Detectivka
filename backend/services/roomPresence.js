const TTL_MS = 60_000;
const MIN_INTERVAL_MS = 10_000;
function createRoomPresence({now = Date.now, capacity = 10000} = {}) {
  const entries = new Map();
  function prune(time) {
    for (const [key, entry] of entries) if (time - entry.at >= TTL_MS) entries.delete(key);
  }
  function key(roomId, browser) { return Number(roomId) + ':' + browser; }
  function recent(roomId, browser) {
    const entry = entries.get(key(roomId, browser));
    return !!entry && now() - entry.at < MIN_INTERVAL_MS;
  }
  function record(roomId, browser, accountId) {
    if (!/^[a-f0-9]{32}$/.test(browser) || recent(roomId, browser)) return;
    const time = now();
    if (entries.size >= capacity) prune(time);
    const id = key(roomId, browser);
    if (!entries.has(id) && entries.size >= capacity) return;
    entries.set(id, {roomId: Number(roomId), accountId: accountId || null, at: time});
  }
  function summary(roomId, participants, finished = false, excluded = new Set()) {
    prune(now());
    const counts = new Map(participants.map(row => [row.id, 0]));
    let browsers = 0, guests = 0;
    for (const entry of finished ? [] : entries.values()) {
      if (entry.roomId !== Number(roomId) || excluded.has(entry.accountId)) continue;
      browsers++;
      if (counts.has(entry.accountId)) counts.set(entry.accountId, counts.get(entry.accountId) + 1);
      else guests++;
    }
    const members = participants.map(row => ({
      id: row.id, username: row.username, is_owner: !!row.is_owner, browsers: counts.get(row.id)
    }));
    return {members, browsers, guests, active_accounts: members.filter(x => x.browsers > 0).length, finished};
  }
  return {recent, record, summary};
}
module.exports = {presence: createRoomPresence(), createRoomPresence};
