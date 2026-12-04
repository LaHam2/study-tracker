// Small SVG charts: burn-down lines (with crosshair tooltip), daily bars (with per-bar tooltip), sparklines.
// Colors come from CSS tokens (--viz-*), validated for color-vision deficiency in light and dark mode.
import { useState, useRef, useEffect } from 'preact/hooks';
import { html, fmtDate, fmtHours } from '../lib.js';

const DAY = 86400000;
const t = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}

function niceStep(v) {
  const p = 10 ** Math.floor(Math.log10(Math.max(v, 1e-6)));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}

/** Value of a step/line series at a date (linear between points, flat after the last). */
function valueAt(points, ms, { stepAfter = false, noExtend = false } = {}) {
  if (!points.length || ms < t(points[0].date)) return null;
  if (noExtend && ms > t(points.at(-1).date)) return null;
  for (let i = points.length - 1; i >= 0; i--) {
    const a = points[i];
    if (ms >= t(a.date)) {
      const b = points[i + 1];
      if (!b || stepAfter) return a.left;
      const f = (ms - t(a.date)) / (t(b.date) - t(a.date));
      return a.left + f * (b.left - a.left);
    }
  }
  return null;
}

/**
 * Burn-down chart of hours left.
 * series: [{id, label, color (css var), dash, points:[{date, left}], markers?: bool}]
 * marks:  [{date, label}] vertical reference lines (today, target…)
 */
