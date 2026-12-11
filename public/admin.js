/* Admin dashboard. Loaded before app.js, which passes in its helpers. All user content goes through esc(). */
window.FarmAnswerAdmin = (ctx) => {
  'use strict';
  const { $, $$, esc, api, toast, main, state, t, num, loading, empty, formDialog, statusPill, priceText, sizeText, place, siteCheckSummary } = ctx;

  const TABS = [['overview', 'Overview'], ['listings', 'Listings'], ['users', 'Users'], ['queue', 'Review queue'], ['reports', 'Reports'], ['activity', 'Activity']];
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
            u.role === 'admin' || u.id === state.user.id ? '' : `<div class="row"><button class="btn small" type="button" data-suspend aria-label="${u.suspended ? 'Reinstate' : 'Suspend'} ${esc(u.name)}">${u.suspended ? 'Reinstate' : 'Suspend'}</button><button class="btn small danger" type="button" data-remove aria-label="Remove ${esc(u.name)}">Remove</button></div>`,
          ],
        }))) : nothing('No accounts match.', 'Try another account type or search.');
      },
    });
    view.list.addEventListener('click', (e) => {
      const b = e.target.closest('[data-suspend], [data-remove]'); if (!b) return;
      const u = rows.find((x) => String(x.id) === b.closest('[data-id]').dataset.id);
      const done = (message) => () => { toast(message); view.run(true); refreshCounts().catch(() => {}); };
      const suspend = (value) => api(`/admin/users/${u.id}/suspend`, { method: 'POST', body: { suspended: value } });
      if (b.hasAttribute('data-remove')) {
        const count = u.listings || 0;
        ask({
          title: `Remove ${u.name}?`,
          fields: `<p>This permanently deletes the account${count ? ` and its ${num(count)} ${count === 1 ? 'listing' : 'listings'}` : ''}. It cannot be undone.</p>
            <div class="field"><label for="d_confirm">Type <strong>${esc(u.email)}</strong> to confirm</label><input id="d_confirm" name="confirm" type="email" autocomplete="off" required></div>`,
          submit: 'Remove account',
          run: (fd) => {
            const typed = String(fd.get('confirm')).trim();
            if (typed.toLowerCase() !== u.email.toLowerCase()) throw new Error('The email address does not match.');
            return api(`/admin/users/${u.id}`, { method: 'DELETE', body: { confirm: u.email } });
          },
          after: done('Account removed.'),
        });
      } else if (u.suspended) {
        busy(b, async () => { await suspend(false); done('Account reinstated.')(); });
      } else {
        ask({
          title: `Suspend ${u.name}?`,
          fields: '<p>Their live listings will be paused. You can reinstate the account later.</p>',
          submit: 'Suspend',
          run: () => suspend(true),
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
          <div><h3>Listing</h3>${l.photos[0] ? `<img class="review-photo" src="${esc(l.photos[0].url)}" alt="">` : '<p class="muted">No photos</p>'}<p class="small pre">${esc(String(l.description || '').slice(0, 400))}</p></div>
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
    const resolve = (id, takedown) => api(`/admin/reports/${id}/resolve`, { method: 'POST', body: { takedown } });
    const again = (message) => () => { toast(message); show('reports'); refreshCounts().catch(() => {}); };
    el.onclick = (e) => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const id = b.closest('[data-id]').dataset.id;
      if (b.dataset.act === 'dismiss') busy(b, async () => { await resolve(id, false); again('Report dismissed.')(); });
      else ask({ title: 'Take down listing?', fields: '<p>The listing will be removed and its owner notified.</p>', submit: 'Take down', run: () => resolve(id, true), after: again('Listing taken down.') });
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

  // ---------- shell ----------
  const SECTIONS = { overview, listings, users, queue, reports, activity };

  async function show(name) {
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
          ${TABS.map(([k, label]) => `<button type="button" data-tab="${k}" aria-pressed="${tab === k}">${esc(label)}<span class="count"></span></button>`).join('')}
        </div>
        <div id="adminPane"></div>
      </div>`;
    $('.tabs', main).addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
    refreshCounts().catch(() => { /* the counts are a convenience; each section reports its own errors */ });
    await show(tab);
  };
};
