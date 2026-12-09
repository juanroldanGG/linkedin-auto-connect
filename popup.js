const $ = (id) => document.getElementById(id);

let first = true;

async function refresh() {
  const s = await chrome.storage.local.get(null);
  const now = Date.now();
  const u = Limits.used(s.sent, now);
  const dayMax = s.dayMax || Limits.DAY_MAX;
  const weekMax = s.weekMax || Limits.WEEK_MAX;
  const autoHour = s.autoHour ?? Limits.AUTO_HOUR;

  // Fill the boxes once. Refilling them on every status tick wiped whatever was being typed.
  if (first) {
    first = false;
    $('keywords').value = s.keywords || '';
    $('dayMax').value = dayMax;
    $('weekMax').value = weekMax;
    $('auto').checked = !!s.auto;
    $('autoPerDay').value = s.autoPerDay || Limits.AUTO_PER_DAY;
    $('autoHour').value = autoHour;
  }
  $('go').textContent = s.running ? 'Stop' : 'Start';
  // Only offered after the invite dialog defeats us, so the markup can be pasted to a human.
  $('diag').hidden = !s.stuckHtml;

  const daily = !s.auto
    ? ''
    : s.emptyKeywords && s.emptyKeywords === s.keywords
      ? '\nDaily run: paused, nobody left for this search. Type a new one.'
      : s.lastAutoDay === Limits.localDay(new Date())
      ? '\nDaily run: done for today.'
      : '\nDaily run: today, from ' + autoHour + ':00.';
  $('status').textContent =
    (s.status || 'Ready.') + '\n' + u.day + ' of ' + dayMax + ' today, ' + u.week + ' of ' + weekMax + ' this week.' + daily;
}

const saveAuto = () => {
  const hour = parseInt($('autoHour').value, 10);
  return chrome.storage.local.set({
    auto: $('auto').checked,
    autoPerDay: +$('autoPerDay').value || Limits.AUTO_PER_DAY,
    autoHour: hour >= 0 && hour <= 23 ? hour : Limits.AUTO_HOUR,
    keywords: $('keywords').value.trim(),
  });
};

$('auto').onchange = () => {
  if ($('auto').checked && !$('keywords').value.trim()) {
    $('auto').checked = false;
    return chrome.storage.local.set({ status: 'Type who you want to add first.' });
  }
  saveAuto().then(() => $('auto').checked && chrome.runtime.sendMessage('checkNow'));
};
$('autoPerDay').onchange = $('autoHour').onchange = saveAuto;
// Touching the search gives a used-up one another chance (people withdraw, new people join).
$('keywords').onchange = () => chrome.storage.local.set({ emptyKeywords: null }).then(saveAuto);

$('diag').onclick = async () => {
  const { stuckHtml } = await chrome.storage.local.get('stuckHtml');
  await navigator.clipboard.writeText(stuckHtml || '');
  $('diag').textContent = 'Copied - paste it to Claude';
};

$('go').onclick = async () => {
  const s = await chrome.storage.local.get(['running', 'sent', 'searchPage', 'pageKeywords']);
  if (s.running) {
    await chrome.storage.local.set({ running: false, status: 'Stopped.' });
    return refresh();
  }

  const dayMax = +$('dayMax').value;
  const weekMax = +$('weekMax').value;
  const now = Date.now();

  // Don't even open the tab if there's nothing left in the budget.
  const reason = Limits.blocked(s.sent, now, dayMax, weekMax);
  if (reason) {
    await chrome.storage.local.set({ status: reason });
    return refresh();
  }

  const keywords = $('keywords').value.trim();
  if (!keywords) {
    await chrome.storage.local.set({ status: 'Type who you want to add first.' });
    return refresh();
  }

  const page = s.pageKeywords === keywords ? s.searchPage || 1 : 1;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.tabs.update(tab.id, { url: Limits.searchUrl(keywords, page) });
  // Marked as this tab's run after navigating, so the page being left doesn't start one.
  await chrome.storage.local.set({
    running: true,
    status: 'Starting...',
    dayMax,
    weekMax,
    keywords,
    runTabId: tab.id,
    runMax: null,
    runSent: 0,
  });
  refresh();
};

chrome.storage.onChanged.addListener(refresh);
refresh();
