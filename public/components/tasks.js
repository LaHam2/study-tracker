// Task row (tick, ▶ time it, → push to the next study day) and the "+ Task" dialog.
import { useState } from 'preact/hooks';
import { html, post, toast, fmtHours, todayIso } from '../lib.js';
import { Icon } from '../icons.js';
import { Modal } from './modal.js';
import { Field } from './editors.js';
import { startStudy } from './timer.js';
import { openReader } from '../pages/reader.js';

export function TaskRow({ task, course, compact = false, showMove = true }) {
  const tick = (done) => post(`/api/tasks/${task.id}/done`, { done }).catch((e) => toast(e.message, 'error'));
  const push = () => post(`/api/tasks/${task.id}/move`, { date: 'next' }).then((r) => toast(`Déplacée au ${new Date(r.date + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' })}`));
  const remove = () => confirm(`Supprimer « ${task.title} » ?`) && post(`/api/tasks/${task.id}/delete`);
  return html`<li class=${`task ${task.done ? 'done' : ''} ${compact ? 'compact' : ''}`} style=${`--course:${course?.color ?? 'var(--faint)'}`}>
    <input type="checkbox" checked=${task.done} onChange=${(e) => tick(e.target.checked)} aria-label="Marquer comme faite" />
    <span class="task-dot"></span>
    <span class="task-title">${task.title}${task.pinned && html` <span title="Déplacée à la main : gardée lors des replanifications"><${Icon} name="pin" size=${12} /></span>`}</span>
    <span class="task-min tabular">${fmtHours(task.minutes / 60)}</span>
    ${!compact && !task.done && html`<span class="task-actions">
      ${task.kind === 'reading' && course?.scriptPath && html`<button class="icon-btn" title="Lire dans le tracker" onClick=${() => openReader(course.scriptPath)}><${Icon} name="reader" size=${14} /></button>`}
      <button class="icon-btn" title="Chronométrer cette tâche" onClick=${() => startStudy({ taskId: task.id })}><${Icon} name="play" size=${13} /></button>
      ${showMove && html`<button class="icon-btn" title="Repousser au prochain jour d’étude" onClick=${push}><${Icon} name="arrowRight" size=${15} /></button>`}
      ${task.custom && html`<button class="icon-btn danger" title="Supprimer" onClick=${remove}><${Icon} name="trash" size=${14} /></button>`}
    </span>`}
  </li>`;
}

export function AddTaskDialog({ courses, date, onClose }) {
  const [title, setTitle] = useState('');
  const [courseId, setCourseId] = useState('');
  const [day, setDay] = useState(date || todayIso());
  const [minutes, setMinutes] = useState(60);
  const save = async () => {
    if (!title.trim()) return toast('Donne un titre à la tâche', 'error');
    try {
      await post('/api/tasks', { title, courseId: courseId || null, date: day, minutes: Number(minutes) });
      toast('Tâche ajoutée', 'success');
      onClose();
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  return html`<${Modal} title="Nouvelle tâche" subtitle="Tes propres tâches sont gardées quand le plan est reconstruit." onClose=${onClose}
    footer=${html`<button class="btn ghost" onClick=${onClose}>Annuler</button><button class="btn primary" onClick=${save}><${Icon} name="plus" size=${14} /> Ajouter</button>`}>
    <div class="grid two">
      <${Field} label="Quoi ?" wide><input placeholder="ex. Refaire l’exercice 3 de la série 5" value=${title} onInput=${(e) => setTitle(e.target.value)}
        onKeyDown=${(e) => e.key === 'Enter' && save()} /><//>
      <${Field} label="Cours"><select value=${courseId} onChange=${(e) => setCourseId(e.target.value)}>
        <option value="">— aucun</option>${courses.map((c) => html`<option value=${c.id}>${c.name}</option>`)}</select><//>
      <${Field} label="Jour"><input type="date" value=${day} onInput=${(e) => setDay(e.target.value)} /><//>
      <${Field} label="Durée (min)"><input type="number" min="5" step="5" value=${minutes} onInput=${(e) => setMinutes(e.target.value)} /><//>
    </div>
  <//>`;
}
