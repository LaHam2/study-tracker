// Pure helpers for local calendar dates written as 'YYYY-MM-DD' (no time zone surprises: UTC arithmetic on dates only).
const toUtc = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (iso, n) => fromUtc(toUtc(iso) + n * 86400000);
export const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 86400000);
/** 0 = Sunday … 6 = Saturday */
export const weekday = (iso) => new Date(toUtc(iso)).getUTCDay();
/** Monday of the week containing iso. */
export const mondayOf = (iso) => addDays(iso, -((weekday(iso) + 6) % 7));
export const minIso = (...d) => d.filter(Boolean).sort()[0] ?? null;
export const maxIso = (...d) => d.filter(Boolean).sort().at(-1) ?? null;

export function timeToMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
