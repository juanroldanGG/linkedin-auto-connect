// Runs on linkedin.com/mynetwork/* and /search/*. Clicks Connect buttons slowly, stops at the caps.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

const get = () =>
  chrome.storage.local.get(['running', 'sent', 'dayMax', 'weekMax', 'keywords', 'runTabId', 'runMax', 'runSent', 'refused', 'refusedInRow']);
const stop = (status) => chrome.storage.local.set({ running: false, status });

// Only the tab the run was started in clicks anything. Before, every open LinkedIn
// search tab ran its own loop -- including a tab someone was using by hand.
const myTabId = chrome.runtime.sendMessage('tabId').catch(() => null);
const isRunner = async (s) => !!s.running && s.runTabId != null && s.runTabId === (await myTabId);

// Where in the search we are, so the next run starts here instead of paging past
// everyone it already invited (page turns count against LinkedIn's search allowance).
const currentPage = () => +new URLSearchParams(location.search).get('page') || 1;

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
    (b) =>
      (/^Next$/i.test(b.innerText.trim()) || b.getAttribute('aria-label') === 'Next') &&
      !b.disabled &&
      b.offsetParent !== null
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
async function saveStuckHtml({ said, replies } = {}) {
  const box = deepAll(BOXES).filter(visible).pop();
  const shadowHosts = [...document.querySelectorAll('*')].filter((e) => e.shadowRoot).length;
  const report = [
    'LinkedIn notice: ' + (said || 'none seen'),
    'LinkedIn server replies: ' + (replies || 'none seen'),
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

// The background puts the window back if it was minimized.
const askForScreen = () => chrome.runtime.sendMessage('hidden').catch(() => {});

const REFUSED_MAX = 3; // refusals in a row before the run stops

// LinkedIn explains a refusal in a small notice that is gone within seconds, or only in the reply
// its server gives. Keep both; no reply at all means LinkedIn ignored the click. Returns a function that stops listening and gives back
// { said, replies } ('' if nothing).
function listenForNotice() {
  let said = '';
  const replies = [];
  const watcher = new MutationObserver((changes) => {
    for (const c of changes) {
      for (const n of c.type === 'characterData' ? [c.target] : c.addedNodes) {
        const el = n.nodeType === 1 ? n : n.parentElement;
        if (!el || el.closest('main')) continue; // the list of people, not a notice
        const text = (el.innerText || '').replace(/\d+ notifications?/i, '').replace(/\s+/g, ' ').trim();
        // Only words about invites: chat messages also pop up outside the list.
        if (/invit|limit|try again|unable/i.test(text)) said = text.slice(0, 200);
      }
    }
  });
  watcher.observe(document.body, { childList: true, subtree: true, characterData: true });
  const calls = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (!/fetch|xmlhttprequest/.test(e.initiatorType)) continue; // pictures and the like
      const path = new URL(e.name).pathname;
      if (!/track/i.test(path)) replies.push(e.responseStatus + ' ' + path.slice(0, 80));
    }
  });
  calls.observe({ type: 'resource' });
  return () => {
    watcher.disconnect();
    calls.disconnect();
    return { said, replies: replies.slice(0, 12).join(', ') };
  };
}

let looping = false;

