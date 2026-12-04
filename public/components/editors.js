// Forms shared by the setup wizard and Settings: semester, goal, weekly routine, courses (with native pickers).
import { useState } from 'preact/hooks';
import { html, post, toast, uid, WEEKDAYS, WEEKDAYS_SHORT, WEEK_ORDER, shortPath } from '../lib.js';
import { Icon } from '../icons.js';

export const COLORS = ['#5b5bd6', '#e5484d', '#12a594', '#f76b15', '#8e4ec6', '#0090ff', '#d6409f', '#ad7f58'];

export function newCourse(index = 0) {
  return {
    id: uid('c'), name: '', short: '', color: COLORS[index % COLORS.length], scriptPath: null, sheetsFolder: null,
    extraFolders: [], expectedSheets: 12, hoursPerSheet: 4, lectureHoursPerWeek: 4, examDate: null,
    examTentative: true, lecturesRunning: true, pagesPerHour: null,
  };
}

export function newSemester() {
  return {
    id: uid('s'), name: '', startDate: null, endDate: null, targetDate: null, hoursPerDay: 4, bufferPercent: null,
    weeklyDaysOff: [0], daysOff: [], routine: [], archived: false, courses: [],
  };
}

// ---------- small inputs ----------
export function Field({ label, hint, children, wide }) {
  return html`<label class=${`field ${wide ? 'wide' : ''}`}><span class="label">${label}</span>${children}${hint && html`<span class="hint">${hint}</span>`}</label>`;
}
export function Switch({ checked, onChange, children }) {
  return html`<label class="switch"><input type="checkbox" checked=${checked} onChange=${(e) => onChange(e.target.checked)} /><span class="track"></span>${children}</label>`;
}
const numOrNull = (v) => (v === '' ? null : Number(v));

function lastDir() {
  try { return localStorage.getItem('tracker.lastDir') || null; } catch { return null; }
}
function rememberDir(p, isFile) {
  try { localStorage.setItem('tracker.lastDir', isFile ? p.replace(/\/[^/]+$/, '') : p); } catch { /* private mode */ }
}

/** A file/folder slot with a "Choose…" button that opens the native Finder picker. */
export function PathPicker({ kind, value, onChange, prompt, home, placeholder, icon, optional }) {
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const choose = async () => {
    setBusy(true);
    try {
      const { path } = await post('/api/pick', { kind, prompt, start: value || lastDir() || (home ? `${home}/Desktop` : null) });
      if (path) {
        onChange(path);
        setEditing(false);
        rememberDir(path, kind === 'pdf');
      }
    } catch (e) {
      toast(`Le Finder n’a pas pu s’ouvrir (${e.message}). Colle le chemin à la main.`, 'error');
      setEditing(true);
    } finally {
      setBusy(false);
    }
  };
  const name = value ? value.split('/').filter(Boolean).pop() : '';
  const parent = value ? shortPath(value.slice(0, value.length - name.length).replace(/\/$/, ''), home) : '';
  return html`<div class=${`picker ${value ? 'filled' : ''}`}>
    <span class="picker-icon"><${Icon} name=${icon || (kind === 'pdf' ? 'file' : 'folder')} size=${16} /></span>
    ${editing
      ? html`<input class="path-input" value=${value || ''} placeholder="/Users/…/dossier" autofocus
          onChange=${(e) => { onChange(e.target.value.trim() || null); setEditing(false); }} />`
      : html`<span class="picker-text" title=${value || ''}>
          ${value ? html`<span class="picker-name">${name}</span><span class="picker-path">${parent}</span>`
                  : html`<span class="picker-empty">${placeholder}</span>`}
        </span>`}
    <button type="button" class=${`btn small local-only ${value || optional ? '' : 'primary'}`} disabled=${busy} onClick=${choose}>
      ${busy ? 'Finder ouvert…' : value ? 'Changer' : 'Choisir…'}</button>
    <button type="button" class="icon-btn" title="Saisir le chemin à la main" onClick=${() => setEditing(!editing)}><${Icon} name="pencil" size=${14} /></button>
    ${value && html`<button type="button" class="icon-btn danger" title="Retirer" onClick=${() => onChange(null)}><${Icon} name="x" size=${15} /></button>`}
  </div>`;
}

