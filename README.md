# FarmAnswer

A marketplace where landowners list land for **lease, sale or partnership** and customers search, view and negotiate for it. It is built for Kenya and Rwanda and works mobile-first, so it can be wrapped as a mobile app later (Capacitor, or a PWA wrapper).

- **Backend:** Node.js + Express 5, PostgreSQL/Supabase in production or SQLite locally (better-sqlite3), bcryptjs, JWT in an httpOnly cookie, multer, helmet, express-rate-limit
- **Frontend:** plain HTML/CSS/JS single-page app (no build step), Leaflet + OpenStreetMap, Esri World Imagery satellite toggle, marker clustering
- **Assistant:** server-side proxy to OpenRouter (free model), with a rule-based fallback when no key is set

## Quick start

Requires Node.js 20 or later.

```bash
npm install
cp .env.example .env      # then set JWT_SECRET (and optionally OPENROUTER_API_KEY)
npm run seed              # resets the DB: admin + 4 users + 10 verified listings
npm start                 # http://localhost:3000
npm test                  # 21 API tests (in-memory DB, temp uploads)
```

Generate a JWT secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### Demo accounts (local only, after `npm run seed`)

On a live database the demo accounts get random passwords, and the server locks any that still use the ones below.

| Role     | Email                    | Password       |
|----------|--------------------------|----------------|
| Admin    | admin@landlink.local     | Admin#12345 (from `.env`) |
| Lender   | wanjiru@example.com      | Lender#123     |
| Lender   | mugisha@example.com      | Lender#123     |
| Lender   | otieno@example.com       | Lender#123     |
| Customer | customer@example.com     | Customer#123   |

Change `ADMIN_PASSWORD` before deploying. Keep it quoted in `.env`, because `#` starts a comment.

## The AI assistant

Set `OPENROUTER_API_KEY` in `.env` (get a free key at openrouter.ai). `OPENROUTER_MODEL` is a comma-separated fallback list, defaulting to `nvidia/nemotron-3.5-lightning:free,google/gemma-4-26b-a4b-it:free`. Free models get retired; check https://openrouter.ai/models?q=free and update the list if the assistant drops to basic mode.

How it works, and why it can't invent listings:
1. The server extracts search intent from the message (land type, size, budget, place, lease/sale/partnership) with the same parser that powers the search bar.
2. It queries the database for **verified** listings only.
3. The model gets those real rows as context and writes a short reply. The listing cards shown under the reply come straight from the database, not from the model's text.
4. Every reply ends with a reminder to inspect the land in person, do an official title search and consult a lawyer. The server appends it if the model leaves it out.

If there's no key, or the model fails or hits a rate limit, a rule-based assistant answers instead. It still searches listings and explains lease vs sale vs partnership, due diligence, and title deed verification (Ardhisasa in Kenya, NLA/Irembo in Rwanda). The browser keeps the chat history in `sessionStorage`. The chat is rate-limited to 20 messages per 5 minutes per user, or per IP for anonymous visitors.

## Email verification

- Sign-up rejects badly formed addresses and domains that can't receive mail (DNS check). Listing contact emails get the same check.
- Every new account is emailed a 6-digit code (15 minutes, 5 tries, one resend per minute).
- **Sellers must verify** before they can create, edit, submit or resume a listing or do the on-site check, and admins can't approve an unverified seller's listing. Buyers are prompted but not blocked.
- Sending uses Brevo: set `BREVO_API_KEY` and `MAIL_FROM`. `/api/health` shows `"mail":"configured"`. Without them, development prints the code to the console and production can't verify anyone.
- Accounts created before this feature start unverified.

## Security and privacy

- Passwords are hashed with bcrypt. Sessions use a JWT in an `httpOnly`, `SameSite=Lax` cookie (`Secure` in production).
- Login and registration are rate-limited to 10 per 15 minutes. All API routes have a general rate limit. Non-GET API calls from other origins are rejected.
- Routes are protected by role (`requireRole`). Only the seed script creates admins; you can't sign up as one.
- Uploads are limited to 5MB per photo and 10MB per document. Files are type-checked by MIME **and** magic bytes, and stored under random filenames (user filenames are never used on disk).
- `uploads/public/` holds listing photos and is served statically.
- `uploads/private/` holds title deeds and IDs. It has **no static route** and is served only by `GET /api/files/:id/(deed|id)`:
  - **ID / passport:** owner and admins only. Everyone else gets a 404.
  - **Title deed:** owner and admins, plus the public **only** if the owner turned on "Show title deed to customers" and the listing is verified.
