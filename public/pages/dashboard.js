// Dashboard: key figures for the semester, then one card per course.
import { useState } from 'preact/hooks';
import { html, post, toast, useLive, fmtHours, fmtDate, openFile, todayIso } from '../lib.js';
import { Icon } from '../icons.js';
import { startStudy } from '../components/timer.js';
import { openReader } from './reader.js';

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Bonne nuit' : h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
}

/** Study days from today to target (inclusive), skipping weekly days off and one-off days off. */
function studyDaysUntil(target, weeklyOff = [], daysOff = []) {
  if (!target) return null;
  const off = new Set(daysOff);
  let n = 0;
  const d = new Date(todayIso() + 'T12:00');
  const end = new Date(target + 'T12:00');
  while (d <= end) {
    const iso = d.toISOString().slice(0, 10);
    if (!weeklyOff.includes(d.getDay()) && !off.has(iso)) n++;
    d.setDate(d.getDate() + 1);
  }
  return n;
}

export const initials = (c) => (c.short || c.name || '?').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 3) || '?';

function Stat({ icon, tone = '', label, value, unit, sub }) {
  return html`<div class="stat">
    <div class="stat-top"><span class=${`stat-icon ${tone}`}><${Icon} name=${icon} size=${15} /></span>${label}</div>
    <div class="stat-value">${value}${unit && html`<small>${unit}</small>`}</div>
    <div class="stat-sub">${sub}</div>
  </div>`;
}

export function DashboardPage() {
  const [data] = useLive('/api/dashboard');
  if (!data) return html`<div class="page"></div>`;
  const { semester, courses } = data;
  const total = courses.reduce((a, c) => a + c.summary.hoursLeft, 0);
  const reading = courses.reduce((a, c) => a + c.summary.readingHours, 0);
  const sheetsH = courses.reduce((a, c) => a + c.summary.sheetHours, 0);
  const done = courses.reduce((a, c) => a + c.summary.sheetsDone, 0);
  const expected = courses.reduce((a, c) => a + c.summary.sheetsExpected, 0);
  const releasedOpen = courses.reduce((a, c) => a + c.summary.sheets.filter((s) => s.released && !s.done).length, 0);
  const days = studyDaysUntil(semester.targetDate, semester.weeklyDaysOff, semester.daysOff);
  const perDay = days ? total / days : null;
  const nextExam = courses.filter((c) => c.course.examDate && c.summary.examInDays >= 0)
    .sort((a, b) => a.summary.examInDays - b.summary.examInDays)[0];

  return html`<div class="page dashboard">
    <header class="page-head">
      <div class="greeting">
        <h1>Cours</h1>
        <span class="date">${fmtDate(data.today, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>
      ${semester.targetDate && html`<span class="pill"><${Icon} name="target" size=${15} />
        À jour le ${fmtDate(semester.targetDate, { day: 'numeric', month: 'long' })}</span>`}
    </header>

    <div class="stats">
      <${Stat} icon="clock" label="Travail restant" value=${fmtHours(total).replace(' h', '')} unit=${total >= 1 ? 'h' : ''}
        sub=${`${fmtHours(reading)} lecture · ${fmtHours(sheetsH)} séries`} />
      <${Stat} icon="flame" tone=${perDay != null && perDay > semester.hoursPerDay ? 'danger' : 'success'} label="Rythme nécessaire"
        value=${perDay == null ? '—' : fmtHours(perDay).replace(' h', '').replace(' min', '')} unit=${perDay == null ? '' : perDay >= 1 ? 'h/jour' : 'min/jour'}
        sub=${perDay == null ? 'Fixe une date « à jour pour le »' : `${days} jours d’étude · objectif ${fmtHours(semester.hoursPerDay)}`} />
      <${Stat} icon="sheets" tone="accent" label="Séries faites" value=${done} unit=${`/${expected}`}
        sub=${releasedOpen ? `${releasedOpen} publiée${releasedOpen > 1 ? 's' : ''} à faire` : 'Rien en attente'} />
      <${Stat} icon="cap" tone=${nextExam && nextExam.summary.examInDays <= 14 ? 'warn' : ''} label="Prochain examen"
        value=${nextExam ? (nextExam.summary.examInDays === 0 ? 'Auj.' : `J−${nextExam.summary.examInDays}`) : '—'}
        sub=${nextExam ? `${nextExam.course.name} · ${fmtDate(nextExam.course.examDate, { day: 'numeric', month: 'short' })}` : 'Aucune date saisie'} />
    </div>

    ${data.inboxCount > 0 && html`<a class="banner" href="#/inbox">
      <${Icon} name="inbox" size=${18} />
      <span class="grow"><b>${data.inboxCount} nouveau${data.inboxCount > 1 ? 'x' : ''} fichier${data.inboxCount > 1 ? 's' : ''}</b> à vérifier dans la boîte de réception</span>
      <${Icon} name="chevronRight" size=${16} />
    </a>`}

    ${courses.length === 0 ? html`<div class="card empty-state">
      <span class="empty-icon"><${Icon} name="book" size=${24} /></span>
      <h3>Aucun cours pour l’instant</h3>
      <p>Ajoute tes cours et choisis leurs dossiers.</p>
      <a class="btn primary" href="#/settings"><${Icon} name="plus" size=${15} /> Ajouter un cours</a>
    </div>` : html`<div class="course-grid">
      ${courses.map((c) => html`<${CourseCard} key=${c.course.id} data=${c} />`)}
    </div>`}

    ${data.openTasks.length > 0 && html`<section class="card">
      <div class="card-head"><div><h3>Tâches à planifier</h3><p class="muted small">Le planning jour par jour arrive au prochain jalon.</p></div></div>
      <ul class="task-list">
        ${data.openTasks.map((t) => {
          const c = courses.find((x) => x.course.id === t.course_id)?.course;
          return html`<li key=${t.id} style=${`--course:${c?.color || 'var(--accent)'}`}>
            <input type="checkbox" onChange=${() => post(`/api/tasks/${t.id}/done`, { done: true })} title="Marquer comme faite" />
            <span class="task-dot"></span>
            <span class="grow">${t.title}</span>
            <span class="muted small tabular">${fmtHours(t.minutes / 60)}</span>
          </li>`;
        })}
      </ul>
    </section>`}
    ${data.countingPages > 0 && html`<p class="muted small" style="display:flex;gap:6px;align-items:center"><${Icon} name="refresh" size=${13} class="spin" /> Comptage des pages (${data.countingPages} PDF)…</p>`}
  </div>`;
}

