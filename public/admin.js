/* Admin dashboard. Loaded before app.js, which passes in its helpers. All user content goes through esc(). */
window.FarmAnswerAdmin = (ctx) => {
  'use strict';
  const { $, $$, esc, api, toast, main, state, t, num, loading, empty, formDialog, statusPill, priceText, sizeText, place, siteCheckSummary } = ctx;

  // Moderators see the review tabs; platform controls and the team are for super admins.
  const isSuper = () => state.user.staff_role !== 'moderator';
  const tabList = () => [['overview', 'Overview'], ['listings', 'Listings'], ['users', 'Users'], ['queue', 'Review queue'], ['reports', 'Reports'], ['flags', 'Flagged chats'], ['activity', 'Activity'],
    ...(isSuper() ? [['controls', 'Controls'], ['team', 'Team']] : [])];
  const ROLE = { lender: 'Seller', customer: 'Buyer', admin: 'Admin' };
  const STATUSES = ['draft', 'pending', 'verified', 'rejected', 'paused'];
  let tab = 'overview';
  let seq = 0;

  // ---------- formatting ----------
  // Timestamps arrive as epoch milliseconds or as UTC 'YYYY-MM-DD HH:MM:SS'.
  const toDate = (v) => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number' || /^\d+$/.test(v)) return new Date(Number(v));
    const s = String(v).replace(' ', 'T');
    const d = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s}Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const fmt = (v, opts) => { const d = toDate(v); return d ? d.toLocaleString('en-GB', opts) : 'Never'; };
  const date = (v) => fmt(v, { day: 'numeric', month: 'short', year: 'numeric' });
  const dateTime = (v) => fmt(v, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const dayLabel = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const regions = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
  const countryName = (code) => {
    if (!code) return '';
    try { return (regions && regions.of(code)) || code; } catch { return code; }
  };
  const where = (city, country) => [city, countryName(country)].filter(Boolean).join(', ') || 'Unknown';
  const words = (s) => { const x = String(s || '').replace(/[._]+/g, ' ').trim(); return x.charAt(0).toUpperCase() + x.slice(1); };
  const duration = (seconds) => {
    const m = Math.floor(Number(seconds) / 60);
    const d = Math.floor(m / 1440);
    const h = Math.floor((m % 1440) / 60);
    return d ? `${d} d ${h} h` : h ? `${h} h ${m % 60} min` : `${m} min`;
  };

  // ---------- shared pieces ----------
  // Rows become stacked blocks on phones, so the roles are stated to keep table semantics.
  const table = (caption, heads, rows) => `
    <div class="card"><table class="atable" role="table"><caption class="sr-only">${esc(caption)}</caption>
      <thead role="rowgroup"><tr role="row">${heads.map((h) => `<th role="columnheader" scope="col">${h ? esc(h) : '<span class="sr-only">Actions</span>'}</th>`).join('')}</tr></thead>
      <tbody role="rowgroup">${rows.map((r) => `<tr role="row" data-id="${esc(r.id)}">${r.cells.map((c, i) => `<td role="cell" data-label="${esc(heads[i])}"><div>${c}</div></td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  const nothing = (title, hint) => `<div class="card">${empty(title, hint)}</div>`;

  function failed(el, error, retry) {
    el.innerHTML = `<div class="card">${empty(error.message)}<p class="center"><button class="btn" type="button">${esc(t('retry'))}</button></p></div>`;
    $('button', el).addEventListener('click', retry);
  }

  async function busy(button, work) {
    button.disabled = true;
    try { await work(); } catch (err) { toast(err.message); button.disabled = false; }
  }

  // Runs `after` once the dialog has closed following a successful submit, so focus isn't
  // handed back to a button that the refresh is about to remove.
  function ask({ title, fields, submit, run, after, danger = true }) {
    let done = false;
    formDialog({ title, fields, submit, onSubmit: async (fd) => { await run(fd); done = true; } });
    // Removing, suspending and rejecting should not look like the safe, primary choice.
    if (danger) $('#dialog button[type=submit]').className = 'btn danger';
    $('#dialog').addEventListener('close', () => { if (done) after(); }, { once: true });
  }

  async function refreshCounts() {
    const s = await api('/admin/stats');
    const counts = { queue: s.pending, reports: s.open_reports };
    $$('[data-tab]', main).forEach((b) => {
      const n = counts[b.dataset.tab];
      $('.count', b).textContent = n ? ` (${n})` : '';
    });
  }

  // A search box and one select above a list that reloads on its own.
  function filteredList(el, { label, select, search, load }) {
    el.innerHTML = `
      <form class="afilters" role="search">
        ${search ? `<div class="field"><label for="a_q">${esc(search)}</label><input id="a_q" name="q" type="search" maxlength="100"></div>` : ''}
        <div class="field"><label for="a_sel">${esc(select.label)}</label><select id="a_sel" name="${select.name}">${select.options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></div>
        ${search ? '<button class="btn" type="submit">Search</button>' : ''}
      </form>
      <p class="small muted" role="status" tabindex="-1" data-summary></p>
      <div data-list aria-label="${esc(label)}"></div>`;
    const form = $('form', el);
    const list = $('[data-list]', el);
    const summary = $('[data-summary]', el);
    let request = 0;
    const run = async (focus = false) => {
      const mine = ++request;
      const params = new URLSearchParams([...new FormData(form)].filter(([, v]) => v));
      list.innerHTML = loading();
      summary.textContent = '';
      try {
        await load({ params, list, summary, current: () => mine === request && list.isConnected });
        if (focus && list.isConnected) summary.focus();
      } catch (err) { if (mine === request) failed(list, err, () => run()); }
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); run(); });
    $('#a_sel', el).addEventListener('change', () => run());
    return { run, list, form };
  }

  // ---------- charts ----------
  const niceMax = (n) => {
    if (n <= 4) return 4;
    const base = 10 ** Math.floor(Math.log10(n));
    return [1, 2, 4, 6, 8, 10].map((m) => m * base).find((m) => m >= n);
  };

  function dailyChart(id, title, days) {
    const total = days.reduce((a, d) => ({ s: a.s + d.sellers, b: a.b + d.buyers }), { s: 0, b: 0 });
    const max = niceMax(Math.max(0, ...days.map((d) => d.sellers + d.buyers)));
    const text = (d) => `${dayLabel(d.day)}: ${d.sellers} ${d.sellers === 1 ? 'seller' : 'sellers'}, ${d.buyers} ${d.buyers === 1 ? 'buyer' : 'buyers'}`;
    const seg = (cls, n) => (n ? `<i class="${cls}" style="height:${(n / max) * 100}%"></i>` : '');
    return `
      <section class="card pad chart" aria-labelledby="${id}">
        <h2 id="${id}">${esc(title)}</h2>
        <ul class="legend"><li><i class="sellers"></i>Sellers <strong>${num(total.s)}</strong></li><li><i class="buyers"></i>Buyers <strong>${num(total.b)}</strong></li></ul>
        <p class="readout small" aria-live="polite" data-readout>Last 30 days. Point at a day, or use the arrow keys, for its numbers.</p>
        <div class="plot">
          <div class="yaxis" aria-hidden="true"><span>${max}</span><span>${max / 2}</span><span>0</span></div>
          <div class="bars" role="group" aria-label="${esc(title)} by day">${days.map((d, i) => `<button type="button" class="day" tabindex="${i === days.length - 1 ? 0 : -1}" aria-label="${esc(text(d))}" data-text="${esc(text(d))}">${seg('buyers', d.buyers)}${seg('sellers', d.sellers)}</button>`).join('')}</div>
        </div>
        <div class="xaxis small muted" aria-hidden="true">${days.length ? [days[0], days[Math.floor(days.length / 2)], days[days.length - 1]].map((d) => `<span>${esc(dayLabel(d.day))}</span>`).join('') : ''}</div>
        <details><summary>Show as a table</summary>
          <div class="table-wrap chart-table" tabindex="0"><table><thead><tr><th scope="col">Day</th><th scope="col">Sellers</th><th scope="col">Buyers</th></tr></thead>
            <tbody>${days.slice().reverse().map((d) => `<tr><th scope="row">${esc(dayLabel(d.day))}</th><td>${d.sellers}</td><td>${d.buyers}</td></tr>`).join('')}</tbody></table></div>
        </details>
      </section>`;
  }

  function wireChart(section) {
    const readout = $('[data-readout]', section);
    const bars = $('.bars', section);
    const days = $$('.day', bars);
    const show = (e) => { const d = e.target.closest('.day'); if (d) readout.textContent = d.dataset.text; };
    bars.addEventListener('pointerover', show);
    bars.addEventListener('focusin', show);
    bars.addEventListener('click', show);
    // One tab stop per chart; arrows move between days.
    bars.addEventListener('keydown', (e) => {
      const i = days.indexOf(e.target);
      const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: days.length - 1 }[e.key];
      if (i < 0 || next === undefined || !days[next]) return;
      e.preventDefault();
      days[i].tabIndex = -1; days[next].tabIndex = 0; days[next].focus();
    });
  }

  function breakdown(id, title, rows, label = (x) => x, note = '') {
    const max = Math.max(1, ...rows.map((r) => r.count));
    return `
      <section class="card pad" aria-labelledby="${id}">
        <h2 id="${id}">${esc(title)}</h2>
        ${note ? `<p class="small muted">${esc(note)}</p>` : ''}
        ${rows.length ? `<ul class="hbars">${rows.map((r) => `<li><span class="name">${esc(label(r.label))}</span><span class="value">${num(r.count)}</span><span class="track" aria-hidden="true"><i style="width:${(r.count / max) * 100}%"></i></span></li>`).join('')}</ul>` : '<p class="muted">Nothing yet.</p>'}
      </section>`;
  }

  // ---------- overview ----------
  async function overview(el, alive) {
    const o = await api('/admin/overview');
    if (!alive()) return;
    const n = o.totals;
    const facts = (title, items) => `<section><h2>${esc(title)}</h2><dl class="facts">${items.map(([k, v]) => `<div class="fact"><dt class="k">${esc(k)}</dt><dd class="v">${num(v || 0)}</dd></div>`).join('')}</dl></section>`;
    const waiting = [
      n.pending ? `<button class="btn" type="button" data-go="queue">${num(n.pending)} ${n.pending === 1 ? 'listing' : 'listings'} waiting for review</button>` : '',
      n.open_reports ? `<button class="btn" type="button" data-go="reports">${num(n.open_reports)} open ${n.open_reports === 1 ? 'report' : 'reports'}</button>` : '',
    ].join('');
    const sys = o.system || {};
    const setting = (v) => (v === true ? 'On' : v === false ? 'Off' : v === null || v === undefined || v === '' ? 'Not set' : String(v));
    el.innerHTML = `
      ${waiting ? `<div class="row attention">${waiting}</div>` : '<p class="muted">No listings or reports are waiting.</p>'}
      ${facts('People', [['Accounts', n.users], ['Sellers', n.sellers], ['Buyers', n.buyers], ['Admins', n.admins], ['Active in last 15 min', n.active_now], ['New in 7 days', n.new_7d], ['Email confirmed', n.verified_email], ['Suspended', n.suspended]])}
      ${facts('Listings and contact', [['Listings', n.listings], ['Live', n.live], ['Views', n.views], ['Saves', n.saves], ['Conversations', n.threads], ['Messages', n.messages], ['Offers', n.offers]])}
      <div class="agrid two">
        ${dailyChart('ch_signups', 'New accounts', o.signups || [])}
        ${dailyChart('ch_logins', 'Sign-ins', o.logins || [])}
      </div>
      <div class="agrid three">
        ${breakdown('br_status', 'Listings by status', o.listings_by_status || [], (x) => t(`status_${x}`))}
        ${breakdown('br_country', 'Listings by country', o.listings_by_country || [], (x) => x || 'Not given')}
        ${breakdown('br_type', 'Listings by type', o.listings_by_type || [], (x) => (x ? t(x) : 'Not given'))}
      </div>
      <div class="agrid two">
        ${breakdown('br_where', 'Where people signed in', (o.login_locations || []).map((r) => ({ label: where(r.city, r.country), count: r.count })), undefined, 'Last 30 days. Locations are approximate.')}
        <section class="card pad" aria-labelledby="sys_h"><h2 id="sys_h">System</h2>
          <dl class="sys"><dt>Database</dt><dd>${esc(setting(sys.db))}</dd><dt>File storage</dt><dd>${esc(setting(sys.storage))}</dd><dt>Email</dt><dd>${esc(setting(sys.mail))}</dd><dt>Running for</dt><dd>${esc(duration(sys.uptime_seconds || 0))}</dd></dl>
        </section>
      </div>`;
    $$('.chart', el).forEach(wireChart);
    $$('[data-go]', el).forEach((b) => b.addEventListener('click', () => { show(b.dataset.go); $(`[data-tab="${b.dataset.go}"]`, main).focus(); }));
  }

  // ---------- listings ----------
  async function listings(el, alive) {
    let rows = [];
    const view = filteredList(el, {
      label: 'Listings',
      search: 'Search listings',
      select: { name: 'status', label: 'Status', options: [['', 'All'], ...STATUSES.map((s) => [s, t(`status_${s}`)])] },
      load: async ({ params, list, summary, current }) => {
        const { results } = await api(`/admin/listings?${params}`);
        if (!current() || !alive()) return;
        rows = results;
        summary.textContent = `${num(results.length)} ${results.length === 1 ? 'listing' : 'listings'} shown${results.length >= 500 ? '. Only the newest 500 are listed; search to find older ones' : ''}`;
        list.innerHTML = results.length ? table('Listings', ['Listing', 'Owner', 'Price', 'Views', 'Added', 'Status', ''], results.map((l) => ({
          id: l.id,
          cells: [
            `<a href="#/listing/${Number(l.id)}">${esc(l.title)}</a><div class="small muted">${esc(place(l))}</div>`,
            `${esc(l.owner_name)}<div class="small muted">${esc(l.owner_email)}</div>`,
            `${esc(l.currency)} ${num(l.price || 0)}`,
            num(l.views || 0),
            esc(date(l.created_at)),
            statusPill(l.status),
            ['pending', 'verified', 'paused'].includes(l.status) ? `<button class="btn small danger" type="button" data-takedown aria-label="Take down ${esc(l.title)}">Take down</button>` : '',
          ],
        }))) : nothing('No listings match.', 'Try another status or search.');
      },
    });
    view.list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-takedown]'); if (!b) return;
      const l = rows.find((x) => String(x.id) === b.closest('[data-id]').dataset.id);
      ask({
        title: 'Take down listing',
        fields: `<p>“${esc(l.title)}” will be hidden and marked rejected.</p><div class="field"><label for="d_r">Reason (sent to the owner)</label><textarea id="d_r" name="reason" required minlength="5" maxlength="500"></textarea></div>`,
        submit: 'Take down',
        run: (fd) => api(`/admin/listings/${l.id}/reject`, { method: 'POST', body: { reason: fd.get('reason') } }),
        after: () => { toast('Listing taken down.'); view.run(true); refreshCounts().catch(() => {}); },
      });
    });
    await view.run();
  }

  // ---------- users ----------
  async function users(el, alive) {
    let rows = [];
    const view = filteredList(el, {
      label: 'Users',
      search: 'Search by name or email',
      select: { name: 'role', label: 'Account type', options: [['', 'All'], ['lender', 'Sellers'], ['customer', 'Buyers'], ['admin', 'Admins']] },
      load: async ({ params, list, summary, current }) => {
        const { results } = await api(`/admin/users?${params}`);
        if (!current() || !alive()) return;
        rows = results;
        summary.textContent = `${num(results.length)} ${results.length === 1 ? 'account' : 'accounts'} shown${results.length >= 500 ? '. Only the newest 500 are listed; search to find older ones' : ''}`;
        list.innerHTML = results.length ? table('Users', ['Person', 'Type', 'Listings', 'Joined', 'Last seen', ''], results.map((u) => ({
          id: u.id,
          cells: [
            `<strong>${esc(u.name)}</strong><div class="small muted">${esc(u.email)}${u.phone ? `<br>${esc(u.phone)}` : ''}</div>`,
            `${esc(ROLE[u.role] || u.role)}${u.suspended ? '<br><span class="pill rejected">Suspended</span>' : ''}${u.email_verified ? '' : '<br><span class="pill pending">Email not confirmed</span>'}`,
            num(u.listings || 0),
            esc(date(u.created_at)),
            u.last_seen ? `${esc(dateTime(u.last_seen))}<div class="small muted">${esc(where(u.last_city, u.last_country))}</div>` : '<span class="muted">Never</span>',
            u.role === 'admin' || u.id === state.user.id ? '' : `<div class="row"><button class="btn small" type="button" data-suspend aria-label="${u.suspended ? 'Reinstate' : 'Suspend'} ${esc(u.name)}">${u.suspended ? 'Reinstate' : 'Suspend'}</button>${isSuper() ? `<button class="btn small danger" type="button" data-remove aria-label="Remove ${esc(u.name)}">Remove</button>` : ''}</div>`,
          ],
        }))) : nothing('No accounts match.', 'Try another account type or search.');
      },
    });
    view.list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-suspend], [data-remove]'); if (!b) return;
      const u = rows.find((x) => String(x.id) === b.closest('[data-id]').dataset.id);
      const done = (message) => () => { toast(message); view.run(true); refreshCounts().catch(() => {}); };
      const suspend = (value, reason) => api(`/admin/users/${u.id}/suspend`, { method: 'POST', body: { suspended: value, reason } });
      if (b.hasAttribute('data-remove')) {
        const count = u.listings || 0;
        ask({
          title: `Remove ${u.name}?`,
          fields: `<p>This permanently deletes the account${count ? ` and its ${num(count)} ${count === 1 ? 'listing' : 'listings'}` : ''}. It cannot be undone.</p>
            <div class="field"><label for="d_confirm">Type <strong>${esc(u.email)}</strong> to confirm</label><input id="d_confirm" name="confirm" type="email" autocomplete="off" required></div>${reasonField()}`,
          submit: 'Remove account',
          run: (fd) => {
            const typed = String(fd.get('confirm')).trim();
            if (typed.toLowerCase() !== u.email.toLowerCase()) throw new Error('The email address does not match.');
            return api(`/admin/users/${u.id}`, { method: 'DELETE', body: { confirm: u.email, reason: fd.get('reason') } });
          },
          after: done('Account removed.'),
        });
      } else if (u.suspended) {
        ask({
          title: `Reinstate ${u.name}?`,
          fields: `<p>They will be able to log in again.</p>${reasonField()}`,
          submit: 'Reinstate',
          danger: false,
          run: (fd) => suspend(false, fd.get('reason')),
          after: done('Account reinstated.'),
        });
      } else {
        ask({
          title: `Suspend ${u.name}?`,
          fields: `<p>Their live listings will be paused. You can reinstate the account later.</p>${reasonField()}`,
          submit: 'Suspend',
          run: (fd) => suspend(true, fd.get('reason')),
          after: done('Account suspended.'),
        });
      }
    });
    await view.run();
  }

  // ---------- review queue ----------
  async function queue(el, alive) {
    const { results } = await api('/admin/queue');
    if (!alive()) return;
    const doc = (title, url) => `<div><h3>${title}</h3>${url ? `<iframe class="doc-frame" loading="lazy" src="${esc(url)}" title="${title}"></iframe><a class="small" href="${esc(url)}" target="_blank" rel="noopener">Open in new tab</a>` : '<p class="error">Missing</p>'}</div>`;
    el.innerHTML = results.length ? results.map((l) => `
      <article class="card pad review-item" data-id="${Number(l.id)}">
        <div class="row between">
          <div><h2><a href="#/listing/${Number(l.id)}">${esc(l.title)}</a></h2>
            <div class="small muted">${esc(l.owner_name)} (${esc(l.owner_email)}) · ${esc(place(l))} · ${esc(priceText(l))} · ${esc(sizeText(l))}</div>
            <div class="small">Deed no.: <strong>${esc(l.deed_number || 'not given')}</strong> ${l.duplicate_deed ? '<span class="pill rejected">Duplicate deed number</span>' : ''}</div>
            <div class="small">On-site check: ${siteCheckSummary(l.site_check)}</div>
            ${l.deed_conflicts.length ? `<div class="small error">Same deed number used by: ${l.deed_conflicts.map((c) => `<a href="#/listing/${Number(c.id)}">#${Number(c.id)} ${esc(c.title)}</a> (${esc(t(`status_${c.status}`))})`).join(', ')}</div>` : ''}
          </div>
          <div class="row"><button class="btn primary" type="button" data-act="approve">Approve</button><button class="btn danger" type="button" data-act="reject">Reject</button></div>
        </div>
        <div class="review">
          <div><h3>Listing</h3>${l.photos[0] ? `<figure class="fig"><img class="review-photo" src="${esc(l.photos[0].url)}" alt="Photo of ${esc(l.title)}"><figcaption>${esc(sizeText(l))} in ${esc(place(l))}</figcaption></figure>` : '<p class="muted">No photos</p>'}<p class="small pre">${esc(String(l.description || '').slice(0, 400))}</p></div>
          ${doc('Title deed', l.deed_url)}
          ${doc('Owner ID', l.id_url)}
        </div>
      </article>`).join('') : nothing('The review queue is empty.', 'New submissions will appear here.');
    const again = () => { show('queue'); refreshCounts().catch(() => {}); };
    el.onclick = (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const id = b.closest('[data-id]').dataset.id;
      if (b.dataset.act === 'approve') {
        busy(b, async () => { await api(`/admin/listings/${id}/approve`, { method: 'POST' }); toast('Listing approved and published.'); again(); });
      } else {
        ask({
          title: 'Reject listing',
          fields: '<div class="field"><label for="d_r">Reason (sent to the owner)</label><textarea id="d_r" name="reason" required minlength="5" maxlength="500" placeholder="e.g. The name on the title deed does not match the ID."></textarea></div>',
          submit: 'Reject',
          run: (fd) => api(`/admin/listings/${id}/reject`, { method: 'POST', body: { reason: fd.get('reason') } }),
          after: () => { toast('Listing rejected.'); again(); },
        });
      }
    };
  }

  // ---------- reports ----------
  async function reports(el, alive) {
    const { results } = await api('/admin/reports');
    if (!alive()) return;
    el.innerHTML = results.length ? table('Reports', ['Listing', 'Reason', 'Reported by', 'Report', ''], results.map((r) => ({
      id: r.id,
      cells: [
        `<a href="#/listing/${Number(r.listing_id)}">${esc(r.listing_title)}</a><div class="small muted">${esc(t(`status_${r.listing_status}`))}</div>`,
        esc(r.reason),
        `${esc(r.reporter_name)}<div class="small muted">${esc(dateTime(r.created_at))}</div>`,
        esc(words(r.status)),
        r.status === 'open' ? '<div class="row"><button class="btn small" type="button" data-act="dismiss">Dismiss</button><button class="btn small danger" type="button" data-act="takedown">Take down</button></div>' : '',
      ],
    }))) : nothing('No reports.', 'Reports from users will appear here.');
    const resolve = (id, takedown, reason) => api(`/admin/reports/${id}/resolve`, { method: 'POST', body: { takedown, reason } });
    const again = (message) => () => { toast(message); show('reports'); refreshCounts().catch(() => {}); };
    el.onclick = (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const id = b.closest('[data-id]').dataset.id;
      if (b.dataset.act === 'dismiss') busy(b, async () => { await resolve(id, false); again('Report dismissed.')(); });
      else ask({ title: 'Take down listing?', fields: `<p>The listing will be removed and its owner notified.</p>${reasonField()}`, submit: 'Take down', run: (fd) => resolve(id, true, fd.get('reason')), after: again('Listing taken down.') });
    };
  }

  // ---------- activity ----------
  async function activity(el, alive) {
    let rows = [];
    let known = false;
    const draw = (list, summary, more) => {
      summary.textContent = `${num(rows.length)} ${rows.length === 1 ? 'entry' : 'entries'} shown`;
      list.innerHTML = rows.length ? table('Activity log', ['When', 'Who', 'What', 'Where'], rows.map((a) => ({
        id: a.id,
        cells: [
          esc(dateTime(a.created_at)),
          a.user_name ? `${esc(a.user_name)}<div class="small muted">${esc(ROLE[a.role] || a.role || '')}</div>` : '<span class="muted">No account</span>',
          `${esc(words(a.action))}${a.detail ? `<div class="small muted">${esc(typeof a.detail === 'object' ? JSON.stringify(a.detail) : a.detail)}</div>` : ''}`,
          `${esc(where(a.city, a.country))}${a.ip ? `<div class="small muted">${esc(a.ip)}</div>` : ''}`,
        ],
      }))) + (more ? '<p class="center"><button class="btn" type="button" data-more>Show older entries</button></p>' : '')
        : nothing('No activity recorded.', 'Sign-ins and account actions will appear here.');
    };
    const view = filteredList(el, {
      label: 'Activity log',
      select: { name: 'action', label: 'Action', options: [['', 'All actions']] },
      load: async ({ params, list, summary, current }) => {
        const data = await api(`/admin/activity?${params}`);
        if (!current() || !alive()) return;
        if (!known) {
          known = true;
          $('#a_sel', el).insertAdjacentHTML('beforeend', (data.actions || []).map((a) => `<option value="${esc(a)}">${esc(words(a))}</option>`).join(''));
        }
        rows = data.results;
        draw(list, summary, data.more);
      },
    });
    view.list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-more]'); if (!b) return;
      const action = $('#a_sel', el).value;
      busy(b, async () => {
        const params = new URLSearchParams({ before: rows[rows.length - 1].id });
        if (action) params.set('action', action);
        const data = await api(`/admin/activity?${params}`);
        // The filter may have changed while this was loading.
        if (!b.isConnected || !alive()) return;
        const first = data.results[0];
        rows = rows.concat(data.results);
        draw(view.list, $('[data-summary]', el), data.more);
        const row = first && $(`tr[data-id="${Number(first.id)}"]`, view.list);
        if (row) { row.tabIndex = -1; row.focus(); }
      });
    });
    await view.run();
  }

  // ---------- flagged messages ----------
  async function flags(el, alive) {
    const view = filteredList(el, {
      label: 'Flagged messages',
      select: { name: 'status', label: 'Show', options: [['open', 'To review'], ['reviewed', 'Reviewed']] },
      load: async ({ params, list, summary, current }) => {
        const { results } = await api(`/admin/flags?${params}`);
        if (!current() || !alive()) return;
        summary.textContent = `${num(results.length)} flagged ${results.length === 1 ? 'message' : 'messages'}. Opening this list is recorded in the activity log.`;
        list.innerHTML = results.length ? table('Flagged messages', ['Matched', 'Message', 'Sent by', 'Listing', 'When', ''], results.map((f) => ({
          id: f.id,
          cells: [
            `<span class="pill pending">${esc(f.phrase)}</span>`,
            esc(f.snippet),
            `${esc(f.from_name)}<div class="small muted">${esc(f.from_email)}</div>`,
            f.listing_title ? esc(f.listing_title) : '<span class="muted">Removed</span>',
            esc(dateTime(f.created_at)),
            f.status === 'open' ? '<button class="btn small" type="button" data-review>Mark reviewed</button>' : '',
          ],
        }))) : nothing('Nothing here.', 'Messages that match a scam phrase are listed here for review.');
      },
    });
    view.list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-review]'); if (!b) return;
      busy(b, async () => {
        await api(`/admin/flags/${b.closest('[data-id]').dataset.id}/review`, { method: 'POST', body: {} });
        toast('Marked as reviewed.'); view.run(true);
      });
    });
    await view.run();
  }

  // ---------- controls (super admin) ----------
  const reasonField = (hint = 'Kept in the activity log with your name') => `<div class="field"><label for="d_why">Reason</label><input id="d_why" name="reason" minlength="5" maxlength="300" required autocomplete="off"><p class="hint">${esc(hint)}</p></div>`;

  async function controls(el, alive) {
    const c = await api('/admin/controls');
    if (!alive()) return;
    const s = c.settings;
    const valueText = (k) => {
      const type = c.spec[k].type;
      if (type === 'bool') return s[k] ? 'On' : '<strong>Off</strong>';
      if (type === 'text') return s[k] ? esc(s[k]) : '<span class="muted">None</span>';
      return num(s[k]);
    };
    const flagNote = c.open_flags ? `<p class="small"><span class="pill pending">${num(c.open_flags)}</span> chat ${c.open_flags === 1 ? 'message is' : 'messages are'} waiting in <button class="linklike" type="button" data-goto="flags">Flagged chats</button>.</p>` : '';
    el.innerHTML = `
      ${flagNote}
      <h2 class="h3">Switches and limits</h2>
      <p class="small muted">Changes take effect within seconds. Turning off sign-ups or new conversations is the fast way to stop an attack; existing chats carry on.</p>
      ${table('Platform controls', ['Control', 'Now', ''], Object.keys(c.spec).map((k) => ({
        id: k,
        cells: [esc(c.spec[k].label), valueText(k), '<button class="btn small" type="button" data-set>Change</button>'],
      })))}
      <h2 class="h3" style="margin-top:var(--sp-7)">Scam phrases</h2>
      <p class="small muted">Plain phrases, not case sensitive. <strong>Flag</strong> lets the message through and lists it for review. <strong>Block</strong> stops it being sent.</p>
      <form id="ruleForm" class="afilters">
        <div class="field"><label for="r_phrase">New phrase</label><input id="r_phrase" name="phrase" minlength="4" maxlength="80" required autocomplete="off"></div>
        <div class="field"><label for="r_action">Action</label><select id="r_action" name="action"><option value="flag">Flag for review</option><option value="block">Block the message</option></select></div>
        <button class="btn" type="submit">Add phrase</button>
      </form>
      <p class="error" role="alert" id="ruleErr"></p>
      ${c.rules.length ? table('Scam phrases', ['Phrase', 'Action', 'Status', ''], c.rules.map((r) => ({
        id: r.id,
        cells: [
          `<strong>${esc(r.phrase)}</strong>`,
          `<select data-rule-action aria-label="Action for ${esc(r.phrase)}"><option value="flag" ${r.action === 'flag' ? 'selected' : ''}>Flag</option><option value="block" ${r.action === 'block' ? 'selected' : ''}>Block</option></select>`,
          r.active ? 'On' : '<span class="muted">Off</span>',
          `<div class="row"><button class="btn small" type="button" data-rule-toggle>${r.active ? 'Turn off' : 'Turn on'}</button><button class="btn small danger" type="button" data-rule-remove>Remove</button></div>`,
        ],
      }))) : nothing('No phrases.', 'Add one above.')}`;

    const again = (message) => () => { if (message) toast(message); show('controls'); };
    const rule = (e) => e.target.closest('[data-id]').dataset.id;

    el.onclick = (e) => {
      const goto = e.target.closest('[data-goto]');
      if (goto) { show(goto.dataset.goto); return; }
      const set = e.target.closest('[data-set]');
      if (set) {
        const key = set.closest('[data-id]').dataset.id;
        const spec = c.spec[key];
        const input = spec.type === 'bool'
          ? `<select id="d_val" name="value"><option value="true" ${s[key] ? 'selected' : ''}>On</option><option value="false" ${s[key] ? '' : 'selected'}>Off</option></select>`
          : spec.type === 'int'
            ? `<input id="d_val" name="value" type="number" min="${spec.min}" max="${spec.max}" step="1" value="${esc(s[key])}" required>`
            : `<input id="d_val" name="value" maxlength="${spec.max}" value="${esc(s[key])}" placeholder="Leave empty to remove the notice">`;
        ask({
          title: spec.label,
          fields: `<div class="field"><label for="d_val">${esc(spec.label)}</label>${input}</div>${reasonField()}`,
          submit: 'Save',
          danger: false,
          run: (fd) => api('/admin/settings', { method: 'PUT', body: { key, value: fd.get('value'), reason: fd.get('reason') } }),
          after: again('Saved.'),
        });
        return;
      }
      const toggle = e.target.closest('[data-rule-toggle]');
      if (toggle) {
        const row = toggle.closest('[data-id]');
        const turningOff = toggle.textContent.trim() === 'Turn off';
        busy(toggle, async () => { await api(`/admin/scam-rules/${row.dataset.id}`, { method: 'PUT', body: { active: !turningOff } }); again()(); });
        return;
      }
      const remove = e.target.closest('[data-rule-remove]');
      if (remove) busy(remove, async () => { await api(`/admin/scam-rules/${rule(e)}`, { method: 'DELETE', body: {} }); again('Phrase removed.')(); });
    };
    el.onchange = (e) => {
      const sel = e.target.closest('[data-rule-action]'); if (!sel) return;
      api(`/admin/scam-rules/${rule(e)}`, { method: 'PUT', body: { action: sel.value } }).then(again('Saved.')).catch((err) => { toast(err.message); show('controls'); });
    };
    $('#ruleForm', el).addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      $('#ruleErr', el).textContent = '';
      api('/admin/scam-rules', { method: 'POST', body: { phrase: fd.get('phrase'), action: fd.get('action') } })
        .then(again('Phrase added.'))
        .catch((err) => { $('#ruleErr', el).textContent = err.message; });
    });
  }

  // ---------- team (super admin) ----------
  async function team(el, alive) {
    const { results, mail } = await api('/admin/staff');
    if (!alive()) return;
    const access = (u) => (u.staff_role === 'moderator' ? 'Moderator' : 'Super admin');
    el.innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:var(--sp-3)">
        <p class="small muted" style="margin:0;max-width:60ch"><strong>Super admins</strong> can do everything. <strong>Moderators</strong> review listings, reports and flagged chats and can suspend sellers and buyers, but cannot remove accounts, change platform controls or manage the team.</p>
        <button class="btn primary" type="button" data-invite>Invite staff</button>
      </div>
      ${mail ? '' : '<p class="small"><span class="pill pending">Email is not set up</span> Invitations cannot be emailed, so new staff would need to use "Forgot password".</p>'}
      ${table('Staff', ['Person', 'Access', 'Last seen', ''], results.map((u) => ({
        id: u.id,
        cells: [
          `<strong>${esc(u.name)}</strong>${u.id === state.user.id ? ' <span class="muted">(you)</span>' : ''}<div class="small muted">${esc(u.email)}</div>`,
          esc(access(u)),
          u.last_seen ? esc(dateTime(u.last_seen)) : '<span class="muted">Never</span>',
          u.id === state.user.id ? '' : `<div class="row"><button class="btn small" type="button" data-role="${u.staff_role === 'moderator' ? 'super' : 'moderator'}">${u.staff_role === 'moderator' ? 'Make super admin' : 'Make moderator'}</button><button class="btn small danger" type="button" data-remove-staff>Remove</button></div>`,
        ],
      })))}`;
    const again = (message) => () => { toast(message); show('team'); };
    el.onclick = (e) => {
      if (e.target.closest('[data-invite]')) {
        ask({
          title: 'Invite a staff member',
          fields: `<div class="field"><label for="d_name">Name</label><input id="d_name" name="name" minlength="2" maxlength="80" required></div>
            <div class="field"><label for="d_email">Email</label><input id="d_email" name="email" type="email" required></div>
            <div class="field"><label for="d_role">Access</label><select id="d_role" name="staff_role"><option value="moderator">Moderator</option><option value="super">Super admin</option></select></div>
            ${reasonField('Why this person is joining the team')}`,
          submit: 'Send invitation',
          danger: false,
          run: async (fd) => { const r = await api('/admin/staff', { method: 'POST', body: Object.fromEntries(fd) }); emailed = r.emailed; },
          after: () => { toast(emailed ? 'Invitation sent.' : 'Account created, but the email could not be sent. They can use "Forgot password".'); show('team'); },
        });
        return;
      }
      const row = e.target.closest('[data-id]');
      if (!row) return;
      const person = results.find((u) => String(u.id) === row.dataset.id);
      const roleBtn = e.target.closest('[data-role]');
      if (roleBtn) {
        const to = roleBtn.dataset.role;
        ask({
          title: `Make ${person.name} ${to === 'moderator' ? 'a moderator' : 'a super admin'}?`,
          fields: `<p>They will be signed out and need to log in again.</p>${reasonField()}`,
          submit: 'Change access',
          danger: false,
          run: (fd) => api(`/admin/staff/${person.id}`, { method: 'PUT', body: { staff_role: to, reason: fd.get('reason') } }),
          after: again('Access changed.'),
        });
      } else if (e.target.closest('[data-remove-staff]')) {
        ask({
          title: `Remove ${person.name} from the team?`,
          fields: `<p>Their staff account is deleted and they lose access at once.</p>${reasonField()}`,
          submit: 'Remove from team',
          run: (fd) => api(`/admin/staff/${person.id}`, { method: 'DELETE', body: { reason: fd.get('reason') } }),
          after: again('Removed from the team.'),
        });
      }
    };
    let emailed = false;
  }

  // ---------- shell ----------
  const SECTIONS = { overview, listings, users, queue, reports, flags, activity, controls, team };

  async function show(name) {
    if (!tabList().some(([k]) => k === name)) name = 'overview';
    tab = name;
    const mine = ++seq;
    const pane = $('#adminPane');
    $$('[data-tab]', main).forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === name));
    // A fresh wrapper per visit, so listeners from the last section go with it.
    const el = document.createElement('div');
    el.innerHTML = loading();
    pane.replaceChildren(el);
    const alive = () => mine === seq && el.isConnected;
    try { await SECTIONS[name](el, alive); } catch (err) { if (alive()) failed(el, err, () => show(name)); }
  }

  return async function viewAdmin() {
    main.innerHTML = `
      <div class="page admin">
        <h1>${esc(t('admin'))}</h1>
        <div class="tabs" role="group" aria-label="Admin sections">
          ${tabList().map(([k, label]) => `<button type="button" data-tab="${k}" aria-pressed="${tab === k}">${esc(label)}<span class="count"></span></button>`).join('')}
        </div>
        <div id="adminPane"></div>
      </div>`;
    $('.tabs', main).addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
    refreshCounts().catch(() => { /* the counts are a convenience; each section reports its own errors */ });
    await show(tab);
  };
};
