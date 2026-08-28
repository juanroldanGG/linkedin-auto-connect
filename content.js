// Runs on linkedin.com/mynetwork/*. Clicks Connect buttons slowly, stops at the caps.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

const get = () => chrome.storage.local.get(['running', 'sent', 'dayMax', 'weekMax']);
const stop = (status) => chrome.storage.local.set({ running: false, status });

// LinkedIn labels these "Invite <name> to connect". Already-invited people show
// "Pending" instead, so the same person can never be clicked twice.
// Both tags matter: the suggestions page uses <button>, search results use <a>.
function connectButtons() {
  return [...document.querySelectorAll('button, a')].filter((b) => {
    const label = b.getAttribute('aria-label') || '';
    return (/^Invite\b/.test(label) || b.innerText.trim() === 'Connect') && !b.disabled && b.offsetParent !== null;
  });
}

// Search results are paginated ~10 per page, so we have to turn the page to reach a real target.
function nextPageButton() {
  return [...document.querySelectorAll('button, a')].find(
    (b) => /^Next$/i.test(b.innerText.trim()) && !b.disabled && b.offsetParent !== null
  );
}

// LinkedIn's own "you're out of invites" wall -- hard stop, never push past this.
const hitLinkedInWall = () =>
  /weekly invitation limit|No free personalized invitations|reached the weekly limit/i.test(document.body.innerText);

// Some Connect clicks open an "Add a note?" dialog that must be confirmed.
// Scan every dialog, not just the first -- LinkedIn's messaging bar is a dialog too --
// and keep looking for a few seconds, because the modal animates in after the click.
async function confirmDialog() {
  for (let i = 0; i < 8; i++) {
    const send = [...document.querySelectorAll('div[role="dialog"] button')].find(
      (b) =>
        /^(Send without a note|Send now|Send|Done)$/i.test(b.innerText.trim()) &&
        b.offsetParent !== null
    );
    if (send) {
      await sleep(rand(600, 1400));
      send.click();
      await sleep(rand(600, 1400));
      return;
    }
    await sleep(500);
  }
}

let looping = false;

async function run() {
  if (looping) return;
  looping = true;
  try {
    while (true) {
      const s = await get();
      if (!s.running) return stop('Stopped.');

      const now = Date.now();
      const sent = Limits.prune(s.sent, now);
      const dayMax = s.dayMax || Limits.DAY_MAX;
      const weekMax = s.weekMax || Limits.WEEK_MAX;

      const reason = Limits.blocked(sent, now, dayMax, weekMax);
      if (reason) return stop(reason);
      if (hitLinkedInWall()) return stop('LinkedIn says no invites left. Stopping.');

      // LinkedIn stops drawing the Connect buttons while the tab is in the background.
      // Wait it out instead of concluding we've run out of people.
      if (document.hidden) {
        await chrome.storage.local.set({ status: 'Paused - bring the LinkedIn tab back to the front.' });
        await sleep(5000);
        continue;
      }

      await confirmDialog();

      let buttons = connectButtons();
      if (!buttons.length) {
        window.scrollTo(0, document.body.scrollHeight);
        await sleep(rand(2500, 4500));
        buttons = connectButtons();
      }
      if (!buttons.length) {
        const next = nextPageButton();
        if (!next) return stop('No more people to add. Try a different search.');
        await chrome.storage.local.set({ status: 'Moving to the next page...' });
        next.click();
        await sleep(rand(4000, 7000));
        continue;
      }

      buttons[0].click();
      await sleep(rand(1200, 2500));
      await confirmDialog();

      sent.push(now);
      const u = Limits.used(sent, now);
      await chrome.storage.local.set({
        sent,
        status: 'Sent ' + u.day + ' today, ' + u.week + ' this week.',
      });

      // Slow and irregular on purpose: ~50 invites spread across roughly half an hour.
      await sleep(rand(15000, 40000));
      if (u.day % 8 === 0) await sleep(rand(60000, 150000)); // longer coffee break
    }
  } finally {
    looping = false;
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg === 'start') run();
});

// Resume automatically after the popup navigates this tab to the right page.
get().then((s) => s.running && run());
