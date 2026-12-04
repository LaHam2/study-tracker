// Time: today vs goal, breaks, this week, last 14 days, efficiency per course, all sessions, add a forgotten session.
import { useState } from 'preact/hooks';
import { html, post, toast, useLive, fmtHours, fmtDate, todayIso } from '../lib.js';
import { Icon } from '../icons.js';
import { DayBars } from '../components/charts.js';
import { Field } from '../components/editors.js';
import { ACTIVITIES, activityLabel } from '../components/timer.js';

export function TimePage({ courses }) {
  const [data] = useLive('/api/time');
  const [showForm, setShowForm] = useState(false);
  if (!data) return html`<div class="page"></div>`;
  const byId = new Map(courses.map((c) => [c.id, c]));
  const pct = Math.min(100, (data.todayMinutes / Math.max(1, data.goalMinutes)) * 100);
  return html`<div class="page time">
    <header class="page-head">
      <div><h1>Temps</h1><p class="muted">Tout ce que tu as chronométré. Les pauses ne comptent jamais comme de l’étude.</p></div>
      <button class="btn" onClick=${() => setShowForm(!showForm)}><${Icon} name="plus" size=${15} /> Session oubliée</button>
    </header>
    ${showForm && html`<${ManualSession} courses=${courses} onDone=${() => setShowForm(false)} />`}
    <div class="stats">
      <div class="stat"><div class="stat-top"><span class="stat-icon"><${Icon} name="clock" size=${15} /></span>Aujourd’hui</div>
        <div class="stat-value">${fmtHours(data.todayMinutes / 60)}<small> / ${fmtHours(data.goalMinutes / 60)}</small></div>
        <div class="meter"><div style=${`width:${pct}%`}></div></div></div>
      <div class="stat"><div class="stat-top"><span class="stat-icon warn"><${Icon} name="pause" size=${13} /></span>Pauses aujourd’hui</div>
        <div class="stat-value">${Math.round(data.todayBreaks)}<small> min</small></div><div class="stat-sub">non comptées</div></div>
      <div class="stat"><div class="stat-top"><span class="stat-icon success"><${Icon} name="calendar" size=${15} /></span>Cette semaine</div>
        <div class="stat-value">${fmtHours(data.weekMinutes / 60)}</div><div class="stat-sub">depuis lundi</div></div>
      <div class="stat"><div class="stat-top"><span class="stat-icon"><${Icon} name="layers" size=${15} /></span>Sessions</div>
        <div class="stat-value">${data.sessions.length}</div><div class="stat-sub">ce semestre</div></div>
    </div>

    <section class="card">
      <div class="card-head"><div><h3>Heures par jour — 14 derniers jours</h3><p class="muted small">La ligne pointillée est ton objectif quotidien.</p></div></div>
      <${DayBars} days=${data.last14} goalMinutes=${data.goalMinutes} />
    </section>

    <section class="card table-card">
      <div class="table-head"><h3>Efficacité par cours</h3></div>
      <div class="table-scroll"><table class="file-table">
        <thead><tr><th>Cours</th><th>Temps</th><th>Sessions</th><th>Concentration</th><th>Temps effectif</th><th>Pages / h</th><th>H / série</th></tr></thead>
        <tbody>${data.perCourse.map((c) => html`<tr style=${`--course:${c.color}`}>
          <td><div class="file-cell"><span class="dot-color"></span><b>${c.name}</b></div></td>
          <td class="tabular">${fmtHours(c.minutes / 60)}</td>
          <td class="tabular">${c.sessions}</td>
          <td>${c.focusAvg ? html`<span class="stars">${'★'.repeat(Math.round(c.focusAvg))}<span class="off">${'★'.repeat(5 - Math.round(c.focusAvg))}</span></span> <span class="muted small">${c.focusAvg.toFixed(1).replace('.', ',')}</span>` : html`<span class="muted">—</span>`}</td>
          <td class="tabular" title="temps d’étude / (étude + pauses)">${c.focusRatio != null ? `${Math.round(c.focusRatio * 100)} %` : '—'}</td>
          <td class="tabular">${c.pagesPerHour ? c.pagesPerHour.toFixed(1).replace('.', ',') : html`<span class="muted" title="mesuré après 30 min de lecture avec page atteinte">—</span>`}</td>
          <td class="tabular">${c.hoursPerSheet ? fmtHours(c.hoursPerSheet) : '—'}</td>
        </tr>`)}</tbody>
      </table></div>
    </section>

    <section class="card table-card">
      <div class="table-head"><h3>Sessions</h3><span class="badge">${data.sessions.length}</span></div>
      ${data.sessions.length === 0 ? html`<div class="empty-state small-empty"><span class="empty-icon"><${Icon} name="clock" size=${22} /></span>
        <h3>Aucune session pour l’instant</h3><p>Lance le chrono avec « Commencer à étudier ».</p></div>` : html`
      <div class="table-scroll"><table class="file-table">
        <thead><tr><th>Quand</th><th>Cours</th><th>Activité</th><th>Durée</th><th>Détails</th><th></th></tr></thead>
        <tbody>${data.sessions.map((s) => html`<tr style=${`--course:${byId.get(s.courseId)?.color ?? 'var(--faint)'}`}>
          <td class="tabular">${fmtDate(s.date, { weekday: 'short', day: 'numeric', month: 'short' })} <span class="muted small">${new Date(s.startedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span></td>
          <td><div class="file-cell"><span class="dot-color"></span>${byId.get(s.courseId)?.short ?? '—'}</div></td>
          <td>${activityLabel(s.activity)}${s.manual ? html` <span class="badge">ajoutée</span>` : ''}</td>
          <td class="tabular">${fmtHours(s.minutes / 60)}${s.breakMinutes >= 1 ? html` <span class="muted small">+${Math.round(s.breakMinutes)} min pause</span>` : ''}</td>
          <td class="small">${[s.pageTo != null ? `p. ${s.pageFrom ?? '?'} → ${s.pageTo}` : null, s.sheetNumber != null ? `série ${s.sheetNumber}${s.sheetDone ? ' ✓' : ''}` : null,
            s.focus ? '★'.repeat(s.focus) : null, s.note].filter(Boolean).join(' · ')}</td>
          <td><button class="icon-btn danger" title="Supprimer" onClick=${() => confirm('Supprimer cette session ?') && post(`/api/sessions/${s.id}/delete`)}><${Icon} name="trash" size=${14} /></button></td>
        </tr>`)}</tbody>
      </table></div>`}
    </section>
  </div>`;
}

