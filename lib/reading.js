// Pure "my page" tracking for the built-in reader (also served to the browser as /shared/reading.js).
// Rule: if you stay at least `dwellMs` on the page right after "my page" and then move on to a later page,
// that page counts as read. Jumping ahead without reading, or going back, never changes "my page".

export const DWELL_MS = 20000;

export function createTracker(myPage, now, page = null, dwellMs = DWELL_MS) {
  return { myPage, current: page, since: now, dwellMs };
}

/**
 * The reader now shows `page` (at time `now`).
 * @returns {{tracker: object, read: number|null}}  read = page that just counted as read (new "my page"), or null
 */
export function viewPage(tracker, page, now) {
  const { myPage, current, since, dwellMs } = tracker;
  let read = null;
  if (current != null && page > current && current === myPage + 1 && now - since >= dwellMs) read = current;
  const next = { ...tracker, myPage: read ?? myPage };
  if (page !== current) Object.assign(next, { current: page, since: now });
  return { tracker: next, read };
}

/** "My page" was changed elsewhere (button, timer, another device). */
export function setMyPage(tracker, myPage) {
  return { ...tracker, myPage };
}

/** Page the main script should open at: the page after "my page" (clamped to the document). */
export function openingPage(myPage, pageCount) {
  return Math.max(1, Math.min(pageCount || Infinity, (myPage || 0) + 1));
}