export function BurnChart({ series, marks = [], height = 280, start, end }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const pad = { l: 44, r: 92, t: 14, b: 28 };
  const all = series.flatMap((s) => s.points);
  if (!all.length) return html`<div ref=${ref} class="chart-empty">Pas encore de données.</div>`;
  const x0 = t(start ?? all.map((p) => p.date).sort()[0]);
  const x1 = Math.max(t(end ?? all.map((p) => p.date).sort().at(-1)), x0 + 7 * DAY);
  const top = Math.max(...all.map((p) => p.left), 1);
  const yStep = niceStep(top / 4);
  const yMax = yStep * Math.ceil(top / yStep);
  const W = width - pad.l - pad.r;
  const H = height - pad.t - pad.b;
  const X = (ms) => pad.l + ((ms - x0) / (x1 - x0)) * W;
  const Y = (v) => pad.t + H - (v / yMax) * H;
  const yTicks = Array.from({ length: Math.round(yMax / yStep) + 1 }, (_, i) => i * yStep);
  const months = [];
  for (let d = new Date(x0); d.getTime() <= x1; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDate() === 1 || d.getTime() === x0) months.push(d.getTime());
  }
  const weekTicks = [];
  const span = (x1 - x0) / DAY;
  const step = span > 120 ? 28 : span > 50 ? 14 : 7;
  for (let ms = x0; ms <= x1; ms += step * DAY) weekTicks.push(ms);

  const clip = (pts) => pts.map((p) => ({ ...p, ms: Math.min(Math.max(t(p.date), x0), x1) }));
  const path = (pts) => clip(pts).map((p, i) => `${i ? 'L' : 'M'}${X(p.ms).toFixed(1)},${Y(p.left).toFixed(1)}`).join('');

  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    if (px < pad.l || px > pad.l + W) return setHover(null);
    const ms = Math.round((x0 + ((px - pad.l) / W) * (x1 - x0)) / DAY) * DAY;
    setHover(ms);
  };

  // End labels, nudged apart vertically so they never overlap.
  // Only series that reach the right edge get an end label (the others are named by the legend and tooltip).
  const ends = series.map((s) => {
    const last = s.points.at(-1);
    return { s, y: Y(last.left), x: X(Math.min(t(last.date), x1)), v: last.left };
  }).filter((e) => e.x >= pad.l + W * 0.8).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;

  return html`<div class="chart" ref=${ref}>
    <div class="legend">${series.map((s) => html`<span class="legend-item"><svg width="22" height="8"><line x1="1" y1="4" x2="21" y2="4" stroke=${s.color} stroke-width="2" stroke-dasharray=${s.dash || ''} stroke-linecap="round" /></svg>${s.label}</span>`)}</div>
    <svg width=${width} height=${height} onMouseMove=${onMove} onMouseLeave=${() => setHover(null)} role="img"
      aria-label=${`Heures restantes : ${series.map((s) => `${s.label} ${fmtHours(s.points.at(-1).left)}`).join(', ')}`}>
      ${yTicks.map((v) => html`<g><line class="grid" x1=${pad.l} x2=${pad.l + W} y1=${Y(v)} y2=${Y(v)} />
        <text class="axis" x=${pad.l - 8} y=${Y(v) + 4} text-anchor="end">${Math.round(v)} h</text></g>`)}
      ${weekTicks.map((ms) => html`<text class="axis" x=${X(ms)} y=${height - 8} text-anchor="middle">${fmtDate(iso(ms), { day: 'numeric', month: 'short' })}</text>`)}
      ${marks.filter((m) => t(m.date) >= x0 && t(m.date) <= x1).map((m) => html`<g>
        <line class="ref-line" x1=${X(t(m.date))} x2=${X(t(m.date))} y1=${pad.t} y2=${pad.t + H} />
        <text class="ref-label" x=${X(t(m.date)) + 4} y=${pad.t + 10}>${m.label}</text></g>`)}
      ${series.map((s) => html`<path d=${path(s.points)} fill="none" stroke=${s.color} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray=${s.dash || ''} />`)}
      ${series.filter((s) => s.markers).flatMap((s) => clip(s.points).map((p) => html`<circle cx=${X(p.ms)} cy=${Y(p.left)} r="4" fill=${s.color} class="ringed" />`))}
      ${ends.map((e) => html`<text class="end-label" x=${Math.min(e.x, pad.l + W) + 8} y=${e.y + 4}>${e.s.short ?? e.s.label}${e.v > 0.05 ? ` ${fmtHours(e.v)}` : ' ✓'}</text>`)}
      ${hover != null && html`<line class="crosshair" x1=${X(hover)} x2=${X(hover)} y1=${pad.t} y2=${pad.t + H} />`}
      ${hover != null && series.map((s) => {
        const v = valueAt(s.points, hover, { stepAfter: s.step, noExtend: s.markers });
        return v == null ? null : html`<circle cx=${X(hover)} cy=${Y(v)} r="4" fill=${s.color} class="ringed" />`;
      })}
    </svg>
    ${hover != null && html`<div class="tooltip" style=${`left:${Math.min(X(hover) + 12, width - 190)}px;top:${pad.t + 4}px`}>
      <div class="tt-title">${fmtDate(iso(hover), { weekday: 'short', day: 'numeric', month: 'short' })}</div>
      ${series.map((s) => {
        const v = valueAt(s.points, hover, { stepAfter: s.step, noExtend: s.markers });
        return v == null ? null : html`<div class="tt-row"><svg width="14" height="8"><line x1="1" y1="4" x2="13" y2="4" stroke=${s.color} stroke-width="2" stroke-dasharray=${s.dash || ''} /></svg>${s.label}<b>${fmtHours(v)}</b></div>`;
      })}
    </div>`}
  </div>`;
}

