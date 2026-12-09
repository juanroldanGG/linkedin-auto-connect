// Pure logic shared by the popup, the background worker and test.cjs. No DOM, no chrome APIs.
// We keep a timestamp per invite sent and count backwards over a ROLLING window.
// Rolling, not "since Monday": otherwise someone could send 100 Sunday night and
// 100 Monday morning and get their account restricted.
const Limits = {
  DAY_MAX: 50,
  WEEK_MAX: 100,
  DAY_MS: 86400000,
  WEEK_MS: 604800000,
  // Daily run: ~15 a day reaches the weekly 100 while looking like a person, not a burst of 50.
  AUTO_PER_DAY: 15,
  AUTO_HOUR: 10,

  // Drop timestamps older than a week -- they no longer count against anything.
  prune: (sent, now) => (sent || []).filter((t) => now - t < Limits.WEEK_MS),

  countSince: (sent, now, span) => Limits.prune(sent, now).filter((t) => now - t < span).length,

  // Reason to stop, or null to keep going.
  blocked(sent, now, dayMax, weekMax) {
    const week = Limits.countSince(sent, now, Limits.WEEK_MS);
    const day = Limits.countSince(sent, now, Limits.DAY_MS);
    if (week >= weekMax) return 'Weekly limit reached. ' + Limits.waitText(sent, now, dayMax, weekMax);
    if (day >= dayMax) return 'Daily limit reached. ' + Limits.waitText(sent, now, dayMax, weekMax);
    return null;
  },

  // When the oldest invite ages out of its window, one slot frees up.
  waitText(sent, now, dayMax, weekMax) {
    const s = Limits.prune(sent, now).sort((a, b) => a - b);
    const day = s.filter((t) => now - t < Limits.DAY_MS);
    let free = Infinity;
    if (s.length >= weekMax) free = Math.min(free, s[s.length - weekMax] + Limits.WEEK_MS);
    if (day.length >= dayMax) free = Math.min(free, day[day.length - dayMax] + Limits.DAY_MS);
    if (free === Infinity) return '';
    const hours = Math.ceil((free - now) / 3600000);
    return 'Try again in about ' + hours + (hours === 1 ? ' hour.' : ' hours.');
  },

  // For the popup display.
  used: (sent, now) => ({
    day: Limits.countSince(sent, now, Limits.DAY_MS),
    week: Limits.countSince(sent, now, Limits.WEEK_MS),
  }),

  // YYYY-MM-DD in the computer's own time zone.
  localDay: (d) => d.toLocaleDateString('sv-SE'),

  // The daily run is due once a day, from the chosen hour on, when switched on with a search.
  autoDue: (s, d) =>
    !!s.auto &&
    !!(s.keywords || '').trim() &&
    s.lastAutoDay !== Limits.localDay(d) &&
    s.emptyKeywords !== s.keywords && // ran out of people: wait for a new search instead of re-paging it daily
    d.getHours() >= (s.autoHour ?? Limits.AUTO_HOUR),

  // 2nd-degree people search: far more people than the suggestions page, and targeted,
  // which matters because targeted invites actually get accepted.
  searchUrl: (words, page) =>
    'https://www.linkedin.com/search/results/people/?network=%5B%22S%22%5D&keywords=' +
    encodeURIComponent(words) +
    (page > 1 ? '&page=' + page : ''),
};

if (typeof module !== 'undefined') module.exports = Limits;
