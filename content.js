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
// Two things bit us before: the wrapper isn't always role="dialog", and the control
// isn't always a <button> -- LinkedIn ships <a> and role="button" variants too.
// So: cast a wide net on both, and if we still can't find it, save what we DID see
// (see stuckHtml in chrome.storage) instead of silently spinning.
const SEND_TEXT = /^(Send without a note|Send without note|Send now|Send invitation|Send)$/i;
const CLICKABLE = 'button, a, [role="button"], input[type="button"], input[type="submit"]';
const BOXES = '[role="dialog"], [role="alertdialog"], .artdeco-modal, .send-invite';

const visible = (el) => el.offsetParent !== null || el.getClientRects().length > 0;
const label = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || '').trim();

// LinkedIn ships web components, so a plain querySelectorAll can miss the dialog
// entirely. Walk any open shadow roots too.
function deepAll(sel, root = document, out = []) {
  out.push(...root.querySelectorAll(sel));
  for (const el of root.querySelectorAll('*')) if (el.shadowRoot) deepAll(sel, el.shadowRoot, out);
  return out;
}

function sendButton() {
  const boxes = deepAll(BOXES).filter(visible);
  for (const box of boxes) {
    const hit = [...box.querySelectorAll(CLICKABLE)].find((x) => SEND_TEXT.test(label(x)) && visible(x));
    if (hit) return hit;
  }
  // Nothing matched inside a recognised box. "Send without a note" is unique enough
  // to search for page-wide without colliding with the messaging box's Send.
  return deepAll(CLICKABLE).find((x) => /^Send without a note$/i.test(label(x)) && visible(x));
}

// True while an invite dialog is sitting open and blocking every other click.
const dialogOpen = () => /Add a note to your invitation/i.test(document.body.innerText);

// Record what we could see, so a human can work out where the dialog is hiding.
async function saveStuckHtml() {
  const box = deepAll(BOXES).filter(visible).pop();
  const shadowHosts = [...document.querySelectorAll('*')].filter((e) => e.shadowRoot).length;
  const report = [
    'frames: ' + window.frames.length,
    'phrase in body text: ' + dialogOpen(),
    'open shadow roots: ' + shadowHosts,
    'dialog-ish boxes found: ' + deepAll(BOXES).filter(visible).length,
    'clickables labelled Send*: ' +
      JSON.stringify(deepAll(CLICKABLE).map(label).filter((t) => /send/i.test(t)).slice(0, 10)),
    '--- markup ---',
    (box || document.body).innerHTML.slice(0, 3500),
  ].join(String.fromCharCode(10));
  await chrome.storage.local.set({ stuckHtml: report });
}

// The only trustworthy sign an invite landed: that person's Connect button is gone
// or now reads Pending. Don't infer success from the dialog closing -- if the script
// can't see the dialog at all, "no dialog" and "sent" look identical.
const invited = (btn) => !document.contains(btn) || !visible(btn) || /pending/i.test(label(btn));

async function waitInvited(btn) {
  for (let i = 0; i < 12; i++) {
    if (invited(btn)) return true;
    await confirmDialog();
    if (invited(btn)) return true;
    await sleep(700);
  }
  return false;
}

// Returns false if a dialog is still stuck open after we tried to clear it.
// The dialog can take a few seconds to draw, so never conclude "there is no dialog"
// on the first look -- that was the bug that let invites count without being sent.
const GRACE = 6; // 6 x 500ms = 3s of waiting before we believe there's no dialog

async function confirmDialog() {
  for (let i = 0; i < 14; i++) {
    const send = sendButton();
    if (send) {
      await sleep(rand(600, 1400));
      send.click();
      await sleep(rand(1200, 2000));
      if (!dialogOpen()) return true;
      continue; // click didn't take -- go round again
    }
    if (i >= GRACE && !dialogOpen()) return true;
    await sleep(500);
  }
  await saveStuckHtml();
  return false;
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

      if (!(await confirmDialog())) {
        return stop("Stuck on LinkedIn's \"Add a note?\" box. Close it and start again.");
      }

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

      const btn = buttons[0];
      btn.click();
      await sleep(rand(1200, 2500));
      if (!(await waitInvited(btn))) {
        await saveStuckHtml();
        return stop('Could not send that invite. Open this popup and press the copy button below.');
      }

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

// The invite dialog may live in an iframe, where the main-page copy of this script
// cannot reach it. This script now runs in every frame; sub-frames do one job only --
// clear the dialog -- and never click Connect or touch the counters.
async function helpFromSubframe() {
  for (;;) {
    const s = await chrome.storage.local.get('running');
    if (s.running) {
      const send = sendButton();
      if (send) {
        await sleep(rand(600, 1400));
        send.click();
      }
    }
    await sleep(1000);
  }
}

if (window === window.top) {
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg === 'start') run();
  });
  // Resume automatically after the popup navigates this tab to the right page.
  get().then((s) => s.running && run());
} else {
  helpFromSubframe();
}