async function run() {
  if (looping) return;
  looping = true;
  try {
    while (true) {
      const s = await get();
      if (!s.running) return; // ended elsewhere (Stop button, window hidden too long), which wrote the status
      if (!(await isRunner(s))) return; // another tab's run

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
        askForScreen(); // in case the one sent when it was hidden got lost
        await sleep(2000);
        if (document.hidden) {
          await chrome.storage.local.set({ status: 'Paused: its LinkedIn window is hidden. Bring it back on screen.' });
          await sleep(3000);
        }
        continue;
      }

      // Proof of progress. No check-in for 15 minutes (hidden, frozen, LinkedIn not loading)
      // and the background closes the run so it can't block later ones.
      await chrome.storage.local.set({ lastAlive: Date.now() });

      if (!(await confirmDialog())) {
        return stop("Stuck on LinkedIn's \"Add a note?\" box. Close it and start again.");
      }

      // People LinkedIn already refused still show Connect; don't try them again.
      const refused = s.refused || [];
      const candidates = () => connectButtons().filter((b) => !refused.includes(b.getAttribute('aria-label')));
      let buttons = candidates();
      if (!buttons.length) {
        window.scrollTo(0, document.body.scrollHeight);
        await sleep(rand(2500, 4500));
        buttons = candidates();
      }
      if (!buttons.length) {
        const next = nextPageButton();
        if (!next) {
          // Start from the top next time: people who never answered may show Connect again.
          await chrome.storage.local.set({ searchPage: 1, pageKeywords: s.keywords });
          // Only a page that shows people, all already invited, means the search is used up.
          // A page with nobody on it is a slow load or a LinkedIn notice: try again next run.
          if (!document.querySelector('a[href*="/in/"]')) {
            return stop('LinkedIn showed nobody on this page. Will try again next run.');
          }
          // Refused people get another chance on the next pass: it may have been the account, not them.
          await chrome.storage.local.set({ emptyKeywords: s.keywords, refused: [] });
          return stop('No more people to add for "' + s.keywords + '". Try a different search.');
        }
        await chrome.storage.local.set({ status: 'Moving to the next page...' });
        next.click();
        await sleep(rand(4000, 7000));
        await chrome.storage.local.set({ searchPage: currentPage(), pageKeywords: s.keywords });
        continue;
      }

      const btn = buttons[0];
      const who = btn.getAttribute('aria-label'); // read now: it changes to "Pending..." once invited
      const notice = listenForNotice();
      btn.click();
      await sleep(rand(1200, 2500));
      const landed = await waitInvited(btn);
      const heard = notice();
      if (!landed) {
        // One refusal is about that person (they declined before, or an old invite was withdrawn):
        // skip them. Several in a row means LinkedIn is refusing this account: stop pushing.
        await saveStuckHtml(heard);
        const inRow = (s.refusedInRow || 0) + 1;
        await chrome.storage.local.set({
          refusedInRow: inRow,
          refused: who ? [...refused, who].slice(-300) : refused,
          status: 'LinkedIn did not accept one invite. Skipping that person.',
        });
        // Without a name there is nothing to skip by, so it would click the same button forever.
        if (inRow >= REFUSED_MAX || !who) {
          return stop(
            'Could not send ' + (inRow > 1 ? inRow + ' invites in a row' : 'that invite') + '. ' +
              (heard.said ? 'LinkedIn said: "' + heard.said + '" ' : '') +
              (inRow >= REFUSED_MAX
                ? 'LinkedIn is not accepting invites from this account right now. It will try again on the next run.'
                : 'Press "Copy details for support" below and send it to Juan.')
          );
        }
        await sleep(rand(15000, 40000));
        continue;
      }

      sent.push(now);
      const u = Limits.used(sent, now);
      const runSent = (s.runSent || 0) + 1;
      await chrome.storage.local.set({
        sent,
        runSent,
        refusedInRow: 0,
        searchPage: currentPage(), // also here: a page turn that reloads the page ends the script before it can save
        pageKeywords: s.keywords,
        emptyKeywords: null, // someone was invited, so this search is not used up
        status: 'Sent ' + u.day + ' today, ' + u.week + ' this week.',
      });
      if (s.runMax && runSent >= s.runMax) return stop('Done: sent ' + runSent + '.');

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
    if (await isRunner(await chrome.storage.local.get(['running', 'runTabId']))) {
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
  // Straight away, not at the next invite, which can be minutes off.
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden && (await isRunner(await get()))) askForScreen();
  });
  // Starts when this tab becomes the run's tab: the popup's Start, or the daily run's window.
  chrome.storage.onChanged.addListener(async (c) => {
    if (c.running || c.runTabId) {
      const s = await get();
      if (await isRunner(s)) run();
    }
  });
  // ...or is already it when the page loads (the popup navigates this tab, then starts).
  get().then(async (s) => (await isRunner(s)) && run());
} else {
  helpFromSubframe();
}
