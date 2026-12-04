// Today (home page): today's planned tasks, time studied vs goal, tomorrow and the next deadlines.
import { useState } from 'preact/hooks';
import { html, post, toast, useLive, fmtHours, fmtDate, daysUntil } from '../lib.js';
import { Icon } from '../icons.js';
import { TaskRow, AddTaskDialog } from '../components/tasks.js';
import { startStudy } from '../components/timer.js';

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Bonne nuit' : h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
}

export function TodayPage({ courses }) {
  const [data] = useLive('/api/today');
  const [adding, setAdding] = useState(null);
  const [building, setBuilding] = useState(false);
  if (!data) return html`<div class="page"></div>`;
  const byId = new Map(courses.map((c) => [c.id, c]));
  const planned = data.tasks.reduce((a, t) => a + t.minutes, 0);
  const doneMin = data.tasks.filter((t) => t.done).reduce((a, t) => a + t.minutes, 0);
  const pct = (a, b) => (b > 0 ? Math.min(100, (a / b) * 100) : 0);
  const build = async () => {
    setBuilding(true);
    try {
      const r = await post('/api/plan/rebuild');
      toast(`Plan généré : ${r.tasks} tâches`, 'success');
    } finally {
      setBuilding(false);
    }
  };

  return html`<div class="page today">
    <header class="page-head">
      <div class="greeting"><h1>${greeting()} 👋</h1><span class="date">${fmtDate(data.today, { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>
      <div class="row-actions">
        <button class="btn" onClick=${() => setAdding(data.today)}><${Icon} name="plus" size=${15} /> Tâche</button>
        <button class="btn primary" onClick=${() => startStudy()}><${Icon} name="play" size=${14} /> Commencer à étudier</button>
      </div>
    </header>

    <div class="stats three">
      <div class="stat">
        <div class="stat-top"><span class="stat-icon"><${Icon} name="clock" size=${15} /></span>Étudié aujourd’hui</div>
        <div class="stat-value">${fmtHours(data.timedMinutes / 60)}<small> / ${fmtHours(data.goalMinutes / 60)}</small></div>
        <div class="meter"><div style=${`width:${pct(data.timedMinutes, data.goalMinutes)}%`}></div></div>
        <div class="stat-sub">${data.breakMinutes > 0 ? `${Math.round(data.breakMinutes)} min de pause` : 'Pauses non comptées'}</div>
      </div>
      <div class="stat">
        <div class="stat-top"><span class="stat-icon success"><${Icon} name="check" size=${15} /></span>Plan du jour</div>
        <div class="stat-value">${fmtHours(doneMin / 60)}<small> / ${fmtHours(planned / 60)}</small></div>
        <div class="meter success"><div style=${`width:${pct(doneMin, planned)}%`}></div></div>
        <div class="stat-sub">${data.tasks.filter((t) => t.done).length} sur ${data.tasks.length} tâches</div>
      </div>
      <div class="stat">
        <div class="stat-top"><span class="stat-icon warn"><${Icon} name="target" size=${15} /></span>Capacité du jour</div>
        <div class="stat-value">${data.capacity.off ? 'Off' : fmtHours(data.capacity.capacity / 60)}</div>
        <div class="stat-sub">${data.capacity.off ? 'Jour off 🌿' : data.capacity.blocked ? `${fmtHours(data.capacity.blocked / 60)} bloquées par tes créneaux` : 'Aucun créneau bloqué'}</div>
      </div>
    </div>

    <div class="today-grid">
      <section class="card">
        <div class="card-head"><div><h3>Aujourd’hui</h3><p class="muted small">Coche, chronomètre (▶) ou repousse (→) chaque tâche.</p></div></div>
        ${!data.plan ? html`<div class="empty-state small-empty">
          <span class="empty-icon"><${Icon} name="calendar" size=${24} /></span>
          <h3>Pas encore de plan</h3>
          <p>Le tracker répartit ta lecture, tes séries et le suivi du cours sur les jours jusqu’à ta date objectif.</p>
          <button class="btn primary" disabled=${building} onClick=${build}><${Icon} name="sparkles" size=${15} /> Générer mon plan</button>
        </div>` : data.tasks.length === 0 ? html`<div class="empty-state small-empty"><span class="empty-icon"><${Icon} name="sun" size=${24} /></span>
          <h3>${data.capacity.off ? 'Jour off' : 'Rien de prévu'}</h3><p>Profite, ou ajoute une tâche.</p></div>`
        : html`<ul class="task-list">${data.tasks.map((t) => html`<${TaskRow} key=${t.id} task=${t} course=${byId.get(t.courseId)} />`)}</ul>`}
        ${data.unplanned.length > 0 && html`<p class="hint-line" style="margin-top:12px">${data.unplanned.length} tâche(s) pas encore planifiée(s) — <a href="#/plan">replanifier</a>.</p>`}
      </section>

      <aside class="today-side">
        <section class="card">
          <div class="card-head"><div><h3>${fmtDate(data.tomorrow.date, { weekday: 'long', day: 'numeric', month: 'short' })}</h3><p class="muted small">Prochain jour d’étude</p></div>
            <button class="icon-btn" title="Ajouter une tâche ce jour-là" onClick=${() => setAdding(data.tomorrow.date)}><${Icon} name="plus" size=${16} /></button></div>
          ${data.tomorrow.tasks.length ? html`<ul class="task-list">${data.tomorrow.tasks.map((t) => html`<${TaskRow} key=${t.id} task=${t} course=${byId.get(t.courseId)} compact />`)}</ul>`
            : html`<p class="muted small">Rien de prévu.</p>`}
        </section>
        <section class="card">
          <div class="card-head"><div><h3>Prochaines échéances</h3></div></div>
          ${data.deadlines.length ? html`<ul class="deadlines">${data.deadlines.map((d) => {
            const n = daysUntil(d.date);
            return html`<li style=${`--course:${byId.get(d.courseId)?.color ?? 'var(--accent)'}`}>
              <span class=${`deadline-days ${n <= 3 ? 'urgent' : n <= 7 ? 'soon' : ''}`}>${n === 0 ? 'Auj.' : `J−${n}`}</span>
              <span class="task-dot"></span><span class="grow">${d.label}</span>
              <span class="muted small">${fmtDate(d.date, { day: 'numeric', month: 'short' })}</span></li>`;
          })}</ul>` : html`<p class="muted small">Aucune échéance proche.</p>`}
        </section>
      </aside>
    </div>
    ${adding && html`<${AddTaskDialog} courses=${courses} date=${adding} onClose=${() => setAdding(null)} />`}
  </div>`;
}
