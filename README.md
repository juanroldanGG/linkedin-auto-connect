# LinkedIn Auto Connect

Chrome extension that sends LinkedIn connection invites at a safe, human-like pace.
Deployed to the team via Google Workspace Admin console (force install).

**Extension ID:** `mdkaafdkjmpcgpanegklegnbjfcbmmoo`
**Update URL:** `https://juanroldangg.github.io/linkedin-auto-connect/updates.xml`

## How it behaves

- You type who to target (e.g. "logistics Medellin"); it searches 2nd-degree people
  and invites them, turning pages as it goes.
- Caps: 50 per rolling 24 hours, 100 per rolling 7 days. Rolling, not calendar-based,
  so the limits cannot be dodged by running it late Sunday and again Monday morning.
- 15-40s between invites, with a longer pause every 8th. A full 50 takes ~30 minutes.
- Stops immediately if LinkedIn shows its own "out of invites" message.
- Pauses (does not quit) if the tab goes to the background, since LinkedIn stops
  rendering the Connect buttons there.
- Cannot invite the same person twice: LinkedIn replaces Connect with "Pending".
- Only the tab a run was started in clicks anything; other LinkedIn tabs are left alone.
- Remembers which results page it reached, so the next run starts there instead of
  paging past everyone it already invited.

## Daily run (since 1.1.0, off unless switched on in the popup)

- "Connect automatically every day": once a day, from the chosen hour (default 10:00), it opens
  its own LinkedIn window, sends the day's invites and closes the window.
- Since 1.4.0 the daily number (default 25) is a real total for the calendar day, shared by the
  daily run, Run now and a retry. 25 reaches the ~100 a week in 4 days for laptops that are off
  at weekends; the weekly cap then skips the rest of the week.
- Checked every 5 minutes, so if the computer was off at 10:00 it runs the next time
  Chrome is open. It never runs twice in a day and still obeys the daily/weekly caps.
- LinkedIn does not draw the Connect buttons on a hidden page, so a hidden window pauses.
  Covered windows are fine only on a Windows laptop where Chrome's `WindowOcclusionEnabled`
  policy is off. The Admin console sets it for Ground Game LLC, but it only reaches browsers
  enrolled in Chrome Enterprise Core (one-time enrollment file per laptop). Elsewhere covered pauses.
- Since 1.5.0 a run's window that gets minimized is put back by itself, without taking the
  keyboard. Chrome gives extensions no way to remove the minimize button. To end a run, press Stop.
- Since 1.3.0: a run with no progress for ~15 minutes (window hidden, LinkedIn not loading,
  frozen tab) is closed. A run cut short like that, or by closing its window, tries ONCE more
  2 hours later (same day only, daily-run switch on) for the invites it had left.
  Every invite is saved as it is sent, so cutting a run short never loses anything.
- When a search runs out of people the daily run pauses (the popup says so) until the
  search words are changed, instead of paging through the same list every day.
- Since 1.6.0 a person LinkedIn refuses (Connect clicked, but it never turns to Pending) is skipped
  and remembered, and the run goes on. Three refusals in a row stop the run, because then LinkedIn
  is probably refusing the account; the popup shows LinkedIn's own words when it caught them.
  The weekly count in the popup only knows this extension's invites. LinkedIn counts all of them,
  so another tool or manual invites on the same account may make it refuse earlier. Skipped people
  get another chance when the search starts again from the top.
- If it gets stuck on LinkedIn's "Add a note?" box the window stays open so you can see it.
- "Run now" (since 1.2.0) is the same run without waiting for the hour: its own window,
  one day's batch, and it counts as that day's run. It no longer takes over the tab you
  are on. The per-day and per-week caps sit under "Settings" as safety limits.

## Releasing an update

1. Bump `version` in `manifest.json`.
2. `bash release.sh` — repacks, refreshes `updates.xml`, commits and pushes.
3. Team browsers pick it up within a few hours. Nobody reinstalls anything.

`build.pem` is the signing key. It is gitignored and must never be published.
If it is lost, the extension ID changes and every teammate must be re-pushed.
