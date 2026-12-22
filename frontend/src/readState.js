// Which summaries the reader has read on this device, so Today can show
// everything unread and say when they're caught up. Kept per user in
// localStorage: { since, ids }. Digests of days before `since` count as
// read; `ids` are the summaries read since then.

const MAX_IDS = 1000;

const key = (username) => `p3.read.${username || 'me'}`;

export function loadRead(username) {
  try {
    const raw = window.localStorage.getItem(key(username));
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (typeof value?.since !== 'string' || !Array.isArray(value.ids)) return null;
    return value;
  } catch {
    return null;
  }
}

export function saveRead(username, state) {
  try {
    const ids = state.ids.slice(-MAX_IDS);
    window.localStorage.setItem(key(username), JSON.stringify({ since: state.since, ids }));
  } catch {
    // Private mode: read marks last for this page only.
  }
}

// A first visit starts from the newest digest day: older ones count as read,
// so a full library doesn't open as hundreds of unread chapters.
export const firstState = (newestDay) => ({ since: newestDay, ids: [] });

const day = (s) => String(s.digest_date || '').slice(0, 10);

// The edition (unread summaries, newest first) and the earlier ones, from
// summaries since `state.since` and the most recent summaries overall.
export function splitEdition(fresh, recent, readIds, earlierLimit = 12) {
  const read = new Set(readIds);
  const chapters = fresh.filter((s) => !read.has(s.id));
  const inEdition = new Set(chapters.map((s) => s.id));
  const seen = new Set();
  const earlier = [...fresh, ...recent]
    .filter((s) => !inEdition.has(s.id) && !seen.has(s.id) && seen.add(s.id))
    .sort((a, b) => (day(a) < day(b) ? 1 : day(a) > day(b) ? -1 : 0))
    .slice(0, earlierLimit);
  return { chapters, earlier };
}

// The days an edition spans, oldest and newest.
export function editionDays(chapters) {
  const days = chapters.map(day).filter(Boolean).sort();
  return { first: days[0] || null, last: days[days.length - 1] || null };
}
