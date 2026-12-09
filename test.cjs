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

// daily run: once a day, not before the chosen hour, only when switched on with a search
const at = (h, day = 9) => new Date(2026, 11, day, h, 0); // local time, like the computer's
const on = { auto: true, keywords: 'SDR', autoHour: 10 };
assert.strictEqual(L.autoDue(on, at(9)), false); // too early
assert.strictEqual(L.autoDue(on, at(10)), true);
assert.strictEqual(L.autoDue({ ...on, lastAutoDay: L.localDay(at(10)) }, at(16)), false); // already ran today
assert.strictEqual(L.autoDue({ ...on, lastAutoDay: L.localDay(at(10)) }, at(10, 10)), true); // next day
assert.strictEqual(L.autoDue({ ...on, auto: false }, at(12)), false);
assert.strictEqual(L.autoDue({ ...on, keywords: '  ' }, at(12)), false);
assert.strictEqual(L.autoDue({ auto: true, keywords: 'SDR' }, at(10)), true); // default hour
assert.strictEqual(L.autoDue({ ...on, autoHour: 0 }, at(0)), true); // midnight is a real choice, not "unset"

assert.strictEqual(L.autoDue({ ...on, emptyKeywords: 'SDR' }, at(12)), false); // nobody left for this search
assert.strictEqual(L.autoDue({ ...on, emptyKeywords: 'old search' }, at(12)), true);

// searches resume on the page the last run reached
assert.strictEqual(L.searchUrl('sales manager', 1).endsWith('keywords=sales%20manager'), true);
assert.strictEqual(L.searchUrl('sales manager', 4).endsWith('&page=4'), true);

// a daily run cut short gets ONE more try 2 hours later, same day only, for what it had left
const t = (h, m = 0) => new Date(2026, 11, 9, h, m).getTime();
const cut = { auto: true, runMax: 15, runSent: 6, lastAutoDay: L.localDay(new Date(t(11))) };
assert.deepStrictEqual(L.retryPlan(cut, t(11)), { retryAt: t(13), retryLeft: 9 });
assert.strictEqual(L.retryPlan({ ...cut, auto: false }, t(11)), null); // a Run now with the switch off
assert.strictEqual(L.retryPlan({ ...cut, runSent: 15 }, t(11)), null); // nothing left to send
assert.strictEqual(L.retryPlan({ ...cut, retriedDay: L.localDay(new Date(t(11))) }, t(11)), null); // once a day
assert.strictEqual(L.retryPlan({ ...cut, retriedDay: '2026-12-08' }, t(11)).retryLeft, 9); // yesterday's retry doesn't count
assert.strictEqual(L.retryPlan(cut, t(22, 30)), null); // would land after midnight
assert.strictEqual(L.retryPlan({ ...cut, lastAutoDay: '2026-12-08' }, t(11)), null); // yesterday's run, ended this morning
const pending = { retryAt: t(13) };
assert.strictEqual(L.retryDue(pending, t(12, 55)), false);
assert.strictEqual(L.retryDue(pending, t(13, 5)), true);
assert.strictEqual(L.retryDue({ ...pending, running: true }, t(13, 5)), false);
assert.strictEqual(L.retryDue(pending, new Date(2026, 11, 10, 13, 5).getTime()), false); // next day: dropped


// one daily total, shared by every run that day; yesterday's invites don't count against it
const noon = new Date(2026, 11, 9, 12).getTime();
const todays = [noon - 2 * HOUR, noon - HOUR, noon - 3 * 60000];
const last = new Date(2026, 11, 8, 23, 30).getTime();
assert.strictEqual(L.sentToday([...todays, last], noon), 3);
assert.strictEqual(L.leftToday({ sent: [...todays, last] }, noon), 22); // default 25
assert.strictEqual(L.leftToday({ autoPerDay: 3, sent: todays }, noon), 0);
assert.strictEqual(L.leftToday({ autoPerDay: 2, sent: todays }, noon), 0); // never negative

console.log('all good');
