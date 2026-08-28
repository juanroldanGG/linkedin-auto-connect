// Checks the rolling limit logic. Run: node test.cjs
const assert = require('assert');
const L = require('./limits.js');

const HOUR = 3600000, DAY = 86400000;
const now = Date.parse('2026-08-28T12:00:00Z');
const stamps = (n, ago) => Array.from({ length: n }, () => now - ago);

// fresh start: nothing blocks
assert.strictEqual(L.blocked([], now, 50, 100), null);

// Juan's case: two sessions of 50 fill the week, a third session is refused
let sent = [...stamps(50, 5 * DAY), ...stamps(50, 2 * DAY)];
assert.strictEqual(L.used(sent, now).week, 100);
assert.match(L.blocked(sent, now, 50, 100), /Weekly limit/);

// 50 today blocks the rest of today even with weekly room left
sent = stamps(50, 2 * HOUR);
assert.match(L.blocked(sent, now, 50, 100), /Daily limit/);
// ...and frees up ~22 hours later
assert.match(L.blocked(sent, now, 50, 100), /about 22 hours/);
// same invites, a day later: unblocked
assert.strictEqual(L.blocked(sent, now + DAY, 50, 100), null);

// invites older than a week stop counting at all
sent = stamps(100, 8 * DAY);
assert.strictEqual(L.used(sent, now).week, 0);
assert.strictEqual(L.blocked(sent, now, 50, 100), null);

// partial week: 70 used, still room for 30
sent = stamps(70, 3 * DAY);
assert.strictEqual(L.blocked(sent, now, 50, 100), null);
assert.deepStrictEqual(L.used(sent, now), { day: 0, week: 70 });

console.log('all good');
