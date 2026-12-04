// ChatGPT page: conversations by course on the left, the conversation on the right.
import { useState, useEffect } from 'preact/hooks';
import { html, api, post, toast, useLive, fmtDate } from '../lib.js';
import { Icon } from '../icons.js';
import { ChatView } from '../components/chat.js';

export function ChatPage({ courses, initialId = null }) {
  const [list, reload] = useLive('/api/chat/conversations');
  const [status, setStatus] = useState(null);
  const [current, setCurrent] = useState(initialId);
  const [viewKey, setViewKey] = useState(0);
  const open = (id) => {
    setCurrent(id);
    setViewKey((k) => k + 1);
  };
  const [courseId, setCourseId] = useState('');
  useEffect(() => {
    api('/api/chat/status').then(setStatus);
    const on = (e) => {
      setStatus((s) => (s ? { ...s, month: e.detail } : s));
      reload(); // the first message gives the conversation its title
    };
    window.addEventListener('tracker-chat-spend', on);
    return () => window.removeEventListener('tracker-chat-spend', on);
  }, []);
  const byId = new Map(courses.map((c) => [c.id, c]));
  const convs = list?.conversations || [];
  const remove = async (id) => {
    if (!confirm('Supprimer cette conversation ?')) return;
    await post(`/api/chat/conversations/${id}/delete`);
    if (current === id) open(null);
    reload();
  };

  if (status && !status.hasKey) {
    return html`<div class="page"><header class="page-head"><div><h1>ChatGPT</h1></div></header>
      <div class="card empty-state"><span class="empty-icon"><${Icon} name="sparkles" size=${24} /></span>
        <h3>Ajoute ta clé API OpenAI</h3>
        <p>Le chat utilise tes crédits API (pas l’abonnement ChatGPT). La clé reste sur ton Mac et n’est jamais envoyée au navigateur.</p>
        <a class="btn primary" href="#/settings?tab=chat"><${Icon} name="settings" size=${15} /> Réglages → ChatGPT</a></div></div>`;
  }

  const budget = status?.monthlyBudgetUsd;
  const spent = status?.month?.costUsd ?? 0;
  return html`<div class="page chat-page">
    <aside class="conv-side">
      <div class="conv-new">
        <select value=${courseId} onChange=${(e) => setCourseId(e.target.value)} title="Cours de la nouvelle conversation">
          <option value="">Sans cours</option>${courses.map((c) => html`<option value=${c.id}>${c.short}</option>`)}
        </select>
        <button class="btn primary small" onClick=${() => open(null)}><${Icon} name="plus" size=${14} /> Nouvelle</button>
      </div>
      <div class="conv-list">
        ${convs.length === 0 && html`<p class="muted small" style="padding:8px">Aucune conversation.</p>`}
        ${convs.map((c) => html`<div key=${c.id} class=${`conv-item ${current === c.id ? 'on' : ''}`} style=${`--course:${byId.get(c.courseId)?.color ?? 'var(--faint)'}`}
          onClick=${() => open(c.id)}>
          <span class="dot-color"></span>
          <div class="conv-text"><div class="conv-title">${c.title}</div>
            <div class="muted small">${byId.get(c.courseId)?.short ?? 'Général'} · ${fmtDate(c.updated.slice(0, 10), { day: 'numeric', month: 'short' })}</div></div>
          <button class="icon-btn danger conv-del" title="Supprimer" onClick=${(e) => { e.stopPropagation(); remove(c.id); }}><${Icon} name="trash" size=${13} /></button>
        </div>`)}
      </div>
      ${status && html`<div class="conv-foot small">
        <div><b>${status.model}</b></div>
        <div class="muted">Ce mois : ${spent.toFixed(2).replace('.', ',')} $${budget ? ` / ${budget} $` : ''} · ${status.month.replies} réponses</div>
        ${budget ? html`<div class="meter ${spent / budget > 0.8 ? 'over' : ''}"><div style=${`width:${Math.min(100, (spent / budget) * 100)}%`}></div></div>` : ''}
      </div>`}
    </aside>
    <section class="conv-main">
      <${ChatView} key=${viewKey} conversationId=${current} courseId=${courseId || null}
        onConversation=${(id) => { setCurrent(id); reload(); }} />
    </section>
  </div>`;
}
