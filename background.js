// The daily run, its retry, and keeping track of which tab a run belongs to.
importScripts('limits.js');

const CHECK = 'daily-check';
// Every 5 minutes: is the daily run due, has a run stalled, is a retry due.
const schedule = () => chrome.alarms.create(CHECK, { delayInMinutes: 1, periodInMinutes: 5 });
const timeText = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

chrome.runtime.onInstalled.addListener(async (details) => {
  schedule();
  // A run from before the update has lost its page script; nothing can carry it on.
  const s = await chrome.storage.local.get(null);
  // 15 was the old default the popup saved for everyone; 25 replaced it (1.4.0). A number someone chose stays.
  if (details.reason === 'update' && s.autoPerDay === 15) await chrome.storage.local.set({ autoPerDay: 25 });
  if (s.running) endEarly(s, 'Stopped by an update.');
});

chrome.runtime.onStartup.addListener(async () => {
  schedule(); // alarms can be dropped when Chrome restarts
  const s = await chrome.storage.local.get(null);
  if (s.running) endEarly(s, 'Stopped: Chrome was closed.');
});

// Checked every few minutes, so the run happens the first time the computer is on
// after the chosen hour, not only at that exact minute.
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== CHECK) return;
  await watchRun();
  await retryCheck();
  await dailyCheck();
});

// A run cut short. Every invite it sent is already saved (the page script saves after each
// one), so this only ends the run, which closes its window, and books one more try for the rest.
async function endEarly(s, why) {
  const plan = Limits.retryPlan(s, Date.now());
  const next = plan
    ? ' Trying again at ' + timeText(plan.retryAt) + ' for the other ' + plan.retryLeft + '.'
    : s.auto ? ' Next run tomorrow.' : '';
  await chrome.storage.local.set({ running: false, status: why + next, ...plan });
}

// A run that stopped making progress (window hidden, LinkedIn not loading, tab frozen)
// would hold up every later run, so after 15 minutes without a check-in it is closed.
// Keyed on progress, not on the window state, so every kind of stall is caught.
async function watchRun() {
  const s = await chrome.storage.local.get(null);
  if (!s.running) return;
  if (Date.now() - (s.lastAlive || 0) >= Limits.STALL_MS) {
    await endEarly(s, 'Closed: no progress for 15 minutes (LinkedIn did not load, or its window was hidden).');
  }
}

async function retryCheck() {
  const s = await chrome.storage.local.get(null);
  if (!s.retryAt) return;
  const now = new Date();
  if (!Limits.retryDue(s, now.getTime())) {
    // From yesterday: dropped, today's daily run takes over.
    if (Limits.localDay(new Date(s.retryAt)) !== Limits.localDay(now)) chrome.storage.local.set({ retryAt: null, retryLeft: null });
    return;
  }
  await chrome.storage.local.set({ retryAt: null, retryLeft: null, retriedDay: Limits.localDay(now) });
  if (!s.auto || !(s.keywords || '').trim()) return; // switched off since
  const blocked = Limits.blocked(s.sent, now.getTime(), s.dayMax || Limits.DAY_MAX, s.weekMax || Limits.WEEK_MAX);
  if (blocked) return chrome.storage.local.set({ status: 'Second try skipped. ' + blocked });
  const left = Math.min(s.retryLeft, Limits.leftToday(s, now.getTime()));
  if (left > 0) await openRun(s, left);
}

// One start at a time: a double click on Run now used to open two windows.
let starting = null;
const dailyCheck = (now_ = false) => (starting ||= startRun(now_).finally(() => (starting = null)));

