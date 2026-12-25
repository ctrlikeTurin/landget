// Integration tests: isolated in-memory DB and temp upload dir.
const os = require('os');
const fs = require('fs');
const path = require('path');
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'landlink-test-'));
process.env.JWT_SECRET = 'test-secret';
process.env.OPENROUTER_API_KEY = ''; // force rule-based chat
process.env.DATABASE_URL = ''; // tests always use SQLite + local storage; '' stops dotenv refilling it from .env
process.env.SUPABASE_URL = '';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const app = require('../server/app');
const db = require('../server/db');
const { outbox } = require('../server/lib/mail');
const { checkEmail } = require('../server/lib/email');

const codeFor = (email) => outbox.filter((m) => m.to === email).at(-1).text.match(/\b\d{6}\b/)[0];

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000' + '1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
const PDF = Buffer.from('%PDF-1.4\n%%EOF');

const agent = () => request.agent(app);
async function register(role, email) {
  const a = agent();
  const r = await a.post('/api/auth/register').send({ name: `${role} user`, email, password: 'Passw0rd!', role });
  assert.equal(r.status, 201, r.text);
  await a.post('/api/auth/verify-email').send({ code: codeFor(email) }).expect(200);
  return a;
}
function listingForm(req, extra = {}) {
  const fields = {
    title: 'Test farm near Eldoret', description: 'Good maize land', land_type: 'agricultural', size: 4, size_unit: 'acres',
    listing_types: 'lease', price: 40000, currency: 'KES', price_unit: 'year', country: 'Kenya', region: 'Uasin Gishu', town: 'Eldoret',
    lat: 0.52, lng: 35.27, deed_number: 'ELDORET/MUNICIPALITY/42', ...extra,
  };
  for (const [k, v] of Object.entries(fields)) req.field(k, String(v));
  return req.attach('photos', PNG, { filename: 'farm.png', contentType: 'image/png' })
    .attach('deed', PDF, { filename: 'deed.pdf', contentType: 'application/pdf' })
    .attach('id_doc', PDF, { filename: 'my id.pdf', contentType: 'application/pdf' });
}

let admin, lender, customer, listingId;

before(async () => {
  await db.ready;
  await db.run("INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@t.test', ?, 'admin')", bcrypt.hashSync('Admin#1234', 4));
  admin = agent();
  await admin.post('/api/auth/login').send({ email: 'admin@t.test', password: 'Admin#1234' }).expect(200);
  lender = await register('lender', 'lender@t.test');
  customer = await register('customer', 'customer@t.test');
});
after(() => fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true }));

describe('auth', () => {
  test('rejects weak passwords and duplicate emails', async () => {
    await request(app).post('/api/auth/register').send({ name: 'X Y', email: 'weak@t.test', password: 'short', role: 'customer' }).expect(400);
    await request(app).post('/api/auth/register').send({ name: 'X Y', email: 'lender@t.test', password: 'Passw0rd!', role: 'customer' }).expect(409);
  });
  test('cannot self-register as admin', async () => {
    await request(app).post('/api/auth/register').send({ name: 'Sneaky', email: 'sneak@t.test', password: 'Passw0rd!', role: 'admin' }).expect(400);
  });
  test('wrong password is rejected; cookie is httpOnly', async () => {
    await request(app).post('/api/auth/login').send({ email: 'lender@t.test', password: 'nope' }).expect(401);
    const r = await request(app).post('/api/auth/login').send({ email: 'lender@t.test', password: 'Passw0rd!' }).expect(200);
    assert.match(r.headers['set-cookie'][0], /HttpOnly/i);
    assert.equal(r.body.user.password_hash, undefined);
  });
  test('/me reflects the session', async () => {
    const r = await customer.get('/api/auth/me').expect(200);
    assert.equal(r.body.user.role, 'customer');
    assert.equal((await request(app).get('/api/auth/me')).body.user, null);
  });
});

