// Files: every scanned file of the active semester, with manual corrections of course / kind / number.
import { useState } from 'preact/hooks';
import { html, post, toast, useLive, openFile } from '../lib.js';
import { Icon } from '../icons.js';
import { openReader } from './reader.js';

const sizeFmt = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} Ko` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`);

export function FileRow({ f, courses, kinds, onChanged, extra }) {
  const override = (patch) => post('/api/files/override', {
    path: f.path,
    courseId: f.courseId !== f.autoCourseId ? f.courseId : null,
    kind: f.kind !== f.autoKind ? f.kind : null,
    number: f.number !== f.autoNumber ? f.number : null,
    ...patch,
  }).then(onChanged, (e) => toast(e.message, 'error'));
  const showNumber = ['sheet', 'solution', 'slides', 'notes'].includes(f.kind);
  const dir = f.rel.includes('/') ? f.rel.slice(0, f.rel.lastIndexOf('/')) : '';
  return html`<tr class=${f.kind === 'ignored' ? 'ignored' : ''}>
    <td>
      <div class="file-cell" title=${f.path}>
        <span class=${`file-icon ${f.ext === '.pdf' ? 'pdf' : ''}`}><${Icon} name=${f.kind === 'script' ? 'book' : f.kind === 'sheet' || f.kind === 'solution' ? 'sheets' : 'file'} size=${15} /></span>
        <div>
          <div class="file-name">${f.name}</div>
          <div class="file-sub">${[dir, f.pages ? `${f.pages} p.` : f.encrypted ? '🔒 protégé' : null, sizeFmt(f.size)].filter(Boolean).join(' · ')}</div>
          ${(f.duplicate || f.corrected || f.status === 'inbox') && html`<div class="file-badges">
            ${f.status === 'inbox' && html`<span class="badge accent">Nouveau</span>`}
            ${f.duplicate && html`<span class="badge warn" title="Plusieurs fichiers pour le même numéro">Doublon</span>`}
            ${f.corrected && html`<span class="badge" title="Corrigé à la main">Corrigé</span>`}
          </div>`}
        </div>
      </div>
    </td>
    <td><select value=${f.courseId} onChange=${(e) => override({ courseId: e.target.value === f.autoCourseId ? null : e.target.value })}>
      ${courses.map((c) => html`<option value=${c.id}>${c.short}</option>`)}
    </select></td>
    <td><select value=${f.kind} onChange=${(e) => override({ kind: e.target.value === f.autoKind ? null : e.target.value })}>
      ${Object.entries(kinds).map(([k, l]) => html`<option value=${k}>${l}${k === f.autoKind ? ' (auto)' : ''}</option>`)}
    </select></td>
    <td>${showNumber && html`<input type="number" class="num-input" min="0" value=${f.number ?? ''}
      onChange=${(e) => { const n = e.target.value === '' ? null : Number(e.target.value); override({ number: n === f.autoNumber ? null : n }); }} />`}</td>
    <td>
      <div class="row-actions">
        ${f.corrected && html`<button class="icon-btn" title="Revenir au classement automatique" onClick=${() => post('/api/files/override', { path: f.path }).then(onChanged)}><${Icon} name="undo" size=${15} /></button>`}
        ${f.ext === '.pdf' && html`<button class="icon-btn" title="Lire dans le tracker" onClick=${() => openReader(f.path)}><${Icon} name="reader" size=${15} /></button>`}
        <button class="icon-btn local-only" title="Ouvrir avec l’app par défaut" onClick=${() => openFile(f.path)}><${Icon} name="open" size=${15} /></button>
        <button class="icon-btn local-only" title="Montrer dans le Finder" onClick=${() => openFile(f.path, true)}><${Icon} name="finder" size=${15} /></button>
        ${extra}
      </div>
    </td>
  </tr>`;
}

export const TableHead = () => html`<thead><tr><th>Fichier</th><th>Cours</th><th>Type</th><th>N°</th><th></th></tr></thead>`;

export function FilesPage({ meta }) {
  const [data, reload] = useLive('/api/files');
  const [course, setCourse] = useState('');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  if (!data) return html`<div class="page"></div>`;
  const ql = q.toLowerCase();
  const files = data.files.filter((f) => (!course || f.courseId === course) && (!kind || f.kind === kind) && (!ql || f.rel.toLowerCase().includes(ql)));
  const rescan = async () => {
    setBusy(true);
    try { await post('/api/rescan'); toast('Dossiers rescannés', 'success'); } finally { setBusy(false); }
  };
  return html`<div class="page files">
    <header class="page-head">
      <div><h1>Fichiers</h1><p class="muted">${data.files.length} fichiers dans les dossiers de tes cours. Corrige le cours, le type ou le numéro : tes corrections survivent aux rescans.</p></div>
      <button class="btn" disabled=${busy} onClick=${rescan}><${Icon} name="refresh" size=${15} class=${busy ? 'spin' : ''} /> Rescanner</button>
    </header>
    <div class="toolbar">
      <div class="search"><${Icon} name="search" size=${15} /><input type="search" placeholder="Rechercher un fichier…" value=${q} onInput=${(e) => setQ(e.target.value)} /></div>
      <select value=${course} onChange=${(e) => setCourse(e.target.value)}>
        <option value="">Tous les cours</option>
        ${data.courses.map((c) => html`<option value=${c.id}>${c.name}</option>`)}
      </select>
      <select value=${kind} onChange=${(e) => setKind(e.target.value)}>
        <option value="">Tous les types</option>
        ${Object.entries(meta.kindLabels).map(([k, l]) => html`<option value=${k}>${l}</option>`)}
      </select>
    </div>
    ${data.courses.map((c) => {
      const mine = files.filter((f) => f.courseId === c.id);
      if (!mine.length) return null;
      return html`<section class="card table-card" key=${c.id} style=${`--course:${c.color}`}>
        <div class="table-head"><span class="dot-color"></span><h3>${c.name}</h3><span class="badge">${mine.length}</span></div>
        <div class="table-scroll"><table class="file-table">
          <${TableHead} />
          <tbody>${mine.map((f) => html`<${FileRow} key=${f.path} f=${f} courses=${data.courses} kinds=${meta.kindLabels} onChanged=${reload} />`)}</tbody>
        </table></div>
      </section>`;
    })}
    ${files.length === 0 && html`<div class="card empty-state">
      <span class="empty-icon"><${Icon} name=${data.files.length ? 'search' : 'folder'} size=${24} /></span>
      <h3>${data.files.length ? 'Aucun résultat' : 'Aucun fichier pour l’instant'}</h3>
      <p>${data.files.length ? 'Aucun fichier ne correspond à ce filtre.' : 'Choisis les PDF et les dossiers de tes cours dans Réglages.'}</p>
      ${!data.files.length && html`<a class="btn primary" href="#/settings"><${Icon} name="settings" size=${15} /> Ouvrir les réglages</a>`}
    </div>`}
  </div>`;
}
