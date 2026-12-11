// Outgoing email through Brevo's HTTPS API (free hosts often block SMTP ports).
// Without a key: development prints the message to the console, production fails loudly.
const outbox = []; // filled in tests only

const configured = () => !!(process.env.BREVO_API_KEY && process.env.MAIL_FROM);

async function sendMail(to, subject, text) {
  if (process.env.NODE_ENV === 'test') { outbox.push({ to, subject, text }); return; }
  if (!configured()) {
    if (process.env.NODE_ENV === 'production') throw new Error('Email is not configured: set BREVO_API_KEY and MAIL_FROM.');
    console.log(`[mail] to ${to}: ${subject}\n${text}`);
    return;
  }
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sender: { name: 'FarmAnswer', email: process.env.MAIL_FROM }, to: [{ email: to }], subject, textContent: text }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`Brevo ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

module.exports = { sendMail, configured, outbox };
