// Settings: semesters (create / activate / delete) with their courses and routine, general options, ignore lists.
import { useState, useEffect } from 'preact/hooks';
import { html, api, post, toast, fmtDate } from '../lib.js';
import { Icon } from '../icons.js';
import { SemesterEditor, newSemester, newCourse, validateSemester, Field } from '../components/editors.js';
import { SUBJECTS } from './setup.js';

const listToText = (l) => l.join(', ');
const textToList = (t) => t.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

export function SettingsPage({ config: saved, meta, onSaved, initialTab = 'semesters' }) {
  const [config, setConfig] = useState(saved);
  const [selected, setSelected] = useState(saved.activeSemesterId);
  const [tab, setTab] = useState(initialTab);
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(config) !== JSON.stringify(saved);

  useEffect(() => {
    if (!dirty) setConfig(saved);
  }, [saved]);
  useEffect(() => {
    const warn = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const sem = config.semesters.find((s) => s.id === selected);
  const setSem = (next) => setConfig({ ...config, semesters: config.semesters.map((s) => (s.id === next.id ? next : s)) });

  const save = async () => {
    for (const s of config.semesters) {
      const errs = validateSemester(s);
      if (errs.length) {
        setTab('semesters');
        setSelected(s.id);
        return toast(`${s.name || 'Semestre'} : ${errs[0]}`, 'error');
      }
    }
    setSaving(true);
    try {
      const next = await api('/api/config', { method: 'PUT', body: config });
      setConfig(next);
      onSaved(next);
      toast('Réglages enregistrés', 'success');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const createSemester = () => {
    const s = { ...newSemester(), courses: [newCourse(0)] };
    const prev = config.semesters.find((x) => x.id === config.activeSemesterId);
    if (prev) Object.assign(s, { hoursPerDay: prev.hoursPerDay, bufferPercent: prev.bufferPercent, weeklyDaysOff: [...prev.weeklyDaysOff] });
    setConfig({ ...config, semesters: [...config.semesters, s] });
    setSelected(s.id);
  };
  const activate = (id) => setConfig({
    ...config, activeSemesterId: id,
    semesters: config.semesters.map((s) => (s.id === id ? { ...s, archived: false } : s.id === config.activeSemesterId ? { ...s, archived: true } : s)),
  });
  const remove = (id) => {
    const s = config.semesters.find((x) => x.id === id);
    if (!confirm(`Supprimer le semestre « ${s.name || 'sans nom'} » des réglages ?\n\nTes fichiers ne sont pas touchés, et l’historique (temps, progression) reste dans la base de données.`)) return;
    const semesters = config.semesters.filter((x) => x.id !== id);
    const active = config.activeSemesterId === id ? semesters.find((x) => !x.archived)?.id ?? semesters[0]?.id ?? null : config.activeSemesterId;
    setConfig({ ...config, semesters, activeSemesterId: active });
    setSelected(active);
  };

  const setGeneral = (patch) => setConfig({ ...config, ...patch });
  const setDefaults = (k) => (e) => setConfig({ ...config, defaults: { ...config.defaults, [k]: Number(e.target.value) } });
  const setIgnore = (k) => (e) => setConfig({ ...config, ignore: { ...config.ignore, [k]: textToList(e.target.value) } });

  const TABS = [['semesters', 'layers', 'Semestres & cours'], ['general', 'settings', 'Général'], ['chat', 'sparkles', 'ChatGPT'], ['ignore', 'eyeOff', 'Fichiers ignorés']];

  return html`<div class="page settings">
    <header class="page-head"><div>
      <h1>Réglages</h1>
      <p class="muted">Enregistrés dans <code>config.json</code> — la version précédente est gardée dans <code>config.json.bak</code>.</p>
    </div></header>

    <div class="tabs">
      ${TABS.map(([id, icon, label]) => html`<button class=${tab === id ? 'active' : ''} onClick=${() => setTab(id)}><${Icon} name=${icon} size=${15} /> ${label}</button>`)}
    </div>

    ${tab === 'semesters' && html`
      <section class="card">
        <div class="card-head">
          <div><h3>Semestres</h3><p class="muted small">Rendre un semestre actif archive l’ancien. Rien n’est effacé : tu peux le réactiver quand tu veux.</p></div>
          <button class="btn" onClick=${createSemester}><${Icon} name="plus" size=${15} /> Nouveau semestre</button>
        </div>
        <div class="semester-list">
          ${config.semesters.map((s) => html`<div class=${`semester-row ${s.id === selected ? 'selected' : ''}`} key=${s.id} onClick=${() => setSelected(s.id)}>
            <div>
              <div class="title">${s.name || 'Nouveau semestre'}
                ${s.id === config.activeSemesterId ? html`<span class="badge success">Actif</span>` : s.archived ? html`<span class="badge">Archivé</span>` : html`<span class="badge warn">Brouillon</span>`}</div>
              <div class="muted small">${s.courses.length} cours · ${s.startDate ? fmtDate(s.startDate) : '?'} → ${s.endDate ? fmtDate(s.endDate) : '?'}</div>
            </div>
            <div class="row-actions" onClick=${(e) => e.stopPropagation()}>
              ${s.id !== config.activeSemesterId && html`<button class="btn small" onClick=${() => activate(s.id)}>Rendre actif</button>`}
              <button class="icon-btn danger" title="Supprimer" onClick=${() => remove(s.id)}><${Icon} name="trash" size=${15} /></button>
            </div>
          </div>`)}
        </div>
      </section>
      ${sem && html`<h2 class="section-title">${sem.name || 'Nouveau semestre'}
        ${sem.id !== config.activeSemesterId && html`<span class="badge warn">pas le semestre actif</span>`}</h2>
        <${SemesterEditor} key=${sem.id} semester=${sem} onChange=${setSem} home=${meta.home} defaults=${config.defaults} />`}`}

    ${tab === 'general' && html`<section class="card">
      <div class="card-head"><div><h3>Général</h3><p class="muted small">Valeurs par défaut utilisées par le planning.</p></div></div>
      <div class="grid two">
        <${Field} label="Ce que tu étudies">
          <select value=${config.subject} onChange=${(e) => setGeneral({ subject: e.target.value })}>
            <option value="">—</option>
            ${SUBJECTS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}
          </select>
        <//>
        <${Field} label="Pages / heure par défaut" hint="avant que le chrono ait mesuré ton rythme">
          <input type="number" min="0.5" step="0.5" value=${config.defaults.pagesPerHour} onInput=${setDefaults('pagesPerHour')} />
        <//>
        <${Field} label="Max. d’heures d’un même cours par jour" hint="pour que chaque journée mélange 2–3 cours">
          <input type="number" min="0.5" step="0.5" value=${config.defaults.maxCourseHoursPerDay} onInput=${setDefaults('maxCourseHoursPerDay')} />
        <//>
        <${Field} label="Marge par défaut (%)">
          <input type="number" min="0" max="80" value=${config.defaults.bufferPercent} onInput=${setDefaults('bufferPercent')} />
        <//>
        <${Field} label="Port" hint="redémarre le tracker après un changement">
          <input type="number" min="1024" max="65535" value=${config.port} onInput=${(e) => setGeneral({ port: Number(e.target.value) })} />
        <//>
      </div>
    </section>`}

    ${tab === 'chat' && html`<${ChatSettings} chat=${config.chat} onChange=${(chat) => setConfig({ ...config, chat })} />`}

    ${tab === 'ignore' && html`<section class="card">
      <div class="card-head"><div><h3>Fichiers ignorés par le scan</h3><p class="muted small">Séparés par des virgules.</p></div></div>
      <div class="grid">
        <${Field} label="Noms de fichiers" wide><textarea rows="2" value=${listToText(config.ignore.names)} onChange=${setIgnore('names')} /><//>
        <${Field} label="Extensions" wide><textarea rows="2" value=${listToText(config.ignore.extensions)} onChange=${setIgnore('extensions')} /><//>
        <${Field} label="Préfixes (fichiers et dossiers)" wide><textarea rows="1" value=${listToText(config.ignore.prefixes)} onChange=${setIgnore('prefixes')} /><//>
        <${Field} label="Dossiers" wide><textarea rows="1" value=${listToText(config.ignore.dirs)} onChange=${setIgnore('dirs')} /><//>
      </div>
    </section>`}

    ${dirty && html`<div class="sticky-actions">
      <span class="status"><span class="dot warn"></span>Modifications non enregistrées</span>
      <button class="btn ghost" onClick=${() => setConfig(saved)}>Annuler</button>
      <button class="btn primary" disabled=${saving} onClick=${save}><${Icon} name="check" size=${15} /> Enregistrer</button>
    </div>`}
  </div>`;
}

const EFFORT_LABELS = [['', 'Par défaut du modèle'], ['none', 'Aucun'], ['minimal', 'Minimal'], ['low', 'Faible'], ['medium', 'Moyen'], ['high', 'Élevé'], ['xhigh', 'Très élevé']];

function ChatSettings({ chat, onChange }) {
  const [status, setStatus] = useState(null);
  const [key, setKey] = useState('');
  const [models, setModels] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    api('/api/chat/status').then(setStatus);
  }, []);
  const set = (k) => (e) => onChange({ ...chat, [k]: e.target.value });
  const saveKey = async () => {
    try {
      setStatus(await post('/api/chat/key', { key }));
      setKey('');
      toast('Clé enregistrée sur ce Mac', 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const removeKey = async () => {
    if (!confirm('Supprimer la clé API de ce Mac ?')) return;
    setStatus(await post('/api/chat/key', { key: null }));
  };
  const loadModels = async () => {
    setLoading(true);
    try {
      setModels((await api('/api/chat/models')).models);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  };
  const known = status?.knownPrices || {};
  const options = [...new Set([...Object.keys(known), ...(models || []), chat.model])].sort();
  const price = chat.prices?.[chat.model] || null;
  const knownPrice = known[chat.model];
  const setPrice = (k) => (e) => onChange({ ...chat, prices: { ...chat.prices, [chat.model]: { input: 0, output: 0, ...price, [k]: Number(e.target.value) } } });
  return html`
    <section class="card">
      <div class="card-head"><div><h3>Clé API OpenAI</h3>
        <p class="muted small">Le chat utilise tes <b>crédits API</b> (platform.openai.com), pas l’abonnement ChatGPT. La clé est gardée sur ce Mac
          (<code>data/secrets/openai.key</code>, lisible par toi seul) et n’est jamais renvoyée au navigateur. OpenAI est prié de ne pas conserver les conversations (<code>store: false</code>) ; elles restent dans la base du tracker.</p></div></div>
      ${status && (status.hasKey
        ? html`<div class="row-between"><span><span class="badge success">Clé enregistrée</span> <code>${status.hint}</code>${status.fromEnv ? html` <span class="muted small">(variable OPENAI_API_KEY)</span>` : ''}</span>
            ${!status.fromEnv && html`<button class="btn small ghost danger" onClick=${removeKey}><${Icon} name="trash" size=${13} /> Supprimer</button>`}</div>`
        : html`<p class="muted small">Aucune clé pour l’instant.</p>`)}
      <div class="key-row">
        <input type="password" autocomplete="off" spellcheck="false" placeholder=${status?.hasKey ? 'Remplacer par une nouvelle clé (sk-…)' : 'Colle ta clé : sk-…'} value=${key} onInput=${(e) => setKey(e.target.value.trim())} />
        <button class="btn primary" disabled=${!key} onClick=${saveKey}>Enregistrer la clé</button>
      </div>
    </section>

    <section class="card">
      <div class="card-head"><div><h3>Modèle et budget</h3><p class="muted small">Le modèle par défaut des nouvelles conversations. Tu peux en choisir un autre pour chaque conversation, directement dans le chat.</p></div></div>
      <div class="grid two">
        <${Field} label="Modèle par défaut" hint=${knownPrice ? `${knownPrice.input} $ / ${knownPrice.output} $ par million de tokens (entrée / sortie)` : 'prix inconnu : indique-le ci-dessous pour suivre la dépense'}>
          <div class="pair">
            <select value=${chat.model} onChange=${set('model')}>${options.map((m) => html`<option value=${m}>${m}${known[m] ? '' : ''}</option>`)}</select>
            <button class="btn small" disabled=${loading || !status?.hasKey} onClick=${loadModels} title="Lister les modèles disponibles pour ta clé">${loading ? '…' : 'Mes modèles'}</button>
          </div>
        <//>
        <${Field} label="Effort de raisonnement" hint="plus élevé = plus rigoureux, plus lent et plus cher">
          <select value=${chat.reasoningEffort} onChange=${set('reasoningEffort')}>${EFFORT_LABELS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select>
        <//>
        <${Field} label="Budget mensuel ($)" hint="le chat se bloque quand il est atteint ; vide = pas de limite">
          <input type="number" min="0" step="1" placeholder="aucun" value=${chat.monthlyBudgetUsd ?? ''} onInput=${(e) => onChange({ ...chat, monthlyBudgetUsd: e.target.value === '' ? null : Number(e.target.value) })} />
        <//>
        ${!knownPrice && html`<${Field} label=${`Prix de ${chat.model} ($ / million de tokens)`}>
          <div class="pair"><input type="number" min="0" step="0.01" placeholder="entrée" value=${price?.input ?? ''} onInput=${setPrice('input')} />
            <input type="number" min="0" step="0.01" placeholder="sortie" value=${price?.output ?? ''} onInput=${setPrice('output')} /></div>
        <//>`}
      </div>
      ${status && html`<p class="muted small" style="margin-top:14px">Ce mois-ci : <b>${status.month.costUsd.toFixed(2).replace('.', ',')} $</b> · ${status.month.replies} réponses ·
        ${(status.month.inputTokens + status.month.outputTokens).toLocaleString('fr-FR')} tokens. Le montant exact est sur platform.openai.com.</p>`}
    </section>

    <section class="card">
      <div class="card-head"><div><h3>Instructions</h3><p class="muted small">Ce que ChatGPT sait de toi et comment il doit répondre. Vide = instructions par défaut.</p></div>
        ${chat.instructions && html`<button class="btn small ghost" onClick=${() => onChange({ ...chat, instructions: '' })}>Rétablir</button>`}</div>
      <textarea rows="7" placeholder=${status?.defaultInstructions ?? ''} value=${chat.instructions} onInput=${set('instructions')} />
    </section>`;
}
