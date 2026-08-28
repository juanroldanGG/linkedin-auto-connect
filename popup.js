// 2nd-degree people search: far more people than the suggestions page, and targeted,
// which matters because targeted invites actually get accepted.
const searchUrl = (words) =>
  'https://www.linkedin.com/search/results/people/?network=%5B%22S%22%5D&keywords=' + encodeURIComponent(words);
const $ = (id) => document.getElementById(id);

async function refresh() {
  const s = await chrome.storage.local.get(null);
  const now = Date.now();
  const u = Limits.used(s.sent, now);
  const dayMax = s.dayMax || Limits.DAY_MAX;
  const weekMax = s.weekMax || Limits.WEEK_MAX;

  $('keywords').value = s.keywords || '';
  $('dayMax').value = dayMax;
  $('weekMax').value = weekMax;
  $('go').textContent = s.running ? 'Stop' : 'Start';
  // Only offered after the invite dialog defeats us, so the markup can be pasted to a human.
  $('diag').hidden = !s.stuckHtml;

  $('status').textContent =
    (s.status || 'Ready.') + '\n' + u.day + ' of ' + dayMax + ' today, ' + u.week + ' of ' + weekMax + ' this week.';
}

$('diag').onclick = async () => {
  const { stuckHtml } = await chrome.storage.local.get('stuckHtml');
  await navigator.clipboard.writeText(stuckHtml || '');
  $('diag').textContent = 'Copied - paste it to Claude';
};

$('go').onclick = async () => {
  const s = await chrome.storage.local.get(['running', 'sent']);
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

  await chrome.storage.local.set({ running: true, status: 'Starting...', dayMax, weekMax, keywords });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.tabs.update(tab.id, { url: searchUrl(keywords) }); // content script auto-resumes on load
  refresh();
};

chrome.storage.onChanged.addListener(refresh);
refresh();
