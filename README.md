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

## Releasing an update

1. Bump `version` in `manifest.json`.
2. `bash release.sh` — repacks, refreshes `updates.xml`, commits and pushes.
3. Team browsers pick it up within a few hours. Nobody reinstalls anything.

`build.pem` is the signing key. It is gitignored and must never be published.
If it is lost, the extension ID changes and every teammate must be re-pushed.