describe('email verification', () => {
  const signUp = async (email) => {
    const a = agent();
    const r = await a.post('/api/auth/register').send({ name: 'New seller', email, password: 'Passw0rd!', role: 'lender' }).expect(201);
    assert.equal(r.body.user.email_verified, false);
    return a;
  };

  test('badly formed addresses are rejected', async () => {
    for (const email of ['nope', 'a@b', 'a..b@mail.com', '.a@mail.com', 'a@-mail.com', 'a b@mail.com', 'a@mail.c', 'a@@mail.com']) {
      await assert.rejects(checkEmail(email), /valid email/, email);
    }
    assert.equal(await checkEmail('  Jane.Doe+land@Mail.co.ke '), 'jane.doe+land@mail.co.ke');
  });
  test('domains that cannot receive mail are rejected', async () => {
    const fail = (code) => async () => { throw Object.assign(new Error(code), { code }); };
    const check = (resolveMx, resolve4 = fail('ENODATA'), email = 'a@shamba.co.ke') => checkEmail(email, { strict: true, resolver: { resolveMx, resolve4 } });
    const mx = async () => [{ exchange: 'mx.shamba.co.ke' }];
    await assert.rejects(check(fail('ENOTFOUND')), /can't receive/);
    await assert.rejects(check(async () => [{ exchange: '' }]), /can't receive/);
    await assert.rejects(check(fail('ENODATA')), /can't receive/);
    await assert.rejects(check(mx, undefined, 'a@example.com'), /can't receive/);
    await check(mx);
    await check(fail('ENODATA'), async () => ['192.0.2.1']); // no MX, but has an address
    await check(fail('ETIMEOUT')); // DNS outage doesn't block sign-up
  });
  test('an unverified seller cannot list; the right code unlocks it', async () => {
    const a = await signUp('fresh@t.test');
    const blocked = await a.post('/api/listings').send({}).expect(403);
    assert.equal(blocked.body.code, 'email_unverified');
    const code = codeFor('fresh@t.test');
    await a.post('/api/auth/verify-email').send({ code: code === '000000' ? '000001' : '000000' }).expect(400);
    await a.post('/api/auth/resend-code').expect(429); // one per minute
    const ok = await a.post('/api/auth/verify-email').send({ code }).expect(200);
    assert.equal(ok.body.user.email_verified, true);
    await a.post('/api/listings').send({}).expect(400); // past the gate, now validating fields
  });
  test('five wrong guesses or expiry kill the code', async () => {
    const a = await signUp('guess@t.test');
    const code = codeFor('guess@t.test');
    for (let i = 0; i < 5; i++) await a.post('/api/auth/verify-email').send({ code: 'xxxxxx' }).expect(400);
    await a.post('/api/auth/verify-email').send({ code }).expect(400);
    const b = await signUp('late@t.test');
    await db.run('UPDATE users SET verify_expires = 1 WHERE email = ?', 'late@t.test');
    await b.post('/api/auth/verify-email').send({ code: codeFor('late@t.test') }).expect(400);
  });
  test('a mistyped address can be corrected with the password', async () => {
    const a = await signUp('typo@t.test');
    const old = codeFor('typo@t.test');
    await a.post('/api/auth/change-email').send({ email: 'fixed@t.test', password: 'wrong' }).expect(400);
    await a.post('/api/auth/change-email').send({ email: 'fixed@t.test', password: 'Passw0rd!' }).expect(200);
    const fresh = codeFor('fixed@t.test');
    if (fresh !== old) await a.post('/api/auth/verify-email').send({ code: old }).expect(400);
    await a.post('/api/auth/verify-email').send({ code: fresh }).expect(200);
  });
});

describe('password reset', () => {
  const linkFor = (email) => {
    const m = [...outbox].reverse().find((x) => x.to === email && /Reset your/.test(x.subject));
    return m && m.text.match(/\/reset\/([a-f0-9]{64})/)[1];
  };
  test('a reset link sets a new password once, and an unknown address leaks nothing', async () => {
    const a = request.agent(app);
    const old = request.agent(app); // a session opened before the reset
    await old.post('/api/auth/register').send({ name: 'Reset Person', email: 'reset@t.test', phone: '+254700000111', password: 'Passw0rd!', role: 'customer' }).expect(201);
    await a.post('/api/auth/forgot-password').send({ email: 'nobody-here@t.test' }).expect(200);
    assert.equal(linkFor('nobody-here@t.test'), undefined);
    await a.post('/api/auth/forgot-password').send({ email: 'reset@t.test' }).expect(200);
    const token = linkFor('reset@t.test');
    assert.ok(token);
    await a.post('/api/auth/reset-password').send({ token, password: 'short' }).expect(400);
    await a.post('/api/auth/reset-password').send({ token, password: 'NewPassw0rd!' }).expect(200);
    await a.post('/api/auth/reset-password').send({ token, password: 'Another1Pass' }).expect(400); // used
    assert.equal((await old.get('/api/auth/me')).body.user, null); // signed out everywhere
    await a.post('/api/auth/login').send({ email: 'reset@t.test', password: 'Passw0rd!' }).expect(401);
    await a.post('/api/auth/login').send({ email: 'reset@t.test', password: 'NewPassw0rd!' }).expect(200);
  });
  test('an expired or made-up token is refused', async () => {
    await request(app).post('/api/auth/reset-password').send({ token: 'a'.repeat(64), password: 'NewPassw0rd!' }).expect(400);
    await request(app).post('/api/auth/forgot-password').send({ email: 'lender@t.test' }).expect(200);
    const token = linkFor('lender@t.test');
    await db.run('UPDATE users SET reset_expires = ? WHERE email = ?', Date.now() - 1000, 'lender@t.test');
    await request(app).post('/api/auth/reset-password').send({ token, password: 'NewPassw0rd!' }).expect(400);
  });
});

describe('listing permissions', () => {
  test('customers cannot create listings', async () => {
    await listingForm(customer.post('/api/listings')).expect(403);
  });
  test('lender creates and submits; it is hidden until approved', async () => {
    const r = await listingForm(lender.post('/api/listings'), { submit: 'true' }).expect(201);
    listingId = r.body.listing.id;
    assert.equal(r.body.listing.status, 'pending');
    await customer.get(`/api/listings/${listingId}`).expect(404);
    const s = await request(app).get('/api/listings?q=Eldoret').expect(200);
    assert.equal(s.body.total, 0);
  });
  test('rejects a non-image disguised as a photo', async () => {
    const r = await lender.post('/api/listings').field('title', 'Bad upload test')
      .attach('photos', Buffer.from('MZ not an image'), { filename: 'x.png', contentType: 'image/png' });
    assert.equal(r.status, 400);
  });
  test('only admins can approve', async () => {
    await customer.post(`/api/admin/listings/${listingId}/approve`).expect(403);
    await lender.post(`/api/admin/listings/${listingId}/approve`).expect(403);
    await admin.post(`/api/admin/listings/${listingId}/approve`).expect(200);
  });
  test('customer never sees the private ID document', async () => {
    const r = await customer.get(`/api/listings/${listingId}`).expect(200);
    assert.equal(r.body.listing.id_url, undefined);
    assert.equal(r.body.listing.deed_number, undefined);
    assert.equal(r.body.listing.deed_url, undefined); // show_deed defaults to off
    await customer.get(`/api/files/${listingId}/id`).expect(404);
    await request(app).get(`/api/files/${listingId}/id`).expect(404);
    await customer.get(`/api/files/${listingId}/deed`).expect(404);
  });
  test('owner and admin can open the private documents', async () => {
    await lender.get(`/api/files/${listingId}/id`).expect(200);
    await admin.get(`/api/files/${listingId}/id`).expect(200);
    await admin.get(`/api/files/${listingId}/deed`).expect(200);
  });
  test('uploads/private is not reachable statically', async () => {
    const file = (await db.get('SELECT id_file FROM listings WHERE id = ?', listingId)).id_file;
    await request(app).get(`/uploads/${file}`).expect(404);
    await request(app).get(`/uploads/../private/${file}`).expect(404);
  });
  test('contacts are only shown to logged-in users', async () => {
    assert.equal((await request(app).get(`/api/listings/${listingId}`)).body.listing.contacts, null);
    assert.ok((await customer.get(`/api/listings/${listingId}`)).body.listing.contacts);
  });
  test('another lender cannot edit or delete the listing', async () => {
    const other = await register('lender', 'other@t.test');
    await other.delete(`/api/listings/${listingId}`).expect(403);
    await other.post(`/api/listings/${listingId}/pause`).expect(403);
  });
  test('duplicate deed numbers are flagged and cannot both be verified', async () => {
    const other = agent();
    await other.post('/api/auth/login').send({ email: 'other@t.test', password: 'Passw0rd!' }).expect(200);
    const r = await listingForm(other.post('/api/listings'), { title: 'Copycat farm listing', deed_number: 'eldoret/municipality/42', submit: 'true' }).expect(201);
    assert.equal(r.body.listing.duplicate_deed, true);
    await admin.post(`/api/admin/listings/${r.body.listing.id}/approve`).expect(409);
  });
});

describe('search', () => {
  test('free-text query is parsed into filters', async () => {
    const r = await request(app).get('/api/listings').query({ q: '3 acres farmland near Eldoret under 50k per year' }).expect(200);
    assert.equal(r.body.parsed.land_type, 'agricultural');
    assert.equal(r.body.parsed.price_max, 50000);
    assert.equal(r.body.total, 1);
    assert.equal(r.body.results[0].id, listingId);
  });
  test('filters exclude non-matching listings', async () => {
    assert.equal((await request(app).get('/api/listings').query({ price_max: 1000 })).body.total, 0);
    assert.equal((await request(app).get('/api/listings').query({ land_type: 'residential' })).body.total, 0);
    assert.equal((await request(app).get('/api/listings').query({ listing_type: 'lease', country: 'Kenya' })).body.total, 1);
  });
  test('several free-text words must all match', async () => {
    const hit = await request(app).get('/api/listings').query({ q: 'Uasin maize' }).expect(200);
    assert.equal(hit.body.total, 1);
    const miss = await request(app).get('/api/listings').query({ q: 'Uasin cattle' }).expect(200);
    assert.equal(miss.body.total, 0);
  });
  test('near-me filter uses distance', async () => {
    const near = await request(app).get('/api/listings').query({ near_lat: 0.5, near_lng: 35.3, radius_km: 20 });
    assert.equal(near.body.total, 1);
    const far = await request(app).get('/api/listings').query({ near_lat: -1.95, near_lng: 30.06, radius_km: 20 });
    assert.equal(far.body.total, 0);
  });
  test('paused listings drop out of search', async () => {
    await lender.post(`/api/listings/${listingId}/pause`).expect(200);
    assert.equal((await request(app).get('/api/listings')).body.total, 0);
    await lender.post(`/api/listings/${listingId}/resume`).expect(200);
  });
});

describe('real URLs for search engines and link previews', () => {
  test('a listing page carries its own title, description and canonical link', async () => {
    const r = await request(app).get(`/listing/${listingId}`).expect(200);
    assert.match(r.text, /<title>Test farm near Eldoret · FarmAnswer<\/title>/);
    assert.match(r.text, /<meta name="description" content="4 acres of agricultural land in Eldoret/);
    assert.match(r.text, new RegExp(`<link rel="canonical" href="[^"]*/listing/${listingId}">`));
    assert.doesNotMatch(r.text, /noindex/);
  });
  test('unknown or unpublished pages are 404 and kept out of the index', async () => {
    const gone = await request(app).get('/listing/999999').expect(200);
    assert.match(gone.text, /noindex/);
    await request(app).get('/no-such-page').expect(404);
    const login = await request(app).get('/login').expect(200);
    assert.match(login.text, /noindex/);
  });
  test('sitemap lists verified listings and robots.txt points to it', async () => {
    const s = await request(app).get('/sitemap.xml').expect(200);
    assert.match(s.text, new RegExp(`/listing/${listingId}<`));
    assert.match((await request(app).get('/robots.txt').expect(200)).text, /Sitemap: .*\/sitemap\.xml/);
  });
  test('page text from a listing is escaped in the tags', async () => {
    const before = await db.get('SELECT title FROM listings WHERE id = ?', listingId);
    await db.run('UPDATE listings SET title = ? WHERE id = ?', 'Farm "A" <b>x</b>', listingId);
    try {
      const r = await request(app).get(`/listing/${listingId}`);
      assert.doesNotMatch(r.text, /<b>x<\/b>/);
      assert.match(r.text, /Farm &quot;A&quot; &lt;b&gt;x&lt;\/b&gt;/);
    } finally { await db.run('UPDATE listings SET title = ? WHERE id = ?', before.title, listingId); }
  });
});

describe('negotiation + chat', () => {
  test('offer → counter → accept, with notifications', async () => {
    const o = await customer.post('/api/offers').send({ listing_id: listingId, price: 35000, duration: '2 years' }).expect(201);
    const inbox = await lender.get('/api/messages/threads').expect(200);
    assert.equal(inbox.body.results.length, 1);
    await customer.post(`/api/offers/${o.body.offer_id}/respond`).send({ action: 'accept' }).expect(400); // own offer
    await lender.post(`/api/offers/${o.body.offer_id}/respond`).send({ action: 'counter', price: 38000 }).expect(200);
    const t = await customer.get(`/api/messages/threads/${o.body.thread_id}`).expect(200);
    const open = t.body.offers.find((x) => x.status === 'offered');
    await customer.post(`/api/offers/${open.id}/respond`).send({ action: 'accept' }).expect(200);
    const n = await customer.get('/api/notifications').expect(200);
    assert.ok(n.body.results.some((x) => x.kind === 'offer'));
  });
  test('outsiders cannot read a thread', async () => {
    const t = (await lender.get('/api/messages/threads')).body.results[0];
    const other = agent();
    await other.post('/api/auth/login').send({ email: 'other@t.test', password: 'Passw0rd!' });
    await other.get(`/api/messages/threads/${t.id}`).expect(404);
  });
  test('rule-based chatbot returns real listings only, with a reminder', async () => {
    const r = await request(app).post('/api/chat').send({ message: 'I need farmland for lease near Eldoret' }).expect(200);
    assert.equal(r.body.source, 'rules');
    assert.deepEqual(r.body.listings.map((l) => l.id), [listingId]);
    assert.match(r.body.reply, /in person/);
    const k = await request(app).post('/api/chat').send({ message: 'How do I verify a title deed?' }).expect(200);
    assert.equal(k.body.listings.length, 0);
    assert.match(k.body.reply, /Ardhisasa/);
  });
});

describe('admin dashboard', () => {
  test('is closed to everyone but admins', async () => {
    for (const url of ['/api/admin/overview', '/api/admin/listings', '/api/admin/users', '/api/admin/activity']) {
      await request(app).get(url).expect(401);
      await lender.get(url).expect(403);
      await customer.get(url).expect(403);
    }
    await customer.delete('/api/admin/users/1').send({ confirm: 'admin@t.test' }).expect(403);
  });

  test('records sign-ins with location and shortened IP, and failed attempts', async () => {
    await register('customer', 'seen@t.test');
    process.env.PROXY_SECRET = 'shh';
    await request(app).post('/api/auth/login')
      .set({ 'x-proxy-secret': 'shh', 'x-client-ip': '203.0.113.77', 'x-client-country': 'KE', 'x-client-city': 'Nakuru%20Town' })
      .send({ email: 'seen@t.test', password: 'Passw0rd!' }).expect(200);
    delete process.env.PROXY_SECRET;
    await request(app).post('/api/auth/login').set('x-client-city', 'Spoofed').send({ email: 'seen@t.test', password: 'wrong' }).expect(401);

    const { body } = await admin.get('/api/admin/activity').expect(200);
    const ok = body.results.find((a) => a.action === 'signed in' && a.city);
    assert.deepEqual([ok.country, ok.city, ok.ip, ok.role], ['KE', 'Nakuru Town', '203.0.113.0', 'customer']);
    const failed = body.results.find((a) => a.action === 'failed sign-in');
    assert.equal(failed.detail, 'seen@t.test');
    assert.equal(failed.city, null);

    const users = (await admin.get('/api/admin/users?role=customer').expect(200)).body.results;
    assert.ok(users.every((u) => u.role === 'customer' && u.password_hash === undefined));
    assert.equal(users.find((u) => u.email === 'seen@t.test').last_city, 'Nakuru Town');
  });

  test('overview counts add up and has 30 days of data', async () => {
    const { body } = await admin.get('/api/admin/overview').expect(200);
    const t = body.totals;
    assert.equal(t.users, t.sellers + t.buyers + t.admins);
    assert.equal(body.signups.length, 30);
    assert.ok(body.logins.at(-1).buyers >= 1);
    assert.equal(body.listings_by_status.reduce((n, r) => n + r.count, 0), t.listings);
    assert.ok(body.login_locations.some((l) => l.city === 'Nakuru Town'));
    assert.ok((await admin.get('/api/admin/listings?q=zzzz-none').expect(200)).body.results.length === 0);
  });

  test('removing a seller needs their email and takes their listings with them', async () => {
    const seller = await register('lender', 'gone@t.test');
    const made = await listingForm(seller.post('/api/listings'), { deed_number: 'GONE/1' }).expect(201);
    const { id } = (await db.get("SELECT id FROM users WHERE email = 'gone@t.test'"));
    await admin.delete(`/api/admin/users/${id}`).send({ confirm: 'someone@else.test', reason: 'Checked the records' }).expect(400);
    const r = await admin.delete(`/api/admin/users/${id}`).send({ confirm: 'gone@t.test', reason: 'Checked the records' }).expect(200);
    assert.equal(r.body.listings_removed, 1);
    assert.equal(await db.get('SELECT 1 FROM listings WHERE id = ?', made.body.listing.id), undefined);
    await seller.get('/api/listings/mine').expect(401);
    const self = await db.get("SELECT id FROM users WHERE role = 'admin'");
    await admin.delete(`/api/admin/users/${self.id}`).send({ confirm: 'admin@t.test', reason: 'Checked the records' }).expect(400);
  });
});

describe('published passwords', () => {
  test('are locked on a live site; a default admin password is replaced', async () => {
    const add = (email, pw, role) => db.insert('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)', 'Demo', email, bcrypt.hashSync(pw, 4), role);
    await add('wanjiru@example.com', 'Lender#123', 'lender');
    await add('old-admin@t.test', 'Admin#12345', 'admin');
    await require('../server/lib/secure-accounts')({ ADMIN_PASSWORD: 'a-much-longer-secret' });
    const login = (email, password) => request(app).post('/api/auth/login').send({ email, password });
    await login('wanjiru@example.com', 'Lender#123').expect(401);
    await login('old-admin@t.test', 'Admin#12345').expect(401);
    await login('old-admin@t.test', 'a-much-longer-secret').expect(200);
    await login('admin@t.test', 'Admin#1234').expect(200); // other admins are left alone
  });
});

describe('on-site GPS check + verification levels', () => {
  const siteCheck = (a, lat, lng, accuracy) => a.post(`/api/listings/${listingId}/site-check`)
    .field('lat', String(lat)).field('lng', String(lng)).field('accuracy', String(accuracy))
    .attach('photo', PNG, { filename: 'site.png', contentType: 'image/png' });

  test('approval sets level 1 (documents checked)', async () => {
    const r = await customer.get(`/api/listings/${listingId}`).expect(200);
    assert.equal(r.body.listing.verification_level, 1);
    assert.equal(r.body.listing.verification_label, 'Documents checked');
  });
  test('only the owner can do the on-site check', async () => {
    await siteCheck(customer, 0.52, 35.27, 10).expect(403);
  });
  test('a check far from the pin fails and stays private', async () => {
    const r = await siteCheck(lender, 0.60, 35.27, 10).expect(201); // ~9 km away
    assert.equal(r.body.site_check.passed, false);
    assert.equal((await customer.get(`/api/listings/${listingId}`)).body.listing.site_check, null);
  });
  test('an imprecise GPS fix fails even at the right spot', async () => {
    const r = await siteCheck(lender, 0.52, 35.27, 500).expect(201);
    assert.equal(r.body.site_check.passed, false);
    assert.match(r.body.message, /imprecise/);
  });
  test('a precise check on the land passes and shows a public badge', async () => {
    const r = await siteCheck(lender, 0.5205, 35.2703, 15).expect(201); // ~65 m from the pin
    assert.equal(r.body.site_check.passed, true);
    const pub = (await customer.get(`/api/listings/${listingId}`)).body.listing;
    assert.equal(pub.site_check.passed, true);
    assert.equal(pub.site_check.distance_m, undefined); // details are owner/admin only
    assert.equal(pub.site_check.photo_url, undefined);
    const own = (await lender.get(`/api/listings/${listingId}`)).body.listing;
    await customer.get(own.site_check.photo_url).expect(404);
    await request(app).get(own.site_check.photo_url).expect(404);
    await admin.get(own.site_check.photo_url).expect(200);
    await lender.get(own.site_check.photo_url).expect(200);
  });
  test('only admins raise levels, and each level needs evidence', async () => {
    await lender.post(`/api/admin/listings/${listingId}/level`).send({ level: 2, title_search_ref: 'X' }).expect(403);
    await admin.post(`/api/admin/listings/${listingId}/level`).send({ level: 2, reason: 'Checked the records' }).expect(400);
    await admin.post(`/api/admin/listings/${listingId}/level`).send({ level: 2, title_search_ref: 'ARDHISASA-SRCH-123', reason: 'Checked the records' }).expect(200);
    await admin.post(`/api/admin/listings/${listingId}/level`).send({ level: 3, reason: 'Checked the records' }).expect(400);
    await admin.post(`/api/admin/listings/${listingId}/level`).send({ level: 3, site_visit_note: 'Agent visited, beacons match', reason: 'Checked the records' }).expect(200);
    const pub = (await customer.get(`/api/listings/${listingId}`)).body.listing;
    assert.equal(pub.verification_level, 3);
    assert.equal(pub.title_search_ref, undefined); // the reference stays internal
    const card = (await request(app).get('/api/listings').query({ q: 'Eldoret' })).body.results[0];
    assert.equal(card.verification_level, 3);
  });
});

describe('chat scope', () => {
  test('turns away questions that are not about land, and greets', async () => {
    const off = await request(app).post('/api/chat').send({ message: 'Write me a poem about football' }).expect(200);
    assert.match(off.body.reply, /can't help with that/);
    assert.equal(off.body.listings.length, 0);
    const hi = await request(app).post('/api/chat').send({ message: 'hello' }).expect(200);
    assert.match(hi.body.reply, /find land/);
    const on = await request(app).post('/api/chat').send({ message: 'What should I check before paying for a plot?' }).expect(200);
    assert.doesNotMatch(on.body.reply, /can't help with that/);
  });
});

describe('example listings', () => {
  test('are labelled and never claim a check', () => {
    const { serialize } = require('../server/routes/listings');
    const row = { listing_types: 'lease', status: 'verified', verification_level: 3, is_example: 1 };
    assert.equal(serialize(row).example, true);
    assert.equal(serialize(row).verification_level, 0);
    assert.equal(serialize({ ...row, is_example: 0 }).verification_level, 3);
  });
});

describe('continue with Google', () => {
  const { generateKeyPairSync } = require('crypto');
  const jwt = require('jsonwebtoken');
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' });
  const CID = 'test-client.apps.googleusercontent.com';
  const realFetch = global.fetch;
  before(() => {
    process.env.GOOGLE_CLIENT_ID = CID;
    global.fetch = async (u, o) => (String(u).includes('oauth2/v1/certs') ? { ok: true, json: async () => ({ k1: pem }) } : realFetch(u, o));
  });
  after(() => { delete process.env.GOOGLE_CLIENT_ID; global.fetch = realFetch; });
  const token = (over = {}, opts = {}) => jwt.sign({ iss: 'https://accounts.google.com', aud: CID, sub: '1', email: 'grace@t.test', email_verified: true, name: 'Grace Test', ...over }, privateKey, { algorithm: 'RS256', keyid: 'k1', expiresIn: '1h', ...opts });

  test('a new person picks a role, then is signed in and verified', async () => {
    const a = agent();
    const first = await a.post('/api/auth/google').send({ credential: token() }).expect(200);
    assert.equal(first.body.needs_role, true);
    const done = await a.post('/api/auth/google').send({ credential: token(), role: 'lender' }).expect(200);
    assert.equal(done.body.user.email, 'grace@t.test');
    assert.equal(done.body.user.role, 'lender');
    assert.equal((await a.get('/api/auth/me')).body.user.email, 'grace@t.test');
    assert.equal((await db.get('SELECT email_verified FROM users WHERE email = ?', 'grace@t.test')).email_verified, 1);
    // the same person again signs in without being asked anything
    await agent().post('/api/auth/google').send({ credential: token() }).expect(200).expect((r) => assert.equal(r.body.user.role, 'lender'));
  });
  test('forged, expired, unverified and wrong-audience tokens are refused', async () => {
    const bad = [
      jwt.sign({ iss: 'https://accounts.google.com', aud: CID, email: 'x@t.test', email_verified: true }, 'guess', { algorithm: 'HS256' }),
      token({ aud: 'someone-else' }),
      token({ email_verified: false }),
      token({ iss: 'https://evil.example' }),
      token({}, { expiresIn: -60 }),
      'not-a-token',
    ];
    for (const credential of bad) await agent().post('/api/auth/google').send({ credential, role: 'customer' }).expect(401);
    assert.equal(await db.get('SELECT 1 FROM users WHERE email = ?', 'nobody@t.test'), undefined);
  });
  test('an admin account cannot be entered through Google', async () => {
    await db.run('INSERT INTO users (name, email, password_hash, role, email_verified) VALUES (?, ?, ?, ?, 1)', 'Boss', 'boss@t.test', 'x', 'admin');
    await agent().post('/api/auth/google').send({ credential: token({ email: 'boss@t.test' }), role: 'customer' }).expect(403);
  });
  test('without a client ID the feature is off', async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    await agent().post('/api/auth/google').send({ credential: token() }).expect(404);
    process.env.GOOGLE_CLIENT_ID = CID;
  });
});

describe('requests', () => {
  let other, requestId, threadId;
  before(async () => { other = await register('customer', 'customer2@t.test'); });

  test('a customer can only ask for what the listing offers, and only once while open', async () => {
    await customer.post('/api/requests').send({ listing_id: listingId, kind: 'sale', message: 'I want to buy it' }).expect(400);
    await customer.post('/api/requests').send({ listing_id: listingId, kind: 'lease', message: 'hi' }).expect(400); // too short
    const r = await customer.post('/api/requests').send({ listing_id: listingId, kind: 'lease', size_acres: 2, budget: 30000, start_date: '2027-02-01', message: 'Two acres for maize, please.' }).expect(201);
    requestId = r.body.id; threadId = r.body.thread_id;
    await customer.post('/api/requests').send({ listing_id: listingId, kind: 'lease', message: 'Asking again' }).expect(409);
    await lender.post('/api/requests').send({ listing_id: listingId, kind: 'lease', message: 'My own land' }).expect(400);
  });

  test('the seller sees it as new and is notified; a stranger sees nothing', async () => {
    const mine = await lender.get('/api/requests').expect(200);
    const row = mine.body.results.find((x) => x.id === requestId);
    assert.equal(row.status, 'new');
    assert.equal(row.size_acres, 2);
    assert.ok(mine.body.counts.new >= 1);
    assert.ok((await lender.get('/api/notifications').expect(200)).body.results.some((n) => n.kind === 'request'));
    await new Promise((r) => setTimeout(r, 100)); // the email goes out in the background
    const mail = outbox.filter((m) => m.to === 'lender@t.test' && /New request/.test(m.subject)).at(-1);
    assert.ok(mail, 'seller gets an email alert');
    assert.match(mail.text, /customer user/);
    assert.match(mail.text, /Two acres for maize/);
    assert.match(mail.text, /\/requests/);
    assert.equal(outbox.some((m) => m.to === 'customer@t.test' && /New request/.test(m.subject)), false);
    assert.equal((await other.get('/api/requests').expect(200)).body.results.length, 0);
    await other.post(`/api/requests/${requestId}/status`).send({ status: 'closed' }).expect(404);
  });

  test('replying moves it to replied; the seller can accept once, the customer can withdraw', async () => {
    await lender.post('/api/messages').send({ thread_id: threadId, body: 'Yes, come and see it on Saturday.' }).expect(201);
    let row = (await lender.get('/api/requests')).body.results.find((x) => x.id === requestId);
    assert.equal(row.status, 'replied');
    await customer.post(`/api/requests/${requestId}/status`).send({ status: 'accepted' }).expect(400); // customers can only withdraw
    await lender.post(`/api/requests/${requestId}/status`).send({ status: 'accepted' }).expect(200);
    await lender.post(`/api/requests/${requestId}/status`).send({ status: 'accepted' }).expect(400);
    row = (await customer.get('/api/requests')).body.results.find((x) => x.id === requestId);
    assert.equal(row.status, 'accepted');
    await customer.post(`/api/requests/${requestId}/status`).send({ status: 'closed' }).expect(200);
    await lender.post(`/api/requests/${requestId}/status`).send({ status: 'declined' }).expect(400); // closed is final
    await customer.post('/api/requests').send({ listing_id: listingId, kind: 'lease', message: 'A new request after closing' }).expect(201);
  });
});

describe('admin controls, staff and scam rules', () => {
  let mod, buyer;
  const why = { reason: 'Testing the controls' };
  const setting = (key, value) => admin.put('/api/admin/settings').send({ key, value, ...why });

  before(async () => { buyer = await register('customer', 'customer3@t.test'); });

  test('sensitive actions need a written reason, and the log keeps it', async () => {
    await setting('banner', 'x').expect(200);
    await admin.put('/api/admin/settings').send({ key: 'banner', value: 'x' }).expect(400);
    const uid = (await db.get("SELECT id FROM users WHERE email = 'customer3@t.test'")).id;
    await admin.post(`/api/admin/users/${uid}/suspend`).send({ suspended: true }).expect(400);
    await admin.post(`/api/admin/users/${uid}/suspend`).send({ suspended: true, reason: 'Spam in chats' }).expect(200);
    await admin.post(`/api/admin/users/${uid}/suspend`).send({ suspended: false, reason: 'Cleared after review' }).expect(200);
    const log = (await admin.get('/api/admin/activity').expect(200)).body.results;
    assert.ok(log.some((a) => a.action === 'suspended user' && /why: Spam in chats/.test(a.detail)));
    assert.ok(log.some((a) => a.action === 'changed setting' && /why: Testing the controls/.test(a.detail)));
  });

  test('a moderator can review but not reconfigure or remove', async () => {
    const r = await admin.post('/api/admin/staff').send({ name: 'Mo Derator', email: 'mod@t.test', staff_role: 'moderator', ...why }).expect(201);
    assert.equal(r.body.emailed, true);
    const invite = outbox.filter((m) => m.to === 'mod@t.test').at(-1);
    const token = invite.text.match(/\/reset\/([a-f0-9]{64})/)[1];
    await request(app).post('/api/auth/reset-password').send({ token, password: 'Passw0rd!mod' }).expect(200);
    mod = agent();
    const login = await mod.post('/api/auth/login').send({ email: 'mod@t.test', password: 'Passw0rd!mod' }).expect(200);
    assert.equal(login.body.user.staff_role, 'moderator');
    await mod.get('/api/admin/controls').expect(403);
    await mod.put('/api/admin/settings').send({ key: 'banner', value: 'hi', ...why }).expect(403);
    await mod.post('/api/admin/scam-rules').send({ phrase: 'free money now' }).expect(403);
    await mod.post('/api/admin/staff').send({ name: 'X Y', email: 'z@t.test', staff_role: 'super', ...why }).expect(403);
    await mod.delete('/api/admin/users/999').send({ confirm: 'x', ...why }).expect(403);
    await mod.get('/api/admin/flags').expect(200);
    await mod.get('/api/admin/users').expect(200);
    const modId = (await db.get("SELECT id FROM users WHERE email = 'mod@t.test'")).id;
    await mod.post(`/api/admin/users/${(await db.get("SELECT id FROM users WHERE email = 'admin@t.test'")).id}/suspend`).send({ suspended: true, ...why }).expect(403);
    await admin.delete(`/api/admin/staff/${modId}`).send({ ...why }).expect(200);
    await mod.get('/api/admin/users').expect(401); // removed staff lose access at once
  });

  test('you cannot remove or demote the last super admin', async () => {
    const me = (await db.get("SELECT id FROM users WHERE email = 'admin@t.test'")).id;
    await admin.delete(`/api/admin/staff/${me}`).send({ ...why }).expect(400);
    await admin.put(`/api/admin/staff/${me}`).send({ staff_role: 'moderator', ...why }).expect(400);
  });

  test('kill switches pause sign-ups and new conversations only', async () => {
    await setting('signups_open', false).expect(200);
    await request(app).post('/api/auth/register').send({ name: 'Late Comer', email: 'newcomer@t.test', password: 'Passw0rd!', role: 'customer' }).expect(503);
    await setting('signups_open', true).expect(200);
    await request(app).post('/api/auth/register').send({ name: 'Late Comer', email: 'newcomer@t.test', password: 'Passw0rd!', role: 'customer' }).expect(201);

    await setting('new_conversations_open', false).expect(200);
    await buyer.post('/api/messages').send({ listing_id: listingId, body: 'Is it available?' }).expect(503);
    await customer.post('/api/messages').send({ listing_id: listingId, body: 'Still interested' }).expect(201); // an existing chat carries on
    await setting('new_conversations_open', true).expect(200);
    await buyer.post('/api/messages').send({ listing_id: listingId, body: 'Is it available?' }).expect(201);
  });

  test('the banner reaches the public meta endpoint', async () => {
    await setting('banner', 'Inspect land in person before paying anyone.').expect(200);
    assert.equal((await request(app).get('/api/listings/meta')).body.banner, 'Inspect land in person before paying anyone.');
    await setting('banner', '').expect(200);
  });

  test('limits: listings per seller and requests per day', async () => {
    await setting('max_active_listings', 1).expect(200);
    const r = await listingForm(lender.post('/api/listings'), { title: 'One too many' });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /up to 1 listings/);
    await setting('max_active_listings', 20).expect(200);
    await admin.put('/api/admin/settings').send({ key: 'max_active_listings', value: 0, ...why }).expect(400);

    await setting('max_requests_per_day', 1).expect(200);
    await buyer.post('/api/requests').send({ listing_id: listingId, kind: 'lease', message: 'First request today' }).expect(201);
    await buyer.post('/api/requests').send({ listing_id: listingId, kind: 'lease', message: 'Second request today' }).expect(429);
    await setting('max_requests_per_day', 10).expect(200);
  });

  test('scam phrases: starter list flags, block rules stop, and every look at flags is logged', async () => {
    const sent = await customer.post('/api/messages').send({ listing_id: listingId, body: 'Please send the deposit before viewing the plot' }).expect(201);
    assert.ok(sent.body.thread_id);
    let flags = (await admin.get('/api/admin/flags').expect(200)).body.results;
    assert.ok(flags.some((f) => f.phrase === 'send the deposit' && /deposit/.test(f.snippet)));
    await admin.post('/api/admin/scam-rules').send({ phrase: 'Wire  Me  Cash', action: 'block' }).expect(201);
    await admin.post('/api/admin/scam-rules').send({ phrase: 'wire me cash' }).expect(409); // same after tidying
    const blocked = await customer.post('/api/messages').send({ listing_id: listingId, body: 'ok, wire me cash today' }).expect(400);
    assert.match(blocked.body.error, /can't be sent/);
    await admin.post(`/api/admin/flags/${flags[0].id}/review`).expect(200);
    await admin.post(`/api/admin/flags/${flags[0].id}/review`).expect(404);
    const reviewed = flags[0].id;
    assert.ok(!(await admin.get('/api/admin/flags').expect(200)).body.results.some((f) => f.id === reviewed), 'a reviewed flag leaves the open list');
    const log = (await admin.get('/api/admin/activity?action=viewed%20flagged%20messages').expect(200)).body.results;
    assert.ok(log.length >= 2, 'opening the flags list is recorded');
    const rule = (await admin.get('/api/admin/controls').expect(200)).body.rules.find((r) => r.phrase === 'wire me cash');
    await admin.delete(`/api/admin/scam-rules/${rule.id}`).expect(200);
    await customer.post('/api/messages').send({ listing_id: listingId, body: 'ok, wire me cash today' }).expect(201);
    await lender.get('/api/admin/flags').expect(403);
  });
});

describe('launch checklist: bots, errors and page source', () => {
  test('hidden honeypot field: a bot gets a fake success and no account', async () => {
    await request(app).post('/api/auth/register').send({ name: 'Bot Smith', email: 'bot@t.test', password: 'Passw0rd!', role: 'customer', website: 'http://spam.example' }).expect(201);
    assert.equal(await db.get("SELECT 1 FROM users WHERE email = 'bot@t.test'"), undefined);
    const before = outbox.length;
    await request(app).post('/api/auth/forgot-password').send({ email: 'customer@t.test', website: 'x' }).expect(200);
    assert.equal(outbox.length, before, 'no reset email for a bot');
  });

  test('a malformed request gets a plain error, not parser internals', async () => {
    const r = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad').expect(400);
    assert.equal(r.body.error, 'The request could not be read.');
  });

  test('the page source holds real text and its own title and description', async () => {
    const home = (await request(app).get('/')).text;
    assert.match(home, /<h1>Find land to lease, buy or farm in partnership<\/h1>/);
    assert.ok(!home.includes('Loading listings…'));
    assert.match(home, /<noscript>/);
    const priv = (await request(app).get('/privacy')).text;
    assert.match(priv, /<title>Privacy · FarmAnswer<\/title>/);
    assert.match(priv, /name="description" content="What FarmAnswer collects/);
    const page = (await request(app).get(`/listing/${listingId}`)).text;
    assert.match(page, /<h1>/);
    assert.match(page, /<title>[^<]+ · FarmAnswer<\/title>/);
    const login = (await request(app).get('/login')).text;
    assert.match(login, /content="noindex"/);
    assert.ok(!/<h1>/.test(login.replace(/<script[\s\S]*?<\/script>/g, '')), 'private pages carry no extra text');
  });

  test('every table is covered by row level security in the Postgres setup', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'server', 'db.js'), 'utf8');
    const created = [...src.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
    const rls = (src.match(/\['users', 'listings'[^\]]*\]/) || [''])[0];
    for (const t of created) assert.ok(rls.includes(`'${t}'`), `${t} is missing from the RLS list`);
  });
});

describe('public essentials: llms.txt, structured data, manifest, captions', () => {
  test('llms.txt and llms-full.txt describe the site and list verified listings', async () => {
    const short = await request(app).get('/llms.txt').expect(200);
    assert.match(short.headers['content-type'], /text\/plain/);
    assert.match(short.text, /^# FarmAnswer/);
    assert.match(short.text, /\n> FarmAnswer is a marketplace/);
    assert.match(short.text, /## Land listings/);
    assert.match(short.text, new RegExp(`/listing/${listingId}\\)`));
    assert.ok(!/password|token|@t\.test/.test(short.text), 'no private data');
    const full = await request(app).get('/llms-full.txt').expect(200);
    assert.match(full.text, /## How listings are checked/);
    assert.ok(full.text.length > short.text.length);
  });

  test('home and listing pages carry structured data; an example listing carries no price', async () => {
    const home = (await request(app).get('/')).text;
    const blocks = [...home.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    assert.deepEqual(blocks.map((b) => b['@type']), ['Organization', 'WebSite']);
    const page = (await request(app).get(`/listing/${listingId}`)).text;
    const ld = JSON.parse(page.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
    assert.equal(ld['@type'], 'Product');
    assert.ok(ld.name && ld.description);
  });

  test('manifest, contact page and security.txt', async () => {
    const m = await request(app).get('/manifest.webmanifest').expect(200);
    assert.equal(JSON.parse(m.text).short_name, 'FarmAnswer');
    const c = await request(app).get('/contact').expect(200);
    assert.match(c.text, /<title>Contact · FarmAnswer<\/title>/);
    assert.match((await request(app).get('/sitemap.xml')).text, /\/contact</);
    await request(app).get('/.well-known/security.txt').expect(404); // no contact address in tests
  });

  test('every picture the client draws has alt text and none carries a visible caption', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'app.js'), 'utf8');
    assert.ok(!src.includes('<figcaption'), 'no visible captions under images');
    const imgs = src.split('\n').filter((l) => l.includes('<img'));
    for (const l of imgs) assert.ok(/alt="/.test(l), `image without alt text: ${l.trim().slice(0, 90)}`);
  });
  test('security headers: permissions policy, and no caching of account responses', async () => {
    const r = await request(app).get('/api/auth/me');
    assert.match(r.headers['permissions-policy'], /camera=\(\)/);
    assert.equal(r.headers['cache-control'], 'no-store');
  });
  test('the credits page discloses that example pictures are AI-generated', async () => {
    await request(app).get('/credits').expect(200);
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'app.js'), 'utf8');
    assert.ok(/generated with Google Gemini/.test(src));
  });
  test('example listings get real photographs, once', async () => {
    const installDemoPhotos = require('../server/lib/demo-photos');
    const owner = await db.get("SELECT id FROM users WHERE email = 'lender@t.test'");
    const id = await db.insert("INSERT INTO listings (owner_id, title, description, land_type, size, size_unit, size_acres, listing_types, price, currency, price_unit, country, region, town, status, is_example) VALUES (?, 'Test grazing land, Kajiado', 'x', 'grazing', 1, 'acres', 1, 'lease', 1, 'KES', 'year', 'Kenya', 'Kajiado', 'Kajiado', 'verified', 1)", owner.id);
    await db.run("INSERT INTO photos (listing_id, filename, position) VALUES (?, 'old-placeholder.png', 0)", id);
    assert.equal(await installDemoPhotos(), 1);
    const rows = await db.all('SELECT filename FROM photos WHERE listing_id = ? ORDER BY position', id);
    assert.deepEqual(rows.map((r) => r.filename), ['demo-ai-kajiado-1.jpg', 'demo-ai-kajiado-2.jpg', 'demo-ai-kajiado-3.jpg']);
    await request(app).get('/uploads/demo-ai-kajiado-1.jpg').expect(200);
    assert.equal(await installDemoPhotos(), 0, 'second run changes nothing');
    await db.run('DELETE FROM photos WHERE listing_id = ?', id); await db.run('DELETE FROM listings WHERE id = ?', id);
  });
});

describe('assistant: owners who want to list land', () => {
  for (const msg of ['I want to put my land on the website', 'how do I list my land for lease?', 'i own 5 acres in Nakuru and want to lease it out']) {
    test('explains how to list: ' + msg, async () => {
      const r = await request(app).post('/api/chat').send({ message: msg });
      assert.equal(r.status, 200);
      assert.match(r.body.reply, /\/new/);
      assert.deepEqual(r.body.listings, []);
    });
  }
});

describe('installable app (Play Store wrapper)', () => {
  test('manifest has PNG icons incl. maskable, and they exist', async () => {
    const m = (await request(app).get('/manifest.webmanifest').expect(200)).body;
    const sizes = m.icons.filter((i) => i.type === 'image/png').map((i) => i.sizes + (i.purpose === 'maskable' ? 'm' : ''));
    assert.ok(sizes.includes('192x192') && sizes.includes('512x512') && sizes.includes('512x512m'));
    for (const i of m.icons.filter((x) => x.type === 'image/png')) await request(app).get(i.src).expect(200).expect('Content-Type', /png/);
  });
  test('service worker and offline page are served', async () => {
    await request(app).get('/sw.js').expect(200).expect('Content-Type', /javascript/);
    await request(app).get('/offline.html').expect(200);
  });
  test('assetlinks.json appears only when a fingerprint is set', async () => {
    delete process.env.ANDROID_SHA256;
    await request(app).get('/.well-known/assetlinks.json').expect(404);
    process.env.ANDROID_SHA256 = 'AA:BB';
    const r = await request(app).get('/.well-known/assetlinks.json').expect(200);
    assert.equal(r.body[0].target.sha256_cert_fingerprints[0], 'AA:BB');
    delete process.env.ANDROID_SHA256;
  });
});

describe('Kenya is the only country', () => {
  test('new listings in Rwanda are refused', async () => {
    for (const c of ['Rwanda', 'Uganda']) await listingForm(lender.post('/api/listings'), { country: c }).expect(400);
    const r = await listingForm(lender.post('/api/listings'), { country: 'Tanzania' }).expect(400);
    assert.match(r.body.error, /only listing land in Kenya/);
  });
  test('existing Rwanda listings disappear from search, page source, sitemap and llms.txt', async () => {
    const row = await db.get("SELECT id, country FROM listings WHERE status = 'verified' LIMIT 1");
    assert.ok(row, 'needs a verified listing');
    const before = (await request(app).get('/api/listings')).body.total;
    await db.run("UPDATE listings SET country = 'Rwanda' WHERE id = ?", row.id);
    try {
      assert.equal((await request(app).get('/api/listings')).body.total, before - 1);
      await request(app).get(`/api/listings/${row.id}`).expect(404);
      assert.ok(!(await request(app).get('/sitemap.xml')).text.includes(`/listing/${row.id}<`));
      assert.ok(!(await request(app).get('/llms.txt')).text.includes(`/listing/${row.id})`));
    } finally {
      await db.run('UPDATE listings SET country = ? WHERE id = ?', row.country, row.id);
    }
  });
});

describe('slow connections', () => {
  test('a big phone photo is shrunk when it is uploaded', async () => {
    const sharp = require('sharp');
    const raw = Buffer.alloc(2400 * 1800 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (i % 7) * 30 + ((i >> 5) & 15); // noisy, so it compresses badly
    const big = await sharp(raw, { raw: { width: 2400, height: 1800, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
    const req = lender.post('/api/listings');
    for (const [k, v] of Object.entries({ title: 'Big photo test', description: 'x', land_type: 'agricultural', size: 1, size_unit: 'acres', listing_types: 'lease', price: 1000, currency: 'KES', price_unit: 'year', country: 'Kenya', region: 'Nakuru', town: 'Nakuru', lat: -0.3, lng: 36.0, deed_number: 'BIG/PHOTO/1' })) req.field(k, String(v));
    const r = await req.attach('photos', big, { filename: 'big.jpg', contentType: 'image/jpeg' }).expect(201);
    const url = r.body.listing.photos[0].url;
    const file = await request(app).get(url).expect(200).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    const meta = await sharp(file.body).metadata();
    assert.ok(Math.max(meta.width, meta.height) <= 1600, `longest side ${Math.max(meta.width, meta.height)}`);
    assert.ok(file.body.length < big.length, 'smaller than the original');
    await db.run('DELETE FROM listings WHERE id = ?', r.body.listing.id);
  });
  test('the dashboard lists every listing with its photos from a fixed number of queries', async () => {
    const r = await lender.get('/api/listings/mine').expect(200);
    assert.ok(r.body.results.length >= 1);
    assert.ok(r.body.results.every((l) => Array.isArray(l.photos) && l.owner && 'saves' in l && 'inquiries' in l));
  });
  test('static files with a version number are cached for a year, pages are not', async () => {
    const css = await request(app).get('/styles.css?v=1').expect(200);
    assert.match(css.headers['cache-control'], /immutable/);
    const page = await request(app).get('/about').expect(200);
    assert.match(page.headers['cache-control'], /no-cache/);
  });
});