function ManualSession({ courses, onDone }) {
  const [f, setF] = useState({ courseId: courses[0]?.id ?? '', activity: 'reading', date: todayIso(), start: '09:00', minutes: 60, pageFrom: '', pageTo: '', focus: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    try {
      await post('/api/sessions', { ...f, courseId: f.courseId || null });
      toast('Session ajoutée', 'success');
      onDone();
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  return html`<section class="card">
    <div class="card-head"><div><h3>Ajouter une session oubliée</h3><p class="muted small">Elle compte dans tes statistiques comme une session chronométrée.</p></div></div>
    <div class="grid">
      <${Field} label="Cours"><select value=${f.courseId} onChange=${set('courseId')}><option value="">— aucun</option>${courses.map((c) => html`<option value=${c.id}>${c.name}</option>`)}</select><//>
      <${Field} label="Activité"><select value=${f.activity} onChange=${set('activity')}>${ACTIVITIES.map(([id, l]) => html`<option value=${id}>${l}</option>`)}</select><//>
      <${Field} label="Jour"><input type="date" value=${f.date} onInput=${set('date')} /><//>
      <${Field} label="Début"><input type="time" value=${f.start} onInput=${set('start')} /><//>
      <${Field} label="Minutes"><input type="number" min="1" value=${f.minutes} onInput=${set('minutes')} /><//>
      <${Field} label="Pages (de → à)" hint="optionnel, sert à mesurer ton rythme"><div class="pair"><input type="number" min="0" value=${f.pageFrom} onInput=${set('pageFrom')} /><input type="number" min="0" value=${f.pageTo} onInput=${set('pageTo')} /></div><//>
      <${Field} label="Concentration (1–5)"><input type="number" min="1" max="5" value=${f.focus} onInput=${set('focus')} /><//>
    </div>
    <div class="row-actions" style="margin-top:14px"><button class="btn ghost" onClick=${onDone}>Annuler</button><button class="btn primary" onClick=${save}><${Icon} name="check" size=${14} /> Ajouter</button></div>
  </section>`;
}
