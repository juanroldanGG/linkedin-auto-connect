// The daily run, and keeping track of which tab a run belongs to.
importScripts('limits.js');

const CHECK = 'daily-check';
const schedule = () => chrome.alarms.create(CHECK, { delayInMinutes: 1, periodInMinutes: 30 });

chrome.runtime.onInstalled.addListener(async () => {
  schedule();
  // A run from before the update has lost its page script; nothing can carry it on.
  const { running } = await chrome.storage.local.get('running');
  if (running) chrome.storage.local.set({ running: false, status: 'Stopped by an update. Press Run now to start again.' });
});

chrome.runtime.onStartup.addListener(async () => {
  schedule(); // alarms can be dropped when Chrome restarts
  const { running } = await chrome.storage.local.get('running');
  if (running) chrome.storage.local.set({ running: false, status: 'Stopped: Chrome was closed.' });
});

// Checked every 30 minutes, so the run happens the first time the computer is on
// after the chosen hour, not only at that exact minute.
chrome.alarms.onAlarm.addListener((alarm) => alarm.name === CHECK && dailyCheck());

// now = true is the popup's "Run now": the same run, just without waiting for its hour.
async function dailyCheck(now_ = false) {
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

  const page = s.pageKeywords === s.keywords ? s.searchPage || 1 : 1;
  // Run now also counts as today's run, so the daily one doesn't send a second batch.
  await chrome.storage.local.set({ running: false, lastAutoDay: day, status: 'Starting...' });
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
    runMax: s.autoPerDay || Limits.AUTO_PER_DAY,
    runSent: 0,
  });
}

// The page script asks which tab it is in; only the run's own tab may click.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg === 'tabId') reply(sender.tab ? sender.tab.id : null);
  // Switching the daily run on checks straight away instead of up to 30 minutes later.
  if (msg === 'checkNow') dailyCheck();
  if (msg === 'runNow') dailyCheck(true);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const s = await chrome.storage.local.get(['running', 'runTabId']);
  if (s.running && s.runTabId === tabId) {
    chrome.storage.local.set({ running: false, status: 'Stopped: the LinkedIn window was closed.' });
  }
});

// When a daily run ends, close its window so nobody has to tidy up. Left open when
// it got stuck, so the person can see what LinkedIn is showing.
chrome.storage.onChanged.addListener(async (c) => {
  if (!c.running || c.running.newValue !== false) return;
  const { autoWindowId, status } = await chrome.storage.local.get(['autoWindowId', 'status']);
  if (!autoWindowId) return;
  await chrome.storage.local.remove('autoWindowId');
  if (!/^(Stuck|Could not|LinkedIn says)/.test(status || '')) chrome.windows.remove(autoWindowId).catch(() => {});
});
