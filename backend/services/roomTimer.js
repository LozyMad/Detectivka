const Room = require('../models/room');
let houseSynchronizer = null;
let sharedExpirer = null;

function remainingSeconds(room, now = new Date()) {
  if (!room || room.is_test || !room.game_end_time) return null;
  if (room.state === 'finished') return 0;
  if (room.state === 'pending') return null;
  const until = room.state === 'paused' && room.paused_at
    ? new Date(room.paused_at)
    : now;
  return Math.max(0, Math.ceil((new Date(room.game_end_time) - until) / 1000));
}

async function syncRoomTimer(roomId, room = null) {
  if (houseSynchronizer) {
    const houseRoom = await houseSynchronizer(roomId, room);
    if (houseRoom) return houseRoom;
  }
  const current = room || await Room.getById(roomId);
  if (!current || current.is_test || current.state !== 'running' || !current.game_end_time) return current;

  const now = Date.now();
  const end = new Date(current.game_end_time).getTime();
  const halfwayMs = (Number(current.duration_seconds) || 3600) * 500;

  // Freeze at the exact halfway point, even if the next request arrives later.
  if (!current.is_shared && !current.halfway_paused && now >= end - halfwayMs) {
    await Room.pauseGame(roomId, new Date(end - halfwayMs).toISOString(), true);
    return Room.getById(roomId);
  }
  if (now >= end) {
    if (current.is_shared && sharedExpirer && await sharedExpirer(roomId)) return Room.getById(roomId);
    await Room.finishIfRunning(roomId, new Date(now).toISOString());
    return Room.getById(roomId);
  }
  return current;
}

module.exports = { remainingSeconds, syncRoomTimer, setHouseSynchronizer(fn) { houseSynchronizer = fn; }, setSharedExpirer(fn) { sharedExpirer = fn; } };
