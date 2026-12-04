// Credits over the whole degree: every logged course by ETH category, checked against the programme regulations.
import { useState } from 'preact/hooks';
import { html, post, toast, useLive } from '../lib.js';
import { Icon } from '../icons.js';
import { Modal } from '../components/modal.js';
import { Field } from '../components/editors.js';

const STATUS = {
  passed: { label: 'Réussi', cls: 'success' },
  enrolled: { label: 'En cours', cls: 'accent' },
  planned: { label: 'Prévu', cls: '' },
  failed: { label: 'Échoué', cls: 'danger' },
};
const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', ','));
const fmtGrade = (g) => g.toFixed(2).replace('.', ',');

export function CreditsPage() {
  const [data] = useLive('/api/credits');
  const [editing, setEditing] = useState(null);
  if (!data) return html`<div class="page"></div>`;
  const { summary, settings, programmes, categories } = data;
  const prog = programmes.find((p) => p.id === settings.programme);
  const ob = summary.obtained;
  const pr = summary.projected;
  const inProgress = pr.counted - ob.counted;
  const toPlan = Math.max(0, prog.total - pr.counted);
  const catById = new Map(categories.map((c) => [c.id, c]));

  const saveSettings = (patch) => post('/api/credits/settings', { ...settings, ...patch }).catch((e) => toast(e.message, 'danger'));
  const remove = async (e) => {
    if (!confirm(`Retirer « ${e.title} » du comptage des crédits ?`)) return;
    await post(`/api/credits/entries/${e.id}/delete`);
    toast('Cours retiré', 'success');
  };
  const nc = ob.notCounted;
  const ncParts = [
    nc.additional && `${fmt(nc.additional)} cr. d’exigences supplémentaires`,
    nc.outside && `${fmt(nc.outside)} cr. hors cursus`,
    nc.otherArea && `${fmt(nc.otherArea)} cr. d’une autre Application Area`,
    nc.gessExtra && `${fmt(nc.gessExtra)} cr. GESS au-delà de 2`,
  ].filter(Boolean);

  return html`<div class="page credits">
    <header class="page-head">
      <div><h1>Crédits</h1><p class="muted">Toute ta scolarité, pas seulement le semestre en cours. Règles du ${prog.name} (${prog.article}).</p></div>
      <button class="btn primary" onClick=${() => setEditing({ status: 'planned', category: 'core_applied', area: settings.applicationArea })}><${Icon} name="plus" size=${15} /> Ajouter un cours</button>
    </header>

    <div class="stats">
      <div class="stat"><div class="stat-top"><span class="stat-icon success"><${Icon} name="check" size=${15} /></span>Crédits obtenus</div>
        <div class="stat-value">${fmt(ob.counted)}<small> / ${prog.total}</small></div>
        <div class="meter stacked"><div style=${`width:${Math.min(100, (ob.counted / prog.total) * 100)}%`}></div><div class="ghost" style=${`width:${Math.min(100, (inProgress / prog.total) * 100)}%`}></div></div></div>
      <div class="stat"><div class="stat-top"><span class="stat-icon"><${Icon} name="clock" size=${15} /></span>En cours et prévus</div>
        <div class="stat-value">${fmt(inProgress)}<small> cr.</small></div><div class="stat-sub">${fmt(pr.counted)} cr. si tout est réussi</div></div>
      <div class="stat"><div class="stat-top"><span class="stat-icon warn"><${Icon} name="target" size=${15} /></span>Encore à planifier</div>
        <div class="stat-value">${fmt(toPlan)}<small> cr.</small></div><div class="stat-sub">${pr.complete ? 'tous les minimums sont couverts' : 'pour 90 cr. et les minimums'}</div></div>
      <div class="stat"><div class="stat-top"><span class="stat-icon"><${Icon} name="trend" size=${15} /></span>Moyenne pondérée</div>
        <div class="stat-value">${ob.average != null ? fmtGrade(ob.average) : '—'}</div><div class="stat-sub">${ob.gradedCredits ? `sur ${fmt(ob.gradedCredits)} cr. notés` : 'aucune note encore'}</div></div>
    </div>

    <div class="credits-grid">
      <section class="card">
        <div class="card-head"><div><h3>Exigences du règlement</h3><p class="muted small">Barre pleine : réussi. Partie claire : en cours ou prévu.</p></div>
          ${ob.complete ? html`<span class="badge success">Diplôme complet</span>` : pr.complete ? html`<span class="badge accent">Complet si tout est réussi</span>` : null}</div>
        <div class="req-list">
          ${ob.requirements.map((r, i) => html`<${ReqRow} r=${r} p=${pr.requirements[i]} />`)}
        </div>
        ${ncParts.length > 0 && html`<p class="hint-line muted small"><${Icon} name="alert" size=${13} /> Hors des 90 crédits : ${ncParts.join(', ')}.</p>`}
      </section>

      <section class="card">
        <div class="card-head"><div><h3>Mon diplôme</h3><p class="muted small">Tu peux changer de Master jusqu’à la demande de diplôme.</p></div></div>
        <div class="grid one">
          <${Field} label="Programme">
            <select value=${settings.programme} onChange=${(e) => saveSettings({ programme: e.target.value })}>
              ${programmes.map((p) => html`<option value=${p.id}>${p.name}</option>`)}
            </select>
          <//>
          ${prog.hasArea && html`<${Field} label="Application Area" hint="Au moins 8 crédits dans une seule Application Area, et un semester paper dans ce domaine.">
            <select value=${settings.applicationArea} onChange=${(e) => saveSettings({ applicationArea: e.target.value })}>
              <option value="">— à choisir —</option>
              ${data.areas.map((a) => html`<option value=${a}>${a}</option>`)}
            </select>
          <//>`}
        </div>
        <div class="sources small muted">
          <b>Sources</b>
          ${data.sources.map((s) => html`<a class="link" href=${s.url} target="_blank" rel="noopener noreferrer">${s.label} <${Icon} name="open" size=${11} /></a>`)}
        </div>
      </section>
    </div>

    ${data.suggestions.length > 0 && html`<section class="card">
      <div class="card-head"><div><h3>Cours du tracker pas encore comptés</h3><p class="muted small">Clique pour indiquer la catégorie et les crédits.</p></div></div>
      <div class="chip-row">
        ${data.suggestions.map((s) => html`<button class="chip suggest" onClick=${() => setEditing({ title: s.title, semester: s.semester, courseId: s.courseId, status: 'enrolled', category: 'core_applied', area: settings.applicationArea })}>
          <${Icon} name="plus" size=${13} /> ${s.title}${s.semester && html`<span class="muted"> · ${s.semester}</span>`}</button>`)}
      </div>
    </section>`}

    <section class="card table-card">
      <div class="table-head"><h3>Mes cours</h3><span class="muted small">${data.entries.length} cours · ${fmt(data.entries.reduce((s, e) => s + e.credits, 0))} cr. inscrits</span></div>
      ${data.entries.length === 0
        ? html`<div class="empty-state"><span class="empty-icon"><${Icon} name="layers" size=${24} /></span><h3>Aucun cours compté</h3>
            <p>Ajoute les cours déjà réussis, ceux de ce semestre et ceux que tu prévois.</p>
            <button class="btn primary" onClick=${() => setEditing({ status: 'passed', category: 'core_applied', area: settings.applicationArea })}><${Icon} name="plus" size=${15} /> Ajouter un cours</button></div>`
        : html`<div class="table-scroll"><table class="file-table credits-table">
            <thead><tr><th>Cours</th><th>Semestre</th><th class="num">ECTS</th><th>Statut</th><th class="num">Note</th><th></th></tr></thead>
            ${categories.filter((c) => data.entries.some((e) => e.category === c.id)).map((c) => {
              const rows = data.entries.filter((e) => e.category === c.id);
              const done = rows.filter((e) => e.status === 'passed').reduce((s, e) => s + e.credits, 0);
              const total = rows.filter((e) => e.status !== 'failed').reduce((s, e) => s + e.credits, 0);
              return html`<tbody>
                <tr class="group-row"><td colspan="6"><b>${c.label}</b><span class="muted small"> · ${fmt(done)} cr. réussis${total > done ? `, ${fmt(total)} avec les prévus` : ''}</span>${c.note && html`<span class="muted small"> · ${c.note}</span>`}</td></tr>
                ${rows.map((e) => html`<tr class=${e.status === 'failed' ? 'ignored' : ''}>
                  <td><div class="cr-title">${e.title}</div>
                    <div class="muted small">${[e.code, e.area && (e.area === settings.applicationArea || !prog.hasArea ? e.area : `${e.area} (autre domaine)`), e.inArea && 'dans l’Application Area', e.note].filter(Boolean).join(' · ')}</div></td>
                  <td class="muted">${e.semester || '—'}</td>
                  <td class="num"><b>${fmt(e.credits)}</b></td>
                  <td><span class=${`badge ${STATUS[e.status].cls}`}>${STATUS[e.status].label}</span></td>
                  <td class="num">${e.grade != null ? fmtGrade(e.grade) : catById.get(e.category)?.passFail && e.status === 'passed' ? html`<span class="muted small">réussi</span>` : html`<span class="muted">—</span>`}</td>
                  <td><div class="row-actions">
                    <button class="icon-btn" title="Modifier" onClick=${() => setEditing(e)}><${Icon} name="pencil" size=${14} /></button>
                    <button class="icon-btn danger" title="Retirer" onClick=${() => remove(e)}><${Icon} name="trash" size=${14} /></button>
                  </div></td>
                </tr>`)}
              </tbody>`;
            })}
          </table></div>`}
    </section>

    ${editing && html`<${EntryForm} entry=${editing} data=${data} onClose=${() => setEditing(null)} />`}
  </div>`;
}

function ReqRow({ r, p, child }) {
  const unit = r.unit === 'count' ? '' : ' cr.';
  const pct = (v) => Math.min(100, (v / Math.max(r.need, 0.0001)) * 100);
  const state = r.ok ? 'ok' : p.ok ? 'planned' : 'missing';
  return html`<div class=${`req ${child ? 'child' : ''} ${state}`}>
    <div class="req-top">
      <span class="req-icon"><${Icon} name=${state === 'ok' ? 'check' : state === 'planned' ? 'clock' : 'alert'} size=${child ? 12 : 14} /></span>
      <span class="req-label">${r.label}${r.warn && html` <span class="badge warn">${r.warn}</span>`}</span>
      <span class="req-num"><b>${fmt(r.have)}</b>${p.have > r.have ? html`<span class="muted"> (+${fmt(p.have - r.have)})</span>` : ''} / ${fmt(r.need)}${unit}</span>
    </div>
    <div class="req-bar"><div class="obt" style=${`width:${pct(r.have)}%`}></div><div class="proj" style=${`width:${Math.max(0, pct(p.have) - pct(r.have))}%`}></div></div>
    ${r.children && html`<div class="req-children">${r.children.map((c, i) => html`<${ReqRow} r=${c} p=${p.children[i]} child />`)}</div>`}
  </div>`;
}

function EntryForm({ entry, data, onClose }) {
  const [e, setE] = useState({ title: '', code: '', credits: '', semester: '', grade: '', note: '', inArea: false, ...entry, grade: entry.grade ?? '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (ev) => setE({ ...e, [k]: ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value });
  const cat = data.categories.find((c) => c.id === e.category);
  const prog = data.programmes.find((p) => p.id === data.settings.programme);
  const save = async (ev) => {
    ev.preventDefault();
    setBusy(true);
    try {
      await post('/api/credits/entries', e);
      toast(entry.id ? 'Cours mis à jour' : 'Cours ajouté', 'success');
      onClose();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setBusy(false);
    }
  };
  return html`<${Modal} title=${entry.id ? 'Modifier le cours' : 'Ajouter un cours'} subtitle="Catégorie et crédits tels qu’indiqués dans le Course Catalogue (VVZ)." onClose=${onClose} width=${580}
    footer=${html`<button class="btn" onClick=${onClose}>Annuler</button><button class="btn primary" form="credit-form" disabled=${busy}>${entry.id ? 'Enregistrer' : 'Ajouter'}</button>`}>
    <form id="credit-form" class="grid two" onSubmit=${save}>
      <${Field} label="Cours" wide><input value=${e.title} onInput=${set('title')} placeholder="ex. Mathematics of Data Science" required /><//>
      <${Field} label="Numéro (facultatif)"><input value=${e.code} onInput=${set('code')} placeholder="401-3620-00L" /><//>
      <${Field} label="Crédits ECTS"><input type="number" min="0.5" max="60" step="0.5" value=${e.credits} onInput=${set('credits')} required /><//>
      <${Field} label="Catégorie" wide hint=${cat?.official}>
        <select value=${e.category} onChange=${set('category')}>
          ${data.categories.map((c) => html`<option value=${c.id}>${c.label}</option>`)}
        </select>
      <//>
      ${e.category === 'application_area' && html`<${Field} label="Application Area" wide hint=${prog.hasArea ? 'Seuls les cours de ton Application Area comptent dans cette catégorie.' : 'Le MSc Mathematics n’a pas d’Application Area : ce cours ne comptera pas.'}>
        <select value=${e.area || ''} onChange=${set('area')}>
          <option value="">— même que mon diplôme —</option>
          ${data.areas.map((a) => html`<option value=${a}>${a}</option>`)}
        </select>
      <//>`}
      ${e.category === 'semester_paper' && html`<label class="check wide-check"><input type="checkbox" checked=${e.inArea} onChange=${set('inArea')} /> Sujet dans mon Application Area (confirmé par le superviseur)</label>`}
      <${Field} label="Semestre"><input value=${e.semester} onInput=${set('semester')} list="credit-semesters" placeholder="ex. HS26" />
        <datalist id="credit-semesters">${data.semesters.map((s) => html`<option value=${s} />`)}</datalist><//>
      <${Field} label="Statut">
        <select value=${e.status} onChange=${set('status')}>
          ${data.statuses.map((s) => html`<option value=${s}>${STATUS[s].label}</option>`)}
        </select>
      <//>
      ${e.status === 'passed' && !cat?.passFail && html`<${Field} label="Note (facultatif)" hint="Échelle ETH, de 1 à 6."><input type="number" min="1" max="6" step="0.25" value=${e.grade} onInput=${set('grade')} /><//>`}
      <${Field} label="Remarque (facultatif)" wide><input value=${e.note} onInput=${set('note')} /><//>
    </form>
  <//>`;
}