// ---------- course ----------
export function CourseEditor({ course, onChange, onRemove, home }) {
  const set = (k) => (v) => onChange({ ...course, [k]: v });
  const ev = (k, conv = (x) => x) => (e) => onChange({ ...course, [k]: conv(e.target.value) });
  const label = course.name || 'ce cours';
  return html`<div class="course-editor" style=${`--course:${course.color}`}>
    <div class="course-editor-head">
      <input type="color" value=${course.color} onInput=${ev('color')} title="Couleur du cours" />
      <input class="course-name" placeholder="Nom du cours — ex. Analyse III" value=${course.name} onInput=${ev('name')} />
      <input class="course-short" placeholder="Abréviation" maxlength="20" value=${course.short} onInput=${ev('short')} />
      <button type="button" class="icon-btn danger" onClick=${onRemove} title="Retirer ce cours"><${Icon} name="trash" size=${16} /></button>
    </div>

    <div class="section-label"><${Icon} name="book" size=${14} /> Lecture notes — un seul PDF pour tout le semestre</div>
    <${PathPicker} kind="pdf" icon="book" value=${course.scriptPath} onChange=${set('scriptPath')} home=${home}
      prompt=${`Lecture notes de ${label}`} placeholder="Aucun PDF choisi" />

    <div class="section-label" style="margin-top:14px"><${Icon} name="sheets" size=${14} /> Dossier des séries (et de leurs solutions)</div>
    <${PathPicker} kind="folder" icon="sheets" value=${course.sheetsFolder} onChange=${set('sheetsFolder')} home=${home}
      prompt=${`Dossier des séries de ${label}`} placeholder="Aucun dossier choisi" />

    <div class="section-label" style="margin-top:14px"><${Icon} name="layers" size=${14} /> Autres dossiers <span class="muted" style="font-weight:400">— optionnel : anciens examens, slides, livres…</span></div>
    ${course.extraFolders.map((f, i) => html`<${PathPicker} key=${f} kind="folder" value=${f} home=${home}
      onChange=${(v) => onChange({ ...course, extraFolders: v ? course.extraFolders.map((x, j) => (j === i ? v : x)) : course.extraFolders.filter((_, j) => j !== i) })} />`)}
    <${PathPicker} kind="folder" value=${null} home=${home} placeholder="Ajouter un dossier" optional
      onChange=${(v) => v && onChange({ ...course, extraFolders: [...course.extraFolders, v] })} />

    <div class="numbers">
      <${Field} label="Séries prévues" hint="environ, sur le semestre">
        <input type="number" min="0" max="100" value=${course.expectedSheets} onInput=${ev('expectedSheets', Number)} />
      <//>
      <${Field} label="Heures par série">
        <input type="number" min="0" max="50" step="0.5" value=${course.hoursPerSheet} onInput=${ev('hoursPerSheet', Number)} />
      <//>
      <${Field} label="Heures de cours / sem.">
        <input type="number" min="0" max="40" step="0.5" value=${course.lectureHoursPerWeek} onInput=${ev('lectureHoursPerWeek', Number)} />
      <//>
      <${Field} label="Pages lues / heure" hint="vide = mesuré par le chrono">
        <input type="number" min="0.5" max="100" step="0.5" placeholder="auto" value=${course.pagesPerHour ?? ''} onInput=${ev('pagesPerHour', numOrNull)} />
      <//>
      <${Field} label="Date d’examen">
        <input type="date" value=${course.examDate || ''} onInput=${ev('examDate', (v) => v || null)} />
      <//>
      <div class="checks">
        <${Switch} checked=${course.examTentative} onChange=${set('examTentative')}>Date provisoire<//>
        <${Switch} checked=${course.lecturesRunning} onChange=${set('lecturesRunning')}>Cours en cours<//>
      </div>
    </div>
  </div>`;
}