/** Columns of minutes per day with an optional goal line. */
export function DayBars({ days, goalMinutes, height = 200 }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const pad = { l: 40, r: 12, t: 12, b: 26 };
  const W = width - pad.l - pad.r;
  const H = height - pad.t - pad.b;
  const maxH = niceMax(Math.max(goalMinutes || 0, ...days.map((d) => d.minutes)) / 60);
  const Y = (min) => pad.t + H - (min / 60 / maxH) * H;
  const band = W / days.length;
  const bw = Math.min(24, band * 0.6);
  return html`<div class="chart" ref=${ref}>
    <svg width=${width} height=${height} role="img" aria-label="Heures étudiées par jour, 14 derniers jours">
      ${[0, 0.5, 1].map((f) => html`<g><line class="grid" x1=${pad.l} x2=${pad.l + W} y1=${Y(f * maxH * 60)} y2=${Y(f * maxH * 60)} />
        <text class="axis" x=${pad.l - 8} y=${Y(f * maxH * 60) + 4} text-anchor="end">${Math.round(f * maxH * 10) / 10} h</text></g>`)}
      ${goalMinutes > 0 && html`<g><line class="goal-line" x1=${pad.l} x2=${pad.l + W} y1=${Y(goalMinutes)} y2=${Y(goalMinutes)} />
        <text class="ref-label" x=${pad.l + W} y=${Y(goalMinutes) - 5} text-anchor="end">objectif</text></g>`}
      ${days.map((d, i) => {
        const x = pad.l + i * band + (band - bw) / 2;
        const h = Math.max(0, H - (Y(d.minutes) - pad.t));
        const r = Math.min(4, h);
        return html`<g onMouseEnter=${() => setHover(i)} onMouseLeave=${() => setHover(null)}>
          <rect x=${pad.l + i * band} y=${pad.t} width=${band} height=${H} fill="transparent" />
          ${d.minutes > 0 && html`<path d=${`M${x},${pad.t + H} V${pad.t + H - h + r} Q${x},${pad.t + H - h} ${x + r},${pad.t + H - h} H${x + bw - r} Q${x + bw},${pad.t + H - h} ${x + bw},${pad.t + H - h + r} V${pad.t + H} Z`}
            class=${`bar ${hover === i ? 'hover' : ''}`} />`}
          ${(i % (days.length > 10 ? 2 : 1) === 0 || i === days.length - 1) && html`<text class="axis" x=${pad.l + i * band + band / 2} y=${height - 8} text-anchor="middle">${fmtDate(d.date, { day: 'numeric', month: 'numeric' })}</text>`}
        </g>`;
      })}
    </svg>
    ${hover != null && html`<div class="tooltip" style=${`left:${Math.min(pad.l + hover * band + band, width - 150)}px;top:${pad.t}px`}>
      <div class="tt-title">${fmtDate(days[hover].date, { weekday: 'long', day: 'numeric', month: 'short' })}</div>
      <div class="tt-row"><b>${fmtHours(days[hover].minutes / 60)}</b> étudiées</div>
    </div>`}
  </div>`;
}

/** Tiny burn-down for tables (no axes): actual + plan. */
export function Sparkline({ actual, plan, start, end, color = 'var(--viz-actual)', width = 140, height = 36 }) {
  const pts = [...actual, ...plan];
  if (!pts.length) return null;
  const x0 = t(start ?? pts.map((p) => p.date).sort()[0]);
  const x1 = Math.max(t(end ?? pts.map((p) => p.date).sort().at(-1)), x0 + DAY);
  const yMax = Math.max(...pts.map((p) => p.left), 0.1);
  const X = (ms) => 2 + ((Math.min(Math.max(ms, x0), x1) - x0) / (x1 - x0)) * (width - 4);
  const Y = (v) => 3 + (height - 6) * (1 - v / yMax);
  const d = (p) => p.map((q, i) => `${i ? 'L' : 'M'}${X(t(q.date)).toFixed(1)},${Y(q.left).toFixed(1)}`).join('');
  return html`<svg width=${width} height=${height} class="sparkline" aria-hidden="true">
    <line class="grid" x1="0" x2=${width} y1=${height - 3} y2=${height - 3} />
    ${plan.length > 1 && html`<path d=${d(plan)} fill="none" stroke="var(--viz-plan)" stroke-width="1.5" stroke-dasharray="4 3" />`}
    ${actual.length > 0 && html`<path d=${d(actual)} fill="none" stroke=${color} stroke-width="2" stroke-linecap="round" />`}
    ${actual.length > 0 && html`<circle cx=${X(t(actual.at(-1).date))} cy=${Y(actual.at(-1).left)} r="3" fill=${color} class="ringed" />`}
  </svg>`;
}
