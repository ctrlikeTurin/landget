// Checks a "Continue with Google" ID token: signed by Google, meant for this site, email verified.
const jwt = require('jsonwebtoken');

const CERTS_URL = 'https://www.googleapis.com/oauth2/v1/certs';
let cache = { at: 0, certs: null };

const clientId = () => String(process.env.GOOGLE_CLIENT_ID || '').trim();

async function certs() {
  if (cache.certs && Date.now() - cache.at < 60 * 60 * 1000) return cache.certs;
  const r = await fetch(CERTS_URL, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Google certificates ${r.status}`);
  cache = { at: Date.now(), certs: await r.json() };
  return cache.certs;
}

async function verify(credential, audience) {
  const decoded = jwt.decode(credential, { complete: true });
  if (!decoded || decoded.header.alg !== 'RS256') throw new Error('Not a Google token');
  const pem = (await certs())[decoded.header.kid];
  if (!pem) throw new Error('Unknown signing key');
  const p = jwt.verify(credential, pem, { algorithms: ['RS256'], audience, issuer: ['accounts.google.com', 'https://accounts.google.com'] });
  if (!p.email || p.email_verified !== true) throw new Error('Google has not verified this email');
  return { email: String(p.email).toLowerCase(), name: String(p.name || '').trim() || String(p.email).split('@')[0] };
}

module.exports = { clientId, verify };