export function CoursesEditor({ semester: s, onChange, home }) {
  const setCourse = (id) => (c) => onChange({ ...s, courses: s.courses.map((x) => (x.id === id ? c : x)) });
  const removeCourse = (id) => {
    const c = s.courses.find((x) => x.id === id);
    if (c.name && !confirm(`Retirer « ${c.name} » de ce semestre ?\n\nTes fichiers ne sont pas touchés.`)) return;
    onChange({ ...s, courses: s.courses.filter((x) => x.id !== id), routine: s.routine.map((b) => (b.courseId === id ? { ...b, courseId: null } : b)) });
  };
  return html`<div>
    ${s.courses.map((c) => html`<${CourseEditor} key=${c.id} course=${c} home=${home} onChange=${setCourse(c.id)} onRemove=${() => removeCourse(c.id)} />`)}
    <button type="button" class="add-course" onClick=${() => onChange({ ...s, courses: [...s.courses, newCourse(s.courses.length)] })}>
      <${Icon} name="plus" size=${16} /> Ajouter un cours
    </button>
  </div>`;
}

// ---------- routine ----------
export function RoutineEditor({ routine, courses, onChange }) {
  const update = (id, patch) => onChange(routine.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const add = () => onChange([...routine, { id: uid('r'), weekday: 1, start: '10:00', end: '12:00', label: '', courseId: null }]);
  const sorted = [...routine].sort((a, b) => WEEK_ORDER.indexOf(a.weekday) - WEEK_ORDER.indexOf(b.weekday) || a.start.localeCompare(b.start));
  return html`<div class="routine">
    ${sorted.length === 0 && html`<div class="routine-empty">Aucun créneau fixe pour l’instant.</div>`}
    ${sorted.map((b) => html`<div class="routine-row" key=${b.id}>
      <select value=${b.weekday} onChange=${(e) => update(b.id, { weekday: Number(e.target.value) })}>
        ${WEEK_ORDER.map((d) => html`<option value=${d}>${WEEKDAYS[d]}</option>`)}
      </select>
      <input type="time" value=${b.start} onInput=${(e) => update(b.id, { start: e.target.value })} />
      <span class="arrow">→</span>
      <input type="time" value=${b.end} onInput=${(e) => update(b.id, { end: e.target.value })} />
      <input placeholder="Cours d’Analyse, sport, job…" value=${b.label} onInput=${(e) => update(b.id, { label: e.target.value })} />
      <select value=${b.courseId || ''} onChange=${(e) => update(b.id, { courseId: e.target.value || null })}
        title="Sans cours : ce temps est retiré de ta capacité d’étude. Avec un cours : il devient une tâche d’étude récurrente.">
        <option value="">Bloqué (pas d’étude)</option>
        ${courses.map((c) => html`<option value=${c.id}>Étude : ${c.short || c.name || 'cours'}</option>`)}
      </select>
      <button type="button" class="icon-btn danger" title="Supprimer" onClick=${() => onChange(routine.filter((x) => x.id !== b.id))}><${Icon} name="x" size=${15} /></button>
    </div>`)}
    <div><button type="button" class="btn small" onClick=${add}><${Icon} name="plus" size=${14} /> Ajouter un créneau</button></div>
  </div>`;
}

// ---------- semester parts ----------
export function SemesterBasics({ semester: s, onChange }) {
  const ev = (k, conv = (x) => x) => (e) => onChange({ ...s, [k]: conv(e.target.value) });
  return html`<div class="grid">
    <${Field} label="Nom du semestre" wide>
      <input placeholder="ex. Automne 2026" value=${s.name} onInput=${ev('name')} />
    <//>
    <${Field} label="Début"><input type="date" value=${s.startDate || ''} onInput=${ev('startDate', (v) => v || null)} /><//>
    <${Field} label="Fin du semestre"><input type="date" value=${s.endDate || ''} onInput=${ev('endDate', (v) => v || null)} /><//>
    <${Field} label="À jour pour le" hint="la date où tu veux avoir rattrapé ton retard">
      <input type="date" value=${s.targetDate || ''} onInput=${ev('targetDate', (v) => v || null)} />
    <//>
  </div>`;
}

export function GoalEditor({ semester: s, onChange, defaults }) {
  const ev = (k, conv = (x) => x) => (e) => onChange({ ...s, [k]: conv(e.target.value) });
  const [newDayOff, setNewDayOff] = useState('');
  const toggleWeekday = (d) => onChange({ ...s, weeklyDaysOff: s.weeklyDaysOff.includes(d) ? s.weeklyDaysOff.filter((x) => x !== d) : [...s.weeklyDaysOff, d] });
  return html`<div class="grid">
    <${Field} label="Heures d’étude par jour"><input type="number" min="0" max="16" step="0.5" value=${s.hoursPerDay} onInput=${ev('hoursPerDay', Number)} /><//>
    <${Field} label="Marge (%)" hint=${`temps laissé libre chaque jour — vide = ${defaults?.bufferPercent ?? 10} %`}>
      <input type="number" min="0" max="80" placeholder=${String(defaults?.bufferPercent ?? 10)} value=${s.bufferPercent ?? ''} onInput=${ev('bufferPercent', numOrNull)} />
    <//>
    <${Field} label="Jours off chaque semaine" wide>
      <div class="chip-row">
        ${WEEK_ORDER.map((d) => html`<button type="button" class=${`chip ${s.weeklyDaysOff.includes(d) ? 'on' : ''}`} onClick=${() => toggleWeekday(d)}>${WEEKDAYS_SHORT[d]}</button>`)}
      </div>
    <//>
    <${Field} label="Jours off ponctuels" hint="vacances, fêtes, voyages…" wide>
      <div class="chip-row">
        ${s.daysOff.map((d) => html`<span class="chip on">${new Date(d + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}
          <button type="button" class="x" onClick=${() => onChange({ ...s, daysOff: s.daysOff.filter((x) => x !== d) })}><${Icon} name="x" size=${12} /></button></span>`)}
        <input type="date" value=${newDayOff} onInput=${(e) => setNewDayOff(e.target.value)} />
        <button type="button" class="btn small" disabled=${!newDayOff}
          onClick=${() => { onChange({ ...s, daysOff: [...new Set([...s.daysOff, newDayOff])].sort() }); setNewDayOff(''); }}><${Icon} name="plus" size=${14} /> Ajouter</button>
      </div>
    <//>
  </div>`;
}

export const ROUTINE_HELP = html`Cours auxquels tu assistes, sport, job… Un créneau <b>bloqué</b> retire ce temps de ta capacité d’étude ;
  un créneau <b>d’étude</b> lié à un cours devient une tâche récurrente.`;

/** Full semester editor used in Settings. */
export function SemesterEditor({ semester, onChange, home, defaults }) {
  return html`<div class="semester-editor">
    <section class="card">
      <div class="card-head"><div><h3>Le semestre</h3><p class="muted small">Nom et dates clés.</p></div></div>
      <${SemesterBasics} semester=${semester} onChange=${onChange} />
    </section>
    <section class="card">
      <div class="card-head"><div><h3>Ton objectif</h3><p class="muted small">Sert à calculer ta capacité de travail jour par jour.</p></div></div>
      <${GoalEditor} semester=${semester} onChange=${onChange} defaults=${defaults} />
    </section>
    <section class="card">
      <div class="card-head"><div><h3>Créneaux fixes chaque semaine</h3><p class="muted small">${ROUTINE_HELP}</p></div></div>
      <${RoutineEditor} routine=${semester.routine} courses=${semester.courses} onChange=${(routine) => onChange({ ...semester, routine })} />
    </section>
    <section>
      <h2 class="section-title">Cours <span class="badge">${semester.courses.length}</span></h2>
      <${CoursesEditor} semester=${semester} onChange=${onChange} home=${home} />
    </section>
  </div>`;
}

export function validateSemester(s) {
  const errors = [];
  if (!s.name.trim()) errors.push('Donne un nom au semestre.');
  s.courses.forEach((c, i) => {
    if (!c.name.trim()) errors.push(`Le cours n° ${i + 1} n’a pas de nom.`);
  });
  if (s.startDate && s.endDate && s.endDate < s.startDate) errors.push('La fin du semestre est avant son début.');
  return errors;
}
