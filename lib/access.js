// Verifies Cloudflare Access JWTs (header Cf-Access-Jwt-Assertion) for requests that arrive through the tunnel.
// Fails closed: if anything is missing or invalid, the request is rejected.
import crypto from 'node:crypto';

const CERT_TTL_MS = 60 * 60 * 1000;

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

/**
 * Pure check of a decoded token's claims.
 * @returns {string|null} error message, or null when valid
 */
export function checkClaims(payload, { aud, issuer, now = Date.now() / 1000, leeway = 60 }) {
  if (!payload || typeof payload !== 'object') return 'bad payload';
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) return 'wrong audience';
  if (payload.iss !== issuer) return 'wrong issuer';
  if (typeof payload.exp !== 'number' || payload.exp + leeway < now) return 'expired';
  if (typeof payload.nbf === 'number' && payload.nbf - leeway > now) return 'not yet valid';
  return null;
}

export class AccessVerifier {
  /** @param {{teamDomain: string, aud: string}} opts  teamDomain like "team.cloudflareaccess.com" */
  constructor({ teamDomain, aud }, fetchImpl = fetch) {
    this.issuer = `https://${teamDomain}`;
    this.certsUrl = `https://${teamDomain}/cdn-cgi/access/certs`;
    this.aud = aud;
    this.fetch = fetchImpl;
    this.keys = new Map();
    this.loadedAt = 0;
  }

  async loadKeys(force = false) {
    if (!force && Date.now() - this.loadedAt < CERT_TTL_MS && this.keys.size) return;
    const res = await this.fetch(this.certsUrl);
    if (!res.ok) throw new Error(`certs HTTP ${res.status}`);
    const { keys } = await res.json();
    this.keys = new Map(keys.map((k) => [k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })]));
    this.loadedAt = Date.now();
  }

  /** Returns the verified payload (with .email) or throws. */
  async verify(token) {
    if (typeof token !== 'string' || token.length > 8192) throw new Error('missing token');
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('malformed token');
    const header = b64urlJson(parts[0]);
    if (header.alg !== 'RS256') throw new Error('unexpected algorithm');
    await this.loadKeys();
    let key = this.keys.get(header.kid);
    if (!key) {
      await this.loadKeys(true); // keys rotate
      key = this.keys.get(header.kid);
    }
    if (!key) throw new Error('unknown key');
    const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
    if (!ok) throw new Error('bad signature');
    const payload = b64urlJson(parts[1]);
    const err = checkClaims(payload, { aud: this.aud, issuer: this.issuer });
    if (err) throw new Error(err);
    return payload;
  }
}
