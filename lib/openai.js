// ChatGPT through the OpenAI API (Responses API, streamed). The API key stays on this Mac:
// data/secrets/openai.key (permissions 600) or the OPENAI_API_KEY environment variable. It is never sent to the browser.
import fs from 'node:fs';
import path from 'node:path';

// Prices in USD per million tokens (from the OpenAI models page, Dec 2026). Used for cost estimates only;
// a model missing here can get its prices in Settings.
export const KNOWN_PRICES = {
  'gpt-6.2-astra': { input: 8, output: 40 },
  'gpt-6.2-sol': { input: 2, output: 10 },
  'gpt-6.1-terra': { input: 1, output: 5 },
  'gpt-6-luna': { input: 0.1, output: 0.5 },
};
export const DEFAULT_MODEL = 'gpt-6.2-sol';

export const DEFAULT_INSTRUCTIONS = `Tu es un tuteur pour un étudiant en master de mathématiques à l'ETH Zurich.
Réponds en français (garde les termes techniques anglais quand c'est l'usage), de façon précise et rigoureuse.
Écris les formules en LaTeX : $...$ dans le texte, $$...$$ pour les formules centrées.
Quand on te demande de l'aide sur un exercice, commence par un indice ou une idée de preuve, et ne donne la solution complète que si on te la demande.
Si un extrait de cours est fourni, appuie-toi dessus et utilise ses notations.`;

// ---------- key storage ----------
export class KeyStore {
  constructor(dataDir) {
    this.dir = path.join(dataDir, 'secrets');
    this.file = path.join(this.dir, 'openai.key');
  }
  get() {
    if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY.trim();
    try {
      return fs.readFileSync(this.file, 'utf8').trim() || null;
    } catch {
      return null;
    }
  }
  set(key) {
    const k = String(key || '').trim();
    if (!/^sk-[A-Za-z0-9_\-]{16,300}$/.test(k)) throw Object.assign(new Error('Clé invalide (elle commence par « sk- »).'), { status: 400 });
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, k + '\n', { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    fs.chmodSync(this.file, 0o600);
  }
  clear() {
    fs.rmSync(this.file, { force: true });
  }
  /** What the browser may see: only whether a key exists and its last 4 characters. */
  describe() {
    const k = this.get();
    return { hasKey: Boolean(k), hint: k ? `…${k.slice(-4)}` : null, fromEnv: Boolean(process.env.OPENAI_API_KEY) };
  }
}

// ---------- pure helpers ----------
const MAX_CONTEXT_CHARS = 24000;
const MAX_HISTORY_CHARS = 120000;

/** Text of the course excerpt attached to a message (page or selection from the reader). */
export function contextBlock(ctx) {
  if (!ctx || !ctx.text) return '';
  const where = [ctx.file, ctx.page ? `p. ${ctx.page}` : null].filter(Boolean).join(', ');
  const label = ctx.type === 'selection' ? 'Passage sélectionné' : 'Extrait du cours';
  const text = String(ctx.text).slice(0, MAX_CONTEXT_CHARS);
  return `[${label}${where ? ` — ${where}` : ''}]\n${text}\n[Fin de l'extrait]\n\n`;
}

/**
 * Build the Responses API `input` from stored messages (oldest first). Keeps the most recent messages that fit.
 * @param {Array<{role:'user'|'assistant', content:string, context?:object}>} messages
 */
export function buildInput(messages) {
  const items = messages.map((m) => (m.role === 'assistant'
    ? { role: 'assistant', content: m.content }
    : { role: 'user', content: [{ type: 'input_text', text: contextBlock(m.context) + m.content }] }));
  // Drop the oldest turns if the conversation is very long (always keep the last message).
  let total = 0;
  let start = items.length;
  for (let i = items.length - 1; i >= 0; i--) {
    const len = typeof items[i].content === 'string' ? items[i].content.length : items[i].content[0].text.length;
    if (i < items.length - 1 && total + len > MAX_HISTORY_CHARS) break;
    total += len;
    start = i;
  }
  const kept = items.slice(start);
  while (kept.length > 1 && kept[0].role !== 'user') kept.shift();
  return kept;
}

export function requestBody({ model, instructions, input, reasoningEffort }) {
  const body = { model, instructions, input, stream: true, store: false };
  if (reasoningEffort) body.reasoning = { effort: reasoningEffort };
  return body;
}

export function costUsd(model, usage, overrides = {}) {
  const p = overrides[model] || KNOWN_PRICES[model];
  if (!p || !usage) return null;
  return ((usage.input_tokens || 0) * p.input + (usage.output_tokens || 0) * p.output) / 1e6;
}

/** Incremental Server-Sent-Events parser: feed text chunks, get back complete events {event, data}. */
export function createSseParser() {
  let buf = '';
  return (chunk) => {
    buf += chunk;
    const out = [];
    let idx;
    while ((idx = buf.search(/\r?\n\r?\n/)) >= 0) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx).replace(/^\r?\n\r?\n/, '');
      let event = 'message';
      const data = [];
      for (const line of raw.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (data.length) out.push({ event, data: data.join('\n') });
    }
    return out;
  };
}

