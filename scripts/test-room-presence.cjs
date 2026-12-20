const test = require('node:test');
const assert = require('node:assert/strict');
const {createRoomPresence} = require('../backend/services/roomPresence');
const browser = n => String(n).padStart(32, '0');
const roster = [{id:'a',username:'Владелец',is_owner:1},{id:'b',username:'Друг',is_owner:0}];
test('per room browser count deduplicates tabs, splits guests, and groups by account', () => {
  let time=0;
  const p=createRoomPresence({now:()=>time});
  p.record(2,browser(1),'a'); p.record(2,browser(1),'a'); p.record(2,browser(2),'a');
  p.record(2,browser(3),null); p.record(3,browser(1),'b');
  const data=p.summary(2,roster);
  assert.deepEqual([data.browsers,data.active_accounts,data.guests],[3,1,1]);
  assert.deepEqual(data.members.map(x=>x.browsers),[2,0]);
  assert.equal(p.summary(3,roster).browsers,1);
  assert.equal(p.summary(2,roster,true).browsers,0);
  assert.equal(p.summary(2,roster,true).members.length,2);
  assert.equal(p.recent(2,browser(1)),true);
  time=20000;p.record(2,browser(1),'a');time=60000;
  assert.equal(p.summary(2,roster).browsers,1);
  time=80000;assert.equal(p.summary(2,roster).browsers,0);
});
test('rejects invalid IDs, enforces capacity, and excludes account IDs not in roster', () => {
  const p=createRoomPresence({capacity:1});
  p.record(2,'person','a');p.record(2,browser(1),'unrelated');p.record(2,browser(2),'a');
  assert.equal(p.summary(2,roster).guests,1);
  assert.equal(p.summary(2,roster).active_accounts,0);
});