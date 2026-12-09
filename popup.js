const $ = (id) => document.getElementById(id);
const invites = (n) => n + (n === 1 ? ' invite' : ' invites');
const hourText = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });

for (let h = 0; h < 24; h++) $('autoHour').add(new Option(hourText(h), h));
// The statuses a run ends on when it needs a person (the window is kept open for these too).
const needsLook = (status) => /^(Stuck|Could not|LinkedIn says)/.test(status || '');

// The one line that says what is going on, plus a second line on what to do about it.
function summary(s) {
  const perDay = s.autoPerDay || Limits.AUTO_PER_DAY;
  const hour = s.autoHour ?? Limits.AUTO_HOUR;
  const status = s.status || '';
  if (s.running) {
    return {
      state: 'running',
      headline: 'Running: ' + Limits.sentToday(s.sent, Date.now()) + ' of ' + perDay + ' sent today',
      detail: /^Paused/.test(status)
        ? status
        : 'You can keep working in other windows. Just don’t minimize its LinkedIn window: it can’t work minimized, and stops after 15 minutes.',
    };
  }
  if (needsLook(status)) return { state: 'attention', headline: 'Needs a look', detail: status };
  if (!s.auto) {
    return { state: 'off', headline: 'Automatic runs are off', detail: status || 'Turn them on below, or press Run now.' };
  }
  if (s.emptyKeywords && s.emptyKeywords === s.keywords) {
    return { state: 'attention', headline: 'Nobody left to invite for this search', detail: 'Type a different search below.' };
  }
  const today = Limits.localDay(new Date());
  if (s.retryAt && Limits.localDay(new Date(s.retryAt)) === today) {
    const at = new Date(s.retryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return { state: 'on', headline: 'Next run: today at ' + at + ' (' + invites(s.retryLeft) + ')', detail: status };
  }
  const next =
    s.lastAutoDay === today
      ? 'tomorrow after ' + hourText(hour)
      : new Date().getHours() >= hour
        ? 'within 5 minutes'
        : 'today after ' + hourText(hour);
  const count = s.lastAutoDay === today ? perDay : Limits.leftToday(s, Date.now()) || perDay;
  return { state: 'on', headline: 'Next run: ' + next + ' (' + invites(count) + ')', detail: status };
}

let first = true;

async function refresh() {
  const s = await chrome.storage.local.get(null);
  const u = Limits.used(s.sent, Date.now());
  const weekMax = s.weekMax || Limits.WEEK_MAX;
  const perDay = s.autoPerDay || Limits.AUTO_PER_DAY;

  // Fill the boxes once. Refilling them on every status tick wiped whatever was being typed.
  if (first) {
    first = false;
    $('keywords').value = s.keywords || '';
    $('auto').checked = !!s.auto;
    $('autoPerDay').value = perDay;
    $('autoHour').value = s.autoHour ?? Limits.AUTO_HOUR;
    $('dayMax').value = s.dayMax || Limits.DAY_MAX;
    $('weekMax').value = weekMax;
  }

  const v = summary(s);
  $('card').dataset.state = v.state;
  $('headline').textContent = v.headline;
  $('detail').textContent = v.detail;
  $('weekBar').max = weekMax;
  $('weekBar').value = Math.min(u.week, weekMax);
  $('week').textContent = u.week + ' of ' + weekMax + ' invites this week, ' + u.day + ' today';
  $('diag').hidden = !s.stuckHtml || s.running || !needsLook(s.status);

  const minutes = Math.max(5, Math.round((perDay * 40) / 60 / 5) * 5);
  $('autoHint').textContent =
    invites(perDay) + ' a day, after ' + hourText(s.autoHour ?? Limits.AUTO_HOUR) +
    '. Its LinkedIn window opens by itself for about ' + minutes + ' minutes, then closes. You can keep working; just don’t minimize it.';

  $('go').textContent = s.running ? 'Stop' : 'Run now';
  $('go').classList.toggle('stop', !!s.running);
}

const num = (id, fallback, max) => Math.min(max, Math.max(1, parseInt($(id).value, 10) || fallback));
const save = () =>
  chrome.storage.local.set({
    keywords: $('keywords').value.trim(),
    auto: $('auto').checked,
    autoPerDay: num('autoPerDay', Limits.AUTO_PER_DAY, 50),
    autoHour: +$('autoHour').value,
    dayMax: num('dayMax', Limits.DAY_MAX, 60),
    weekMax: num('weekMax', Limits.WEEK_MAX, 150),
  });

const needSearch = () => {
  $('keywords').focus();
  return chrome.storage.local.set({ status: 'Type who you want to connect with first.' });
};

$('autoPerDay').onchange = $('autoHour').onchange = $('dayMax').onchange = $('weekMax').onchange = save;
// Touching the search gives a used-up one another chance (people withdraw, new people join).
$('keywords').onchange = () => chrome.storage.local.set({ emptyKeywords: null }).then(save);

$('auto').onchange = async () => {
  if ($('auto').checked && !$('keywords').value.trim()) {
    $('auto').checked = false;
    return needSearch();
  }
  await save();
  // Switching it on checks straight away instead of up to 30 minutes later.
  if ($('auto').checked) chrome.runtime.sendMessage('checkNow');
};

$('go').onclick = async () => {
  const { running } = await chrome.storage.local.get('running');
  if (running) return chrome.storage.local.set({ running: false, status: 'Stopped.' });
  if (!$('keywords').value.trim()) return needSearch();
  await save();
  // Same as the daily run, just now: its own window, so the tab you are on is left alone.
  chrome.runtime.sendMessage('runNow');
};

$('diag').onclick = async () => {
  const { stuckHtml } = await chrome.storage.local.get('stuckHtml');
  await navigator.clipboard.writeText(stuckHtml || '');
  $('diag').textContent = 'Copied. Send it to Juan.';
};

chrome.storage.onChanged.addListener(refresh);
refresh();
