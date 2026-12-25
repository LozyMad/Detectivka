'use strict';
const {createHash}=require('node:crypto');
function createGuestRunArchive({query}) {
  async function assertActive(accountId,roomId,q=query){
    const archived=(await q('SELECT 1 FROM player_guest_run_archive x JOIN player_runs g ON g.id=x.run_id WHERE g.account_id=$1 AND g.room_id=$2',[accountId,roomId])).rows[0];
    if(archived)throw Object.assign(new Error('Гостевое участие архивировано. Обратитесь к организатору'),{status:403});
  }
  async function preview(accountId,q=query){
    const {rows}=await q(`SELECT g.id AS run_id,g.room_id,r.state,
      CASE WHEN EXISTS (SELECT 1 FROM player_case_feedback f WHERE f.run_id=g.id) THEN 1 ELSE 0 END AS has_feedback,
      CASE WHEN EXISTS (SELECT 1 FROM player_room_readiness p WHERE p.room_id=g.room_id AND p.account_id=g.account_id) THEN 1 ELSE 0 END AS has_readiness
      FROM player_runs g JOIN rooms r ON r.id=g.room_id
      WHERE g.account_id=$1 AND g.is_owner=0 AND g.attempt_number=0
      AND NOT EXISTS (SELECT 1 FROM player_attempts t WHERE t.run_id=g.id)
      AND NOT EXISTS (SELECT 1 FROM shared_rooms h WHERE h.room_id=g.room_id AND h.owner_account_id=g.account_id)
      AND NOT EXISTS (SELECT 1 FROM player_guest_run_archive x WHERE x.run_id=g.id)
      ORDER BY g.id`,[accountId]);
    const counts=(await q(`SELECT COUNT(CASE WHEN g.is_owner=1 THEN 1 END) AS owner_count,
        COUNT(CASE WHEN g.is_owner=0 AND x.run_id IS NULL THEN 1 END) AS active_nonowner_count,
        COUNT(x.run_id) AS archived_count FROM player_runs g LEFT JOIN player_guest_run_archive x ON x.run_id=g.id WHERE g.account_id=$1`,[accountId])).rows[0];
    const value={account_id:accountId,guest_runs:rows,owner_count:Number(counts.owner_count),blocked_nonowners:Number(counts.active_nonowner_count)-rows.length,archived_count:Number(counts.archived_count)};
    return {...value,digest:createHash('sha256').update(JSON.stringify(value)).digest('hex')};
  }
  return {assertActive,preview};
}
module.exports={createGuestRunArchive};