- Owner contacts are only returned to logged-in users.
- Fraud checks: deed numbers are normalised. Listings that share a deed number are flagged for admins, and a database unique index stops two verified listings from using the same deed number.
- Any edit to a live listing sends it back to verification.
- Helmet sets a strict CSP (no inline scripts).

## API

| Route | Purpose |
|---|---|
| `POST /api/auth/register` · `login` · `logout` · `GET /api/auth/me` | Auth |
| `GET /api/listings?q=&land_type=&listing_type=&price_min=&price_max=&size_min=&size_max=&region=&duration_months=&near_lat=&near_lng=&radius_km=&sort=` | Search verified listings (`q` is parsed as free text) |
| `GET /api/listings/:id` · `POST /api/listings` · `PUT /api/listings/:id` · `DELETE /api/listings/:id` | Detail / create / edit / delete (multipart: `photos[]`, `deed`, `id_doc`) |
| `POST /api/listings/:id/(submit\|pause\|resume\|save\|report)` | Status changes, favourites, fraud reports |
| `GET /api/listings/mine` · `/saved` | Lender dashboard with stats · customer favourites |
| `POST /api/offers` · `POST /api/offers/:id/respond {action: accept\|decline\|counter}` | Negotiation |
| `GET /api/messages/threads` · `/threads/:id` · `POST /api/messages` | Inbox |
| `GET /api/admin/queue` · `POST /api/admin/listings/:id/(approve\|reject)` · `/admin/users` · `/admin/reports` | Admin |
| `POST /api/chat` | Assistant |
| `GET /api/notifications` · `POST /api/notifications/read` | In-app notifications |

## Project layout

```
server/
  app.js            Express app (exported for tests)
  index.js          starts the server
  db.js             schema (portable SQL)
  seed.js           demo data + generated placeholder photos/PDFs
  middleware/auth.js
  lib/              validate, upload, search (free-text parser), notify
  routes/           auth, listings, offers, messages, admin, chat, files, notifications
public/             index.html, app.js, styles.css, i18n.js
tests/api.test.js   node:test + supertest
uploads/public|private
```

## Translations

UI strings live in `public/i18n.js`. Add `sw` (Swahili) and `rw` (Kinyarwanda) objects with the same keys; any missing key falls back to English. The language comes from `localStorage.ll_lang`, so a language picker only needs to set that and reload.

## Deploying for free (Render + Supabase)

The app picks its backends from the environment:

| Setting | Unset (local dev, tests) | Set (production) |
|---|---|---|
| `DATABASE_URL` | SQLite file at `DB_PATH` | Supabase Postgres |
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | `./uploads` on disk | Supabase Storage |

Tests always use SQLite and local disk, even if `.env` has Supabase values.

