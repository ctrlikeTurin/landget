// Outgoing email through Brevo's HTTPS API (free hosts often block SMTP ports).
// Without a key: development prints the message to the console, production fails loudly.
const outbox = [];

const GREEN = '#1d7a37';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

// Turns the plain-text body into a branded HTML email. A paragraph that is only a link becomes a button
// (labelled opts.cta); opts.code shows a verification code in a box; quoted paragraphs become a quote.
function render(subject, text, opts = {}) {
  const parts = String(text).trim().split(/\n\s*\n/);
  const blocks = [];
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    const lines = p.split('\n');
    const link = lines.find((l) => /^https?:\/\/\S+$/.test(l.trim()));
    const before = lines.filter((l) => l !== link).join('<br>');
    if (link) {
      const url = link.trim();
      if (lines.length > 1) blocks.push(`<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#1c2a21">${lines.filter((l) => l !== link).map(esc).join('<br>')}</p>`);
      blocks.push(`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 8px"><tr><td style="background:${GREEN};border-radius:8px"><a href="${esc(url)}" style="display:inline-block;padding:13px 26px;font:600 16px ${FONT};color:#ffffff;text-decoration:none">${esc(opts.cta || 'Open FarmAnswer')}</a></td></tr></table>`);
      blocks.push(`<p style="margin:0 0 20px;font-size:13px;line-height:1.5;color:#6b7a70">Button not working? Copy this address into your browser:<br><a href="${esc(url)}" style="color:${GREEN};word-break:break-all">${esc(url)}</a></p>`);
    } else if (/^["“]/.test(p)) {
      blocks.push(`<div style="margin:0 0 18px;padding:12px 16px;border-left:4px solid ${GREEN};background:#f1f7f3;border-radius:0 8px 8px 0;font-size:16px;line-height:1.55;color:#1c2a21">${lines.map(esc).join('<br>')}</div>`);
    } else if (/^(If you didn['’]t|You get this|It expires)/.test(p) && blocks.length) {
      blocks.push(`<p style="margin:18px 0 0;padding-top:16px;border-top:1px solid #e3ebe5;font-size:13px;line-height:1.5;color:#6b7a70">${lines.map(esc).join('<br>')}</p>`);
    } else {
      void before;
      blocks.push(`<p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:#1c2a21">${lines.map(esc).join('<br>')}</p>`);
    }
  }
  if (opts.code) {
    const i = blocks.findIndex((b) => b.includes(esc(opts.code)));
    const box = `<div style="margin:6px 0 20px;padding:18px;text-align:center;background:#f1f7f3;border:1px solid #d5e5da;border-radius:12px;font:700 34px 'Courier New',monospace;letter-spacing:10px;color:${GREEN}">${esc(opts.code)}</div>`;
    if (i >= 0) blocks.splice(i, 1, `<p style="margin:0 0 8px;font-size:16px;line-height:1.55;color:#1c2a21">Enter this code on FarmAnswer to confirm your email:</p>`, box);
    else blocks.unshift(box);
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f6f4">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(opts.preheader || subject)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f6f4"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;font-family:${FONT}">
<tr><td style="padding:0 4px 16px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="width:34px;height:34px">${process.env.APP_URL ? `<img src="${esc(String(process.env.APP_URL).replace(/\/+$/, ''))}/icons/icon-192.png" width="34" height="34" alt="FarmAnswer" style="display:block;border:0;border-radius:9px">` : `<div style="width:34px;height:34px;background:${GREEN};border-radius:9px;text-align:center;font:700 19px/34px ${FONT};color:#ffffff">F</div>`}</td>
<td style="padding-left:10px;font:700 20px ${FONT};color:#1c2a21">FarmAnswer</td></tr></table></td></tr>
<tr><td style="background:#ffffff;border:1px solid #e3ebe5;border-radius:14px;padding:30px 28px">
<h1 style="margin:0 0 18px;font:700 22px/1.3 ${FONT};color:#1c2a21">${esc(subject)}</h1>
${blocks.join('\n')}
</td></tr>
<tr><td style="padding:16px 8px;text-align:center;font-size:12px;line-height:1.5;color:#8a978e">FarmAnswer · Land to lease, buy or farm in partnership in Kenya</td></tr>
</table></td></tr></table></body></html>`;
}
 // filled in tests only

const configured = () => !!(process.env.BREVO_API_KEY && process.env.MAIL_FROM);

async function sendMail(to, subject, text, opts = {}) {
  const html = render(subject, text, opts);
  if (process.env.NODE_ENV === 'test') { outbox.push({ to, subject, text, html }); return; }
  if (!configured()) {
    if (process.env.NODE_ENV === 'production') throw new Error('Email is not configured: set BREVO_API_KEY and MAIL_FROM.');
    console.log(`[mail] to ${to}: ${subject}\n${text}`);
    return;
  }
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sender: { name: 'FarmAnswer', email: process.env.MAIL_FROM }, to: [{ email: to }], subject, textContent: text, htmlContent: html }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`Brevo ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

module.exports = { sendMail, configured, outbox, render };
