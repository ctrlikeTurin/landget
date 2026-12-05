// Address checks run before an email is accepted. They catch typos and made-up domains;
// only the emailed code (routes/auth.js) proves the mailbox exists and belongs to the user.
const dns = require('dns');
const { ValidationError } = require('./validate');

const SYNTAX = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/;
const RESERVED = /(^|\.)(example\.(com|net|org)|test|example|invalid|localhost|local)$/;

const defaultResolver = new dns.promises.Resolver({ timeout: 3000, tries: 2 });
const missing = (e) => e.code === 'ENOTFOUND' || e.code === 'ENODATA';

async function canReceiveMail(domain, resolver) {
  try {
    const mx = await resolver.resolveMx(domain);
    // A single empty exchange ("null MX") means the domain refuses all mail.
    if (mx.length) return mx.some((r) => r.exchange && r.exchange !== '.');
  } catch (e) {
    if (e.code === 'ENOTFOUND') return false;
    if (e.code !== 'ENODATA') return true; // DNS trouble: don't block sign-up, the code still has to arrive
  }
  // No MX record: mail falls back to the domain's own address, if it has one.
  try { return (await resolver.resolve4(domain)).length > 0; } catch (e) { return !missing(e); }
}

// Returns the normalised address or throws a 400. Tests skip the network checks unless asked.
async function checkEmail(value, { name = 'Email', strict = process.env.NODE_ENV !== 'test', resolver = defaultResolver } = {}) {
  const s = String(value || '').trim().toLowerCase();
  if (!s) throw new ValidationError(`${name} is required.`);
  const at = s.lastIndexOf('@');
  if (s.length > 200 || at > 64 || !SYNTAX.test(s)) throw new ValidationError(`${name} is not a valid email address.`);
  const domain = s.slice(at + 1);
  if (strict && (RESERVED.test(domain) || !(await canReceiveMail(domain, resolver)))) {
    throw new ValidationError(`${name}: "${domain}" can't receive email. Check the spelling.`);
  }
  return s;
}

module.exports = { checkEmail };
