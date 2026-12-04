// Shared frontend helpers: Preact/htm, API calls, live updates, formatting.
import { h } from 'preact';
import { useState, useEffect, useCallback, useRef } from 'preact/hooks';
import htm from 'htm';

export const html = htm.bind(h);

export async function api(url, { method = 'GET', body } = {}) {
  const res = await fetch(url, {
    method,
    headers: { 'x-tracker': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.error === 'locked') sessionLocked();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

// The Mac app's session ended (lock, expiry, server restart): let the app show its lock screen.
let lockedOnce = false;
export function sessionLocked() {
  if (lockedOnce) return;
  lockedOnce = true;
  const bridge = window.webkit?.messageHandlers?.studyTracker;
  if (bridge) bridge.postMessage({ type: 'locked' });
  else location.reload();
}
export const post = (url, body = {}) => api(url, { method: 'POST', body });

// One EventSource for the whole app; components listen to the 'tracker-change' window event.
let es;
export function startLiveUpdates() {
  if (es) return;
  es = new EventSource('/api/events');
  es.addEventListener('change', () => window.dispatchEvent(new Event('tracker-change')));
}

/** Fetch data from the API and refetch on every server change. */
export function useLive(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const urlRef = useRef(url);
  urlRef.current = url;
  const reload = useCallback(() => {
    api(urlRef.current).then((d) => { setData(d); setError(null); }, (e) => setError(e.message));
  }, []);
  useEffect(() => {
    reload();
    window.addEventListener('tracker-change', reload);
    return () => window.removeEventListener('tracker-change', reload);
  }, [url]);
  return [data, reload, error];
}

// ---------- toasts ----------
export function toast(msg, kind = 'info') {
  window.dispatchEvent(new CustomEvent('tracker-toast', { detail: { msg, kind, id: Math.random() } }));
}
export function Toasts() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const on = (e) => {
      setItems((x) => [...x, e.detail]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== e.detail.id)), 4500);
    };
    window.addEventListener('tracker-toast', on);
    return () => window.removeEventListener('tracker-toast', on);
  }, []);
  return html`<div class="toasts">${items.map((t) => html`<div class=${`toast ${t.kind}`} key=${t.id}>${t.msg}</div>`)}</div>`;
}

// ---------- formatting ----------
export function todayIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function daysUntil(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const [ty, tm, td] = todayIso().split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86400000);
}
export function fmtDate(iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', opts);
}
export function fmtHours(h) {
  if (h == null) return '—';
  if (h < 1) return `${Math.round(h * 60)} min`;
  return `${h < 10 ? Math.round(h * 10) / 10 : Math.round(h)} h`.replace('.', ',');
}
export function shortPath(p, home) {
  if (!p) return '';
  return home && p.startsWith(home) ? '~' + p.slice(home.length) : p;
}
export const WEEKDAYS = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
export const WEEKDAYS_SHORT = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function uid(prefix) {
  return `${prefix}-${Math.random().toString(16).slice(2, 10)}`;
}

export async function openFile(path, reveal = false) {
  try {
    await post('/api/open', { path, reveal });
  } catch (e) {
    toast(`Impossible d’ouvrir : ${e.message}`, 'error');
  }
}
