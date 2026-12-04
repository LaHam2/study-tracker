// Chat conversations with ChatGPT: storage, monthly spend, streaming replies.
import { activeSemester } from './config.js';
import { buildInput, requestBody, costUsd, streamReply, listModels, DEFAULT_INSTRUCTIONS, KNOWN_PRICES } from './openai.js';

export function createChat({ db, store, keyStore }) {
  const q = (sql) => db.prepare(sql);
  const nowIso = () => new Date().toISOString();
  const err = (status, message) => Object.assign(new Error(message), { status });
  const MODEL_RE = /^[\w.\-:]{1,80}$/;
  const cleanModel = (m) => {
    if (m == null || m === '') return null;
    if (!MODEL_RE.test(String(m))) throw err(400, 'nom de modèle invalide');
    return String(m);
  };

  function monthSpend() {
    const d = new Date();
    const start = new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
    const r = q(`SELECT COALESCE(SUM(cost_usd), 0) cost, COALESCE(SUM(input_tokens), 0) inp, COALESCE(SUM(output_tokens), 0) outp,
      COUNT(*) n FROM chat_messages WHERE role = 'assistant' AND created >= ?`).get(start);
    return { costUsd: r.cost, inputTokens: r.inp, outputTokens: r.outp, replies: r.n };
  }

  function status() {
    const c = store.config.chat;
    return { ...keyStore.describe(), model: c.model, reasoningEffort: c.reasoningEffort, monthlyBudgetUsd: c.monthlyBudgetUsd,
      month: monthSpend(), knownPrices: KNOWN_PRICES, prices: c.prices, defaultInstructions: DEFAULT_INSTRUCTIONS, instructions: c.instructions };
  }

  const convOut = (r) => ({ id: r.id, courseId: r.course_id, title: r.title, model: r.model ?? null, created: r.created, updated: r.updated, messages: r.messages });
  const msgOut = (m) => ({ id: m.id, role: m.role, content: m.content, context: m.context ? JSON.parse(m.context) : null, model: m.model,
    inputTokens: m.input_tokens, outputTokens: m.output_tokens, costUsd: m.cost_usd, created: m.created });

  function listConversations() {
    const sem = activeSemester(store.config);
    return q(`SELECT c.*, (SELECT COUNT(*) FROM chat_messages m WHERE m.conversation_id = c.id) messages FROM chat_conversations c
      WHERE c.semester_id IS ? OR c.semester_id IS NULL ORDER BY c.updated DESC LIMIT 300`).all(sem?.id ?? null).map(convOut);
  }

  function getConversation(id) {
    const c = q('SELECT * FROM chat_conversations WHERE id = ?').get(id);
    if (!c) throw err(404, 'conversation introuvable');
    return { ...convOut(c), messages: q('SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY id').all(id).map(msgOut) };
  }

  function createConversation({ courseId = null, title = '', model = null }) {
    const sem = activeSemester(store.config);
    if (courseId && !sem?.courses.some((c) => c.id === courseId)) throw err(400, 'cours inconnu');
    const t = String(title || '').trim().slice(0, 120) || 'Nouvelle conversation';
    const r = q('INSERT INTO chat_conversations (semester_id, course_id, title, model, created, updated) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sem?.id ?? null, courseId, t, cleanModel(model), nowIso(), nowIso());
    return getConversation(Number(r.lastInsertRowid));
  }

  function renameConversation(id, title) {
    q('UPDATE chat_conversations SET title = ? WHERE id = ?').run(String(title || '').trim().slice(0, 120) || 'Conversation', id);
  }
  function setConversationModel(id, model) {
    q('UPDATE chat_conversations SET model = ? WHERE id = ?').run(cleanModel(model), id);
  }
  function deleteConversation(id) {
    q('DELETE FROM chat_conversations WHERE id = ?').run(id);
  }

  async function models() {
    const key = keyStore.get();
    if (!key) throw err(400, 'Ajoute d’abord ta clé API dans Réglages → ChatGPT.');
    return listModels({ apiKey: key });
  }

  /**
   * Send a message and stream the reply. `emit(event, data)` forwards events to the browser.
   * The user message and the reply (even partial, if the stream is interrupted) are saved.
   */
  async function send(id, { content, context = null }, { emit, signal }) {
    const conv = q('SELECT * FROM chat_conversations WHERE id = ?').get(id);
    if (!conv) throw err(404, 'conversation introuvable');
    const text = String(content || '').trim().slice(0, 20000);
    if (!text) throw err(400, 'message vide');
    const key = keyStore.get();
    if (!key) throw err(400, 'Ajoute d’abord ta clé API dans Réglages → ChatGPT.');
    const cfg = store.config.chat;
    const spend = monthSpend();
    if (cfg.monthlyBudgetUsd && spend.costUsd >= cfg.monthlyBudgetUsd) {
      throw err(402, `Budget du mois atteint (${spend.costUsd.toFixed(2)} $ sur ${cfg.monthlyBudgetUsd} $). Augmente-le dans Réglages → ChatGPT.`);
    }
    const ctx = context && typeof context.text === 'string' && context.text.trim()
      ? { type: context.type === 'selection' ? 'selection' : 'page', text: context.text.slice(0, 24000),
          file: String(context.file || '').slice(0, 200) || null, page: Number(context.page) || null }
      : null;

    const userRow = q('INSERT INTO chat_messages (conversation_id, role, content, context, created) VALUES (?, ?, ?, ?, ?)')
      .run(id, 'user', text, ctx ? JSON.stringify(ctx) : null, nowIso());
    const count = q('SELECT COUNT(*) n FROM chat_messages WHERE conversation_id = ?').get(id).n;
    if (count === 1 && (conv.title === 'Nouvelle conversation' || !conv.title)) {
      q('UPDATE chat_conversations SET title = ? WHERE id = ?').run(text.replace(/\s+/g, ' ').slice(0, 70), id);
    }
    emit('user', { id: Number(userRow.lastInsertRowid) });

    const history = q('SELECT role, content, context FROM chat_messages WHERE conversation_id = ? ORDER BY id').all(id)
      .map((m) => ({ role: m.role, content: m.content, context: m.context ? JSON.parse(m.context) : null }));
    const sem = activeSemester(store.config);
    const course = sem?.courses.find((c) => c.id === conv.course_id);
    const instructions = `${cfg.instructions || DEFAULT_INSTRUCTIONS}${course ? `\n\nCours concerné : ${course.name}.` : ''}`;
    const model = conv.model || cfg.model;
    const body = requestBody({ model, instructions, input: buildInput(history), reasoningEffort: cfg.reasoningEffort });

    let partial = '';
    const save = (replyText, usage, model, note) => {
      const cost = costUsd(model, usage, cfg.prices);
      const r = q(`INSERT INTO chat_messages (conversation_id, role, content, model, input_tokens, output_tokens, cost_usd, created)
        VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?)`).run(id, replyText + (note ? `\n\n_${note}_` : ''), model,
        usage?.input_tokens ?? null, usage?.output_tokens ?? null, cost, nowIso());
      q('UPDATE chat_conversations SET updated = ? WHERE id = ?').run(nowIso(), id);
      return msgOut(q('SELECT * FROM chat_messages WHERE id = ?').get(Number(r.lastInsertRowid)));
    };
    try {
      const r = await streamReply({ apiKey: key, body, signal, onDelta: (d) => {
        partial += d;
        emit('delta', { text: d });
      } });
      const note = r.incomplete ? `Réponse coupée (${r.incomplete}).` : null;
      emit('done', { message: save(r.text, r.usage, r.model || model, note), month: monthSpend() });
    } catch (e) {
      if (partial) save(partial, null, model, signal?.aborted ? 'Réponse interrompue.' : 'Réponse interrompue par une erreur.');
      else q('UPDATE chat_conversations SET updated = ? WHERE id = ?').run(nowIso(), id);
      if (!signal?.aborted) emit('error', { message: e.message || 'Erreur' });
    }
  }

  return { status, listConversations, getConversation, createConversation, renameConversation, setConversationModel, deleteConversation, models, send };
}
