// App shell: sidebar navigation, hash router, first-run redirect to the setup wizard.
import { render } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import { html, api, post, toast, useLive, startLiveUpdates, Toasts } from './lib.js';
import { Icon } from './icons.js';
import { DashboardPage } from './pages/dashboard.js';
import { FilesPage } from './pages/files.js';
import { InboxPage } from './pages/inbox.js';
import { SettingsPage } from './pages/settings.js';
import { SetupPage } from './pages/setup.js';
import { TodayPage } from './pages/today.js';
import { PlanPage } from './pages/plan.js';
import { TimePage } from './pages/time.js';
import { TimerWidget, StartDialogHost } from './components/timer.js';
import { ReaderPage } from './pages/reader.js';
import { CreditsPage } from './pages/credits.js';
import { ChatPage } from './pages/chat.js';

function useHash() {
  const [hash, setHash] = useState(location.hash || '#/');
  useEffect(() => {
    const on = () => setHash(location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return hash;
}

function useNow(ms = 15000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, []);
  return now;
}

function ago(iso, now) {
  if (!iso) return 'jamais';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  return `il y a ${Math.round(s / 3600)} h`;
}

function Sidebar({ route, dash, meta, courses, open, onClose }) {
  const now = useNow();
  const [scanning, setScanning] = useState(false);
  const inbox = dash?.inboxCount || 0;
  const items = [
    ['#/', 'sun', 'Aujourd’hui'],
    ['#/plan', 'calendar', 'Plan'],
    ['#/forecast', 'trend', 'Prévisions'],
    ['#/courses', 'dashboard', 'Cours'],
    ['#/time', 'clock', 'Temps'],
    ['#/credits', 'award', 'Crédits'],
    ['#/chat', 'sparkles', 'ChatGPT'],
    ['#/inbox', 'inbox', 'Boîte de réception', inbox],
    ['#/files', 'folder', 'Fichiers'],
  ];
  const rescan = async () => {
    setScanning(true);
    try {
      await post('/api/rescan');
      toast('Dossiers rescannés', 'success');
    } finally {
      setScanning(false);
    }
  };
  return html`<aside class=${`sidebar ${open ? 'open' : ''}`} onClick=${(e) => e.target.closest('a') && onClose()}>
    <a class="brand" href="#/">
      <span class="logo"><${Icon} name="cap" size=${18} /></span>
      <span>Study<b>Tracker</b></span>
    </a>

    ${dash?.semester && html`<a class="semester-switch" href="#/settings" title="Changer de semestre">
      <span class="eyebrow">Semestre</span>
      <span class="semester-name">${dash.semester.name}</span>
      <${Icon} name="chevronRight" size=${14} />
    </a>`}

    <div class="timer-slot"><${TimerWidget} courses=${courses} /></div>

    <nav class="nav">
      ${items.map(([href, icon, label, count]) => html`<a href=${href} class=${route === href ? 'active' : ''}>
        <${Icon} name=${icon} size=${17} /><span>${label}</span>
        ${count > 0 && html`<span class="count">${count}</span>`}
      </a>`)}
    </nav>

    <div class="sidebar-foot">
      <button class="scan-status" onClick=${rescan} disabled=${scanning} title="Rescanner maintenant">
        <${Icon} name="refresh" size=${14} class=${scanning ? 'spin' : ''} />
        <span>${scanning ? 'Scan…' : `Scanné ${ago(dash?.scan?.at, now)}`}</span>
      </button>
      <a href="#/settings" class=${`nav-item ${route === '#/settings' ? 'active' : ''}`}>
        <${Icon} name="settings" size=${17} /><span>Réglages</span>
      </a>
      <div class="privacy" title=${meta.remote ? `Connecté via Cloudflare Access${meta.user ? ` : ${meta.user}` : ''}` : ''}><${Icon} name="shield" size=${13} /> ${meta.remote ? 'Accès sécurisé · à distance' : '100 % local · lecture seule'}</div>
    </div>
  </aside>`;
}

function App() {
  const [config, setConfig] = useState(null);
  const [meta, setMeta] = useState(null);
  const [menu, setMenu] = useState(false);
  const [dash] = useLive('/api/dashboard');
  const hash = useHash();

  const loadConfig = () => api('/api/config').then(setConfig);
  useEffect(() => {
    startLiveUpdates();
    loadConfig();
    api('/api/meta').then((m) => {
      document.body.classList.toggle('remote', Boolean(m.remote));
      setMeta(m);
    });
  }, []);
  useEffect(() => window.scrollTo(0, 0), [hash]);

  if (!config || !meta) return html`<div class="boot"><span class="logo big"><${Icon} name="cap" size=${26} /></span></div>`;

  const needsSetup = config.semesters.length === 0;
  if (needsSetup) {
    return html`<div class="setup-shell">
      <${SetupPage} config=${config} meta=${meta} onDone=${() => { loadConfig(); location.hash = '#/'; }} />
      <${Toasts} />
    </div>`;
  }

  const route = hash.split('?')[0];
  const sem = config.semesters.find((s) => s.id === config.activeSemesterId);
  const courses = sem?.courses ?? [];
  if (route === '#/read') {
    const path = new URLSearchParams(hash.split('?')[1] || '').get('path');
    return html`<${ReaderPage} key=${path} path=${path} courses=${courses} />
      <${StartDialogHost} courses=${courses} />
      <${Toasts} />`;
  }
  let page;
  if (route === '#/inbox') page = html`<${InboxPage} meta=${meta} />`;
  else if (route === '#/files') page = html`<${FilesPage} meta=${meta} />`;
  else if (route === '#/settings') page = html`<${SettingsPage} key=${hash} config=${config} meta=${meta} onSaved=${setConfig}
    initialTab=${new URLSearchParams(hash.split('?')[1] || '').get('tab') || 'semesters'} />`;
  else if (route === '#/chat') page = html`<${ChatPage} courses=${courses} />`;
  else if (route === '#/courses') page = html`<${DashboardPage} />`;
  else if (route === '#/plan') page = html`<${PlanPage} key="week" courses=${courses} />`;
  else if (route === '#/forecast') page = html`<${PlanPage} key="forecast" courses=${courses} initialTab="forecast" />`;
  else if (route === '#/time') page = html`<${TimePage} courses=${courses} />`;
  else if (route === '#/credits') page = html`<${CreditsPage} />`;
  else page = html`<${TodayPage} courses=${courses} />`;

  return html`<div class="shell">
    <header class="mobile-bar">
      <button class="icon-btn" onClick=${() => setMenu(!menu)} aria-label="Menu"><${Icon} name="menu" size=${20} /></button>
      <a class="brand" href="#/"><span class="logo"><${Icon} name="cap" size=${16} /></span><span>Study<b>Tracker</b></span></a>
    </header>
    <${Sidebar} route=${route} dash=${dash} meta=${meta} courses=${courses} open=${menu} onClose=${() => setMenu(false)} />
    ${menu && html`<div class="scrim" onClick=${() => setMenu(false)}></div>`}
    <main class="content">${page}</main>
    <${StartDialogHost} courses=${courses} />
    <${Toasts} />
  </div>`;
}

render(html`<${App} />`, document.getElementById('app'));
