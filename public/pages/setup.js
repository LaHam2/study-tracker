// First-run wizard: the setup questions, answered step by step in the app.
import { useState } from 'preact/hooks';
import { html, api, toast, fmtDate, fmtHours, WEEKDAYS_SHORT, WEEK_ORDER } from '../lib.js';
import { Icon } from '../icons.js';
import { SemesterBasics, GoalEditor, RoutineEditor, CoursesEditor, ROUTINE_HELP, newSemester, newCourse, validateSemester } from '../components/editors.js';

export const SUBJECTS = [
  ['maths', 'Mathématiques', '∑', 'Analyse, algèbre, probabilités…'],
  ['physics', 'Physique', '⚛︎', 'Mécanique, électrodynamique…'],
  ['cs', 'Informatique', '⌘', 'Algorithmes, théorie, projets…'],
  ['other', 'Autre', '✦', 'Toute autre discipline'],
];

const STEPS = [
  ['Toi', 'Ce que tu étudies'],
  ['Le semestre', 'Nom et dates'],
  ['Ton objectif', 'Rythme et jours off'],
  ['Ta semaine', 'Créneaux fixes'],
  ['Tes cours', 'PDF et dossiers'],
  ['C’est parti', 'Vérifier et créer'],
];

export function SetupPage({ config, meta, onDone }) {
  const [step, setStep] = useState(0);
  const [subject, setSubject] = useState(config.subject || '');
  const [sem, setSem] = useState(() => ({ ...newSemester(), courses: [newCourse(0)] }));
  const [saving, setSaving] = useState(false);

  const stepError = () => {
    if (step === 1 && !sem.name.trim()) return 'Donne un nom au semestre.';
    if (step === 1 && sem.startDate && sem.endDate && sem.endDate < sem.startDate) return 'La fin du semestre est avant son début.';
    if (step === 4) {
      if (!sem.courses.length) return 'Ajoute au moins un cours.';
      const i = sem.courses.findIndex((c) => !c.name.trim());
      if (i >= 0) return `Le cours n° ${i + 1} n’a pas de nom.`;
    }
    return null;
  };
  const next = () => {
    const err = stepError();
    if (err) return toast(err, 'error');
    setStep(step + 1);
  };
  const goTo = (i) => {
    if (i <= step) return setStep(i);
    const err = stepError();
    if (err) return toast(err, 'error');
    setStep(Math.min(i, step + 1));
  };

  const save = async () => {
    const errors = validateSemester(sem);
    if (errors.length) return toast(errors[0], 'error');
    setSaving(true);
    try {
      await api('/api/config', { method: 'PUT', body: { ...config, subject, semesters: [...config.semesters, sem], activeSemesterId: sem.id } });
      toast('Semestre créé — je scanne tes dossiers…', 'success');
      onDone();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const bodies = [
    () => html`<div class="subject-grid">
      ${SUBJECTS.map(([v, l, emoji, d]) => html`<button type="button" class=${`subject-card ${subject === v ? 'on' : ''}`} onClick=${() => setSubject(v)}>
        <span class="emoji">${emoji}</span><b>${l}</b><span class="muted">${d}</span>
      </button>`)}
    </div>`,
    () => html`<section class="card"><${SemesterBasics} semester=${sem} onChange=${setSem} /></section>`,
    () => html`<section class="card"><${GoalEditor} semester=${sem} onChange=${setSem} defaults=${config.defaults} /></section>`,
    () => html`<section class="card"><${RoutineEditor} routine=${sem.routine} courses=${sem.courses} onChange=${(routine) => setSem({ ...sem, routine })} /></section>`,
    () => html`<${CoursesEditor} semester=${sem} onChange=${setSem} home=${meta.home} />`,
    () => html`<div class="review">
      <div class="review-item"><span class="eyebrow">Semestre</span><b>${sem.name}</b>
        <div class="muted small">${sem.startDate || sem.endDate ? `${sem.startDate ? fmtDate(sem.startDate) : '?'} → ${sem.endDate ? fmtDate(sem.endDate) : '?'}` : 'Dates à compléter plus tard'}</div></div>
      <div class="review-item"><span class="eyebrow">À jour pour le</span><b>${sem.targetDate ? fmtDate(sem.targetDate) : 'Pas de date'}</b></div>
      <div class="review-item"><span class="eyebrow">Objectif</span><b>${fmtHours(sem.hoursPerDay)} par jour</b>
        <div class="muted small">Off : ${sem.weeklyDaysOff.length ? WEEK_ORDER.filter((d) => sem.weeklyDaysOff.includes(d)).map((d) => WEEKDAYS_SHORT[d]).join(', ') : 'aucun jour'}${sem.daysOff.length ? ` + ${sem.daysOff.length} jour(s)` : ''}</div></div>
      <div class="review-item"><span class="eyebrow">Créneaux fixes</span><b>${sem.routine.length}</b></div>
      ${sem.courses.map((c) => html`<div class="review-item" style=${`border-left:3px solid ${c.color}`}>
        <span class="eyebrow">Cours</span><b>${c.name}</b>
        <div class="muted small">${c.scriptPath ? 'PDF choisi' : 'Pas de PDF'} · ${c.sheetsFolder ? 'dossier des séries choisi' : 'pas de dossier de séries'}</div>
        <div class="muted small">${c.examDate ? `Examen ${fmtDate(c.examDate)}${c.examTentative ? ' (provisoire)' : ''}` : 'Pas de date d’examen'}</div>
      </div>`)}
    </div>`,
  ];
  const titles = [
    ['Qu’est-ce que tu étudies ?', 'Ça sert à adapter le classement de tes fichiers et le problème du matin.'],
    ['Ton semestre', 'Tu pourras créer d’autres semestres plus tard, et passer de l’un à l’autre.'],
    ['Ton objectif', 'Combien de temps tu veux étudier, et quand tu ne travailles pas.'],
    ['Ta semaine type', ROUTINE_HELP],
    ['Tes cours', 'Pour chaque cours : un seul PDF de lecture notes, et le dossier où arrivent les séries.'],
    ['Tout est prêt ?', 'Vérifie le récapitulatif. Tout reste modifiable dans Réglages.'],
  ];

  return html`<aside class="wizard-side">
      <span class="brand"><span class="logo"><${Icon} name="cap" size=${18} /></span><span>Study<b>Tracker</b></span></span>
      <div class="intro">
        <h2>Ton semestre, organisé en quelques minutes.</h2>
        <p>Réponds à quelques questions, choisis tes PDF et tes dossiers : le tracker s’occupe du reste.</p>
      </div>
      <ol class="steps">
        ${STEPS.map(([t, d], i) => html`<li class=${i === step ? 'active' : i < step ? 'done' : ''} onClick=${() => goTo(i)}>
          <span class="step-num">${i < step ? html`<${Icon} name="check" size=${13} />` : i + 1}</span>
          <span><div>${t}</div><div style="font-size:12px;opacity:.7">${d}</div></span>
        </li>`)}
      </ol>
      <div class="privacy-note"><${Icon} name="shield" size=${16} />
        <span>Tout reste sur ton ordinateur. Le tracker lit tes fichiers mais ne les modifie, ne les déplace et ne les supprime jamais.</span></div>
    </aside>
    <main class="wizard-main">
      <div class="wizard-step" key=${step}>
        <header class="page-head"><div>
          <span class="eyebrow">Étape ${step + 1} sur ${STEPS.length}</span>
          <h1 style="margin-top:6px">${titles[step][0]}</h1>
          <p class="muted">${titles[step][1]}</p>
        </div></header>
        ${bodies[step]()}
      </div>
      <div class="wizard-nav">
        ${step > 0 ? html`<button class="btn ghost" onClick=${() => setStep(step - 1)}><${Icon} name="chevronLeft" size=${15} /> Retour</button>` : html`<span></span>`}
        ${step < STEPS.length - 1
          ? html`<button class="btn primary lg" onClick=${next}>Continuer <${Icon} name="chevronRight" size=${15} /></button>`
          : html`<button class="btn primary lg" disabled=${saving} onClick=${save}><${Icon} name="sparkles" size=${16} /> Créer mon semestre</button>`}
      </div>
    </main>`;
}