function PageInput({ value, onSave, placeholder, max }) {
  const [v, setV] = useState(null);
  const commit = () => {
    if (v === null) return;
    const n = v === '' ? null : Math.max(0, Math.round(Number(v)));
    setV(null);
    if (n !== value && !Number.isNaN(n)) onSave(max && n != null ? Math.min(n, max) : n);
  };
  return html`<input type="number" min="0" placeholder=${placeholder}
    value=${v ?? (value ?? '')} onInput=${(e) => setV(e.target.value)} onBlur=${commit}
    onKeyDown=${(e) => e.key === 'Enter' && e.target.blur()} />`;
}

function CourseCard({ data }) {
  const { course, summary: s, problems } = data;
  const [showSheets, setShowSheets] = useState(false);
  const saveProgress = (patch) => post(`/api/courses/${course.id}/progress`, patch).catch((e) => toast(e.message, 'error'));
  const toggleSheet = (n, done) => post(`/api/courses/${course.id}/sheets`, { number: n, done }).catch((e) => toast(e.message, 'error'));
  const pct = (x) => (s.scriptPages ? Math.min(100, (x / s.scriptPages) * 100) : 0);
  const exam = s.examInDays;
  const examTone = exam != null && exam >= 0 ? (exam <= 7 ? 'urgent' : exam <= 21 ? 'soon' : '') : '';

  return html`<article class="course-card" style=${`--course:${course.color}`}>
    <header class="cc-head">
      <span class="course-avatar">${initials(course)}</span>
      <div class="cc-title">
        <h2>${course.name}</h2>
        <div class="small muted">${!course.lecturesRunning ? html`<span class="badge">Cours terminés</span>` : course.lectureHoursPerWeek > 0 ? `${String(course.lectureHoursPerWeek).replace('.', ',')} h de cours / sem.` : 'Cours en cours'}</div>
      </div>
      <button class="icon-btn play-btn" title=${`Étudier ${course.name}`} onClick=${() => startStudy({ courseId: course.id, activity: 'reading' })}><${Icon} name="play" size=${14} /></button>
      ${course.examDate && html`<div class=${`exam-badge ${examTone}`} title=${fmtDate(course.examDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}>
        <div class="days">${exam < 0 ? 'Passé' : exam === 0 ? 'Auj.' : `J−${exam}`}</div>
        <div class="lbl">examen${course.examTentative ? ' · provisoire' : ''}</div>
      </div>`}
    </header>

    ${problems.map((p) => html`<div class="warn-line"><${Icon} name="alert" size=${14} /> ${p.message} <code>${p.root}</code></div>`)}

    <section class="cc-section">
      <div class="cc-section-head">
        <span class="cc-label"><${Icon} name="book" size=${15} /> Lecture notes</span>
        ${s.scriptPath && html`<span class="row-actions">
          <button class="btn small" onClick=${() => openReader(s.scriptPath)}><${Icon} name="reader" size=${13} /> Lire</button>
          <button class="icon-btn local-only" title="Ouvrir dans Aperçu" onClick=${() => openFile(s.scriptPath)}><${Icon} name="open" size=${14} /></button>
          <button class="icon-btn local-only" title="Montrer dans le Finder" onClick=${() => openFile(s.scriptPath, true)}><${Icon} name="finder" size=${14} /></button>
        </span>`}
      </div>
      ${!course.scriptPath ? html`<p class="hint-line">Pas encore de PDF — <a href="#/settings">en choisir un</a>.</p>` : html`
        <div class="progress" title=${`Ma page ${s.myPage} · front du cours ${s.frontier ?? '?'} · ${s.scriptPages ?? '?'} pages`}>
          <div class="bar read" style=${`width:${pct(s.myPage)}%`}></div>
          ${s.frontier != null && html`<div class="bar frontier" style=${`left:0;width:${pct(s.frontier)}%`}></div>`}
        </div>
        <div class="page-fields">
          <label class="page-field">Ma page <${PageInput} value=${s.myPage} max=${s.scriptPages} onSave=${(n) => saveProgress({ myPage: n ?? 0 })} /></label>
          <label class="page-field">Front du cours <${PageInput} value=${s.frontierSource === 'set' ? s.frontier : null} max=${s.scriptPages}
            placeholder=${s.frontierSource === 'end' ? String(s.frontier) : 'p. ?'} onSave=${(n) => saveProgress({ frontier: n })} /></label>
          <span class="page-total">/ ${s.scriptPages ?? '…'} p.</span>
        </div>
        ${s.frontier == null
          ? html`<p class="hint-line">Indique la page où en est le cours pour calculer ton retard.</p>`
          : s.readingPagesLeft > 0
            ? html`<p class="backlog todo"><${Icon} name="clock" size=${14} /><span><b>${s.readingPagesLeft} pages</b> de retard · ≈ ${fmtHours(s.readingHours)} <span class="muted">à ${String(Math.round(s.pagesPerHour * 10) / 10).replace('.', ',')} p/h</span></span></p>`
            : html`<p class="backlog"><${Icon} name="check" size=${14} /> À jour dans la lecture</p>`}`}
    </section>

    <section class="cc-section">
      <div class="cc-section-head">
        <span class="cc-label"><${Icon} name="sheets" size=${15} /> Séries</span>
        <span class="small muted tabular"><b style="color:var(--text)">${s.sheetsDone}</b>/${s.sheetsExpected} faites · ${s.sheetsReleased} publiées</span>
      </div>
      ${!course.sheetsFolder && html`<p class="hint-line">Pas de dossier de séries — <a href="#/settings">en choisir un</a>.</p>`}
      ${s.sheets.length > 0 && html`<div class="sheet-chips">
        ${s.sheets.map((sh) => html`<button key=${sh.number}
          class=${`sheet-chip ${sh.done ? 'done' : sh.released ? 'released' : 'future'} ${sh.duplicate ? 'dup' : ''}`}
          title=${`Série ${sh.number}${sh.released ? '' : ' — pas encore publiée'}${sh.solutionPath ? ' · solution disponible' : ''}${sh.duplicate ? ' · doublon !' : ''}\nClic : ${sh.done ? 'marquer à faire' : 'marquer faite'}`}
          onClick=${() => toggleSheet(sh.number, !sh.done)}>${sh.number}${sh.solutionPath && html`<span class="sol"></span>`}</button>`)}
      </div>`}
      ${s.sheets.some((x) => x.released) && html`<button class="link small" onClick=${() => setShowSheets(!showSheets)}>
        <${Icon} name=${showSheets ? 'chevronDown' : 'chevronRight'} size=${13} /> ${showSheets ? 'Masquer les fichiers' : 'Ouvrir une série'}</button>`}
      ${showSheets && html`<ul class="sheet-files">
        ${s.sheets.filter((x) => x.released || x.solutionPath).map((x) => html`<li key=${x.number}>
          <span>Série ${x.number}</span>
          <button class="icon-btn" title="Chronométrer cette série" onClick=${() => startStudy({ courseId: course.id, activity: 'sheet', sheetNumber: x.number })}><${Icon} name="play" size=${12} /></button>
          ${x.path && html`<button class="btn small ghost" onClick=${() => (x.path.toLowerCase().endsWith('.pdf') ? openReader(x.path) : openFile(x.path))}><${Icon} name="file" size=${13} /> Énoncé</button>`}
          ${x.solutionPath && html`<button class="btn small ghost" onClick=${() => (x.solutionPath.toLowerCase().endsWith('.pdf') ? openReader(x.solutionPath) : openFile(x.solutionPath))}><${Icon} name="check" size=${13} /> Solution</button>`}
        </li>`)}
      </ul>`}
    </section>

    <footer class="cc-foot">
      <span class="total">${fmtHours(s.hoursLeft)} <span>restantes</span></span>
      <span class="muted small">${fmtHours(s.readingHours)} lecture · ${fmtHours(s.sheetHours)} séries</span>
    </footer>
  </article>`;
}
