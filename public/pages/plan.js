// Plan: the week day by day (planned vs capacity), hours left per course, and progress & forecast curves.
import { useState } from 'preact/hooks';
import { html, post, toast, useLive, fmtHours, fmtDate, daysUntil } from '../lib.js';
import { Icon } from '../icons.js';
import { TaskRow, AddTaskDialog } from '../components/tasks.js';
import { BurnChart, Sparkline } from '../components/charts.js';
import { Modal } from '../components/modal.js';

const addDays = (iso, n) => {
  const d = new Date(iso + 'T12:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

export function PlanPage({ courses, initialTab = 'week' }) {
  const [tab, setTab] = useState(initialTab);
  return html`<div class="page plan">
    <header class="page-head"><div><h1>Plan</h1><p class="muted">Ton travail restant, réparti jour par jour jusqu’à ta date objectif.</p></div></header>
    <div class="tabs">
      <button class=${tab === 'week' ? 'active' : ''} onClick=${() => setTab('week')}><${Icon} name="calendar" size=${15} /> Semaine</button>
      <button class=${tab === 'forecast' ? 'active' : ''} onClick=${() => setTab('forecast')}><${Icon} name="trend" size=${15} /> Progression & prévisions</button>
    </div>
    ${tab === 'week' ? html`<${WeekView} courses=${courses} />` : html`<${ForecastView} courses=${courses} />`}
  </div>`;
}

function WeekView({ courses }) {
  const [week, setWeek] = useState(null);
  const [data] = useLive(`/api/plan${week ? `?week=${week}` : ''}`);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (!data) return null;
  const byId = new Map(courses.map((c) => [c.id, c]));
  const rebuild = async () => {
    setBusy(true);
    try {
      const r = await post('/api/plan/rebuild');
      toast(`${data.plan ? 'Plan replanifié' : 'Plan généré'} : ${r.tasks} tâches${r.unplaced ? ` · ${r.unplaced} sans place dans l’année` : ''}`, 'success');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const deletePlan = async () => {
    setBusy(true);
    try {
      const r = await post('/api/plan/delete');
      toast(`Plan supprimé (${r.deleted} tâches)`, 'success');
      setConfirmDelete(false);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const weekLabel = `${fmtDate(data.days[0].date, { day: 'numeric', month: 'short' })} – ${fmtDate(data.days[6].date, { day: 'numeric', month: 'short' })}`;
  return html`
    <section class="card">
      <div class="card-head">
        <div><h3>${data.plan ? 'Plan actif' : 'Pas encore de plan'}</h3>
          <p class="muted small">${data.plan ? `Reconstruit ${new Date(data.plan.built).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Le travail en retard est reporté automatiquement chaque matin.` : 'Génère-le : lecture par blocs de ~2 h, toutes les séries ouvertes, et le suivi du cours chaque semaine.'}</p></div>
        <div class="row-actions">
          ${data.plan && html`<button class="btn ghost danger" disabled=${busy} onClick=${() => setConfirmDelete(true)}><${Icon} name="trash" size=${14} /> Supprimer le plan</button>`}
          <button class="btn primary" disabled=${busy} onClick=${rebuild}><${Icon} name=${data.plan ? 'refresh' : 'sparkles'} size=${15} class=${busy ? 'spin' : ''} />
            ${data.plan ? 'Replanifier depuis aujourd’hui' : 'Générer le plan'}</button>
        </div>
      </div>
      <p class="muted small">Replanifier garde les tâches faites, celles que tu as déplacées (<${Icon} name="pin" size=${11} />) et tes propres tâches.</p>
    </section>

    <div class="course-strip">
      ${data.courses.map((c) => {
        const late = data.targetDate && c.caughtUp > data.targetDate;
        return html`<div class="strip-card" style=${`--course:${c.color}`}>
          <div class="strip-name"><span class="dot-color"></span>${c.name}</div>
          <div class="strip-value">${fmtHours(c.hoursLeft)}<span> restantes</span></div>
          <div class=${`strip-sub ${late ? 'late' : ''}`}>${data.plan ? html`À jour le <b>${fmtDate(c.caughtUp, { day: 'numeric', month: 'short' })}</b>${late ? ' · après ton objectif' : ''}` : '—'}</div>
        </div>`;
      })}
    </div>

    <div class="week-nav">
      <button class="icon-btn" onClick=${() => setWeek(addDays(data.week, -7))} aria-label="Semaine précédente"><${Icon} name="chevronLeft" size=${18} /></button>
      <b>${weekLabel}</b>
      <button class="icon-btn" onClick=${() => setWeek(addDays(data.week, 7))} aria-label="Semaine suivante"><${Icon} name="chevronRight" size=${18} /></button>
      ${week && html`<button class="btn small ghost" onClick=${() => setWeek(null)}>Cette semaine</button>`}
    </div>
    <div class="week-grid">
      ${data.days.map((d) => {
        const isToday = d.date === data.today;
        const over = d.planned > d.capacity + 15;
        return html`<div class=${`day-col ${d.off ? 'off' : ''} ${isToday ? 'today' : ''} ${d.date < data.today ? 'past' : ''}`}>
          <div class="day-head">
            <div><span class="day-name">${fmtDate(d.date, { weekday: 'short' })}</span> <span class="day-num">${fmtDate(d.date, { day: 'numeric' })}</span></div>
            <button class="icon-btn" title="Ajouter une tâche" onClick=${() => setAdding(d.date)}><${Icon} name="plus" size=${14} /></button>
          </div>
          ${d.off ? html`<div class="day-off">Jour off</div>` : html`
            <div class=${`meter ${over ? 'over' : ''}`} title=${`${fmtHours(d.planned / 60)} prévues sur ${fmtHours(d.capacity / 60)} de capacité`}><div style=${`width:${d.capacity ? Math.min(100, (d.planned / d.capacity) * 100) : 0}%`}></div></div>
            <div class="day-cap tabular">${fmtHours(d.planned / 60)} / ${fmtHours(d.capacity / 60)}</div>`}
          <ul class="task-list">${d.tasks.map((t) => html`<${TaskRow} key=${t.id} task=${t} course=${byId.get(t.courseId)} compact />`)}</ul>
        </div>`;
      })}
    </div>
    ${adding && html`<${AddTaskDialog} courses=${courses} date=${adding} onClose=${() => setAdding(null)} />`}
    ${confirmDelete && html`<${Modal} title="Supprimer le plan ?" onClose=${() => setConfirmDelete(false)}
      footer=${html`<button class="btn ghost" onClick=${() => setConfirmDelete(false)}>Annuler</button>
        <button class="btn primary danger-fill" disabled=${busy} onClick=${deletePlan}><${Icon} name="trash" size=${14} /> Supprimer le plan</button>`}>
      <p>Toutes les tâches générées par le plan sont supprimées (faites ou non). Le report automatique du matin s’arrête jusqu’à ce que tu génères un nouveau plan.</p>
      <p class="muted small" style="margin-top:10px">Restent intacts : tes propres tâches (+ Tâche), ta progression (« ma page », séries faites), tes sessions chronométrées et l’historique des prévisions.</p>
    <//>`}`;
}

function Kpi({ icon, tone = '', label, value, sub }) {
  return html`<div class="stat"><div class="stat-top"><span class=${`stat-icon ${tone}`}><${Icon} name=${icon} size=${15} /></span>${label}</div>
    <div class="stat-value">${value}</div><div class="stat-sub">${sub}</div></div>`;
}

const SERIES = (f, short) => [
  { id: 'actual', label: 'Réel', short: short ? 'Réel' : undefined, color: 'var(--viz-actual)', points: f.actual, markers: true, step: true },
  { id: 'plan', label: 'Selon le plan', short: 'Plan', color: 'var(--viz-plan)', dash: '6 4', points: f.plan, step: true },
  { id: 'pace', label: 'À mon rythme', short: 'Rythme', color: 'var(--viz-pace)', dash: '2 4', points: f.paceLine },
];

function ForecastView({ courses }) {
  const [data] = useLive('/api/forecast');
  if (!data) return null;
  const f = data.total;
  const target = data.targetDate;
  const finishLabel = (d) => (d ? fmtDate(d, { day: 'numeric', month: 'long' }) : '—');
  const late = (d) => target && d && d > target;
  const lastDate = [target, f.planFinish, f.finishAtPace && daysUntil(f.finishAtPace) < 200 ? f.finishAtPace : null, data.today].filter(Boolean).sort().at(-1);
  const start = addDays([data.planCreated, f.actual[0]?.date, data.today].filter(Boolean).sort()[0], -1);
  const end = addDays(lastDate, 3);
  return html`
    <div class="stats">
      <${Kpi} icon="clock" label="Heures restantes" value=${fmtHours(f.hoursLeft)} sub="lecture en retard + séries ouvertes" />
      <${Kpi} icon="flame" tone=${f.neededPerStudyDay > 0 && f.pace * 7 < f.neededPerWeek * 0.8 ? 'danger' : 'success'} label="Nécessaire par jour d’étude"
        value=${f.neededPerStudyDay == null ? '—' : Number.isFinite(f.neededPerStudyDay) ? fmtHours(f.neededPerStudyDay) : '∞'}
        sub=${target ? `pour être à jour le ${fmtDate(target, { day: 'numeric', month: 'short' })}` : 'fixe une date objectif dans Réglages'} />
      <${Kpi} icon="trend" tone="accent" label="Ton rythme récent" value=${`${fmtHours(f.pace)}/j`} sub="moyenne chronométrée des 7 derniers jours" />
      <${Kpi} icon="target" tone=${late(f.finishAtPace) || !f.finishAtPace ? 'warn' : 'success'} label="À jour à ce rythme"
        value=${f.finishAtPace ? fmtDate(f.finishAtPace, { day: 'numeric', month: 'short' }) : '—'}
        sub=${f.finishAtPace ? (late(f.finishAtPace) ? `${-daysUntil(target) + daysUntil(f.finishAtPace)} j après ton objectif` : 'avant ton objectif ✓') : 'chronomètre tes sessions pour l’estimer'} />
    </div>

    <section class="card">
      <div class="card-head"><div><h3>Heures restantes, tous cours confondus</h3>
        <p class="muted small">${f.planFinish ? html`Si tu suis le plan, tu es à jour le <b>${finishLabel(f.planFinish)}</b>.` : 'Génère le plan pour voir la courbe prévue.'}
        ${' '}Survole la courbe pour voir les valeurs.</p></div></div>
      <${BurnChart} series=${SERIES(f)} start=${start} end=${end}
        marks=${[{ date: data.today, label: 'aujourd’hui' }, ...(target ? [{ date: target, label: 'objectif' }] : [])]} />
    </section>

    <section class="card table-card">
      <div class="table-head"><h3>Par cours</h3></div>
      <div class="table-scroll"><table class="file-table forecast-table">
        <thead><tr><th>Cours</th><th>Restant</th><th>Fin selon le plan</th><th>Rythme récent</th><th>Nécessaire</th><th>À ce rythme</th><th>Courbe</th></tr></thead>
        <tbody>${data.courses.map((c) => html`<tr style=${`--course:${c.color}`}>
          <td><div class="file-cell"><span class="dot-color"></span><b>${c.name}</b></div></td>
          <td class="tabular">${fmtHours(c.hoursLeft)}</td>
          <td class=${late(c.planFinish) ? 'late' : ''}>${c.planFinish ? fmtDate(c.planFinish, { day: 'numeric', month: 'short' }) : '—'}</td>
          <td class="tabular">${fmtHours(c.recentPerWeek)}/sem.</td>
          <td class="tabular">${c.neededPerWeek == null ? '—' : html`${fmtHours(c.neededPerWeek)}/sem. ${c.behind ? html`<span class="badge danger">en retard</span>` : c.hoursLeft > 0.01 ? html`<span class="badge success">ok</span>` : ''}`}</td>
          <td class=${late(c.finishAtPace) ? 'late' : ''}>${c.hoursLeft <= 0.01 ? '✓ à jour' : c.finishAtPace ? fmtDate(c.finishAtPace, { day: 'numeric', month: 'short', year: '2-digit' }) : 'pas de rythme'}</td>
          <td><${Sparkline} actual=${c.actual} plan=${c.plan} start=${start} end=${end} color=${c.color} /></td>
        </tr>`)}</tbody>
      </table></div>
      <p class="muted small table-foot">« En retard » : ton rythme récent est sous 80 % de ce que l’objectif demande par semaine.
        La courbe « Réel » commence le jour où le plan a été créé et gagne un point par jour.</p>
    </section>

    <div class="course-charts">
      ${data.courses.map((c) => html`<section class="card" style=${`--course:${c.color}`}>
        <div class="card-head"><div><h3 class="course-title">${c.name}</h3>
          <p class="muted small">${c.hoursLeft <= 0.01 ? 'À jour ✓' : c.planFinish ? `À jour le ${finishLabel(c.planFinish)} selon le plan` : `${fmtHours(c.hoursLeft)} restantes`}${c.examDate ? ` · examen ${fmtDate(c.examDate, { day: 'numeric', month: 'short' })}` : ''}</p></div></div>
        <${BurnChart} height=${180} series=${SERIES(c, true)} start=${start} end=${end}
          marks=${[...(target ? [{ date: target, label: 'objectif' }] : []), ...(c.examDate && c.examDate <= end ? [{ date: c.examDate, label: 'examen' }] : [])]} />
      </section>`)}
    </div>`;
}
