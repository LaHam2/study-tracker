// Chat with ChatGPT: message list (Markdown + LaTeX), streaming replies, optional course excerpt attached.
import { useState, useEffect, useRef, useMemo } from 'preact/hooks';
import { html, api, toast, sessionLocked } from '../lib.js';
import { Icon } from '../icons.js';
import { renderMarkdown } from './markdown.js';

// Models offered in the picker: known models + the ones the API key can use (fetched once per page load).
let modelInfo = null;
export function loadModelInfo(force = false) {
  if (modelInfo && !force) return modelInfo;
  modelInfo = (async () => {
    const st = await api('/api/chat/status');
    let fetched = [];
    if (st.hasKey) fetched = await api('/api/chat/models').then((r) => r.models, () => []);
    const prices = { ...st.knownPrices, ...st.prices };
    const ids = [...new Set([...Object.keys(st.knownPrices), ...fetched, st.model])];
    // Known models first (most capable first), then the others alphabetically.
    const known = Object.keys(st.knownPrices);
    ids.sort((a, b) => (known.includes(a) ? known.indexOf(a) : 1e3) - (known.includes(b) ? known.indexOf(b) : 1e3) || a.localeCompare(b));
    return { defaultModel: st.model, ids, prices };
  })();
  return modelInfo;
}

function ModelPicker({ value, onChange }) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    loadModelInfo().then(setInfo, () => {});
  }, []);
  if (!info) return null;
  const label = (id) => {
    const p = info.prices[id];
    return p ? `${id} · ${String(p.input).replace('.', ',')} $ / ${String(p.output).replace('.', ',')} $` : id;
  };
  const ids = value && !info.ids.includes(value) ? [value, ...info.ids] : info.ids;
  return html`<label class="model-picker" title="Modèle de cette conversation (prix par million de tokens : entrée / sortie)">
    <${Icon} name="sparkles" size=${12} />
    <select value=${value || ''} onChange=${(e) => onChange(e.target.value || null)}>
      <option value="">Par défaut (${info.defaultModel})</option>
      ${ids.map((id) => html`<option value=${id}>${label(id)}</option>`)}
    </select>
  </label>`;
}

const fmtCost = (c) => (c == null ? null : c < 0.01 ? '< 0,01 $' : `${c.toFixed(2).replace('.', ',')} $`);

