// Study timer: sidebar widget, start dialog, stop dialog. The running timer lives in the database.
import { useState, useEffect, useRef } from 'preact/hooks';
import { html, api, post, toast, useLive, fmtHours } from '../lib.js';
import { Icon } from '../icons.js';
import { Modal } from './modal.js';
import { Field } from './editors.js';

export const ACTIVITIES = [
  ['reading', 'Lecture du script', 'book'],
  ['lecture', 'Cours', 'cap'],
  ['sheet', 'Série', 'sheets'],
  ['revision', 'Révision', 'repeat'],
  ['project', 'Projet', 'layers'],
];
export const activityLabel = (a) => ACTIVITIES.find((x) => x[0] === a)?.[1] ?? a;

/** Start studying: with a task it starts at once, otherwise it opens the start dialog. */
export async function startStudy(opts = {}) {
  if (opts.taskId != null) {
    try {
      await post('/api/timer/start', { taskId: opts.taskId });
      toast('Chrono lancé', 'success');
    } catch (e) {
      toast(e.message.includes('already') ? 'Un chrono tourne déjà : arrête-le d’abord.' : e.message, 'error');
    }
    return;
  }
  window.dispatchEvent(new CustomEvent('tracker-start-dialog', { detail: opts }));
}

export function fmtClock(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

/** Live timer state, ticking every second between server updates. */
export function useTimer() {
  const [data] = useLive('/api/timer');
  const [, setTick] = useState(0);
  const fetchedAt = useRef(Date.now());
  useEffect(() => {
    fetchedAt.current = Date.now();
  }, [data]);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const t = data?.timer;
  if (!t) return null;
  const delta = Date.now() - fetchedAt.current;
  return { ...t, studyMs: t.studyMs + (t.running ? delta : 0), breakMs: t.breakMs + (t.running ? 0 : delta) };
}

export function TimerWidget({ courses }) {
  const t = useTimer();
  const course = t && courses.find((c) => c.id === t.courseId);

  useEffect(() => {
    const base = 'Study tracker';
    document.title = t ? `${t.running ? '⏱' : '❚❚'} ${fmtClock(t.studyMs)} · ${course?.short ?? activityLabel(t.activity)}` : base;
  });

  if (!t) {
    return html`<button class="btn primary start-study" onClick=${() => startStudy()}>
      <${Icon} name="play" size=${15} /> Commencer à étudier
    </button>`;
  }
  return html`<div class=${`timer-widget ${t.running ? 'running' : 'paused'}`} style=${`--course:${course?.color ?? 'var(--accent)'}`}>
    <div class="timer-top">
      <span class="timer-dot"></span>
      <span class="timer-label">${course?.short ?? 'Étude'} · ${activityLabel(t.activity)}</span>
    </div>
    <div class="timer-clock">${fmtClock(t.studyMs)}</div>
    ${t.task && html`<div class="timer-task" title=${t.task.title}>${t.task.title}</div>`}
    ${!t.running && html`<div class="timer-break">En pause · ${fmtClock(t.breakMs)}</div>`}
    <div class="timer-actions">
      ${t.running
        ? html`<button class="btn small" onClick=${() => post('/api/timer/pause')}><${Icon} name="pause" size=${13} /> Pause</button>`
        : html`<button class="btn small primary" onClick=${() => post('/api/timer/resume')}><${Icon} name="play" size=${13} /> Reprendre</button>`}
      <button class="btn small" onClick=${() => window.dispatchEvent(new Event('tracker-stop-dialog'))}><${Icon} name="stop" size=${12} /> Stop</button>
    </div>
  </div>`;
}

/** Hosts the start and stop dialogs at the top of the page (outside the sidebar). */
export function StartDialogHost({ courses }) {
  const [opts, setOpts] = useState(null);
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    const on = (e) => setOpts(e.detail || {});
    const onStop = () => setStopping(true);
    window.addEventListener('tracker-start-dialog', on);
    window.addEventListener('tracker-stop-dialog', onStop);
    return () => {
      window.removeEventListener('tracker-start-dialog', on);
      window.removeEventListener('tracker-stop-dialog', onStop);
    };
  }, []);
  return html`${opts && html`<${StartDialog} courses=${courses} initial=${opts} onClose=${() => setOpts(null)} />`}
    ${stopping && html`<${StopHost} courses=${courses} onClose=${() => setStopping(false)} />`}`;
}