/** Interpret one Responses API stream event. */
export function interpretEvent(e) {
  let j;
  try {
    j = JSON.parse(e.data);
  } catch {
    return null;
  }
  const type = j.type || e.event;
  if (type === 'response.output_text.delta') return { kind: 'delta', text: j.delta || '' };
  if (type === 'response.completed') return { kind: 'done', usage: j.response?.usage || j.usage || null, model: j.response?.model || null };
  if (type === 'response.incomplete') {
    return { kind: 'done', usage: j.response?.usage || null, model: j.response?.model || null, incomplete: j.response?.incomplete_details?.reason || 'incomplete' };
  }
  if (type === 'response.failed') return { kind: 'error', message: j.response?.error?.message || 'La réponse a échoué.' };
  if (type === 'error') return { kind: 'error', message: j.message || j.error?.message || 'Erreur OpenAI.' };
  return null;
}

/** Human message for a non-2xx answer from OpenAI. */
export function describeHttpError(status, bodyText) {
  let err = {};
  try {
    err = JSON.parse(bodyText).error || {};
  } catch { /* not JSON */ }
  const code = err.code || err.type || '';
  if (status === 401) return 'Clé API refusée par OpenAI : vérifie-la dans Réglages → ChatGPT.';
  if (status === 429 && /quota|credit|billing|spend/.test(code)) return 'Plus de crédits API (ou limite de dépense atteinte) sur ton compte OpenAI.';
  if (status === 429) return 'Trop de requêtes : réessaie dans un instant.';
  if (status === 404) return `Modèle introuvable ou non disponible pour ta clé${err.message ? ` (${err.message})` : ''}.`;
  return err.message ? `OpenAI : ${err.message}` : `Erreur OpenAI (HTTP ${status}).`;
}

/**
 * Stream a reply. Calls onDelta(text) for each chunk; resolves with {text, usage, model}.
 */
export async function streamReply({ apiKey, body, onDelta, signal, baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1' }) {
  const res = await fetch(`${baseUrl}/responses`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw Object.assign(new Error(describeHttpError(res.status, await res.text())), { status: 502 });
  const parse = createSseParser();
  const decoder = new TextDecoder();
  let text = '';
  let result = null;
  for await (const chunk of res.body) {
    for (const ev of parse(decoder.decode(chunk, { stream: true }))) {
      const r = interpretEvent(ev);
      if (!r) continue;
      if (r.kind === 'delta') {
        text += r.text;
        onDelta(r.text);
      } else if (r.kind === 'error') {
        throw Object.assign(new Error(r.message), { status: 502, partial: text });
      } else if (r.kind === 'done') {
        result = r;
      }
    }
  }
  return { text, usage: result?.usage ?? null, model: result?.model ?? body.model, incomplete: result?.incomplete ?? null };
}

export async function listModels({ apiKey, baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1' }) {
  const res = await fetch(`${baseUrl}/models`, { headers: { authorization: `Bearer ${apiKey}` } });
  if (!res.ok) throw Object.assign(new Error(describeHttpError(res.status, await res.text())), { status: 502 });
  const { data = [] } = await res.json();
  return data.map((m) => m.id)
    .filter((id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !/(audio|realtime|tts|transcribe|image|embedding|search|moderation|instruct)/.test(id))
    .sort();
}
