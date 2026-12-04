// Local lock for the Mac app: when data/secrets/app-token.sha256 exists, requests from this Mac need a
// session cookie, which only the Study Tracker app can get (it holds the token in the Keychain and hands it
// over after Touch ID). Without that file the tracker stays open locally, as before.
import fs from 'node:fs';
import crypto from 'node:crypto';

export const COOKIE = 'st_app';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest();

export class AppLock {
  constructor(hashFile, { now = () => Date.now() } = {}) {
    this.hashFile = hashFile;
    this.now = now;
    this.sessions = new Map(); // id -> expiry (ms)
    this.cache = { mtime: -1, hash: null };
  }

  /** Expected token hash, re-read whenever the file changes (reinstalling the app rotates the token). */
  expectedHash() {
    let st;
    try {
      st = fs.statSync(this.hashFile);
    } catch {
      this.cache = { mtime: -1, hash: null };
      return null;
    }
    if (st.mtimeMs !== this.cache.mtime) {
      const hex = fs.readFileSync(this.hashFile, 'utf8').trim().toLowerCase();
      const hash = /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null;
      if (this.cache.hash && (!hash || !hash.equals(this.cache.hash))) this.sessions.clear();
      this.cache = { mtime: st.mtimeMs, hash };
    }
    return this.cache.hash;
  }

  get enabled() {
    return this.expectedHash() !== null || fs.existsSync(this.hashFile); // a broken file locks, it never opens
  }

  checkToken(token) {
    const expected = this.expectedHash();
    if (!expected || typeof token !== 'string' || token.length < 32) return false;
    return crypto.timingSafeEqual(sha256(token), expected);
  }

  createSession() {
    const id = crypto.randomBytes(32).toString('base64url');
    this.sessions.set(id, this.now() + SESSION_TTL_MS);
    return id;
  }

  sessionFrom(cookieHeader) {
    const m = String(cookieHeader || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{20,})`));
    if (!m) return null;
    const exp = this.sessions.get(m[1]);
    if (!exp) return null;
    if (exp < this.now()) {
      this.sessions.delete(m[1]);
      return null;
    }
    return m[1];
  }

  endSession(id) {
    return this.sessions.delete(id);
  }

  static cookie(id) {
    return `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Strict`;
  }

  static clearCookie() {
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
  }
}

export const LOCKED_PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Study Tracker — verrouillé</title><style>
:root{color-scheme:light dark;--bg:#f6f6f8;--fg:#1c1c22;--muted:#6b6b76}
@media (prefers-color-scheme:dark){:root{--bg:#141418;--fg:#ececf1;--muted:#9a9aa6}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:15px/1.5 -apple-system,system-ui,sans-serif}
main{text-align:center;padding:24px;max-width:420px}h1{font-size:20px;margin:12px 0 6px}p{color:var(--muted);margin:0}
.lock{font-size:40px}</style></head><body><main><div class="lock">🔒</div><h1>Study Tracker est verrouillé</h1>
<p>Ouvre l’app <strong>Study Tracker</strong> sur ce Mac et déverrouille-la avec Touch ID.</p></main></body></html>`;
