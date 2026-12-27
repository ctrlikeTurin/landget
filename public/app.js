/* FarmAnswer SPA: hash router, no build step. All user content goes through esc(). */
(() => {
  'use strict';

  // ---------- helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const lang = (() => { try { return localStorage.getItem('ll_lang') || 'en'; } catch { return 'en'; } })();
  const t = (k, vars = {}) => {
    const s = (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
    return s.replace(/\{(\w+)\}/g, (_, x) => vars[x] ?? '');
  };
  const main = $('#main');
  const state = { user: null, meta: null };

  async function api(url, opts = {}) {
    const o = { credentials: 'same-origin', headers: {}, ...opts };
    if (o.body && !(o.body instanceof FormData)) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(o.body); }
    let r; let data;
    progress.start();
    try {
      try { r = await fetch(`/api${url}`, o); } catch { throw new Error(t('offline')); }
      data = await r.json().catch(() => ({}));
    } finally { progress.end(); }
    if (r.status === 401 && state.user && !url.startsWith('/auth/')) {
      // The cookie expired while the page was open: send them to log in and bring them back here.
      state.user = null; sessionStorage.setItem('ll_next', path()); renderNav(); toast(t('session_expired')); go('#/login');
    }
    if (!r.ok) {
      const e = new Error(data.error || `Request failed (${r.status})`); e.status = r.status;
      if (data.code === 'email_unverified') go('#/verify');
      throw e;
    }
    return data;
  }

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
  }

  document.documentElement.lang = I18N[lang] ? lang : 'en';
  const num = (n) => Number(n).toLocaleString(lang === 'sw' ? 'sw-KE' : 'en-US', { maximumFractionDigits: 2 });
  const shortNum = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(0)}k` : String(n));
  const priceText = (l) => (l.price === 0 && l.listing_types.includes('partnership')
    ? t('profit_share')
    : `${l.currency} ${num(l.price)}${l.price_unit !== 'total' ? ` / ${t(l.price_unit)}` : ''}${priceBasis(l)}`);
  // A listing offered for both lease and sale has one price field. Say which one it is, so a
  // buyer doesn't read a yearly rent as the purchase price.
  function priceBasis(l) {
    if (!(l.listing_types.includes('lease') && l.listing_types.includes('sale'))) return '';
    return ` (${t(l.price_unit === 'total' ? 'sale' : 'lease').toLowerCase()})`;
  }
  const sizeText = (l) => `${num(l.size)} ${Number(l.size) === 1 ? String(l.size_unit).replace(/(acre|hectare)s$/i, '$1') : l.size_unit}`;
  const niceDate = (d) => { const x = new Date(`${d}T00:00:00`); return Number.isNaN(x.getTime()) ? d : x.toLocaleDateString(lang === 'sw' ? 'sw-KE' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
  const place = (l) => [l.town, l.region, l.country].filter(Boolean).join(', ');
  // A title that ends in the place name ("…land, Laikipia") repeats the line above it on a card.
  const cardTitle = (l) => { const p = [l.town, l.region, l.region && l.region.replace(/ county$/i, '')].filter(Boolean).find((x) => l.title.toLowerCase().endsWith(`, ${x.toLowerCase()}`)); return p ? l.title.slice(0, -(p.length + 2)) : l.title; };
  const typePills = (l) => l.listing_types.map((x) => `<span class="pill type">${esc(t(x))}</span>`).join(' ');
  const statusPill = (s) => `<span class="pill ${s === 'verified' ? 'verified' : s === 'pending' ? 'pending' : s === 'rejected' ? 'rejected' : ''}">${esc(t(`status_${s}`))}</span>`;
  // Verification levels: 1 documents checked, 2 official title search, 3 FarmAnswer site visit.
  const LEVEL_BADGE = [null,
    ['Docs checked', 'An admin checked the title deed and owner ID'],
    ['Title confirmed', 'Official title search confirmed the owner'],
    ['Site visited', 'A FarmAnswer agent visited the land']];
  const levelPill = (l) => {
    if (l.example) return '<span class="pill" title="A sample to show how listings look. This land is not on offer.">Example</span>';
    const b = LEVEL_BADGE[l.verification_level || 0];
    return b ? `<span class="pill verified level-${l.verification_level}" title="${esc(b[1])}">${esc(b[0])}</span>` : '';
  };
  const sitePill = '<span class="pill site" title="The owner photographed the land on site, with GPS matching the pin">Owner on site</span>';
  // Every listing photo says what it shows in its alt text (no visible captions).
  const capText = (l) => `${sizeText(l)} of ${String(t(l.land_type)).toLowerCase()} land in ${l.town || l.region || l.country || 'Kenya'}`;
  const photoFig = (src, l, { cls = '', caption = capText(l), size = '' } = {}) => `<figure class="fig ${cls}"><img src="${esc(src)}" alt="${esc(caption)}" loading="lazy" decoding="async" ${size}></figure>`;
  const coverImg = (l, cls = '', cap = true) => (l.cover ? (cap ? photoFig(l.cover, l, { size: 'width="400" height="300"' }) : `<img src="${esc(l.cover)}" alt="Photo of ${esc(l.title)}" loading="lazy" decoding="async" width="400" height="300" class="${cls}">`) : `<div class="noimg ${cls}" aria-hidden="true"></div>`);
  // Loading screens: grey shapes in the layout of the page that is coming, so nothing jumps when it arrives.
  const sk = (cls = '', style = '') => `<div class="skeleton ${cls}"${style ? ` style="${style}"` : ''}></div>`;
  const skCards = (n = 6) => `<div class="sk-grid">${Array.from({ length: n }, () => `<div class="sk-card">${sk('sk-photo')}${sk('sk-line w60')}${sk('sk-line w80')}${sk('sk-line w40')}</div>`).join('')}</div>`;
  const skRows = (n = 4) => Array.from({ length: n }, () => `<div class="sk-row">${sk('sk-thumb')}<div>${sk('sk-line w60')}${sk('sk-line w90')}</div></div>`).join('');
  const SKELETONS = {
    cards: () => `<div class="page">${sk('sk-title')}${skCards()}</div>`,
    detail: () => `<div class="page sk-detail"><div>${sk('sk-photo big')}${sk('sk-line w80')}${sk('sk-line w60')}${sk('sk-line w90')}</div><div>${sk('sk-panel')}</div></div>`,
    rows: () => `<div class="page">${sk('sk-title')}${skRows()}</div>`,
    page: () => `<div class="page">${sk('sk-title')}${sk('sk-line w90')}${sk('sk-line w80')}${sk('sk-line w60')}${sk('sk-line w90')}</div>`,
  };
  const loading = (kind) => `<div role="status" aria-busy="true"><span class="sr-only">${esc(t('loading'))}</span>${kind ? SKELETONS[kind]() : `<div class="page">${sk('sk-title')}${skRows(3)}</div>`}</div>`;
  const skeletonFor = (hash) => (/^#\/listing\/\d+$/.test(hash) ? 'detail' : /^#\/(saved|dashboard)$/.test(hash) ? 'cards' : /^#\/(inbox|requests|notifications|admin)/.test(hash) ? 'rows' : /^#\/?$/.test(hash) ? null : 'page');

  // A thin bar across the top while anything is loading.
  const progress = (() => {
    const el = document.createElement('div'); el.className = 'progress-bar'; el.setAttribute('aria-hidden', 'true');
    document.body.prepend(el);
    let n = 0;
    return {
      start() { if (n++ === 0) { el.className = 'progress-bar'; void el.offsetWidth; el.classList.add('on'); } },
      end() { if (n > 0 && --n === 0) { el.classList.remove('on'); el.classList.add('done'); } },
    };
  })();
  const empty = (title, hint = '') => `<div class="empty"><svg viewBox="0 0 24 24" width="48" height="48" aria-hidden="true"><path fill="currentColor" d="M3 20h18L14 8l-4 6-2-3z"/></svg><h1 class="empty-title">${esc(title)}</h1>${hint ? `<p class="small">${esc(hint)}</p>` : ''}</div>`;
  const when = (s) => new Date(s.replace(' ', 'T') + 'Z').toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  // Minimal, safe markdown for chat replies: escape first, then bold/italics/bullets.
  const md = (s) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]{1,60})\]\((\/[a-z0-9\/-]{0,40})\)/g, '<a href="$2">$1</a>')
    .replace(/(^|\s)_(.+?)_(?=\s|$)/g, '$1<em>$2</em>')
    .split(/\n{2,}/).map((p) => {
      const lines = p.split('\n');
      if (lines.every((x) => /^\s*([-*•]|\d+\.)\s/.test(x))) return `<ul>${lines.map((x) => `<li>${x.replace(/^\s*([-*•]|\d+\.)\s/, '')}</li>`).join('')}</ul>`;
      return `<p>${lines.join('<br>')}</p>`;
    }).join('');

  const ICON = {
    home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
    out: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10"/>',
    pin: '<path d="M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>',
    map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    mail: '<path d="M3 6h18v12H3z"/><path d="M3 6l9 7 9-7"/>',
  };
  const icon = (n, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

  function applyI18n(root = document) {
    $$('[data-i18n]', root).forEach((el) => { el.textContent = t(el.dataset.i18n); });
    $$('[data-i18n-placeholder]', root).forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  }

  // ---------- theme ----------
  const root = document.documentElement;
  try { const th = localStorage.getItem('ll_theme'); if (th) root.dataset.theme = th; } catch { /* storage unavailable */ }
  $('#themeBtn').addEventListener('click', () => {
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('ll_theme', root.dataset.theme); } catch { /* ignore */ }
  });

  // ---------- language ----------
  const langSel = $('#langSel');
  if (langSel) {
    langSel.value = I18N[lang] ? lang : 'en';
    langSel.addEventListener('change', () => { try { localStorage.setItem('ll_lang', langSel.value); } catch { /* ignore */ } location.reload(); });
  }

  // ---------- footer: year, social links, and a glow that follows the pointer ----------
  // Add the real account addresses here and the icons appear; nothing is shown until there is a real link.
  const SOCIAL = [/* { name: 'Facebook', url: 'https://…', path: '…' } */];
  (() => {
    const foot = document.querySelector('.site-footer'); if (!foot) return;
    const yr = $('#footYear'); if (yr) yr.textContent = new Date().getFullYear();
    const soc = $('#footSocial');
    if (soc) { if (SOCIAL.length) soc.innerHTML = SOCIAL.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener" aria-label="${esc(x.name)}"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="${esc(x.path)}"/></svg></a></li>`).join(''); else soc.remove(); }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let tx = 50, ty = 0, cx = 50, cy = 0, raf = 0;
    const step = () => { cx += (tx - cx) * 0.08; cy += (ty - cy) * 0.08; foot.style.setProperty('--gx', cx.toFixed(2) + '%'); foot.style.setProperty('--gy', cy.toFixed(2) + 'px'); raf = (Math.abs(tx - cx) > 0.1 || Math.abs(ty - cy) > 0.1) ? requestAnimationFrame(step) : 0; };
    const go = () => { if (!raf) raf = requestAnimationFrame(step); };
    foot.addEventListener('pointermove', (e) => { const r = foot.getBoundingClientRect(); tx = Math.min(100, Math.max(0, (e.clientX - r.left) / r.width * 100)); ty = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) * -60; go(); });
    foot.addEventListener('pointerleave', () => { tx = 50; ty = 0; go(); });
  })();

  // ---------- background video ----------
  // One looping clip per visit: cycling through all three cost desktop visitors over 20 MB.
  const video = $('#bgVideo');
  const clipUrl = () => `/media/sunset${innerWidth <= 760 ? '-360' : ''}.mp4`; // smaller file on phones
  let videoOn = !(matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData || /2g|3g/.test(navigator.connection?.effectiveType || '') || (navigator.connection?.downlink || 10) < 2 || (navigator.connection?.rtt || 0) > 600);
  const bgEl = $('.bg');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The home page starts with the clip bare and dark under the headline, then settles into the same tint every other page has.
  function syncBg() {
    const home = document.body.classList.contains('is-home');
    const p = home ? Math.min(scrollY / 280, 1) : 1;
    bgEl.style.setProperty('--tint', (0.94 * p).toFixed(3));
    const shade = home ? (1 - p).toFixed(3) : '0';
    bgEl.style.setProperty('--shade', shade);
    document.documentElement.style.setProperty('--shade', shade); // headings under the hero follow it
    video.style.transform = home && !calm ? `scale(${(1 + Math.min(scrollY, 600) / 600 * 0.1).toFixed(3)})` : '';
  }
  function syncVideo() {
    if (videoOn) {
      if (!video.src) video.src = clipUrl();
      video.play().catch(() => { /* autoplay blocked: the dark green shows instead */ });
    } else video.pause();
    syncBg();
  }
  let bgPending = false;
  addEventListener('scroll', () => {
    if (bgPending) return;
    bgPending = true;
    requestAnimationFrame(() => { syncBg(); bgPending = false; });
  }, { passive: true });
  video.muted = true;
  video.loop = true;

  // ---------- nav ----------
  function renderNav() {
    const u = state.user;
    const links = [['#/', t('browse')]];
    if (u && u.role === 'customer') links.push(['#/saved', t('saved')], ['#/requests', t('requests')], ['#/inbox', t('inbox')]);
    if (u && u.role === 'lender') links.push(['#/dashboard', t('dashboard')], ['#/requests', t('requests')], ['#/inbox', t('inbox')]);
    if (u && u.role === 'admin') links.push(['#/admin', t('admin')]);
    const here = path().split('/').slice(0, 2).join('/') || '#/';
    const icons = { '#/': 'home', '#/saved': 'heart', '#/inbox': 'chat', '#/requests': 'mail', '#/dashboard': 'list', '#/admin': 'shield', '#/login': 'key', '#/register': 'user' };
    const item = ([h, l]) => `<a href="${h}" class="${here === h ? 'active' : ''}"${here === h ? ' aria-current="page"' : ''}><span class="ico">${icon(icons[h])}</span>${esc(l)}</a>`;
    $('#nav').innerHTML = links.map(item).join('')
      + (u && !u.email_verified && u.role !== 'admin' ? '<a href="#/verify" class="nav-warn"><span class="ico">' + icon('mail') + '</span>Verify email</a>' : '')
      + '<span class="spacer"></span>'
      + (u
        ? `<span class="who">${esc(u.name)}</span><button type="button" id="logoutBtn"><span class="ico">${icon('out')}</span>${esc(t('logout'))}</button>`
        : [['#/login', t('login')], ['#/register', t('register')]].map(item).join(''));
    $('#addListing').classList.toggle('hidden', !!u && u.role !== 'lender');
    $('#addListing').setAttribute('href', u ? '/new' : '/register');
    $('#addListing').textContent = t('add_listing');
    $('#bellBtn').classList.toggle('hidden', !u);
    const lo = $('#logoutBtn');
    if (lo) lo.addEventListener('click', async () => { lo.disabled = true; try { await api('/auth/logout', { method: 'POST' }); } catch (e) { lo.disabled = false; return toast(e.message); } state.user = null; sessionStorage.removeItem('ll_chat'); renderNav(); go('#/'); });
  }
  async function refreshBell() {
    if (!state.user) return;
    try {
      const { unread } = await api('/notifications');
      const b = $('#bellCount');
      b.textContent = unread > 9 ? '9+' : unread;
      b.classList.toggle('hidden', !unread);
    } catch { /* offline */ }
  }
  setInterval(refreshBell, 30000);

  // ---------- maps ----------
  const TILE = {
    street: () => L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 17, attribution: '&copy; OpenStreetMap contributors' }),
    satellite: () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' }),
  };
  // Leaving the page mid-zoom makes Leaflet finish the animation on a map that is already removed, and it throws. Make that a no-op.
  function makeMap(el, opts = {}) {
    if (!L.Map.prototype._zoomEndGuarded) {
      const done = L.Map.prototype._onZoomTransitionEnd;
      L.Map.prototype._onZoomTransitionEnd = function () { if (this._mapPane) return done.apply(this, arguments); };
      L.Map.prototype._zoomEndGuarded = true;
    }
    const map = L.map(el, { zoomControl: true, ...opts });
    let mode = 'street';
    let layer = TILE.street().addTo(map);
    const Toggle = L.Control.extend({
      options: { position: 'topright' },
      onAdd() {
        const b = L.DomUtil.create('button', 'layer-toggle');
        b.type = 'button'; b.textContent = 'Satellite'; b.setAttribute('aria-label', 'Switch map layer');
        L.DomEvent.disableClickPropagation(b);
        b.addEventListener('click', () => {
          map.removeLayer(layer);
          mode = mode === 'street' ? 'satellite' : 'street';
          layer = TILE[mode]().addTo(map);
          map.setMaxZoom(layer.options.maxZoom);
          b.textContent = mode === 'street' ? 'Satellite' : 'Map';
        });
        return b;
      },
    });
    map.addControl(new Toggle());
    return map;
  }
  const priceIcon = (l, active = false) => L.divIcon({
    className: '', iconSize: null,
    html: `<span class="price-marker${active ? ' active' : ''}">${esc(l.price === 0 ? '%' : `${l.currency} ${shortNum(l.price)}`)}</span>`,
  });

  // ---------- router ----------
  let cleanup = null;
  const routes = [
    [/^#?\/?$/, viewBrowse],
    [/^#\/listing\/(\d+)$/, viewDetail],
    [/^#\/login$/, viewLogin],
    [/^#\/register$/, viewRegister],
    [/^#\/forgot$/, viewForgot],
    [/^#\/reset\/([a-f0-9]{64})$/, (m) => viewReset(m[1])],
    [/^#\/verify$/, viewVerify, 'any'],
    [/^#\/dashboard$/, viewDashboard, 'lender'],
    [/^#\/new$/, (m) => viewForm(m, null), 'lender'],
    [/^#\/edit\/(\d+)$/, (m) => viewForm(m, m[1]), 'lender'],
    [/^#\/inbox(?:\/(\d+))?$/, viewInbox, 'any'],
    [/^#\/requests$/, viewRequests, 'any'],
    [/^#\/saved$/, viewSaved, 'any'],
    [/^#\/notifications$/, viewNotifications, 'any'],
    [/^#\/admin$/, viewAdmin, 'admin'],
    [/^#\/(about|terms|privacy|contact|credits)$/, (m) => viewPage(m[1])],
  ];
  let lastHash = null;
  const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
  // A new page fades in; re-rendering the same page (after a save, say) does not replay it.
  const swap = (fn) => (document.startViewTransition && !calmMotion.matches ? document.startViewTransition(fn).updateCallbackDone.catch(() => {}) : (fn(), Promise.resolve()));
  async function route() {
    if (cleanup) { cleanup(); cleanup = null; }
    const hash = path();
    const changed = hash !== lastHash; lastHash = hash;
    delete main.dataset.enter; void main.offsetWidth;
    document.body.classList.toggle('is-home', /^#?\/?$/.test(hash));
    document.body.classList.remove('has-cta');
    syncVideo();
    renderNav();
    for (const [re, fn, need] of routes) {
      const m = hash.match(re);
      if (!m) continue;
      if (need && !state.user) { sessionStorage.setItem('ll_next', hash); go('#/login'); return; }
      // Sellers can't reach the listing forms until their email is verified.
      if (need === 'lender' && fn !== viewDashboard && state.user.role === 'lender' && !state.user.email_verified) { go('#/verify'); return; }
      if (need && need !== 'any' && state.user.role !== need) { main.innerHTML = `<div class="page">${empty('You don\'t have access to this page.')}</div>`; return; }
      const kind = skeletonFor(hash);
      if (kind) { if (changed) await swap(() => { main.innerHTML = loading(kind); if (!/^#?\/?$/.test(hash)) scrollTo(0, 0); }); else main.innerHTML = loading(kind); }
      try { await fn(m); } catch (e) { const gone = e.status === 404; document.title = `${gone ? t('not_found') : e.message} · FarmAnswer`; main.innerHTML = `<div class="page">${empty(gone ? t('not_found') : e.message, gone ? t('not_found_hint') : '')}<p class="center">${gone ? `<a class="btn" href="#/">${esc(t('back_to_listings'))}</a>` : `<button class="btn" type="button" id="retryBtn">${esc(t('retry'))}</button>`}</p></div>`; $('#retryBtn')?.addEventListener('click', route); }
      applyI18n(main);
      if (changed && !calmMotion.matches) main.dataset.enter = '1';
      const h1 = $('h1', main);
      document.title = /^#?\/?$/.test(hash) || !h1 ? 'FarmAnswer: land to lease, buy or farm in Kenya' : `${h1.textContent.trim()} · FarmAnswer`;
      if (!/^#?\/?$/.test(hash)) scrollTo(0, 0);
      main.focus({ preventScroll: true });
      return;
    }
    main.innerHTML = `<div class="page">${empty(t('not_found'), t('not_found_hint'))}<p class="center"><a class="btn" href="#/">${esc(t('back_to_listings'))}</a></p></div>`;
    document.title = `${t('not_found')} · FarmAnswer`;
  }
  // Routes are written as '#/listing/5' internally; the address bar shows '/listing/5'.
  function path() { return '#' + (location.pathname.replace(/\/+$/, '') || '/'); }
  function go(h) {
    const target = h.replace(/^#/, '') || '/';
    if (target === location.pathname) { route(); return; }
    history.pushState(null, '', target);
    route();
  }
  window.addEventListener('popstate', route);
  // Links from before the move (#/listing/5, in saved emails and notifications) still work.
  const legacy = () => { if (/^#\//.test(location.hash)) { history.replaceState(null, '', location.hash.slice(1)); return true; } return false; };
  window.addEventListener('hashchange', () => { if (legacy()) route(); });
  // Internal links: real hrefs for crawlers and "open in new tab", handled in-page for everyone else.
  const INTERNAL = /^\/(?!api\/|uploads\/|media\/)/;
  function fixLinks() { $$('a[href^="#/"]').forEach((a) => a.setAttribute('href', a.getAttribute('href').slice(1))); }
  new MutationObserver(fixLinks).observe(document.body, { childList: true, subtree: true });
  fixLinks();
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a[href]');
    if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
    const href = a.getAttribute('href');
    if (/^#\//.test(href)) { e.preventDefault(); go(href); } else if (INTERNAL.test(href)) { e.preventDefault(); go('#' + href); }
  });
  $('.brand').addEventListener('click', () => { browseState.q = ''; browseState.filters = {}; browseState.near = null; browseState.all = false; sessionStorage.removeItem('ll_browse'); });
  // The top bar is see-through over the front-page video until the page is scrolled.
  addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 24), { passive: true });
  // The skip link targets #main, which on a hash router would be read as a route.
  $('.skip').addEventListener('click', (e) => { e.preventDefault(); main.focus(); });

  // ---------- browse ----------
  const FILTER_KEYS = ['land_type', 'listing_type', 'price_min', 'price_max', 'size_min', 'size_max', 'region', 'duration_months', 'sort'];
  const browseState = { q: '', filters: {}, near: null };
  try { Object.assign(browseState, JSON.parse(sessionStorage.getItem('ll_browse') || '{}')); } catch { /* ignore */ }

  // The numbers in the hero come from the newest listing and the real total, never from copy.
  function heroExtras(data) {
    const count = $('#heroCount');
    if (count) count.textContent = `${num(data.total)} ${data.total === 1 ? 'listing' : 'listings'}`;
    const card = $('#heroCard'); const l = data.results && data.results[0];
    if (!card) return;
    if (!l) { card.classList.add('hidden'); return; }
    card.innerHTML = `<p class="glass-kicker">${l.example ? 'Example listing' : 'Newest verified listing'}</p>
      <h2><a href="#/listing/${l.id}">${esc(l.title)}</a></h2>
      <dl class="glass-stats"><div><dt>Size</dt><dd>${esc(sizeText(l))}</dd></div><div><dt>Price</dt><dd>${esc(priceText(l))}</dd></div><div><dt>${l.example ? 'Status' : 'Checked'}</dt><dd>${l.example ? '<span class="glass-ex">Example only</span>' : `Level ${Number(l.verification_level) || 0} of 3`}</dd></div></dl>
      <a class="glass-link" href="#/listing/${l.id}">See this listing</a>`;
    card.classList.remove('hidden');
  }
  async function viewBrowse() {
    const m = state.meta;
    const opt = (list, label = (x) => t(x)) => `<option value="">${esc(t('any'))}</option>` + list.map((x) => `<option value="${esc(x)}">${esc(label(x))}</option>`).join('');
    main.innerHTML = `
      <div class="browse" id="browse">
        <div class="hero-band" id="heroBand">
          <div class="hero-corners" aria-hidden="true"><span>Kenya</span><span id="heroCount"></span></div>
          <div class="hero-grid"><div class="hero-main">
          <header class="hero"><h1>${esc(t('tagline'))}</h1><p>${esc(t('hero_sub'))}</p></header>
          <div class="searchbar">
            <form id="searchForm" role="search">
              <label for="q" class="sr-only">${esc(t('search'))}</label>
              <input id="q" name="q" type="search" placeholder="${esc(t('search_placeholder'))}" value="${esc(browseState.q)}">
              <button class="btn primary" type="submit" aria-label="${esc(t('search'))}">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M10 2a8 8 0 0 1 6.3 12.9l5.4 5.4-1.4 1.4-5.4-5.4A8 8 0 1 1 10 2zm0 2a6 6 0 1 0 0 12 6 6 0 0 0 0-12z"/></svg><span class="search-label">${esc(t('search'))}</span>
              </button>
            </form>
            <div class="row" style="margin-top:var(--sp-2)">
              <button class="btn small" type="button" id="filterBtn" aria-expanded="false" aria-controls="filters">${esc(t('filters'))} <span id="filterCount"></span></button>
              <button class="btn find-btn" type="button" id="findBtn">${esc(t('find_land'))}</button>
              <button class="btn map-toggle" type="button" id="viewToggle" aria-pressed="false">${icon('map', 18)} ${esc(t('map'))}</button>
            </div>
          </div>
          </div>
          <aside class="glass-card hidden" id="heroCard" aria-label="Newest listing"></aside></div>
        </div>
          <div class="chips" id="chips" role="group" aria-label="${esc(t('land_type'))}">${['', ...m.land_types].map((x) => `<button type="button" class="chip" data-type="${esc(x)}">${esc(x ? t(x) : t('any'))}</button>`).join('')}</div>
          <form class="filters" id="filters" aria-label="${esc(t('filters'))}">
            <div class="grid2">
              <div class="field"><label for="f_land_type">${esc(t('land_type'))}</label><select id="f_land_type" name="land_type">${opt(m.land_types)}</select></div>
              <div class="field"><label for="f_listing_type">${esc(t('listing_type'))}</label><select id="f_listing_type" name="listing_type">${opt(m.listing_types)}</select></div>
              <div class="field"><label for="f_price_min">${esc(t('price'))} ${esc(t('min'))}</label><input id="f_price_min" name="price_min" type="number" min="0" inputmode="numeric"></div>
              <div class="field"><label for="f_price_max">${esc(t('price'))} ${esc(t('max'))}</label><input id="f_price_max" name="price_max" type="number" min="0" inputmode="numeric"></div>
              <div class="field"><label for="f_size_min">${esc(t('size_acres'))} ${esc(t('min'))}</label><input id="f_size_min" name="size_min" type="number" min="0" step="any" inputmode="decimal"></div>
              <div class="field"><label for="f_size_max">${esc(t('size_acres'))} ${esc(t('max'))}</label><input id="f_size_max" name="size_max" type="number" min="0" step="any" inputmode="decimal"></div>
              <div class="field"><label for="f_region">${esc(t('region'))}</label><input id="f_region" name="region" placeholder="e.g. Nakuru, Eldoret"></div>
              <div class="field"><label for="f_duration">${esc(t('duration'))}</label><input id="f_duration" name="duration_months" type="number" min="1" inputmode="numeric" placeholder="e.g. 24"></div>
            </div>
            <div class="row filter-tools">
              <button class="btn primary small" type="submit">${esc(t('search'))}</button>
              <button class="btn small" type="button" id="nearBtn" aria-pressed="${!!browseState.near}">${icon('pin', 16)} ${esc(t('near_me'))}</button>
              <button class="btn small" type="button" id="clearBtn">${esc(t('clear'))}</button>
            </div>
          </form>
          <div class="result-head">
            <h2 id="count" aria-live="polite"></h2>
            <label class="row small"><span class="sr-only">${esc(t('sort'))}</span>
              <select id="sort" name="sort">${['newest', 'price_asc', 'price_desc', 'size_asc', 'size_desc'].map((s) => `<option value="${s}">${esc(t(s))}</option>`).join('')}</select>
            </label>
          </div>
          <div class="results" id="results"></div>
        <div id="landing" class="hidden">
          <p class="center"><button class="btn" type="button" id="seeAll"></button></p>
          <section aria-labelledby="typesTitle"><h2 id="typesTitle">${esc(t('by_type'))}</h2><div class="tiles" id="tiles"></div></section>
          ${!state.user || state.user.role === 'lender' ? `<section class="sellrow"><div><h2>${esc(t('sell_title'))}</h2><p>${esc(t('sell_text'))}</p></div><a class="btn primary" href="${state.user ? '#/new' : '#/register'}">${esc(t('add_listing'))}</a></section>` : ''}
        </div>
        <div class="map-wrap"><div id="map" class="map" role="region" aria-label="Map of listings"></div></div>
      </div>`;

    const filtersEl = $('#filters');
    for (const k of FILTER_KEYS) { const el = filtersEl.elements[k] || $(`#${k}`); if (el && browseState.filters[k]) el.value = browseState.filters[k]; }
    if (browseState.filters.sort) $('#sort').value = browseState.filters.sort;

    const map = makeMap('map', { center: [-1.0, 33.5], zoom: 6 });
    const cluster = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 45 });
    map.addLayer(cluster);
    const markers = new Map();
    let activeId = null;
    let seq = 0;
    let alive = true; // false once the user navigates away
    let lastBounds = [];
    const fit = () => { if (lastBounds.length) map.fitBounds(lastBounds, { padding: [40, 40], maxZoom: 12 }); };

    function setActive(id) {
      if (activeId && markers.has(activeId)) { const [mk, l] = markers.get(activeId); mk.setIcon(priceIcon(l)); }
      activeId = id;
      if (markers.has(id)) { const [mk, l] = markers.get(id); mk.setIcon(priceIcon(l, true)); }
    }

    // The front page until someone searches: a few new listings, land types and the seller invitation.
    const isLanding = () => !browseState.q && !browseState.near && !browseState.all
      && !Object.entries(browseState.filters).some(([k, v]) => v && k !== 'sort');
    function setMode(landing) {
      $('#browse').classList.toggle('landing', landing);
      $('#landing').classList.toggle('hidden', !landing);
      document.body.classList.toggle('is-home', landing);
      syncVideo();
      if (typeof syncMapInert === 'function') syncMapInert();
    }
    function drawTiles(data) {
      const complete = data.total <= data.results.length; // only show counts we can stand behind
      $('#tiles').innerHTML = state.meta.land_types.map((type) => {
        const mine = data.results.filter((l) => l.land_type === type);
        if (!mine.length) return '';
        const pic = mine.find((l) => l.cover);
        return `<button type="button" class="typelink tile" data-type="${esc(type)}">${pic ? `<img src="${esc(pic.cover)}" alt="" loading="lazy" decoding="async">` : ''}<span><strong>${esc(t(type))}</strong>${complete ? `<small>${mine.length} ${mine.length === 1 ? 'listing' : 'listings'}</small>` : ''}</span></button>`;
      }).join('');
    }

    async function load() {
      const my = ++seq;
      const landing = isLanding();
      setMode(landing);
      const params = new URLSearchParams();
      if (browseState.q) params.set('q', browseState.q);
      for (const [k, v] of Object.entries(browseState.filters)) if (v) params.set(k, v);
      if (browseState.near) { params.set('near_lat', browseState.near.lat); params.set('near_lng', browseState.near.lng); params.set('radius_km', 100); }
      sessionStorage.setItem('ll_browse', JSON.stringify(browseState));
      syncChips();
      const active = Object.entries(browseState.filters).filter(([k, v]) => v && k !== 'sort').length;
      $('#filterCount').textContent = active ? `(${active})` : '';
      $('#nearBtn').setAttribute('aria-pressed', !!browseState.near);
      // The last answer for this exact search is shown straight away (slow connections), then refreshed.
      const ckey = `ll_list:${state.user ? state.user.id : 0}:${params}`;
      let cached = null;
      try { cached = JSON.parse(sessionStorage.getItem(ckey)); } catch { /* none */ }
      if (!cached) $('#results').innerHTML = Array.from({ length: 6 }, () => `<div class="sk-card">${sk('sk-photo')}${sk('sk-line w60')}${sk('sk-line w80')}${sk('sk-line w40')}</div>`).join('');
      const paint = (data) => {
      $('#count').textContent = landing ? t('newest_land') : t(data.total === 1 ? 'result_one' : 'results', { n: data.total });
      if (landing) {
        drawTiles(data);
        heroExtras(data);
        $('#seeAll').textContent = t('see_all', { n: data.total });
        $('#seeAll').classList.toggle('hidden', data.total <= 6);
      }
      cluster.clearLayers(); markers.clear();
      if (!data.results.length) { $('#results').innerHTML = empty(t('no_results'), t('no_results_hint')); return; }
      $('#results').innerHTML = (landing ? data.results.slice(0, 6) : data.results).map((l) => `
        <a class="card lcard" href="#/listing/${l.id}" data-id="${l.id}">
          ${coverImg(l)}
          <div>
            <div class="price">${esc(priceText(l))}</div>
            <div class="lfacts"><b>${esc(sizeText(l))}</b> · ${esc(t(l.land_type))}${l.negotiable ? ` · ${esc(t('negotiable'))}` : ''}${l.distance_km != null ? ` · ${l.distance_km} km` : ''}</div>
            <div class="meta">${esc(place(l))}</div>
            <h3>${esc(cardTitle(l))}</h3>
            <div class="row">${levelPill(l)} ${typePills(l)}</div>
          </div>
        </a>`).join('');
      const bounds = [];
      for (const l of data.results) {
        if (l.lat == null) continue;
        const mk = L.marker([l.lat, l.lng], { icon: priceIcon(l), title: `${l.title}, ${priceText(l)}`, keyboard: true });
        mk.bindPopup(`<a class="popup-card" href="#/listing/${l.id}">${l.cover ? photoFig(l.cover, l, { cls: 'pop' }) : ''}<strong>${esc(l.title)}</strong><br>${esc(priceText(l))}<br><span class="muted">${esc(sizeText(l))} · ${esc(place(l))}</span></a>`);
        mk.on('click', () => setActive(l.id));
        cluster.addLayer(mk);
        markers.set(l.id, [mk, l]);
        bounds.push([l.lat, l.lng]);
      }
      if (browseState.near) bounds.push([browseState.near.lat, browseState.near.lng]);
      lastBounds = bounds;
      map.invalidateSize();
      fit();
      };
      if (cached) paint(cached);
      let data;
      try { data = await api(`/listings?${params}`); } catch (e) { if (!cached && alive && my === seq) $('#results').innerHTML = empty(e.message); return; }
      if (!alive || my !== seq) return; // left the page, or a newer search started
      const text = JSON.stringify(data);
      try { sessionStorage.setItem(ckey, text); } catch { /* storage full or blocked */ }
      if (!cached || JSON.stringify(cached) !== text) paint(data);
    }

    const syncChips = () => $$('.chip').forEach((c) => c.setAttribute('aria-pressed', c.dataset.type === (browseState.filters.land_type || '')));
    $('#chips').addEventListener('click', (e) => {
      const c = e.target.closest('.chip'); if (!c) return;
      browseState.filters.land_type = c.dataset.type;
      filtersEl.elements.land_type.value = c.dataset.type;
      load();
    });
    $('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); browseState.q = $('#q').value.trim(); load(); });
    filtersEl.addEventListener('submit', (e) => {
      e.preventDefault();
      for (const k of FILTER_KEYS) if (filtersEl.elements[k]) browseState.filters[k] = filtersEl.elements[k].value;
      load();
    });
    $('#sort').addEventListener('change', (e) => { browseState.filters.sort = e.target.value; load(); });
    $('#filterBtn').addEventListener('click', () => { const o = filtersEl.classList.toggle('open'); $('#filterBtn').setAttribute('aria-expanded', o); });
    const showResults = () => load().then(() => { if (alive) scrollTo(0, 0); });
    $('#seeAll').addEventListener('click', () => { browseState.all = true; showResults(); });
    $('#findBtn').addEventListener('click', () => { browseState.all = true; showResults(); });
    $('#tiles').addEventListener('click', (e) => {
      const tile = e.target.closest('.typelink'); if (!tile) return;
      browseState.filters.land_type = tile.dataset.type;
      filtersEl.elements.land_type.value = tile.dataset.type;
      showResults();
    });
    $('#clearBtn').addEventListener('click', () => { browseState.all = false; browseState.q = ''; browseState.filters = {}; browseState.near = null; $('#q').value = ''; filtersEl.reset(); $('#sort').value = 'newest'; load(); });
    $('#nearBtn').addEventListener('click', () => {
      if (browseState.near) { browseState.near = null; load(); return; }
      if (!navigator.geolocation) return toast('Location is not available in this browser.');
      $('#nearBtn').disabled = true;
      navigator.geolocation.getCurrentPosition(
        (p) => { $('#nearBtn').disabled = false; browseState.near = { lat: p.coords.latitude, lng: p.coords.longitude }; load(); },
        () => { $('#nearBtn').disabled = false; toast('Couldn\'t get your location. Check location permissions.'); },
        { timeout: 10000 },
      );
    });
    $('#viewToggle').addEventListener('click', () => {
      const show = $('#browse').classList.toggle('show-map');
      $('#viewToggle').setAttribute('aria-pressed', show);
      syncMapInert();
      $('#viewToggle').innerHTML = show ? `${icon('close', 18)} ${esc(t('close_map'))}` : `${icon('map', 18)} ${esc(t('map'))}`;
      if (show) { setTimeout(() => { map.invalidateSize(); fit(); }, 0); }
    });
    // On a wide screen the list stays usable beside the map; otherwise the map covers it.
    function syncMapInert() {
      const b = $('#browse'); if (!b) return;
      const covers = b.classList.contains('show-map') && !(innerWidth >= 1000 && !b.classList.contains('landing'));
      // The Map / Close map button lives in the hero, so the hero is not made inert as a whole.
      for (const sel of ['.hero-corners', '.hero-main > .hero', '#searchForm', '#filterBtn', '#heroCard', '#chips', '#filters', '.result-head', '#results', '#landing']) { const el = $(sel); if (el) el.inert = covers; }
    }
    // The floating Map button steps aside when the footer is on screen so it never sits on top of it.
    const footerIO = 'IntersectionObserver' in window ? new IntersectionObserver((es) => { const tg = $('#viewToggle'); if (tg) tg.classList.toggle('away', es[0].isIntersecting); }) : null;
    if (footerIO) footerIO.observe(document.querySelector('.site-footer'));
    const onResize = () => { syncMapInert(); map.invalidateSize(); };
    addEventListener('resize', onResize);
    // the header video covers exactly the hero band
    const band = $('#heroBand');
    const ro = new ResizeObserver(() => document.body.style.setProperty('--hero-h', `${band.getBoundingClientRect().bottom + scrollY}px`));
    ro.observe(band);
    cleanup = () => { alive = false; removeEventListener('resize', onResize); ro.disconnect(); if (footerIO) footerIO.disconnect(); map.remove(); };
    await load();
  }

  // ---------- detail ----------
  async function viewDetail(m) {
    const { listing: l } = await api(`/listings/${m[1]}`);
    const u = state.user;
    const f = l.features || {};
    const featureRows = [
      ['Water source', f.water_source], ['Road access', f.road_access], ['Soil type', f.soil_type],
      ['Electricity', f.electricity ? 'Yes' : null], ['Fenced', f.fenced ? 'Yes' : null], ['Borehole', f.borehole ? 'Yes' : null], ['Irrigation', f.irrigation ? 'Yes' : null],
    ].filter(([k, v]) => v && !(/^(Borehole|Irrigation)$/.test(k) && new RegExp(k === 'Borehole' ? 'borehole' : 'irrigat', 'i').test(f.water_source || '')));
    const splitPrice = (s) => { const i = s.indexOf(' / '); return i < 0 ? esc(s) : `${esc(s.slice(0, i))}<span class="per">${esc(s.slice(i))}</span>`; };
    const dur = (() => {
      const a = l.duration_min, b = l.duration_max, unit = l.duration_unit || '';
      if (a == null && b == null) return '—';
      if (a != null && b != null && a !== b) return `${a} to ${b} ${unit}`;
      return `${a ?? b} ${unit}`;
    })();
    const canNegotiate = u && u.role === 'customer' && l.status === 'verified';
    const cta = !l.is_owner && l.status === 'verified' && (!u || u.role === 'customer');
    const lvl = Number(l.verification_level) || 0;
    const proof = l.example ? 'Example listing: not a real offer.' : lvl > 0 ? `Checked by a person: level ${lvl} of 3. We reviewed the title deed and owner ID.` : 'Not yet checked by a person. Visit the land and do your own title search.';
    main.innerHTML = `
      <div class="page">
        <p><a href="#/">← ${esc(t('browse'))}</a></p>
        ${l.status !== 'verified' ? `<p class="notice">This listing is <strong>${esc(t(`status_${l.status}`))}</strong> and isn't visible to customers.${l.reject_reason ? ` Reason: ${esc(l.reject_reason)}` : ''}</p>` : ''}
        <div class="detail">
          <div>
            <div class="gallery">
              ${l.photos.length ? `<figure class="fig gallery-main"><img class="main" id="mainPhoto" src="${esc(l.photos[0].url)}" alt="Photo 1 of ${l.photos.length}: ${esc(capText(l))}"></figure>` : '<div class="main skeleton" style="animation:none"></div>'}
              ${l.photos.length > 1 ? `<div class="thumbs">${l.photos.map((p, i) => `<button type="button" data-src="${esc(p.url)}" data-i="${i + 1}" aria-current="${i === 0}" aria-label="Show photo ${i + 1}" title="Photo ${i + 1} of ${l.photos.length}"><img src="${esc(p.url)}" alt="Thumbnail of photo ${i + 1}"></button>`).join('')}</div>` : ''}
            </div>
            <div class="row" style="margin-top:var(--sp-4)">${levelPill(l)} ${l.site_check && l.site_check.passed ? sitePill : ''} ${typePills(l)} <span class="pill">${esc(t(l.land_type))}</span></div>
            <h1 style="margin-top:var(--sp-2)">${esc(l.title)}</h1>
            <p class="muted">${esc(place(l))}</p>
            <div class="facts">
              <div class="fact"><div class="k">Size</div><div class="v">${esc(sizeText(l))}</div></div>
              <div class="fact"><div class="k">${esc(t('price'))}</div><div class="v">${esc(priceText(l))}</div></div>
              <div class="fact"><div class="k">Duration</div><div class="v">${esc(dur)}</div></div>
              <div class="fact"><div class="k">Available from</div><div class="v">${esc(l.available_from ? niceDate(l.available_from) : 'Now')}</div></div>
            </div>
            ${verificationBox(l)}
            <h2>${esc(t('description'))}</h2>
            <p style="white-space:pre-wrap">${esc(l.description) || '<span class="muted">No description.</span>'}</p>
            ${l.permitted_uses.length ? `<h2>${esc(t('permitted'))}</h2><div class="tags">${l.permitted_uses.map((x) => `<span class="tag">✓ ${esc(x)}</span>`).join('')}</div>` : ''}
            ${l.prohibited_uses.length ? `<h2 style="margin-top:var(--sp-4)">${esc(t('prohibited'))}</h2><div class="tags">${l.prohibited_uses.map((x) => `<span class="tag no">✕ ${esc(x)}</span>`).join('')}</div>` : ''}
            ${l.uses_notes ? `<p class="muted small" style="margin-top:var(--sp-2)">${esc(l.uses_notes)}</p>` : ''}
            ${featureRows.length ? `<h2 style="margin-top:var(--sp-4)">${esc(t('features'))}</h2><div class="facts">${featureRows.map(([k, v]) => `<div class="fact"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div></div>`).join('')}</div>` : ''}
            ${l.lat != null ? `<h2>Location</h2><div id="detailMap" class="detail-map"></div>` : ''}
          </div>
          <aside class="sticky">
            <div class="card pad">
              <div class="big-price">${splitPrice(priceText(l))}</div>
              ${l.negotiable ? `<p class="muted small" style="margin:0">${esc(t('negotiable'))}</p>` : ''}
              <p class="small">Listed by <strong>${esc(l.owner.name)}</strong></p>
              ${canNegotiate ? `
                <button class="btn primary" id="reqBtn" type="button" style="width:100%;margin-top:var(--sp-3)">${esc(t('send_request'))}</button>
                <div class="row" style="margin:12px 0">
                  <button class="btn" id="offerBtn" type="button">${esc(t('make_offer'))}</button>
                  <button class="btn" id="msgBtn" type="button">${esc(t('message_owner'))}</button>
                </div>` : ''}
              ${!u && cta ? `<p class="proof small">${esc(proof)}</p><a class="btn primary" href="#/register" style="width:100%">Sign up to message the owner</a>` : ''}
              ${u && l.status === 'verified' && !l.is_owner ? `<button class="btn small" id="saveBtn" type="button" aria-pressed="${l.saved}">${icon('heart', 16)} <span>${esc(t(l.saved ? 'unsave' : 'save'))}</span></button>` : ''}
              ${l.is_owner ? `<a class="btn" href="#/edit/${l.id}">${esc(t('edit'))}</a>` : ''}
              <h3 style="margin-top:var(--sp-4)">${esc(t('contacts'))}</h3>
              ${l.contacts ? `<ul class="small" style="padding-left:var(--sp-5);margin:0">
                  ${l.contacts.phone ? `<li>Phone: <a href="tel:${esc(l.contacts.phone)}">${esc(l.contacts.phone)}</a></li>` : ''}
                  ${l.contacts.whatsapp ? `<li>WhatsApp: <a href="https://wa.me/${esc(l.contacts.whatsapp.replace(/\D/g, ''))}" target="_blank" rel="noopener">${esc(l.contacts.whatsapp)}</a></li>` : ''}
                  ${l.contacts.email ? `<li>Email: <a href="mailto:${esc(l.contacts.email)}">${esc(l.contacts.email)}</a></li>` : ''}
                </ul>` : `<p class="small"><a href="#/login">${esc(t('login_for_contacts'))}</a></p>`}
              ${l.deed_url ? `<p><a class="btn small" href="${esc(l.deed_url)}" target="_blank" rel="noopener">${esc(t('view_deed'))}</a></p>` : ''}
              ${l.id_url ? `<p class="small muted">Your ID: <a href="${esc(l.id_url)}" target="_blank" rel="noopener">view</a> (only you and admins can see this)</p>` : ''}
              <p class="notice" style="margin-top:var(--sp-3)">${esc(t('disclaimer'))}</p>
              ${u && !l.is_owner ? `<button class="btn small danger" id="reportBtn" type="button">⚑ ${esc(t('report'))}</button>` : ''}
            </div>
          </aside>
        </div>
        ${cta ? `<div class="detail-cta"><div><div class="p">${esc(priceText(l))}</div></div>${u ? '<button class="btn primary" id="ctaReq" type="button">' + esc(t('send_request')) + '</button>' : '<a class="btn primary" href="#/register">Message the owner</a>'}</div>` : ''}
      </div>`;
    document.body.classList.toggle('has-cta', !!cta);
    const ctaReq = $('#ctaReq'); if (ctaReq) ctaReq.addEventListener('click', () => $('#reqBtn') && $('#reqBtn').click());

    $$('.thumbs button').forEach((b) => b.addEventListener('click', () => {
      $('#mainPhoto').src = b.dataset.src; $('#mainPhoto').alt = `Photo ${b.dataset.i} of ${l.photos.length}: ${capText(l)}`;
      $$('.thumbs button').forEach((x) => x.setAttribute('aria-current', x === b));
    }));
    if (l.lat != null) {
      const map = makeMap('detailMap', { center: [l.lat, l.lng], zoom: 14, scrollWheelZoom: false });
      L.marker([l.lat, l.lng], { title: l.title }).addTo(map);
      cleanup = () => map.remove();
    }
    const saveBtn = $('#saveBtn');
    if (saveBtn) saveBtn.addEventListener('click', async () => {
      const { saved } = await api(`/listings/${l.id}/save`, { method: 'POST' });
      saveBtn.setAttribute('aria-pressed', saved);
      saveBtn.innerHTML = `${icon('heart', 16)} <span>${esc(t(saved ? 'unsave' : 'save'))}</span>`;
    });
    const offerBtn = $('#offerBtn');
    if (offerBtn) offerBtn.addEventListener('click', () => offerDialog({ listing_id: l.id }, l));
    const reqBtn = $('#reqBtn');
    if (reqBtn) reqBtn.addEventListener('click', () => requestDialog(l));
    const msgBtn = $('#msgBtn');
    if (msgBtn) msgBtn.addEventListener('click', () => formDialog({
      title: `${t('message_owner')}`,
      fields: '<div class="field"><label for="d_body">Message</label><textarea id="d_body" name="body" required maxlength="2000">Hello, is this land still available? I\'d like to arrange a site visit.</textarea></div>',
      submit: t('send'),
      onSubmit: async (fd) => { const r = await api('/messages', { method: 'POST', body: { listing_id: l.id, body: fd.get('body') } }); go(`#/inbox/${r.thread_id}`); },
    }));
    const siteBtn = $('#siteBtn');
    if (siteBtn) siteBtn.addEventListener('click', () => siteCheckDialog(l));
    const levelForm = $('#levelForm');
    if (levelForm) levelForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(levelForm);
      try {
        const r = await api(`/admin/listings/${l.id}/level`, { method: 'POST', body: Object.fromEntries(fd) });
        toast(`Level set: ${r.label}`); route();
      } catch (err) { $('#levelErr').textContent = err.message; }
    });
    const reportBtn = $('#reportBtn');
    if (reportBtn) reportBtn.addEventListener('click', () => formDialog({
      title: t('report'),
      fields: '<p class="small muted">Tell us why you think this listing may be fraudulent. Our team will review it.</p><div class="field"><label for="d_reason">Reason</label><textarea id="d_reason" name="reason" required minlength="5" maxlength="1000"></textarea></div>',
      submit: 'Send report',
      onSubmit: async (fd) => { await api(`/listings/${l.id}/report`, { method: 'POST', body: { reason: fd.get('reason') } }); toast('Thanks. Our team will review this listing.'); },
    }));
  }

  // ---------- dialogs ----------
  function formDialog({ title, fields, submit, onSubmit }) {
    const d = $('#dialog');
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${fields}<p class="error" role="alert" id="d_err"></p>
      <div class="row" style="justify-content:flex-end"><button class="btn" value="cancel" type="button" id="d_cancel">Cancel</button><button class="btn primary" type="submit">${esc(submit)}</button></div></form>`;
    const form = $('form', d);
    $('#d_cancel', d).addEventListener('click', () => d.close());
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button[type=submit]', form); btn.disabled = true;
      try { await onSubmit(new FormData(form)); d.close(); } catch (err) { $('#d_err', d).textContent = err.message; } finally { btn.disabled = false; }
    });
    d.showModal();
    const first = $('input,textarea,select', form); if (first) first.focus();
  }
  const KIND_WORDS = { lease: 'Lease it', sale: 'Buy it', partnership: 'Farm in partnership' };
  function requestDialog(l) {
    const kinds = (l.listing_types && l.listing_types.length ? l.listing_types : ['lease']).filter((k) => KIND_WORDS[k]);
    formDialog({
      title: t('send_request'),
      fields: `
        <div class="field"><label for="d_kind">What do you want to do?</label>
          <select id="d_kind" name="kind">${kinds.map((k) => `<option value="${k}">${esc(KIND_WORDS[k])}</option>`).join('')}</select></div>
        <div class="field"><label for="d_size">How much land (acres)</label><input id="d_size" name="size_acres" type="number" min="0.01" step="any" inputmode="decimal" placeholder="Optional"></div>
        <div class="field"><label for="d_budget">Your budget (${esc(l.currency)})</label><input id="d_budget" name="budget" type="number" min="1" inputmode="numeric" placeholder="Optional"></div>
        <div class="field"><label for="d_start">When would you start?</label><input id="d_start" name="start_date" type="date"></div>
        <div class="field"><label for="d_rmsg">Tell the owner what you need</label><textarea id="d_rmsg" name="message" required minlength="5" maxlength="1500" placeholder="What you will use the land for, and when you can visit."></textarea></div>
        <p class="notice small">${esc(t('disclaimer'))}</p>`,
      submit: t('send_request'),
      onSubmit: async (fd) => {
        await api('/requests', { method: 'POST', body: { listing_id: l.id, kind: fd.get('kind'), size_acres: fd.get('size_acres'), budget: fd.get('budget'), start_date: fd.get('start_date'), message: fd.get('message') } });
        toast('Request sent. You will see the answer here.');
        go('#/requests');
      },
    });
  }
  function offerDialog(target, l, { counterOf = null } = {}) {
    formDialog({
      title: counterOf ? 'Counter-offer' : t('make_offer'),
      fields: `
        <div class="field"><label for="d_price">Your price (${esc(l.currency)}${l.price_unit && l.price_unit !== 'total' ? ` per ${esc(l.price_unit)}` : ''})</label>
          <input id="d_price" name="price" type="number" min="1" required inputmode="numeric" value="${esc(l.price || '')}"></div>
        <div class="field"><label for="d_dur">Proposed duration</label><input id="d_dur" name="duration" maxlength="60" placeholder="e.g. 2 years"></div>
        <div class="field"><label for="d_msg">Message (optional)</label><textarea id="d_msg" name="message" maxlength="1000"></textarea></div>
        <p class="notice small">${esc(t('disclaimer'))}</p>`,
      submit: counterOf ? 'Send counter-offer' : 'Send offer',
      onSubmit: async (fd) => {
        const body = { price: fd.get('price'), duration: fd.get('duration'), message: fd.get('message') };
        if (counterOf) {
          await api(`/offers/${counterOf}/respond`, { method: 'POST', body: { action: 'counter', ...body } });
          route();
        } else {
          const r = await api('/offers', { method: 'POST', body: { ...target, ...body } });
          go(`#/inbox/${r.thread_id}`);
        }
      },
    });
  }

  // ---------- verification ----------
  const siteCheckSummary = (sc) => {
    if (!sc) return '<span class="muted">not done</span>';
    const when = sc.at ? ` · ${esc(new Date(sc.at.replace(' ', 'T') + 'Z').toLocaleDateString())}` : '';
    if (sc.distance_m === undefined) return `<strong>✓ passed</strong>${when}`; // public view
    const detail = `${sc.distance_m} m from pin, GPS ±${sc.accuracy_m} m${when}`;
    return `${sc.passed ? '<strong>✓ passed</strong>' : '<span class="error">✕ not passed</span>'} (${esc(detail)})`
      + (sc.photo_url ? ` · <a href="${esc(sc.photo_url)}" target="_blank" rel="noopener">photo</a>` : '');
  };

  function verificationBox(l) {
    if (l.example) return '<p class="notice"><strong>Example listing.</strong> It shows how a listing looks. This land is not on offer and nothing about it has been checked.</p>';
    const u = state.user;
    const isAdmin = u && u.role === 'admin';
    const level = l.verification_level || 0;
    const steps = [
      ['Documents checked', 'Title deed and owner ID reviewed by FarmAnswer'],
      ['Title search confirmed', 'Official search (Ardhisasa) confirms the owner'],
      ['Site visit confirmed', 'A FarmAnswer agent visited the land'],
    ];
    return `
      <section class="card pad verify-box" aria-label="Verification">
        <h2>Verification</h2>
        <ol class="ladder">${steps.map(([name, desc], i) => `
          <li class="${level > i ? 'done' : ''}"><span class="tick" aria-hidden="true">${level > i ? '✓' : i + 1}</span>
            <div><strong>${esc(name)}</strong>${level > i ? '' : ' <span class="muted small">(not yet)</span>'}<div class="small muted">${esc(desc)}</div></div></li>`).join('')}
        </ol>
        <p class="small">Owner on-site photo check: ${siteCheckSummary(l.site_check)}</p>
        ${l.is_owner && l.lat != null ? '<button class="btn small" id="siteBtn" type="button">' + icon('pin', 16) + ' Do the on-site check</button> <span class="hint">Stand on the land with your phone.</span>' : ''}
        ${isAdmin && ['verified', 'paused'].includes(l.status) ? `
          <form id="levelForm" class="admin-level">
            <h3>Set verification level (admin)</h3>
            <div class="grid3">
              <div class="field"><label for="lv_level">Level</label><select id="lv_level" name="level">
                ${[1, 2, 3].map((n) => `<option value="${n}" ${n === Math.max(level, 1) ? 'selected' : ''}>${n}: ${esc(steps[n - 1][0])}</option>`).join('')}</select></div>
              <div class="field"><label for="lv_ref">Title search reference</label><input id="lv_ref" name="title_search_ref" maxlength="200" value="${esc(l.title_search_ref || '')}" placeholder="needed for level 2+"></div>
              <div class="field"><label for="lv_why">Reason</label><input id="lv_why" name="reason" minlength="5" maxlength="300" required placeholder="kept in the activity log"></div>
              <div class="field"><label for="lv_note">Site visit note</label><input id="lv_note" name="site_visit_note" maxlength="1000" value="${esc(l.site_visit_note || '')}" placeholder="who, when, what was checked (level 3)"></div>
            </div>
            <p class="error" role="alert" id="levelErr"></p>
            <button class="btn small primary" type="submit">Save level</button>
          </form>` : ''}
      </section>`;
  }

  // Camera photo + live GPS fix, taken on the land. The best (most accurate) fix is sent.
  function siteCheckDialog(l) {
    if (!navigator.geolocation) return toast('This device can\'t share its location.');
    let best = null;
    formDialog({
      title: 'On-site check',
      fields: `
        <p class="small">Stand on <strong>${esc(l.title)}</strong>, then take a photo of the land. Your phone's GPS position is recorded with the photo and compared with the map pin (it must be within 300 m).</p>
        <p class="notice small" id="gpsLive">Waiting for GPS… go outside for a better signal.</p>
        <div class="field"><label for="sc_photo">Photo of the land</label>
          <input id="sc_photo" name="photo" type="file" accept="image/*" capture="environment" required></div>`,
      submit: 'Send for review',
      onSubmit: async (fd) => {
        if (!best) throw new Error('No GPS position yet. Wait for the GPS line above to show your accuracy.');
        if (!fd.get('photo') || !fd.get('photo').size) throw new Error('Take a photo of the land first.');
        fd.append('lat', best.latitude); fd.append('lng', best.longitude); fd.append('accuracy', best.accuracy);
        const r = await api(`/listings/${l.id}/site-check`, { method: 'POST', body: fd });
        toast(r.message);
        route();
      },
    });
    const live = $('#gpsLive');
    const watch = navigator.geolocation.watchPosition(
      (p) => {
        if (!best || p.coords.accuracy < best.accuracy) best = p.coords;
        live.textContent = `GPS ready: accurate to about ${Math.round(best.accuracy)} m${best.accuracy > 100 ? ' (needs under 100 m; keep waiting outside)' : ''}.`;
      },
      () => { live.textContent = 'Couldn\'t get your location. Allow location access for this site and try again.'; },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 60000 },
    );
    $('#dialog').addEventListener('close', () => navigator.geolocation.clearWatch(watch), { once: true });
  }

  // ---------- auth ----------
  function afterLogin(user) {
    state.user = user;
    refreshBell();
    const next = sessionStorage.getItem('ll_next'); sessionStorage.removeItem('ll_next');
    if (!user.email_verified && user.role !== 'admin') { go('#/verify'); return; }
    go(next || (user.role === 'lender' ? '#/dashboard' : user.role === 'admin' ? '#/admin' : '#/'));
  }

  // Sign-in pages: form on the left, plain facts on the right (the panel hides on small screens).
  // One centred card for every account page, with three plain promises underneath.
  const authShell = (inner, wide = false) => `
    <div class="auth-wrap">
      <div class="auth-box${wide ? ' wide' : ''}">
        <a class="auth-brand" href="#/" aria-label="FarmAnswer home"><img src="/logo.svg?v=2" width="36" height="36" alt=""><span>FarmAnswer</span></a>
        ${inner}
      </div>
      <ul class="auth-assure" aria-label="What FarmAnswer promises">
        <li>Every listing is checked by a person</li>
        <li>Owner contacts only for signed-in users</li>
        <li>No payments taken on the site</li>
      </ul>
    </div>`;
  const pwField = (id, name, autocomplete, label, extra = '') => `
    <div class="field"><label for="${id}">${esc(label)}</label>
      <div class="pw"><input id="${id}" name="${name}" type="password" autocomplete="${autocomplete}" required ${extra}><button type="button" class="pw-toggle" data-pw="${id}" aria-pressed="false">Show</button></div>
    </div>`;
  main.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pw]'); if (!b) return;
    const input = document.getElementById(b.dataset.pw); const show = input.type === 'password';
    input.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-pressed', String(show));
  });
  // "Continue with Google": the button appears only when the server has a Google client ID.
  let gisLoading;
  const loadGis = () => (window.google && window.google.accounts ? Promise.resolve()
    : (gisLoading ||= new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = resolve; s.onerror = reject; document.head.append(s); })));
  const googleBlock = () => (state.meta.google_client_id ? '<div class="google-block"><div id="gbtn"></div><p class="or"><span>or with email</span></p></div>' : '');
  async function mountGoogle(getRole) {
    const box = $('#gbtn'); if (!box) return;
    const finish = (r) => afterLogin(r.user);
    try { await loadGis(); } catch { $('.google-block').remove(); return; }
    window.google.accounts.id.initialize({
      client_id: state.meta.google_client_id,
      // Use the browser's own floating sign-in sheet instead of opening a separate Google window (essential inside the Android app).
      use_fedcm_for_button: true,
      use_fedcm_for_prompt: true,
      button_auto_select: false,
      callback: async ({ credential }) => {
        try {
          const r = await api('/auth/google', { method: 'POST', body: { credential, role: getRole() } });
          if (!r.needs_role) return finish(r);
          formDialog({
            title: 'Almost there', submit: 'Continue',
            fields: `<fieldset class="field" style="border:0;padding:0"><legend>${esc(t('i_am'))}</legend><div class="role-pick"><label><input type="radio" name="role" value="customer" checked> <span>${esc(t('role_customer'))}</span></label><label><input type="radio" name="role" value="lender"> <span>${esc(t('role_lender'))}</span></label></div></fieldset>`,
            onSubmit: async (fd) => finish(await api('/auth/google', { method: 'POST', body: { credential, role: fd.get('role') } })),
          });
        } catch (err) { toast(err.message); }
      },
    });
    window.google.accounts.id.renderButton(box, { theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular', logo_alignment: 'left', width: Math.max(200, Math.min(400, Math.floor((box.parentElement.getBoundingClientRect().width || innerWidth - 64) - 2))) });
  }
  function viewLogin() {
    main.innerHTML = authShell(`
        <h1>Welcome back</h1>
        <p class="sub">Log in to see owner contacts, save land and message owners.</p>
        ${googleBlock()}
        <form id="loginForm" novalidate>
          <div class="field"><label for="l_email">${esc(t('email'))}</label><input id="l_email" name="email" type="email" autocomplete="email" required></div>
          <div class="field"><div class="label-row"><label for="l_pw">${esc(t('password'))}</label><a class="small" href="#/forgot">Forgot password?</a></div>
            <div class="pw"><input id="l_pw" name="password" type="password" autocomplete="current-password" required><button type="button" class="pw-toggle" data-pw="l_pw" aria-pressed="false">Show</button></div></div>
          <p class="error" role="alert" id="l_err"></p>
          <button class="btn primary block" type="submit">Log in</button>
        </form>
        <p class="switch">New to FarmAnswer? <a href="#/register">Create an account</a></p>`);
    mountGoogle(() => undefined);
    $('#loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = $('button', e.target); btn.disabled = true;
      try { const { user } = await api('/auth/login', { method: 'POST', body: Object.fromEntries(fd) }); afterLogin(user); } catch (err) { $('#l_err').textContent = err.message; } finally { btn.disabled = false; }
    });
  }
  function viewForgot() {
    main.innerHTML = authShell(`
        <h1>Reset your password</h1>
        <p class="sub">Enter the email you signed up with. If there is an account for it, we will send a link to choose a new password.</p>
        <form id="forgotForm">
          <div class="field"><label for="f_email">${esc(t('email'))}</label><input id="f_email" name="email" type="email" autocomplete="email" required></div>
          <div class="hp" aria-hidden="true"><label>Leave this field empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
          <p class="error" role="alert" id="f_err"></p>
          <button class="btn primary block" type="submit">Send reset link</button>
        </form>
        <p class="switch"><a href="#/login">Back to log in</a></p>`);
    $('#forgotForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button', e.target); btn.disabled = true;
      try {
        await api('/auth/forgot-password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
        e.target.innerHTML = '<p role="status"><strong>Check your email.</strong> If there is an account for that address, a reset link is on its way. It works once and expires in an hour.</p>';
      } catch (err) { $('#f_err').textContent = err.message; btn.disabled = false; }
    });
  }
  function viewReset(token) {
    main.innerHTML = authShell(`
        <h1>Choose a new password</h1>
        <p class="sub">Use at least 8 characters, with a letter and a number.</p>
        <form id="resetForm">
          ${pwField('n_pw', 'password', 'new-password', 'New password', 'minlength="8"')}
          <p class="error" role="alert" id="n_err"></p>
          <button class="btn primary block" type="submit">Save password</button>
        </form>`);
    $('#resetForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button', e.target); btn.disabled = true;
      try {
        await api('/auth/reset-password', { method: 'POST', body: { token, password: new FormData(e.target).get('password') } });
        toast('Password changed. Log in with the new one.'); go('#/login');
      } catch (err) { $('#n_err').textContent = err.message; btn.disabled = false; }
    });
  }
  function viewRegister() {
    main.innerHTML = authShell(`
        <h1>Create your account</h1>
        <p class="sub">It is free and takes a minute.</p>
        <form id="regForm">
          <div class="hp" aria-hidden="true"><label>Leave this field empty<input name="website" tabindex="-1" autocomplete="off"></label></div>
          <fieldset class="auth-group"><legend>1. ${esc(t('i_am'))}</legend>
            <div class="role-pick">
              <label><input type="radio" name="role" value="customer" checked><span><strong>${esc(t('role_customer_title'))}</strong><small>${esc(t('role_customer_sub'))}</small></span></label>
              <label><input type="radio" name="role" value="lender"><span><strong>${esc(t('role_lender_title'))}</strong><small>${esc(t('role_lender_sub'))}</small></span></label>
            </div>
          </fieldset>
          ${googleBlock()}
          <fieldset class="auth-group"><legend>2. Your details</legend>
            <div class="field"><label for="r_name">${esc(t('name'))}</label><input id="r_name" name="name" autocomplete="name" required minlength="2"></div>
            <div class="auth-two">
              <div class="field"><label for="r_email">${esc(t('email'))}</label><input id="r_email" name="email" type="email" autocomplete="email" required></div>
              <div class="field"><label for="r_phone">${esc(t('phone'))} <span class="muted">(optional)</span></label><input id="r_phone" name="phone" type="tel" autocomplete="tel" placeholder="+254…"></div>
            </div>
            ${pwField('r_pw', 'password', 'new-password', t('password'), 'minlength="8"')}
            <p class="hint">At least 8 characters, with a letter and a number.</p>
          </fieldset>
          <p class="error" role="alert" id="r_err"></p>
          <button class="btn primary block" type="submit">Create account</button>
          <p class="fine">By signing up you agree to the <a href="#/terms">Terms</a> and the <a href="#/privacy">Privacy policy</a>.</p>
        </form>
        <p class="switch">Already have an account? <a href="#/login">Log in</a></p>`, true);
    mountGoogle(() => (document.querySelector('input[name=role]:checked') || {}).value);
    $('#regForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button', e.target); btn.disabled = true;
      try { const { user } = await api('/auth/register', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); afterLogin(user); } catch (err) { $('#r_err').textContent = err.message; } finally { btn.disabled = false; }
    });
  }

  // ---------- email verification ----------
  function viewVerify() {
    const u = state.user;
    const home = u.role === 'lender' ? '#/dashboard' : '#/';
    if (u.email_verified) { go(home); return; }
    main.innerHTML = `
      <div class="page"><div class="card pad auth">
        <h1>Verify your email</h1>
        <p>Enter the 6-digit code sent to <strong>${esc(u.email)}</strong>. Check your spam folder too.</p>
        ${u.role === 'lender' ? '<p class="notice">You need a verified email before you can list land.</p>' : ''}
        <form id="verifyForm">
          <div class="field"><label for="v_code">Verification code</label><input id="v_code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></div>
          <p class="error" role="alert" id="v_err"></p>
          <button class="btn primary" type="submit" style="width:100%">Verify</button>
        </form>
        <p><button class="btn small" type="button" id="resendBtn">Send a new code</button>
          <button class="btn small" type="button" id="changeBtn">Wrong email?</button></p>
      </div></div>`;
    $('#verifyForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const { user } = await api('/auth/verify-email', { method: 'POST', body: { code: $('#v_code').value } });
        state.user = user; toast('Email verified.'); go(home);
      } catch (err) { $('#v_err').textContent = err.message; }
    });
    $('#resendBtn').addEventListener('click', async () => {
      try { await api('/auth/resend-code', { method: 'POST' }); toast('A new code is on its way.'); } catch (err) { $('#v_err').textContent = err.message; }
    });
    $('#changeBtn').addEventListener('click', () => formDialog({
      title: 'Change email',
      fields: '<div class="field"><label for="d_email">New email</label><input id="d_email" name="email" type="email" required></div><div class="field"><label for="d_pw">Your password</label><input id="d_pw" name="password" type="password" autocomplete="current-password" required></div>',
      submit: 'Save and send code',
      onSubmit: async (fd) => {
        const r = await api('/auth/change-email', { method: 'POST', body: Object.fromEntries(fd) });
        state.user = r.user; toast(r.verification_sent ? 'Code sent.' : 'Saved, but the email could not be sent.'); route();
      },
    }));
  }

  // ---------- lender dashboard ----------
  async function viewDashboard() {
    const { results } = await api('/listings/mine');
    const totals = results.reduce((a, l) => ({ v: a.v + l.views, s: a.s + l.saves, i: a.i + l.inquiries }), { v: 0, s: 0, i: 0 });
    const live = results.filter((l) => l.status === 'verified').length;
    const todo = results.filter((l) => ['draft', 'rejected'].includes(l.status)).length;
    const stat = (n, label) => `<div><dt>${esc(label)}</dt><dd>${n}</dd></div>`;
    main.innerHTML = `
      <div class="page">
        <div class="page-head">
          <div><h1>${esc(t('dashboard'))}</h1><p class="sub">${results.length ? `${results.length} listing${results.length === 1 ? '' : 's'}, ${live} live` : 'Nothing listed yet'}</p></div>
          <a class="btn primary" href="#/new">${esc(t('new_listing'))}</a>
        </div>
        ${todo ? `<p class="notice" role="status"><strong>${todo} listing${todo === 1 ? ' needs' : 's need'} your attention.</strong> Submit drafts for verification, or fix the ones that were rejected.</p>` : ''}
        <dl class="summary">${stat(totals.v, t('views'))}${stat(totals.s, t('saves'))}${stat(totals.i, t('inquiries'))}</dl>
        <div class="mine lrows">
          ${results.length ? results.map((l) => `
            <div class="lrow" data-id="${l.id}">
              ${l.photos[0] ? photoFig(l.photos[0].url, l) : '<div class="noimg" aria-hidden="true"></div>'}
              <div class="lmain">
                <div class="ltitle"><a href="#/listing/${l.id}">${esc(l.title)}</a></div>
                <div class="lmeta">${esc(priceText(l))} · ${esc(sizeText(l))} · ${esc(place(l))}</div>
                <div class="row" style="gap:var(--sp-2);margin-top:var(--sp-2)">${l.example && l.status === 'verified' ? '' : statusPill(l.status)} ${levelPill(l)} ${l.site_check && l.site_check.passed ? sitePill : ''}${l.duplicate_deed ? '<span class="pill rejected">Duplicate deed number</span>' : ''}</div>
                ${l.reject_reason ? `<div class="small error" style="margin-top:var(--sp-2)">Rejected: ${esc(l.reject_reason)}</div>` : ''}
              </div>
              <ul class="lstats" aria-label="Activity"><li><b>${l.views}</b> ${esc(t('views'))}</li><li><b>${l.saves}</b> ${esc(t('saves'))}</li><li><b>${l.inquiries}</b> ${esc(t('inquiries'))}</li></ul>
              <div class="lactions">
                ${['draft', 'rejected'].includes(l.status) ? `<button class="btn small primary" data-act="submit">${esc(t('submit_review'))}</button>` : ''}
                ${l.status === 'verified' ? `<button class="btn small" data-act="pause">${esc(t('pause'))}</button>` : ''}
                ${l.status === 'paused' ? `<button class="btn small primary" data-act="resume">${esc(t('resume'))}</button>` : ''}
                <a class="btn small" href="#/edit/${l.id}">${esc(t('edit'))}</a>
                <details class="more"><summary class="btn small" aria-label="More actions">More</summary>
                  <div class="more-menu">
                    ${l.lat != null ? `<button class="linklike" data-act="site">${l.site_check && l.site_check.passed ? 'Redo on-site check' : 'On-site check'}</button>` : ''}
                    <button class="linklike danger" data-act="delete">${esc(t('delete'))}</button>
                  </div></details>
              </div>
            </div>`).join('') : `<div class="blank"><h2>List your first piece of land</h2><p>Add the details, photos and title deed. We check each listing before it goes live.</p><a class="btn primary" href="#/new">${esc(t('new_listing'))}</a></div>`}
        </div>
      </div>`;
    $('.mine').addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const id = b.closest('[data-id]').dataset.id; const act = b.dataset.act;
      if (act === 'site') return siteCheckDialog(results.find((x) => String(x.id) === id));
      if (act === 'delete') {
        return formDialog({ title: 'Delete listing?', fields: '<p>This permanently removes the listing, its photos and documents. This can\'t be undone.</p>', submit: 'Delete', onSubmit: async () => { await api(`/listings/${id}`, { method: 'DELETE' }); toast('Listing deleted.'); route(); } });
      }
      b.disabled = true;
      try { await api(`/listings/${id}/${act}`, { method: 'POST' }); toast(act === 'submit' ? 'Submitted for verification.' : 'Updated.'); route(); } catch (err) { toast(err.message); b.disabled = false; }
    });
  }

  // ---------- listing form ----------
  async function viewForm(_m, id) {
    const meta = state.meta;
    const l = id ? (await api(`/listings/${id}`)).listing : null;
    if (l && !l.is_owner) throw new Error('You can only edit your own listings.');
    const val = (k, d = '') => esc(l ? (l[k] ?? d) : d);
    const sel = (name, list, cur, label = (x) => t(x)) => `<select id="i_${name}" name="${name}" required>${list.map((x) => `<option value="${esc(x)}" ${x === cur ? 'selected' : ''}>${esc(label(x))}</option>`).join('')}</select>`;
    const checks = (name, list, cur = []) => {
      const extras = cur.filter((x) => !list.includes(x));
      return `<div class="checks">${list.map((x) => `<label><input type="checkbox" name="${name}" value="${esc(x)}" ${cur.includes(x) ? 'checked' : ''}> ${esc(x)}</label>`).join('')}</div>
        <div class="field" style="margin-top:var(--sp-2)"><label for="i_${name}_other" class="small">Other (comma-separated)</label><input id="i_${name}_other" name="${name}_other" value="${esc(extras.join(', '))}"></div>`;
    };
    const f = (l && l.features) || {};
    const u = state.user;
    main.innerHTML = `
      <div class="page">
        <p><a href="#/dashboard">← ${esc(t('dashboard'))}</a></p>
        <h1>${l ? `${esc(t('edit'))}: ${esc(l.title)}` : esc(t('new_listing'))}</h1>
        ${l && ['verified', 'rejected'].includes(l.status) ? '<p class="notice">Saving changes will send this listing back for verification. It will be hidden until an admin approves it again.</p>' : ''}
        <form id="listingForm" class="card pad">
          <fieldset><legend>Basics</legend>
            <div class="field"><label for="i_title">Title</label><input id="i_title" name="title" required minlength="5" maxlength="120" value="${val('title')}" placeholder="e.g. 5 acres of fertile farmland near Nakuru"></div>
            <div class="field"><label for="i_description">${esc(t('description'))}</label><textarea id="i_description" name="description" maxlength="5000">${val('description')}</textarea></div>
            <div class="grid3">
              <div class="field"><label for="i_land_type">${esc(t('land_type'))}</label>${sel('land_type', meta.land_types, l && l.land_type)}</div>
              <div class="field"><label for="i_size">Size</label><input id="i_size" name="size" type="number" step="any" min="0" required inputmode="decimal" value="${val('size')}"></div>
              <div class="field"><label for="i_size_unit">Unit</label>${sel('size_unit', meta.size_units, l ? l.size_unit : 'acres', (x) => x)}</div>
            </div>
            <fieldset class="field" style="border:0;padding:0;margin:0"><legend>${esc(t('listing_type'))}</legend>
              <div class="checks">${meta.listing_types.map((x) => `<label><input type="checkbox" name="listing_types" value="${x}" ${l ? (l.listing_types.includes(x) ? 'checked' : '') : (x === 'lease' ? 'checked' : '')}> ${esc(t(x))}${x === 'partnership' ? ' (profit-sharing)' : ''}</label>`).join('')}</div>
            </fieldset>
          </fieldset>

          <fieldset><legend>${esc(t('price'))} and terms</legend>
            <div class="grid3">
              <div class="field"><label for="i_price">${esc(t('price'))}</label><input id="i_price" name="price" type="number" min="0" required inputmode="numeric" value="${val('price')}"><span class="hint">Use 0 for profit-share only.</span></div>
              <div class="field"><label for="i_currency">Currency</label>${sel('currency', meta.currencies, l ? l.currency : 'KES', (x) => x)}</div>
              <div class="field"><label for="i_price_unit">Per</label>${sel('price_unit', meta.price_units, l ? l.price_unit : 'year')}</div>
            </div>
            <label class="checks"><input type="checkbox" name="negotiable" value="true" ${!l || l.negotiable ? 'checked' : ''}> ${esc(t('negotiable'))}</label>
            <div class="grid3" style="margin-top:var(--sp-3)">
              <div class="field"><label for="i_duration_min">Min. duration</label><input id="i_duration_min" name="duration_min" type="number" min="0" inputmode="numeric" value="${val('duration_min')}"></div>
              <div class="field"><label for="i_duration_max">Max. duration</label><input id="i_duration_max" name="duration_max" type="number" min="0" inputmode="numeric" value="${val('duration_max')}"></div>
              <div class="field"><label for="i_duration_unit">Duration unit</label>${sel('duration_unit', meta.duration_units, l ? l.duration_unit || 'years' : 'years', (x) => x)}</div>
            </div>
            <div class="field"><label for="i_available_from">Available from</label><input id="i_available_from" name="available_from" type="date" value="${val('available_from')}"></div>
          </fieldset>

          <fieldset><legend>Location</legend>
            <div class="grid3">
              <div class="field"><label for="i_country">Country</label><select id="i_country" name="country">${['Kenya'].map((c) => `<option ${l && l.country === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
              <div class="field"><label for="i_region">Region / county</label><input id="i_region" name="region" value="${val('region')}"></div>
              <div class="field"><label for="i_town">Town</label><input id="i_town" name="town" value="${val('town')}"></div>
            </div>
            <div class="field"><label for="i_addr">Find on map</label>
              <div class="row" style="flex-wrap:nowrap"><input id="i_addr" placeholder="Search an address or place"><button class="btn" type="button" id="addrBtn">Find</button></div>
              <span class="hint">Or click on the map to drop the pin at the exact spot.</span></div>
            <p><button class="btn" type="button" id="gpsBtn">${icon('pin', 16)} Use my current location</button>
              <span class="hint" id="gpsHint">Standing on the land? Use your phone's GPS for the most accurate pin.</span></p>
            <div id="pickMap" class="pick-map" aria-label="Map: click to place the pin"></div>
            <p class="small muted" id="latlng">${l && l.lat != null ? `Pin: ${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}` : 'No pin placed yet.'}</p>
            <div class="grid2">
              <div class="field"><label for="i_lat">Latitude</label><input id="i_lat" name="lat" type="number" step="any" min="-90" max="90" inputmode="decimal" value="${val('lat')}"></div>
              <div class="field"><label for="i_lng">Longitude</label><input id="i_lng" name="lng" type="number" step="any" min="-180" max="180" inputmode="decimal" value="${val('lng')}"><span class="hint">Click the map, use your location, or type the coordinates.</span></div>
            </div>
          </fieldset>

          <fieldset><legend>${esc(t('permitted'))}</legend>${checks('permitted_uses', meta.permitted, l ? l.permitted_uses : [])}</fieldset>
          <fieldset><legend>${esc(t('prohibited'))}</legend>${checks('prohibited_uses', meta.prohibited, l ? l.prohibited_uses : ['sub-leasing'])}
            <div class="field"><label for="i_uses_notes">Notes on use</label><input id="i_uses_notes" name="uses_notes" maxlength="1000" value="${val('uses_notes')}"></div></fieldset>

          <fieldset><legend>${esc(t('features'))}</legend>
            <div class="grid2">
              <div class="field"><label for="i_water">Water source</label><input id="i_water" data-feature="water_source" value="${esc(f.water_source || '')}" placeholder="e.g. borehole, river"></div>
              <div class="field"><label for="i_road">Road access</label><input id="i_road" data-feature="road_access" value="${esc(f.road_access || '')}" placeholder="e.g. tarmac 1km"></div>
              <div class="field"><label for="i_soil">Soil type</label><input id="i_soil" data-feature="soil_type" value="${esc(f.soil_type || '')}" placeholder="e.g. red loam"></div>
            </div>
            <div class="checks">${['electricity', 'fenced', 'borehole', 'irrigation'].map((k) => `<label><input type="checkbox" data-feature="${k}" ${f[k] ? 'checked' : ''}> ${k[0].toUpperCase() + k.slice(1)}</label>`).join('')}</div>
          </fieldset>

          <fieldset><legend>Contacts</legend>
            <p class="hint">Shown only to logged-in users.</p>
            <div class="grid3">
              <div class="field"><label for="i_cp">Phone</label><input id="i_cp" name="contact_phone" type="tel" value="${l ? esc(l.contacts?.phone || '') : esc(u.phone || '')}"></div>
              <div class="field"><label for="i_cw">WhatsApp</label><input id="i_cw" name="contact_whatsapp" type="tel" value="${l ? esc(l.contacts?.whatsapp || '') : esc(u.phone || '')}"></div>
              <div class="field"><label for="i_ce">Email</label><input id="i_ce" name="contact_email" type="email" value="${l ? esc(l.contacts?.email || '') : esc(u.email)}"></div>
            </div>
          </fieldset>

          <fieldset><legend>Photos</legend>
            ${l && l.photos.length ? `<div class="photo-strip" id="photoStrip">${l.photos.map((p, i) => `<figure><img src="${esc(p.url)}" alt="Photo ${i + 1} of ${esc(l.title)}"><button type="button" data-photo="${p.id}" aria-label="Remove photo">✕</button></figure>`).join('')}</div>` : ''}
            <div class="field" style="margin-top:var(--sp-2)"><label for="i_photos">Add photos</label><input id="i_photos" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple><span class="hint">JPG, PNG or WebP, up to 5MB each, max 10.</span></div>
          </fieldset>

          <fieldset><legend>Verification documents (private)</legend>
            <p class="hint">Only you and FarmAnswer admins can see these. Your ID is never shown to customers.</p>
            <div class="field"><label for="i_deed_number">Title deed number (optional)</label><input id="i_deed_number" name="deed_number" maxlength="60" value="${val('deed_number')}" placeholder="e.g. NAKURU/BAHATI/1123"><span class="hint">Used to detect duplicate listings of the same land.</span></div>
            <div class="grid2">
              <div class="field"><label for="i_deed">Title deed ${l && l.has_deed ? '(uploaded ✓, replace)' : ''}</label><input id="i_deed" name="deed" type="file" accept="application/pdf,image/jpeg,image/png,image/webp"><span class="hint">PDF or image, up to 10MB.</span></div>
              <div class="field"><label for="i_id">National ID or passport ${l && l.has_id ? '(uploaded ✓, replace)' : ''}</label><input id="i_id" name="id_doc" type="file" accept="application/pdf,image/jpeg,image/png,image/webp"><span class="hint">PDF or image, up to 10MB.</span></div>
            </div>
            <label class="checks"><input type="checkbox" name="show_deed" value="true" ${l && l.show_deed ? 'checked' : ''}> Show title deed to customers</label>
          </fieldset>

          <p class="error" role="alert" id="f_err"></p>
          <div class="row">
            <button class="btn" type="submit" data-submit="false">Save draft</button>
            <button class="btn primary" type="submit" data-submit="true">${esc(t('submit_review'))}</button>
          </div>
        </form>
      </div>`;

    const form = $('#listingForm');
    const start = l && l.lat != null ? [l.lat, l.lng] : [-0.5, 35.5];
    const map = makeMap('pickMap', { center: start, zoom: l && l.lat != null ? 14 : 6 });
    let pin = l && l.lat != null ? L.marker(start, { draggable: true }).addTo(map) : null;
    function setPin(lat, lng, zoom) {
      if (!pin) { pin = L.marker([lat, lng], { draggable: true }).addTo(map); pin.on('dragend', () => { const p = pin.getLatLng(); setPin(p.lat, p.lng); }); } else pin.setLatLng([lat, lng]);
      form.elements.lat.value = lat.toFixed(6); form.elements.lng.value = lng.toFixed(6);
      $('#latlng').textContent = `Pin: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      if (zoom) map.setView([lat, lng], zoom);
    }
    if (pin) pin.on('dragend', () => { const p = pin.getLatLng(); setPin(p.lat, p.lng); });
    map.on('click', (e) => setPin(e.latlng.lat, e.latlng.lng));
    const typedPin = () => {
      const la = parseFloat(form.elements.lat.value), ln = parseFloat(form.elements.lng.value);
      if (Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180) setPin(la, ln, 14);
    };
    form.elements.lat.addEventListener('change', typedPin);
    form.elements.lng.addEventListener('change', typedPin);
    cleanup = () => map.remove();

    async function geocode() {
      const q = $('#i_addr').value.trim(); if (!q) return;
      $('#addrBtn').disabled = true;
      try {
        const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ke,ug,tz&q=${encodeURIComponent(q)}`, { headers: { 'Accept-Language': 'en' } });
        const [hit] = await r.json();
        if (!hit) toast('Place not found. Try a nearby town, or click on the map.'); else setPin(+hit.lat, +hit.lon, 14);
      } catch { toast('Address search is unavailable. Click on the map instead.'); } finally { $('#addrBtn').disabled = false; }
    }
    $('#addrBtn').addEventListener('click', geocode);
    $('#gpsBtn').addEventListener('click', () => {
      if (!navigator.geolocation) return toast('Location is not available on this device.');
      $('#gpsBtn').disabled = true;
      $('#gpsHint').textContent = 'Getting your location…';
      navigator.geolocation.getCurrentPosition(
        (p) => {
          $('#gpsBtn').disabled = false;
          setPin(p.coords.latitude, p.coords.longitude, 17);
          $('#gpsHint').textContent = `Pinned from GPS (accurate to about ${Math.round(p.coords.accuracy)} m). Drag the pin to adjust.`;
        },
        () => {
          $('#gpsBtn').disabled = false;
          $('#gpsHint').textContent = 'Couldn\'t get your location. Allow location access, or click on the map instead.';
        },
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
      );
    });
    $('#i_addr').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); geocode(); } });

    const strip = $('#photoStrip');
    if (strip) strip.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-photo]'); if (!b) return;
      await api(`/listings/${l.id}/photos/${b.dataset.photo}`, { method: 'DELETE' });
      b.closest('figure').remove();
    });

    let submitFlag = 'false';
    $$('button[type=submit]', form).forEach((b) => b.addEventListener('click', () => { submitFlag = b.dataset.submit; }));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#f_err'); err.textContent = '';
      const photos = $('#i_photos').files;
      for (const p of photos) if (p.size > 5 * 1024 * 1024) { err.textContent = `"${p.name}" is larger than 5MB.`; return; }
      for (const inp of [$('#i_deed'), $('#i_id')]) if (inp.files[0] && inp.files[0].size > 10 * 1024 * 1024) { err.textContent = 'Documents must be 10MB or smaller.'; return; }

      const fd = new FormData();
      for (const el of form.elements) {
        if (!el.name || el.type === 'file' || el.name.endsWith('_other') || ['listing_types', 'permitted_uses', 'prohibited_uses'].includes(el.name)) continue;
        if (el.type === 'checkbox') { if (el.checked) fd.append(el.name, el.value); continue; }
        fd.append(el.name, el.value);
      }
      fd.append('listing_types', $$('input[name=listing_types]:checked', form).map((x) => x.value).join(','));
      for (const k of ['permitted_uses', 'prohibited_uses']) {
        const list = [...$$(`input[name=${k}]:checked`, form).map((x) => x.value), ...form.elements[`${k}_other`].value.split(',').map((s) => s.trim()).filter(Boolean)];
        fd.append(k, JSON.stringify(list));
      }
      const feats = {};
      $$('[data-feature]', form).forEach((el) => { feats[el.dataset.feature] = el.type === 'checkbox' ? el.checked : el.value.trim(); });
      fd.append('features', JSON.stringify(feats));
      for (const p of photos) fd.append('photos', p);
      if ($('#i_deed').files[0]) fd.append('deed', $('#i_deed').files[0]);
      if ($('#i_id').files[0]) fd.append('id_doc', $('#i_id').files[0]);
      fd.append('submit', submitFlag);

      const btns = $$('button[type=submit]', form); btns.forEach((b) => { b.disabled = true; });
      try {
        await api(l ? `/listings/${l.id}` : '/listings', { method: l ? 'PUT' : 'POST', body: fd });
        toast(submitFlag === 'true' ? 'Submitted for verification. We\'ll notify you when it\'s reviewed.' : 'Saved.');
        go('#/dashboard');
      } catch (ex) {
        // A draft may have been created before the submit check failed; keep the user on the form.
        err.textContent = ex.message;
        btns.forEach((b) => { b.disabled = false; });
      }
    });
  }

  // ---------- saved ----------
  async function viewSaved() {
    const { results } = await api('/listings/saved');
    main.innerHTML = `<div class="page"><h1>${esc(t('saved'))}</h1>
      <div class="mine cards">${results.length ? results.map((l) => `
        <a class="card lcard" href="#/listing/${l.id}">${coverImg(l)}<div><div class="row">${levelPill(l)} ${typePills(l)}</div><h3>${esc(l.title)}</h3><div class="price">${esc(priceText(l))}</div><div class="meta">${esc(sizeText(l))} · ${esc(place(l))}</div></div></a>`).join('')
    : `<div class="card">${empty(t('empty_saved'), 'Tap ♡ Save on a listing to keep it here.')}</div>`}</div></div>`;
  }

  // ---------- requests ----------
  const REQ_STATUS = { new: 'New', replied: 'Replied', accepted: 'Accepted', declined: 'Declined', closed: 'Closed' };
  const REQ_PILL = { new: 'pending', accepted: 'verified', declined: 'rejected' };
  const REQ_KIND = { lease: 'Lease', sale: 'Buy', partnership: 'Partnership' };
  async function viewRequests() {
    const me = state.user;
    if (me.role === 'admin') return go('#/admin');
    const seller = me.role === 'lender';
    const { results, counts } = await api('/requests');
    let filter = 'all';
    const when = (x) => { const d = new Date(String(x).replace(' ', 'T') + 'Z'); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
    const row = (r) => {
      const who = seller ? r.customer_name : r.lender_name;
      const facts = [r.size_acres ? `${Number(r.size_acres).toLocaleString()} acres` : '', r.budget ? `Budget ${r.currency} ${Number(r.budget).toLocaleString()}` : '', r.start_date ? `From ${niceDate(r.start_date)}` : ''].filter(Boolean);
      const open = r.status !== 'closed';
      return `
        <article class="rrow" data-id="${r.id}">
          <span class="avatar" aria-hidden="true">${esc((who || '?').trim().charAt(0).toUpperCase())}</span>
          <div class="rmain">
            <div class="rtop"><strong>${esc(who)}</strong> <span class="pill type">${esc(REQ_KIND[r.kind] || r.kind)}</span> <span class="pill ${REQ_PILL[r.status] || ''}">${esc(REQ_STATUS[r.status] || r.status)}</span></div>
            <div class="lmeta"><a href="#/listing/${r.listing_id}">${esc(r.listing_title)}</a> · ${esc(when(r.created_at))}</div>
            ${facts.length ? `<div class="rfacts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</div>` : ''}
            <p class="rmsg">${esc(r.message)}</p>
          </div>
          <div class="lactions">
            <a class="btn small ${seller && r.status === 'new' ? 'primary' : ''}" href="#/inbox/${r.thread_id}">${seller ? 'Reply' : 'Open chat'}</a>
            ${seller && open && r.status !== 'accepted' ? '<button class="btn small" data-act="accepted">Accept</button>' : ''}
            ${seller && open && r.status !== 'declined' ? '<button class="btn small" data-act="declined">Decline</button>' : ''}
            ${open ? `<button class="btn small" data-act="closed">${seller ? 'Close' : 'Withdraw'}</button>` : ''}
          </div>
        </article>`;
    };
    main.innerHTML = `
      <div class="page">
        <div class="page-head"><div><h1>${esc(t('requests'))}</h1><p class="sub">${seller ? 'People asking about your land. Reply, accept or decline here.' : 'The requests you have sent to land owners.'}</p></div></div>
        ${results.length ? `
          <div class="chips" role="group" aria-label="Filter requests">
            ${['all', 'new', 'replied', 'accepted', 'declined', 'closed'].map((s) => `<button type="button" class="chip" data-f="${s}" aria-pressed="${s === 'all'}">${s === 'all' ? 'All' : REQ_STATUS[s]} <span class="muted">${s === 'all' ? results.length : counts[s]}</span></button>`).join('')}
          </div>
          <div class="lrows rlist" id="rlist"></div>`
        : `<div class="blank"><h2>${seller ? 'No requests yet' : 'You have not sent any requests'}</h2><p>${seller ? 'When someone asks to lease, buy or farm your land, it shows up here and you get a notification.' : 'Open a listing and choose Send a request to ask the owner about it.'}</p>${seller ? '' : '<a class="btn primary" href="#/">Browse land</a>'}</div>`}
      </div>`;
    const list = $('#rlist');
    if (!list) return;
    const draw = () => {
      const shown = filter === 'all' ? results : results.filter((r) => r.status === filter);
      list.innerHTML = shown.length ? shown.map(row).join('') : `<div class="blank small-blank"><p>No ${esc((REQ_STATUS[filter] || '').toLowerCase())} requests.</p></div>`;
    };
    draw();
    $$('.chip[data-f]').forEach((c) => c.addEventListener('click', () => {
      filter = c.dataset.f;
      $$('.chip[data-f]').forEach((x) => x.setAttribute('aria-pressed', x === c));
      draw();
    }));
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const id = b.closest('[data-id]').dataset.id;
      b.disabled = true;
      try { await api(`/requests/${id}/status`, { method: 'POST', body: { status: b.dataset.act } }); toast(`Request ${b.dataset.act}.`); route(); }
      catch (err) { toast(err.message); b.disabled = false; }
    });
  }

  // ---------- inbox ----------
  let inboxPoll;
  async function viewInbox(m) {
    const threadId = m[1] ? Number(m[1]) : null;
    const { results } = await api('/messages/threads');
    const me = state.user;
    const shortDate = (x) => { if (!x) return ''; const d = new Date(String(x).replace(' ', 'T') + 'Z'); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };
    main.innerHTML = `
      <div class="page">
        <div class="page-head"><div><h1>${esc(t('inbox'))}</h1><p class="sub">${esc(t('disclaimer'))}</p></div></div>
        <div class="inbox ${threadId ? 'has-thread' : ''}">
          <nav class="thread-list" aria-label="Conversations">${results.length ? results.map((th) => {
            const other = me.id === th.customer_id ? th.lender_name : th.customer_name;
            return `
            <a href="#/inbox/${th.id}" class="thread-link ${th.id === threadId ? 'active' : ''}" ${th.id === threadId ? 'aria-current="true"' : ''}>
              <span class="avatar" aria-hidden="true">${esc((other || '?').trim().charAt(0).toUpperCase())}</span>
              <span class="tl-body">
                <span class="tl-top"><strong>${esc(other)}</strong><time>${esc(shortDate(th.updated_at))}</time></span>
                <span class="tl-listing">${esc(th.listing_title)}${th.offer_status ? ` <span class="pill">${esc(th.offer_status)}</span>` : ''}</span>
                <span class="tl-last">${esc(th.last_message || '')}</span>
              </span>
            </a>`; }).join('') : `<div class="blank small-blank"><h2>${esc(t('empty_inbox'))}</h2><p>${me.role === 'customer' ? 'Open a listing and message the owner or make an offer.' : 'When someone writes about your land, it shows up here.'}</p></div>`}
          </nav>
          <div id="threadPane">${threadId ? loading() : `<div class="blank">${results.length ? '<h2>Pick a conversation</h2><p>Your messages and offers appear here.</p>' : ''}</div>`}</div>
        </div>
      </div>`;
    if (threadId) await renderThread(threadId);
  }
  async function renderThread(id) {
    const pane = $('#threadPane');
    const d = await api(`/messages/threads/${id}`);
    const me = d.me;
    const name = Object.fromEntries(d.names.map((n) => [n.id, n.name]));
    const open = d.offers.slice().reverse().find((o) => o.status === 'offered');
    const accepted = d.offers.find((o) => o.status === 'accepted');
    const isCustomer = me === d.thread.customer_id;
    const otherName = name[isCustomer ? d.thread.lender_id : d.thread.customer_id] || 'Conversation';
    pane.innerHTML = `
      <section class="thread" aria-label="Conversation with ${esc(otherName)}">
        <header class="thread-head">
          <a href="#/inbox" class="inbox-back" aria-label="All conversations">←</a>
          <span class="avatar" aria-hidden="true">${esc(otherName.trim().charAt(0).toUpperCase())}</span>
          <div class="th-title"><strong>${esc(otherName)}</strong>
            <a href="#/listing/${d.listing.id}">${esc(d.listing.title)}</a>
            <span class="muted small">Asking ${esc(d.listing.currency)} ${num(d.listing.price)}${d.listing.price_unit !== 'total' ? ` / ${esc(d.listing.price_unit)}` : ''}</span></div>
        </header>
        ${accepted ? `<div class="offer-box ok"><strong>Offer accepted:</strong> ${esc(d.listing.currency)} ${num(accepted.price)}${accepted.duration ? `, ${esc(accepted.duration)}` : ''}. Arrange a site visit and have a lawyer draft the agreement. FarmAnswer does not handle payments.</div>` : ''}
        ${open ? `<div class="offer-box">
            <div><strong>Open offer:</strong> ${esc(d.listing.currency)} ${num(open.price)}${open.duration ? ` · ${esc(open.duration)}` : ''} <span class="muted small">from ${esc(open.from_user === me ? 'you' : name[open.from_user])}</span></div>
            ${open.from_user !== me ? `<div class="row" style="margin-top:var(--sp-2)">
              <button class="btn small primary" data-respond="accept">${esc(t('accept'))}</button>
              <button class="btn small" data-respond="counter">${esc(t('counter'))}</button>
              <button class="btn small danger" data-respond="decline">${esc(t('decline'))}</button></div>` : '<div class="small muted">Waiting for a response.</div>'}
          </div>` : (isCustomer && !accepted ? `<div class="offer-box"><button class="btn small primary" id="newOffer">${esc(t('make_offer'))}</button></div>` : '')}
        <div class="msgs" id="msgs">${d.messages.map((x) => `
          <div class="msg ${x.from_user === me ? 'me' : ''}">${x.offer_id ? '<strong>Offer:</strong> ' : ''}${esc(x.body)}<div class="when">${esc(x.from_user === me ? 'You' : name[x.from_user])} · ${esc(when(x.created_at))}</div></div>`).join('') || '<p class="muted small" style="margin:auto">No messages yet. Say hello.</p>'}</div>
        <form class="compose" id="compose">
          <label for="c_body" class="sr-only">Message</label>
          <input id="c_body" name="body" maxlength="2000" placeholder="Write a message…" autocomplete="off" required>
          <button class="btn primary" type="submit">${esc(t('send'))}</button>
        </form>
      </section>`;
    const msgs = $('#msgs'); msgs.scrollTop = msgs.scrollHeight;
    $('#compose').addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = $('#c_body').value.trim(); if (!body) return;
      $('#c_body').value = '';
      try { await api('/messages', { method: 'POST', body: { thread_id: id, body } }); renderThread(id); } catch (err) { toast(err.message); }
    });
    pane.querySelectorAll('[data-respond]').forEach((b) => b.addEventListener('click', async () => {
      const action = b.dataset.respond;
      if (action === 'counter') return offerDialog(null, { ...d.listing, price: open.price }, { counterOf: open.id });
      b.disabled = true;
      try { await api(`/offers/${open.id}/respond`, { method: 'POST', body: { action } }); toast({ accept: 'Offer accepted.', decline: 'Offer declined.' }[action] || 'Offer updated.'); route(); } catch (err) { toast(err.message); b.disabled = false; }
    }));
    const no = $('#newOffer');
    if (no) no.addEventListener('click', () => offerDialog({ thread_id: id }, d.listing));
    clearInterval(inboxPoll);
    const count = d.messages.length;
    inboxPoll = setInterval(async () => {
      if (!document.body.contains(pane)) return clearInterval(inboxPoll);
      try { const n = await api(`/messages/threads/${id}`); if (n.messages.length !== count && !$('#c_body').value) renderThread(id); } catch { /* ignore */ }
    }, 10000);
    cleanup = () => clearInterval(inboxPoll);
  }

  // ---------- notifications ----------
  async function viewNotifications() {
    const { results } = await api('/notifications');
    main.innerHTML = `<div class="page"><h1>${esc(t('notifications'))}</h1><div class="card">${results.length
      ? results.map((n) => `<a class="notif ${n.read ? '' : 'unread'}" href="${esc(typeof n.link === 'string' && n.link.startsWith('#/') ? n.link : '#/')}"><strong>${esc(n.title)}</strong><div class="small">${esc(n.body)}</div><div class="small muted">${esc(when(n.created_at))}</div></a>`).join('')
      : empty('No notifications yet.')}</div></div>`;
    await api('/notifications/read', { method: 'POST' });
    refreshBell();
  }

  // ---------- about, terms, privacy ----------
  // Written to match what the app actually does today. Have a lawyer in Kenya review
  // the Terms and Privacy pages before relying on them.
  const PAGES = {
    terms: ['Terms of use', `
      <p>By creating an account or using FarmAnswer you agree to these terms.</p>
      <h2>The service</h2>
      <p>FarmAnswer lets landowners publish listings and lets visitors contact them. FarmAnswer is not a party to any lease, sale or partnership agreed through the site, takes no payment and gives no legal, financial or surveying advice.</p>
      <h2>Your account</h2>
      <p>Give accurate details and keep your password private. Sellers must confirm their email address before they can publish. You are responsible for what happens under your account.</p>
      <h2>Listings</h2>
      <p>You may list only land you own or are authorised to offer. The title deed and ID you upload must be genuine and belong to you. Listings that are misleading, duplicated, fraudulent or not what they claim to be can be rejected or removed, and accounts can be suspended.</p>
      <h2>Checks are not guarantees</h2>
      <p>Verification badges describe the checks that were made on a given date. They are not a guarantee of title, boundaries, size or condition.</p>
      <h2>Conduct</h2>
      <p>Do not use the site to deceive, harass or pressure others, to scrape it in bulk, or to interfere with how it works.</p>`],
    privacy: ['Privacy', `
      <p>This page says what FarmAnswer collects and why.</p>
      <h2>What we collect</h2>
      <ul>
        <li><strong>Account:</strong> name, email address, phone number (optional) and a hashed password.</li>
        <li><strong>Listings:</strong> the details, photos, map pin and contact details you enter. Contact details are shown only to logged-in users.</li>
        <li><strong>Verification documents:</strong> the title deed and your ID or passport. They are stored privately and can be opened only by you and administrators. The ID is never shown to anyone else. The title deed is shown to the public only if you choose "Show title deed to customers".</li>
        <li><strong>On-site check:</strong> if you do one, the photo and your phone's GPS position at that moment. Only you and administrators see them; the public sees only whether the check passed.</li>
        <li><strong>Messages, offers and requests</strong> between you and the other person in a conversation, and notifications about them. Sellers also get an email when a buyer sends a request. To fight fraud, administrators are alerted when a message contains a phrase from a scam watch-list (for example asking for a deposit before viewing) and can read that message; opening that list is recorded.</li>
        <li><strong>Sign in with Google:</strong> if you choose it, Google tells us your name and email address. We never see your Google password.</li>
        <li><strong>Assistant:</strong> what you type to the assistant is processed by our server and, when the AI mode is switched on, sent to an AI provider (OpenRouter) to write the reply.</li>
        <li><strong>Location:</strong> "Near me" uses your device's position in your browser to filter results; we do not store that position.</li>
        <li><strong>Sign-ins and account actions:</strong> we record what was done and when, with your approximate location (country, sometimes city) and a shortened IP address. A failed sign-in is recorded with the email address that was typed. Only administrators can see this record, and it is kept for 90 days.</li>
      </ul>
      <h2>Cookies and third parties</h2>
      <p>One cookie keeps you logged in. We use no advertising or analytics trackers. Map tiles come from OpenStreetMap and Esri, the map code from unpkg, address search from Nominatim, and emails (verification codes, password resets, request alerts) go through Brevo. The site runs on Render and Cloudflare, data is stored with Supabase, and Google provides the sign-in button. Those services receive the request details a browser normally sends. The cookie is needed for you to stay logged in, so there is no cookie banner.</p>
      <h2>Who sees what</h2>
      <p>We do not sell personal data. Administrators see what they need to review listings and reports and to manage accounts, including the record of sign-ins and account actions.</p>
      <h2>Your choices</h2>
      <p>You can edit or delete your listings and update your name and phone. To correct or delete your account or documents, ask the operator of this site. Activity records are deleted after 90 days; the record of what administrators did on accounts and settings is kept for a year.</p>`],
  };
  function viewAbout() {
    const steps = [
      ['1', 'Owner lists', 'Adds the land, photos, map pin, title deed and ID.'],
      ['2', 'We check', 'An admin reads the deed and ID before anything goes live.'],
      ['3', 'You search', 'Filter by place, size and price, or look on the map.'],
      ['4', 'You talk', 'Message the owner. Visit the land. Agree it yourselves.'],
    ];
    const badges = [
      ['1', 'Docs checked', 'Deed and ID reviewed. No other listing uses the same deed.'],
      ['2', 'Title confirmed', 'Official title search (Ardhisasa or the county registry) matched the owner.'],
      ['3', 'Site visited', 'Someone from FarmAnswer went to the land.'],
    ];
    main.innerHTML = `<div class="page about">
      <section class="about-hero">
        <h1>Land in Kenya, checked before you see it</h1>
        <p>Owners list. We check the papers. You find land and talk to the owner.</p>
        <div class="about-cta"><a class="btn primary" href="#/">Find land</a><a class="btn" href="#/new">List your land</a></div>
      </section>
      <ol class="about-steps">${steps.map(([n, h, p]) => `<li class="step-${n}"><span class="step-n">${n}</span><h2>${h}</h2><p>${p}</p></li>`).join('')}</ol>
      <section class="about-badges">
        <h2>What the badges mean</h2>
        <ul>${badges.map(([n, h, p]) => `<li class="badge-${n}"><strong>${h}</strong><span>${p}</span></li>`).join('')}</ul>
        <p class="small muted">An owner can also photograph the land on site. The phone's GPS must be within 300 metres of the pin.</p>
      </section>
      <section class="about-limits">
        <h2>What we do not do</h2>
        <p>We take no payments, hold no money and write no agreements. Visit the land, run your own title search and have a lawyer read anything before you pay or sign.</p>
      </section>
      <section class="about-end">
        <h2>Ready?</h2>
        <div class="about-cta"><a class="btn primary" href="#/">Search land</a><a class="btn" href="#/register">Create an account</a></div>
      </section>
    </div>`;
  }
  async function viewCredits() {
    main.innerHTML = `<div class="page prose"><h1>Photo credits</h1><p>The photographs on the example listings were generated with Google Gemini. They are realistic illustrations of Kenyan land, not photographs of the plots described. The example listings are not real offers. Real listings show photographs their owners took.</p></div>`;
  }
  function viewPage(kind) {
    if (kind === 'credits') return viewCredits();
    if (kind === 'about') return viewAbout();
    const mail = state.meta && state.meta.contact_email;
    const contact = ['Contact', `
      <p>Questions about the site, a problem with your account, or something that looks wrong? ${mail ? `Write to <a href="mailto:${esc(mail)}">${esc(mail)}</a>.` : 'Message the owner from their listing page, or report the listing.'}</p>
      <h2>Reporting a listing</h2>
      <p>If a listing looks fraudulent or misleading, log in and use the report button on its page. An administrator reviews every report.</p>
      <h2>Staying safe</h2>
      <p>Visit the land in person, run your own title search and never pay anyone before you have seen the land and a lawyer has read the agreement. FarmAnswer takes no payments and will never ask you for money.</p>`];
    const [title, body] = kind === 'contact' ? contact : PAGES[kind];
    main.innerHTML = `<div class="page prose"><h1>${esc(title)}</h1>${body}</div>`;
  }

  // ---------- admin ---------- (public/admin.js)
  let adminView;
  function viewAdmin() {
    adminView = adminView || window.FarmAnswerAdmin({ $, $$, esc, api, toast, main, state, t, num, loading, empty, formDialog, statusPill, priceText, sizeText, place, siteCheckSummary });
    return adminView();
  }

  // ---------- chatbot ----------
  const chat = {
    get history() { try { return JSON.parse(sessionStorage.getItem('ll_chat') || '[]'); } catch { return []; } },
    set history(h) { try { sessionStorage.setItem('ll_chat', JSON.stringify(h.slice(-30))); } catch { /* ignore */ } },
  };
  const chatLog = $('#chatLog');
  function chatCards(list) {
    if (!list || !list.length) return '';
    return `<div class="chat-cards">${list.map((l) => `<a class="chat-card" href="#/listing/${l.id}">${coverImg(l, '', false)}<div><strong>${esc(l.title)}</strong><br>${esc(priceText(l))} · ${esc(sizeText(l))}<br><span class="muted">${esc(place(l))}</span></div></a>`).join('')}</div>`;
  }
  function renderChat() {
    const h = chat.history;
    chatLog.innerHTML = `<div class="bubble">${md(t('chat_hello'))}</div>` + h.map((m) => `<div class="bubble ${m.role === 'user' ? 'user' : ''}">${m.role === 'user' ? esc(m.content) : md(m.content)}${chatCards(m.listings)}</div>`).join('');
    chatLog.scrollTop = chatLog.scrollHeight;
  }
  function toggleChat(open) {
    $('#chatPanel').classList.toggle('hidden', !open);
    $('#chatFab').setAttribute('aria-expanded', open);
    if (open) { renderChat(); $('#chatInput').focus(); } else if ($('#chatPanel').contains(document.activeElement)) $('#chatFab').focus();
  }
  $('#chatPanel').addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleChat(false); });
  let chatBusy = false;
  $('#chatFab').addEventListener('click', () => toggleChat($('#chatPanel').classList.contains('hidden')));
  $('#chatClose').addEventListener('click', () => toggleChat(false));
  chatLog.addEventListener('click', (e) => { if (e.target.closest('a') && innerWidth <= 500) toggleChat(false); });
  $('#chatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('#chatInput');
    const message = input.value.trim(); if (!message || chatBusy) return;
    chatBusy = true; input.value = '';
    const prior = chat.history;
    chat.history = [...prior, { role: 'user', content: message }];
    renderChat();
    chatLog.insertAdjacentHTML('beforeend', '<div class="bubble" id="typing"><span class="typing" aria-label="Assistant is typing"><i></i><i></i><i></i></span></div>');
    chatLog.scrollTop = chatLog.scrollHeight;
    let failed = null;
    try {
      const r = await api('/chat', { method: 'POST', body: { message, history: prior.map(({ role, content }) => ({ role, content })) } });
      chat.history = [...chat.history, { role: 'assistant', content: r.reply, listings: r.listings }];
      $('#chatSource').textContent = r.source === 'ai' ? '· AI' : '· search only';
    } catch (err) { failed = err.message; }
    chatBusy = false;
    renderChat();
    if (failed) chatLog.insertAdjacentHTML('beforeend', `<div class="bubble error-bubble" role="alert">${esc(failed)}</div>`);
    chatLog.scrollTop = chatLog.scrollHeight;
  });

  // ---------- install prompt ----------
  // Shows a small bar when the browser says the site can be installed, and removes it once it is (or if it is already running as an app).
  const installBar = (() => {
    const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const KEY = 'll_install_dismissed';
    const dismissed = () => { try { return Date.now() - Number(localStorage.getItem(KEY) || 0) < 30 * 864e5; } catch { return false; } };
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
    let deferred = null; let el = null;
    function hide(remember) {
      if (el) { el.remove(); el = null; }
      if (remember) { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* ignore */ } }
    }
    function show() {
      if (el || standalone() || dismissed()) return;
      el = document.createElement('div');
      el.className = `install-bar${deferred ? '' : ' manual'}`; el.setAttribute('role', 'region'); el.setAttribute('aria-label', t('install_title'));
      el.innerHTML = `<span class="install-ico" aria-hidden="true"></span><div><strong>${esc(t('install_title'))}</strong><span>${esc(deferred ? t('install_text') : t('install_ios'))}</span></div>${deferred ? `<button type="button" class="btn primary small" data-i="go">${esc(t('install_btn'))}</button>` : ''}<button type="button" class="btn small" data-i="no">${esc(t('not_now'))}</button>`;
      el.addEventListener('click', async (e) => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.i === 'no') return hide(true);
        if (!deferred) return;
        deferred.prompt();
        const { outcome } = await deferred.userChoice.catch(() => ({}));
        deferred = null;
        hide(outcome !== 'accepted'); // accepted: gone for good via appinstalled
      });
      document.body.appendChild(el);
    }
    // Offered only once the visitor has used the page for a few seconds, never over the first screen.
    let engaged = false; let waited = false; let wanted = false;
    const maybe = () => { if (engaged && waited && wanted) show(); };
    ['scroll', 'pointerdown', 'keydown'].forEach((ev) => addEventListener(ev, () => { engaged = true; maybe(); }, { once: true, passive: true }));
    setTimeout(() => { waited = true; maybe(); }, 10000);
    addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; wanted = true; maybe(); });
    addEventListener('appinstalled', () => { deferred = null; hide(false); });
    if (ios && !standalone()) { wanted = true; maybe(); } // iPhones have no install event, so explain the manual steps
    return { hide };
  })();

  // ---------- boot ----------
  (async () => {
    applyI18n();
    try {
      const [me, meta] = await Promise.all([api('/auth/me'), api('/listings/meta')]);
      state.user = me.user; state.meta = meta;
      { const fm = $('#footMail'); if (fm && meta.contact_email) { fm.textContent = meta.contact_email; fm.href = 'mailto:' + meta.contact_email; } }
      if (meta.banner) {
        const bar = document.createElement('div');
        bar.className = 'site-banner'; bar.setAttribute('role', 'status'); bar.textContent = meta.banner;
        document.body.insertBefore(bar, document.body.firstChild);
      }
    } catch {
      main.innerHTML = `<div class="page">${empty('Can\'t reach the server. Check your connection and refresh.')}</div>`;
      return;
    }
    refreshBell();
    legacy();
    route();
  })();
})();