// now_ = true is the popup's "Run now": the same run, just without waiting for its hour.
async function startRun(now_) {
  const s = await chrome.storage.local.get(null);
  const now = new Date();
  if (!now_ && !Limits.autoDue(s, now)) return;
  if (!(s.keywords || '').trim()) return;

  if (s.running) {
    // A run is still marked on: leave it if its tab is still on a LinkedIn search,
    // otherwise it was abandoned and must not block the daily run forever.
    const tab = await chrome.tabs.get(s.runTabId).catch(() => null);
    if (tab && /linkedin\.com\/(search|mynetwork)\//.test(tab.url || '')) return;
  }

  const day = Limits.localDay(now);
  const blocked = Limits.blocked(s.sent, now.getTime(), s.dayMax || Limits.DAY_MAX, s.weekMax || Limits.WEEK_MAX);
  if (blocked) return chrome.storage.local.set({ running: false, lastAutoDay: day, status: (now_ ? '' : 'Daily run skipped. ') + blocked });

  // The daily total is shared by every run that day, so pressing Run now again never adds a fresh batch.
  const left = Limits.leftToday(s, now.getTime());
  const perDay = s.autoPerDay || Limits.AUTO_PER_DAY;
  if (!left) return chrome.storage.local.set({ lastAutoDay: day, status: 'Today’s total (' + perDay + ') is already sent. Next run tomorrow.' });

  // Run now also counts as today's run, so the daily one doesn't start again later.
  await chrome.storage.local.set({ running: false, lastAutoDay: day, retryAt: null, retryLeft: null, status: 'Starting...' });
  await openRun(s, left);
}

async function openRun(s, runMax) {
  const page = s.pageKeywords === s.keywords ? s.searchPage || 1 : 1;
  // Its own window, because LinkedIn only draws the Connect buttons on a page that is on screen.
  // Wide enough to keep LinkedIn's desktop layout.
  const win = await chrome.windows.create({
    url: Limits.searchUrl(s.keywords, page),
    type: 'popup',
    width: 1050,
    height: 800,
    focused: true,
  });
  await chrome.storage.local.set({
    running: true,
    runTabId: win.tabs[0].id,
    autoWindowId: win.id,
    runMax,
    runSent: 0,
    refusedInRow: 0,
    lastAlive: Date.now(), // the 15 minutes start now; the page script checks in from here
    status: 'Starting...',
  });
}

// The page script asks which tab it is in; only the run's own tab may click.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg === 'tabId') reply(sender.tab ? sender.tab.id : null);
  // Switching the daily run on checks straight away instead of up to 5 minutes later.
  if (msg === 'checkNow') dailyCheck();
  if (msg === 'runNow') dailyCheck(true);
  if (msg === 'hidden') unminimize();
});

// Chrome can't take the minimize button away, so a run's window that gets minimized is put
// straight back, without taking the keyboard from whatever the person is doing.
async function unminimize() {
  const s = await chrome.storage.local.get(['running', 'autoWindowId']);
  if (!s.running || !s.autoWindowId) return;
  const win = await chrome.windows.get(s.autoWindowId).catch(() => null);
  if (!win || win.state !== 'minimized') return;
  await chrome.windows.update(win.id, { state: 'normal', focused: false }).catch(() => {});
  // Restoring can still leave it on top (Windows activates it a moment later), so step back once more.
  await new Promise((r) => setTimeout(r, 400));
  const back = await chrome.windows.get(win.id).catch(() => null);
  if (back && back.focused) await chrome.windows.update(win.id, { focused: false }).catch(() => {});
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const s = await chrome.storage.local.get(null);
  if (s.running && s.runTabId === tabId) endEarly(s, 'Stopped: the LinkedIn window was closed.');
});

// When a run ends, close its window so nobody has to tidy up. Left open when it got
// stuck, so the person can see what LinkedIn is showing.
chrome.storage.onChanged.addListener(async (c) => {
  if (!c.running || c.running.newValue !== false) return;
  const { autoWindowId, status, running } = await chrome.storage.local.get(['autoWindowId', 'status', 'running']);
  if (!autoWindowId || running) return; // running again already: this is the new run's window
  await chrome.storage.local.remove('autoWindowId');
  if (!/^(Stuck|Could not|LinkedIn says)/.test(status || '')) chrome.windows.remove(autoWindowId).catch(() => {});
});