function StopHost({ courses, onClose }) {
  const t = useTimer();
  const [snapshot, setSnapshot] = useState(null);
  useEffect(() => {
    if (t && !snapshot) setSnapshot(t);
  }, [t]);
  if (!snapshot) return null;
  return html`<${StopDialog} timer=${snapshot} course=${courses.find((c) => c.id === snapshot.courseId)} onClose=${onClose} />`;
}

function StartDialog({ courses, initial, onClose }) {
  const [courseId, setCourseId] = useState(initial.courseId ?? courses[0]?.id ?? '');
  const [activity, setActivity] = useState(initial.activity ?? 'reading');
  const [sheetNumber, setSheetNumber] = useState(initial.sheetNumber ?? '');
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      await post('/api/timer/start', { courseId: courseId || null, activity, sheetNumber: activity === 'sheet' && sheetNumber !== '' ? Number(sheetNumber) : null });
      toast('Chrono lancé — bon courage !', 'success');
      onClose();
    } catch (e) {
      toast(e.message.includes('already') ? 'Un chrono tourne déjà.' : e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  return html`<${Modal} title="Commencer à étudier" subtitle="Les pauses ne comptent pas comme du temps d’étude." onClose=${onClose}
    footer=${html`<button class="btn ghost" onClick=${onClose}>Annuler</button>
      <button class="btn primary" disabled=${busy} onClick=${start}><${Icon} name="play" size=${14} /> Lancer le chrono</button>`}>
    <div class="course-picker">
      ${courses.map((c) => html`<button type="button" class=${`course-pick ${courseId === c.id ? 'on' : ''}`} style=${`--course:${c.color}`} onClick=${() => setCourseId(c.id)}>
        <span class="dot-color"></span>${c.name}</button>`)}
      <button type="button" class=${`course-pick ${courseId === '' ? 'on' : ''}`} onClick=${() => setCourseId('')}>Sans cours</button>
    </div>
    <div class="activity-picker">
      ${ACTIVITIES.map(([id, label, icon]) => html`<button type="button" class=${`chip ${activity === id ? 'on' : ''}`} onClick=${() => setActivity(id)}>
        <${Icon} name=${icon} size=${14} /> ${label}</button>`)}
    </div>
    ${activity === 'sheet' && html`<${Field} label="Série n°"><input type="number" min="0" value=${sheetNumber} onInput=${(e) => setSheetNumber(e.target.value)} /><//>`}
  <//>`;
}

function StopDialog({ timer, course, onClose }) {
  const [minutes, setMinutes] = useState(Math.max(1, Math.round(timer.studyMs / 60000)));
  const [pageTo, setPageTo] = useState(timer.readerPage != null && timer.readerPage > (timer.startPage ?? 0) ? timer.readerPage : '');
  const [sheetNumber, setSheetNumber] = useState(timer.sheetNumber ?? '');
  const [sheetDone, setSheetDone] = useState(false);
  const [taskDone, setTaskDone] = useState(timer.task && timer.task.kind !== 'reading');
  const [focus, setFocus] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const showPages = course && (timer.activity === 'reading' || timer.activity === 'lecture' || timer.activity === 'revision');
  const save = async () => {
    setBusy(true);
    try {
      await post('/api/timer/stop', { minutes: Number(minutes), pageTo: pageTo === '' ? null : Number(pageTo), sheetNumber: sheetNumber === '' ? null : Number(sheetNumber),
        sheetDone, focus, note, taskDone });
      toast(`Session enregistrée : ${fmtHours(Number(minutes) / 60)}`, 'success');
      onClose();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const discard = async () => {
    if (!confirm('Jeter cette session sans l’enregistrer ?')) return;
    await post('/api/timer/discard');
    onClose();
  };
  return html`<${Modal} title="Terminer la session" subtitle=${`${course?.name ?? 'Étude'} · ${activityLabel(timer.activity)} · pauses : ${Math.round(timer.breakMs / 60000)} min`} onClose=${onClose}
    footer=${html`<button class="btn ghost danger" onClick=${discard}>Jeter</button><span class="grow"></span>
      <button class="btn ghost" onClick=${onClose}>Continuer</button>
      <button class="btn primary" disabled=${busy} onClick=${save}><${Icon} name="check" size=${14} /> Enregistrer</button>`}>
    <div class="grid two">
      <${Field} label="Minutes étudiées" hint="corrige si tu as oublié de mettre en pause">
        <input type="number" min="0" value=${minutes} onInput=${(e) => setMinutes(e.target.value)} />
      <//>
      ${showPages && html`<${Field} label="Page atteinte" hint=${`met à jour « ma page » (actuellement p. ${timer.startPage ?? 0}) et mesure ton rythme`}>
        <input type="number" min="0" placeholder=${`p. ${timer.startPage ?? 0}`} value=${pageTo} onInput=${(e) => setPageTo(e.target.value)} />
      <//>`}
      ${timer.activity === 'sheet' && html`<${Field} label="Série n°"><input type="number" min="0" value=${sheetNumber} onInput=${(e) => setSheetNumber(e.target.value)} /><//>`}
    </div>
    ${timer.activity === 'sheet' && html`<label class="check" style="margin-top:12px"><input type="checkbox" checked=${sheetDone} onChange=${(e) => setSheetDone(e.target.checked)} /> Série terminée</label>`}
    ${timer.task && html`<label class="check" style="margin-top:12px"><input type="checkbox" checked=${taskDone} onChange=${(e) => setTaskDone(e.target.checked)} /> Tâche terminée : ${timer.task.title}</label>`}
    <div class="field" style="margin-top:16px">
      <span class="label">Concentration</span>
      <div class="focus-picker">
        ${[1, 2, 3, 4, 5].map((n) => html`<button type="button" class=${`focus-btn ${focus != null && n <= focus ? 'on' : ''}`} onClick=${() => setFocus(focus === n ? null : n)} title=${`${n}/5`}>★</button>`)}
        <span class="muted small">${focus ? ['', 'très distrait', 'distrait', 'correct', 'concentré', 'très concentré'][focus] : 'optionnel'}</span>
      </div>
    </div>
    <div class="field" style="margin-top:14px"><span class="label">Note</span><textarea rows="2" placeholder="Optionnel" value=${note} onInput=${(e) => setNote(e.target.value)} /></div>
  <//>`;
}

/** Compact timer for the reader toolbar (the timer stays visible in full screen). */
export function TimerChip({ courses }) {
  const t = useTimer();
  if (!t) return html`<button class="btn small" onClick=${() => startStudy()}><${Icon} name="play" size=${12} /> Chrono</button>`;
  const course = courses.find((c) => c.id === t.courseId);
  return html`<span class=${`timer-chip ${t.running ? 'running' : 'paused'}`} style=${`--course:${course?.color ?? 'var(--accent)'}`}>
    <span class="timer-dot"></span><b>${fmtClock(t.studyMs)}</b>
    ${t.running
      ? html`<button class="icon-btn" title="Pause" onClick=${() => post('/api/timer/pause')}><${Icon} name="pause" size=${12} /></button>`
      : html`<button class="icon-btn" title="Reprendre" onClick=${() => post('/api/timer/resume')}><${Icon} name="play" size=${12} /></button>`}
    <button class="icon-btn" title="Stop" onClick=${() => window.dispatchEvent(new Event('tracker-stop-dialog'))}><${Icon} name="stop" size=${11} /></button>
  </span>`;
}