### 1. Supabase (database + file storage)
1. Create a project at supabase.com (free tier, no card). Pick a region near your users, e.g. Frankfurt or Mumbai. Save the database password.
2. Go to **Project Settings → Database → Connection string → Transaction pooler** (port **6543**) and copy the URI. Replace `[YOUR-PASSWORD]` with your password, URL-encoding special characters (`#` → `%23`, `@` → `%40`). This is `DATABASE_URL`. Use the pooler URI, not the "direct" one: Render's free tier only has IPv4, and Supabase's direct host is IPv6-only.
3. Go to **Project Settings → API**: the **Project URL** is `SUPABASE_URL`, and the **service_role** secret is `SUPABASE_SERVICE_ROLE_KEY`. The service role key bypasses all security, so keep it on the server only.
4. Nothing else to configure. On first start the app creates the tables, turns on Row Level Security (which blocks Supabase's public REST API from reading them), and creates two buckets: `landlink-public` for photos and `landlink-private` for deeds and IDs.
5. Seed it once from your machine: put the three values in `.env` and run `npm run seed` with `SEED_CONFIRM=wipe-all-data` and an `ADMIN_PASSWORD` of 12+ characters. **This wipes all data in that project.**

### 2. Render (web app)
1. In Render, choose **New → Blueprint** and pick this GitHub repo. It reads `render.yaml`: free web service, `npm ci`, `npm start`, and a health check on `/api/health`.
2. Fill in the secret variables it asks for: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `APP_URL` (your `https://….onrender.com` URL), and optionally `OPENROUTER_API_KEY`. `JWT_SECRET` is generated automatically.
3. Deploy. `https://<app>.onrender.com/api/health` should return `{"ok":true,"db":"postgres","storage":"supabase"}`.

Free Render instances sleep after 15 minutes of no traffic, and the first request then takes about 30 to 60 seconds. Your data is safe in Supabase. Free Supabase projects pause after a week of inactivity; you can restore them from the dashboard.

### 3. Cloudflare (optional)
For a custom domain, add the domain to Cloudflare, create a `CNAME` to `<app>.onrender.com`, and add the domain under the Render service's **Settings → Custom Domains**.

### Scaling later
- "Near me" runs in JS over verified listings; with PostGIS it can move into SQL.
- `server/lib/notify.js` is the single hook for adding an email provider.

## Disclaimer

FarmAnswer connects people; it does not process payments or guarantee titles. Users should always visit the land, do an official search, and use a lawyer.

## Continue with Google (optional)
1. In Google Cloud Console, create a project, then **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application**.
2. Under **Authorized JavaScript origins** add every address people use to open the site (for example `https://farm-answer.pages.dev` and your Render address). No redirect URI is needed.
3. Set `GOOGLE_CLIENT_ID` to the client ID and redeploy. The button appears on the log in and sign up pages. Admin accounts can't use it.

## Putting the site on your own domain (.com)

The code is ready for it: canonical links, the sitemap, `llms.txt` and emails all take the public address from `APP_URL`. What has to be done in your accounts:

1. **Buy the domain** at a registrar (Cloudflare Registrar is cheapest and the DNS is already there). `farmanswer.com` is taken by someone else, so check `farm-answer.com`, `farmanswer.co.ke` or similar.
2. **Cloudflare Pages → farm-answer → Custom domains → Add** the new domain (and `www`). Cloudflare creates the DNS records.
3. **Redirect `www` to the bare domain** (Cloudflare → Rules → Redirect Rules), so there is one main address.
4. **Render → Environment**: put the new address first in `APP_URL`, e.g. `https://yourdomain.com,https://farm-answer.pages.dev`. Optionally set `CONTACT_EMAIL` to a public support address (it appears on the Contact page and in `/.well-known/security.txt`).
5. **Google Cloud → Credentials → your OAuth client**: add `https://yourdomain.com` under Authorised JavaScript origins, otherwise "Continue with Google" fails on the new domain. Also update the home page, privacy and terms links on the Branding page.
6. **Brevo → Senders & domains**: add the domain and its DNS records (SPF/DKIM) so emails stop landing in spam, then set `MAIL_FROM` to e.g. `hello@yourdomain.com`.
7. **Google Search Console**: add the domain and submit `https://yourdomain.com/sitemap.xml`.

## Putting the app on Google Play

The site is an installable web app (manifest, PNG icons, service worker). Google Play takes it as a Trusted Web Activity: a thin Android shell that opens the site full-screen.

1. **Buy the domain first** (see the .com section) and set `APP_URL` on Render. The app is tied to its address.
2. Create a Google Play Console developer account (one-time US$25, ID check). New personal accounts must run a closed test with 12 testers for 14 days before they can publish.
3. Go to pwabuilder.com, enter the site address, choose Android, and set the package name (default `com.farmanswer.app`, permanent once published). Download the signed bundle (.aab) and the signing key. Keep the key safe; losing it means you cannot update the app.
4. Upload the .aab in Play Console. Turn on Play App Signing and copy the **SHA-256 certificate fingerprint** from Setup > App signing.
5. On Render set `ANDROID_SHA256` to that fingerprint (several allowed, comma separated) and, if you changed it, `ANDROID_PACKAGE`. The site then serves `/.well-known/assetlinks.json`, which removes the browser address bar inside the app.
6. Fill in the store listing (description, screenshots, 512px icon from `public/icons/icon-512.png`, feature graphic 1024x500), the privacy policy link (`/privacy`), Data safety form and content rating, then submit.