/** POST a message and read the streamed reply (server-sent events in the response body). */
async function sendMessage(convId, body, { onDelta, signal }) {
  const res = await fetch(`/api/chat/conversations/${convId}/send`, {
    method: 'POST', headers: { 'x-tracker': '1', 'content-type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  if (!res.ok || !res.headers.get('content-type')?.includes('text/event-stream')) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.error === 'locked') sessionLocked();
    throw new Error(data.error || res.statusText);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let done = null;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const ev = /^event: (.*)$/m.exec(raw)?.[1];
      const data = JSON.parse(/^data: (.*)$/m.exec(raw)?.[1] || '{}');
      if (ev === 'delta') onDelta(data.text);
      else if (ev === 'done') done = data;
      else if (ev === 'error') throw new Error(data.message);
    }
  }
  return done;
}

function Message({ m, streaming }) {
  const htmlText = useMemo(() => (m.role === 'assistant' ? renderMarkdown(m.content) : null), [m.content, m.role]);
  const copy = () => navigator.clipboard?.writeText(m.content).then(() => toast('Copié'));
  if (m.role === 'user') {
    return html`<div class="msg user">
      ${m.context && html`<div class="msg-context" title=${m.context.text}><${Icon} name="book" size=${12} />
        ${m.context.type === 'selection' ? 'Passage' : 'Page'}${m.context.page ? ` ${m.context.page}` : ''}${m.context.file ? ` · ${m.context.file}` : ''}</div>`}
      <div class="msg-bubble">${m.content}</div>
    </div>`;
  }
  return html`<div class="msg assistant">
    <div class="msg-avatar"><${Icon} name="sparkles" size=${14} /></div>
    <div class="msg-body">
      <div class="md" dangerouslySetInnerHTML=${{ __html: htmlText || (streaming ? '<p class="typing"><span></span><span></span><span></span></p>' : '') }}></div>
      ${!streaming && html`<div class="msg-meta">
        ${m.model && html`<span>${m.model}</span>`}
        ${m.inputTokens != null && html`<span>${m.inputTokens + (m.outputTokens || 0)} tokens</span>`}
        ${fmtCost(m.costUsd) && html`<span>${fmtCost(m.costUsd)}</span>`}
        <button class="link small" onClick=${copy}>Copier</button>
      </div>`}
    </div>
  </div>`;
}

/**
 * @param {object} p
 * @param {number|null} p.conversationId
 * @param {string|null} p.courseId          course for a new conversation
 * @param {object|null} p.attachment        {type:'page'|'selection', text, file, page} to send with the next message
 * @param {Function} p.onClearAttachment
 * @param {Function} p.onConversation       called with the id when a conversation is created
 */
export function ChatView({ conversationId, courseId = null, attachment = null, onClearAttachment, onConversation, compact = false, placeholder }) {
  const [conv, setConv] = useState(null);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(null);
  const [newModel, setNewModel] = useState(null); // model chosen before the conversation exists
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(null);
  const frameRef = useRef(null);

  const createdRef = useRef(null);
  useEffect(() => {
    if (conversationId && conversationId === createdRef.current) return; // just created here: already loaded
    setConv(null);
    if (conversationId) api(`/api/chat/conversations/${conversationId}`).then(setConv, (e) => toast(e.message, 'error'));
  }, [conversationId]);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [conv, streaming]);
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    if (attachment) inputRef.current?.focus();
  }, [attachment]);

  const send = async (e) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || streaming) return;
    let id = conversationId;
    try {
      if (!id) {
        const c = await api('/api/chat/conversations', { method: 'POST', body: { courseId, model: newModel } });
        id = c.id;
        createdRef.current = id;
        setConv(c);
        onConversation?.(id);
      }
      const ctx = attachment;
      setDraft('');
      onClearAttachment?.();
      const userMsg = { id: `u${Date.now()}`, role: 'user', content: text, context: ctx };
      setConv((c) => ({ ...(c || { messages: [] }), messages: [...(c?.messages || []), userMsg] }));
      setStreaming('');
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let acc = '';
      let done = null;
      try {
        done = await sendMessage(id, { content: text, context: ctx }, {
          signal: ctrl.signal,
          onDelta: (d) => {
            acc += d;
            if (!frameRef.current) frameRef.current = requestAnimationFrame(() => { frameRef.current = null; setStreaming(acc); });
          },
        });
      } finally {
        // A screen refresh still pending would show the streamed reply again after it ends.
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      setStreaming(null);
      const fresh = await api(`/api/chat/conversations/${id}`);
      setConv(fresh);
      if (done?.month) window.dispatchEvent(new CustomEvent('tracker-chat-spend', { detail: done.month }));
    } catch (err) {
      setStreaming(null);
      if (err.name !== 'AbortError') toast(err.message, 'error');
      if (id) api(`/api/chat/conversations/${id}`).then(setConv).catch(() => {});
    } finally {
      abortRef.current = null;
    }
  };
  const stop = () => abortRef.current?.abort();
  const onKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) send(e);
  };

  const messages = conv?.messages || [];
  const currentModel = conv?.id ? conv.model : newModel;
  const changeModel = async (m) => {
    if (!conv?.id) return setNewModel(m);
    try {
      const fresh = await api(`/api/chat/conversations/${conv.id}/model`, { method: 'POST', body: { model: m } });
      setConv(fresh);
      toast(`Modèle : ${m || 'par défaut'}`);
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  return html`<div class=${`chat-view ${compact ? 'compact' : ''}`}>
    <div class="chat-list" ref=${listRef}>
      ${messages.length === 0 && streaming == null && html`<div class="chat-empty">
        <span class="empty-icon"><${Icon} name="sparkles" size=${22} /></span>
        <h3>Pose ta question</h3>
        <p class="muted small">Entrée pour envoyer, Maj+Entrée pour aller à la ligne. Les formules s’affichent en LaTeX.
          ${compact ? ' Joins la page ou sélectionne un passage pour que ChatGPT voie ton cours.' : ' Depuis le lecteur PDF, tu peux joindre une page ou un passage.'}</p>
      </div>`}
      ${messages.map((m) => html`<${Message} key=${m.id} m=${m} />`)}
      ${streaming != null && html`<${Message} m=${{ role: 'assistant', content: streaming }} streaming=${true} />`}
    </div>
    <form class="chat-composer" onSubmit=${send}>
      <div class="composer-top">
      <${ModelPicker} value=${currentModel} onChange=${changeModel} />
      ${attachment && html`<div class="attach-chip"><${Icon} name="book" size=${12} />
        <span>${attachment.type === 'selection' ? `Passage (${attachment.text.length} car.)` : `Page ${attachment.page}`} joint${attachment.type === 'selection' ? '' : 'e'}</span>
        <button type="button" class="x" onClick=${onClearAttachment} aria-label="Retirer"><${Icon} name="x" size=${12} /></button></div>`}
      </div>
      <div class="composer-row">
        <textarea ref=${inputRef} rows="1" placeholder=${placeholder || 'Ta question…'}
          value=${draft} onInput=${(e) => { setDraft(e.target.value); e.target.style.height = 'auto'; e.target.style.height = Math.min(200, e.target.scrollHeight) + 'px'; }}
          onKeyDown=${onKey} />
        ${streaming != null
          ? html`<button type="button" class="btn small" onClick=${stop}><${Icon} name="stop" size=${11} /> Stop</button>`
          : html`<button type="submit" class="btn primary small" disabled=${!draft.trim()}><${Icon} name="arrowRight" size=${15} /></button>`}
      </div>
    </form>
  </div>`;
}
