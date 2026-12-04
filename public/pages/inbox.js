// Inbox: files that appeared after the first scan wait here until confirmed. Confirming a sheet creates a task.
import { html, post, toast, useLive } from '../lib.js';
import { Icon } from '../icons.js';
import { FileRow, TableHead } from './files.js';

export function InboxPage({ meta }) {
  const [data, reload] = useLive('/api/inbox');
  const [filesData] = useLive('/api/files');
  if (!data || !filesData) return html`<div class="page"></div>`;
  const dupes = new Set(filesData.files.filter((f) => f.duplicate).map((f) => f.path));
  const confirm = async (paths) => {
    const r = await post('/api/inbox/confirm', { paths });
    toast(r.tasksCreated.length ? `Confirmé · tâche${r.tasksCreated.length > 1 ? 's' : ''} créée${r.tasksCreated.length > 1 ? 's' : ''} : ${r.tasksCreated.join(', ')}` : 'Confirmé', 'success');
  };
  const dismiss = (paths) => post('/api/inbox/dismiss', { paths }).then(() => toast('Fichier ignoré'));
  return html`<div class="page inbox">
    <header class="page-head">
      <div><h1>Boîte de réception</h1><p class="muted">Les nouveaux fichiers apparus dans tes dossiers. Vérifie leur type puis confirme : une nouvelle série crée automatiquement sa tâche.</p></div>
      ${data.files.length > 1 && html`<button class="btn primary" onClick=${() => confirm(data.files.map((f) => f.path))}><${Icon} name="check" size=${15} /> Tout confirmer</button>`}
    </header>
    ${data.files.length === 0 ? html`<div class="card empty-state">
      <span class="empty-icon"><${Icon} name="inbox" size=${24} /></span>
      <h3>Tout est à jour</h3>
      <p>Les nouveaux fichiers de tes cours apparaîtront ici dès qu’ils arrivent dans tes dossiers.</p>
    </div>` : html`<section class="card table-card">
      <div class="table-scroll"><table class="file-table">
        <${TableHead} />
        <tbody>${data.files.map((f) => html`<${FileRow} key=${f.path} f=${{ ...f, duplicate: dupes.has(f.path) }} courses=${filesData.courses} kinds=${meta.kindLabels} onChanged=${reload}
          extra=${html`<button class="btn small primary" onClick=${() => confirm([f.path])}>Confirmer</button>
            <button class="btn small ghost" title="Ce n’est pas un fichier de cours" onClick=${() => dismiss([f.path])}>Ignorer</button>`} />`)}</tbody>
      </table></div>
    </section>`}
  </div>`;
}
