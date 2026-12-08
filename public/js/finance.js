/* KARGADA admin — Finance dashboard (Admins only).
   How the numbers work:
   • Revenue  = completed orders (VAT-inclusive), dated on the day they were completed.
   • Trucking costs = what the trips cost KARGADA (carrier rate card, before markup).
   • Gross profit = revenue − trucking costs.
   • Operating expenses = the expense ledger (ads, salaries, software, …).
   • Net profit = gross profit − operating expenses.
   • Receivables = completed or confirmed orders not yet marked paid.
   • Pipeline = orders still finding a driver or confirmed (not yet revenue). */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const peso = (n) => (n < 0 ? '−₱' : '₱') + Math.abs(Number(n || 0)).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const short = (n) => {
    const a = Math.abs(n), s = n < 0 ? '−' : '';
    return a >= 1e6 ? s + '₱' + (a / 1e6).toFixed(a >= 1e7 ? 1 : 2) + 'M' : a >= 1e3 ? s + '₱' + (a / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'K' : s + '₱' + a.toFixed(0);
  };
  const pct = (a, b) => (b ? (a / b * 100) : 0);
  const pctTxt = (v) => (Number.isFinite(v) ? v.toFixed(1) + '%' : '—');
  const sum = (list, f) => r2(list.reduce((t, x) => t + (typeof f === 'function' ? f(x) : x[f]) , 0));
  const ph = (iso) => new Date(Date.parse(iso) + 8 * 3600e3);              // Philippine clock
  const ymd = (iso) => ph(iso).toISOString().slice(0, 10);
  const ym = (iso) => ph(iso).toISOString().slice(0, 7);
  const monthName = (key, long) => new Date(key + '-01T00:00:00Z').toLocaleDateString('en-PH', { month: long ? 'long' : 'short', year: long ? 'numeric' : undefined, timeZone: 'UTC' });
  const dateTxt = (iso) => (iso ? ph(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—');
  const daysAgo = (iso) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86400e3));

  async function api(path, opts = {}) {
    const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  }
  function toast(msg, bad) {
    const t = $('#toast'); if (!t) return;
    t.textContent = msg; t.className = 'toast show' + (bad ? ' error' : '');
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.className = 'toast'; }, 3200);
  }

  const F = { data: null, period: 'all', view: 'overview', showPaid: false, wired: false };

  // ------------------------------------------------------------- data --
  function range(period) {
    const now = ph(new Date().toISOString());
    const y = now.getUTCFullYear(), m = now.getUTCMonth();
    if (period === 'month') return { from: `${y}-${String(m + 1).padStart(2, '0')}-01`, label: 'this month' };
    if (period === 'year') return { from: `${y}-01-01`, label: 'this year' };
    if (period === 'q') { const d = new Date(Date.UTC(y, m - 2, 1)); return { from: d.toISOString().slice(0, 10), label: 'the last 3 months' }; }
    return { from: '0000-01-01', label: 'all time' };
  }
  const inRange = (iso, r) => !!iso && ymd(iso) >= r.from;

  function compute() {
    const r = range(F.period);
    const all = F.data.orders;
    const done = all.filter((o) => o.status === 'COMPLETED' && inRange(o.date, r));
    const pipe = all.filter((o) => o.status === 'SEARCHING' || o.status === 'CONFIRMED');
    const cancelled = all.filter((o) => o.status === 'CANCELLED' && inRange(o.createdAt, r));
    const exps = F.data.expenses.filter((e) => e.date >= r.from);
    const revenue = sum(done, 'total');
    const cost = sum(done, 'cost');
    const gross = r2(revenue - cost);
    const opex = sum(exps, 'amount');
    const net = r2(gross - opex);
    const recv = all.filter((o) => (o.status === 'COMPLETED' || o.status === 'CONFIRMED') && !o.paid);
    const collected = sum(all.filter((o) => o.paid && inRange(o.paidAt, r)), 'total');
    return { r, all, done, pipe, cancelled, exps, revenue, cost, gross, opex, net, recv, collected,
      netOfVat: sum(done, (o) => o.vatableSales + o.zeroRated + o.exempt), vat: sum(done, 'vat'),
      discounts: sum(done, 'discount'), pipeline: sum(pipe, 'total'), lost: sum(cancelled, 'total'),
      receivable: sum(recv, 'total') };
  }

  // ----------------------------------------------------------- render --
  function render() {
    if (!F.data) return;
    const c = compute();
    $$('#finSub .fin-subtab').forEach((b) => b.classList.toggle('active', b.dataset.fin === F.view));
    $$('#finPeriod .seg').forEach((b) => b.classList.toggle('active', b.dataset.period === F.period));
    $('#finPeriod').hidden = F.view === 'receivables';
    const body = { overview, receivables, expenses, bir, ledger }[F.view](c);
    $('#finBody').innerHTML = body;
    $('#updatedAt').textContent = 'Figures for ' + c.r.label + ' · updated ' + new Date(F.data.generatedAt).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  }

  const kpi = (label, value, sub, tone) => `<div class="fin-kpi${tone ? ' ' + tone : ''}"><span>${label}</span><b>${value}</b><small>${sub}</small></div>`;

  function overview(c) {
    const tone = (v) => (v < 0 ? 'neg' : '');
    const cards = [
      kpi('Revenue', peso(c.revenue), `${c.done.length} completed order${c.done.length === 1 ? '' : 's'} · ${peso(c.netOfVat)} before VAT`),
      kpi('Trucking costs', peso(c.cost), `${pctTxt(pct(c.cost, c.revenue))} of revenue · paid to carriers`),
      kpi('Gross profit', peso(c.gross), `${pctTxt(pct(c.gross, c.revenue))} margin · revenue − trucking costs`, tone(c.gross)),
      kpi('Operating expenses', peso(c.opex), `${c.exps.length} expense${c.exps.length === 1 ? '' : 's'} recorded`),
      kpi('Net profit', peso(c.net), `${pctTxt(pct(c.net, c.revenue))} of revenue · gross profit − expenses`, c.net < 0 ? 'neg' : 'pos'),
      kpi('Receivables', peso(c.receivable), `${c.recv.length} unpaid order${c.recv.length === 1 ? '' : 's'} to collect`, c.receivable ? 'warn' : '')
    ].join('');
    const minis = [
      ['Cash collected', peso(c.collected)], ['In the pipeline', peso(c.pipeline) + ` · ${c.pipe.length}`],
      ['Output VAT (12%)', peso(c.vat)], ['Discounts & vouchers', peso(c.discounts)],
      ['Average order', peso(c.done.length ? c.revenue / c.done.length : 0)], ['Cancelled value', peso(c.lost) + ` · ${c.cancelled.length}`]
    ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
    return `
      <div class="fin-kpis">${cards}</div>
      <div class="fin-minis">${minis}</div>
      <div class="fin-grid">
        <div class="fin-card wide">
          <div class="fin-card-head"><div><h3>Profit by month</h3><p>Last 12 months · revenue vs. all costs (trucking + expenses)</p></div>
            <div class="fin-legend"><i class="lg-rev"></i>Revenue <i class="lg-cost"></i>Costs <i class="lg-net"></i>Net profit</div></div>
          ${chart()}
        </div>
        <div class="fin-card">
          <div class="fin-card-head"><div><h3>Attention</h3><p>What needs you today</p></div></div>
          ${attention(c)}
        </div>
      </div>
      <div class="fin-grid three">
        <div class="fin-card"><div class="fin-card-head"><div><h3>Revenue by service</h3><p>Completed orders, ${esc(c.r.label)}</p></div></div>${mix(c.done, 'kind')}</div>
        <div class="fin-card"><div class="fin-card-head"><div><h3>Top customers</h3><p>By revenue, ${esc(c.r.label)}</p></div></div>${mix(c.done, 'customer', 5)}</div>
        <div class="fin-card"><div class="fin-card-head"><div><h3>Expenses by category</h3><p>${esc(c.r.label)}</p></div></div>${mix(c.exps, 'category', 6, 'amount')}</div>
      </div>
      <details class="fin-explain"><summary>How these numbers are worked out</summary>
        <ul>
          <li><b>Revenue</b> counts only <b>completed</b> orders, at the price on the invoice (VAT included), on the day they were completed.</li>
          <li><b>Trucking costs</b> are what each trip costs KARGADA at the carrier rate card (before our markup). Interisland uses the carrier + RoRo cost.</li>
          <li><b>Gross profit</b> = revenue − trucking costs. <b>Net profit</b> = gross profit − operating expenses from the Expenses tab.</li>
          <li><b>Receivables</b> are completed or confirmed orders not yet marked paid. Mark them paid in the Receivables tab when the money arrives.</li>
          <li><b>Pipeline</b> is orders still finding a driver or confirmed — money expected once they are completed.</li>
          <li>These are management figures to help you run KARGADA. For tax returns, confirm with your accountant.</li>
        </ul></details>`;
  }

  function attention(c) {
    const items = [];
    const old = c.recv.filter((o) => o.status === 'COMPLETED' && daysAgo(o.completedAt || o.date) > 7);
    if (old.length) items.push(['warn', `${old.length} unpaid order${old.length === 1 ? '' : 's'} older than 7 days`, `${peso(sum(old, 'total'))} to collect`, 'receivables']);
    const loss = F.data.orders.filter((o) => o.status !== 'CANCELLED' && o.cost > 0 && o.total < o.cost);
    if (loss.length) items.push(['bad', `${loss.length} order${loss.length === 1 ? '' : 's'} priced below cost`, 'Check the price on ' + loss.slice(0, 3).map((o) => o.id).join(', '), 'ledger']);
    if (c.net < 0 && c.revenue) items.push(['bad', 'Net loss ' + c.r.label, `Expenses are higher than gross profit by ${peso(-c.net)}`, 'expenses']);
    const unc = F.data.orders.filter((o) => o.status === 'CONFIRMED' && daysAgo(o.date) > 2);
    if (unc.length) items.push(['warn', `${unc.length} confirmed order${unc.length === 1 ? '' : 's'} not completed after 2 days`, 'Mark them completed in Orders so they count as revenue', null]);
    const thisMonth = ym(new Date().toISOString());
    if (!F.data.expenses.some((e) => e.date.slice(0, 7) === thisMonth)) items.push(['info', 'No expenses recorded this month', 'Add ads, salaries and subscriptions so net profit is accurate', 'expenses']);
    if (!items.length) return '<div class="fin-allclear"><b>All clear</b><span>No overdue payments, losses or warnings.</span></div>';
    return `<ul class="fin-attn">${items.map(([t, h, s, go]) => `<li class="${t}"${go ? ` data-fin-go="${go}"` : ''}><b>${esc(h)}</b><span>${esc(s)}</span></li>`).join('')}</ul>`;
  }

  function mix(list, key, limit, field = 'total') {
    const m = new Map();
    list.forEach((o) => m.set(o[key], r2((m.get(o[key]) || 0) + o[field])));
    const rows = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit || 99);
    const total = sum(list, field);
    if (!rows.length) return '<p class="muted small fin-empty">Nothing yet.</p>';
    return `<ul class="fin-bars">${rows.map(([k, v]) => `<li><div><span>${esc(k)}</span><b>${peso(v)}</b></div>
      <i style="--w:${Math.max(2, pct(v, total)).toFixed(1)}%"></i><small>${pctTxt(pct(v, total))}</small></li>`).join('')}</ul>`;
  }

  function months12() {
    const now = ph(new Date().toISOString());
    const out = [];
    for (let i = 11; i >= 0; i--) out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
    return out;
  }

  function chart() {
    const keys = months12();
    const rows = keys.map((k) => {
      const done = F.data.orders.filter((o) => o.status === 'COMPLETED' && ym(o.date) === k);
      const rev = sum(done, 'total');
      const costs = r2(sum(done, 'cost') + sum(F.data.expenses.filter((e) => e.date.slice(0, 7) === k), 'amount'));
      return { k, rev, costs, net: r2(rev - costs) };
    });
    const W = 760, H = 250, L = 56, B = 28, T = 12, plotH = H - B - T, plotW = W - L - 10;
    const max = Math.max(1, ...rows.map((x) => Math.max(x.rev, x.costs)));
    const min = Math.min(0, ...rows.map((x) => x.net));
    const nice = (v) => { const p = Math.pow(10, Math.floor(Math.log10(v))); const f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; };
    const stepV = nice((max - min) / 4 || 1);
    const top = Math.ceil(max / stepV) * stepV, bottom = min < 0 ? -Math.ceil(-min / stepV) * stepV : 0;
    const y = (v) => T + plotH * (top - v) / (top - bottom);
    const step = plotW / keys.length, bw = Math.min(16, step / 3.2);
    const ticks = Math.round((top - bottom) / stepV);
    const grid = Array.from({ length: ticks + 1 }, (_, i) => bottom + stepV * i).map((v) =>
      `<line x1="${L}" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}" class="g${v === 0 ? ' zero' : ''}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${short(v)}</text>`).join('');
    const bars = rows.map((x, i) => {
      const cx = L + step * i + step / 2;
      return `<g><title>${monthName(x.k, true)} — revenue ${peso(x.rev)}, costs ${peso(x.costs)}, net ${peso(x.net)}</title>
        <rect class="b-rev" x="${cx - bw - 1}" y="${y(x.rev)}" width="${bw}" height="${Math.max(0, y(0) - y(x.rev))}" rx="3"/>
        <rect class="b-cost" x="${cx + 1}" y="${y(x.costs)}" width="${bw}" height="${Math.max(0, y(0) - y(x.costs))}" rx="3"/>
        <text x="${cx}" y="${H - 8}" text-anchor="middle">${monthName(x.k)}</text></g>`;
    }).join('');
    const pts = rows.map((x, i) => `${L + step * i + step / 2},${y(x.net)}`).join(' ');
    const dots = rows.map((x, i) => `<circle cx="${L + step * i + step / 2}" cy="${y(x.net)}" r="3.5"/>`).join('');
    return `<svg class="fin-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Revenue, costs and net profit for the last 12 months">
      ${grid}${bars}<polyline class="l-net" points="${pts}"/><g class="d-net">${dots}</g></svg>`;
  }

  function receivables(c) {
    const list = (F.showPaid ? F.data.orders.filter((o) => o.paid) : c.recv)
      .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const head = `<div class="fin-row-head">
      <div class="fin-kpis two">${kpi('Still to collect', peso(c.receivable), `${c.recv.length} unpaid order${c.recv.length === 1 ? '' : 's'}`, c.receivable ? 'warn' : '')}
      ${kpi('Collected ' + c.r.label, peso(c.collected), 'orders marked paid')}</div>
      <label class="fin-toggle"><input type="checkbox" id="finShowPaid" ${F.showPaid ? 'checked' : ''}> Show paid orders instead</label></div>`;
    if (!list.length) return head + `<div class="fin-card"><p class="muted fin-empty">${F.showPaid ? 'No paid orders yet.' : 'Nothing to collect — every completed order is paid.'}</p></div>`;
    return head + `<div class="fin-card flush"><table class="fin-table"><thead><tr>
        <th>Invoice</th><th>Customer</th><th>Status</th><th>Date</th><th>Payment</th><th class="num">Amount</th><th class="num">Age</th><th></th></tr></thead><tbody>
      ${list.map((o) => `<tr>
        <td><a href="/invoice/${encodeURIComponent(o.id)}" target="_blank" rel="noopener">${esc(o.invoiceNo || o.id)}</a><small>${esc(o.id)}</small></td>
        <td>${esc(o.customer)}</td><td><span class="badge s-${esc(o.status.toLowerCase())}">${o.status === 'COMPLETED' ? 'Completed' : 'Confirmed'}</span></td>
        <td>${dateTxt(o.date)}</td><td>${o.paymentMethod === 'billed' ? 'Billed (terms)' : 'Cash'}</td>
        <td class="num"><b>${peso(o.total)}</b></td>
        <td class="num">${o.paid ? 'Paid ' + dateTxt(o.paidAt) : `<span class="${daysAgo(o.date) > 7 ? 'late' : ''}">${daysAgo(o.date)} d</span>`}</td>
        <td class="num">${o.paid ? `<button class="btn ghost-danger sm" data-unpaid="${esc(o.id)}">Undo</button>` : `<button class="btn primary sm" data-paid="${esc(o.id)}">Mark paid</button>`}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  function expenses(c) {
    const cats = F.data.categories;
    const today = ph(new Date().toISOString()).toISOString().slice(0, 10);
    const form = `<form class="fin-card fin-exp-form" id="finExpForm" novalidate>
      <div class="fin-card-head"><div><h3>Add an expense</h3><p>Company costs outside the trips: ads, salaries, software, rent, fees…</p></div></div>
      <div class="fin-form-grid">
        <label><span>Date</span><input class="input" type="date" name="date" value="${today}" max="${today}" required></label>
        <label><span>Category</span><select class="input" name="category">${cats.map((x) => `<option>${esc(x)}</option>`).join('')}</select></label>
        <label class="wide"><span>Description</span><input class="input" name="description" maxlength="200" placeholder="e.g. Facebook ads — December promo" required></label>
        <label><span>Paid to (optional)</span><input class="input" name="payee" maxlength="120" placeholder="e.g. Meta Platforms"></label>
        <label><span>Amount (₱)</span><input class="input" name="amount" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00" required></label>
        <label><span>OR / receipt no. (optional)</span><input class="input" name="receipt" maxlength="80"></label>
        <label class="fin-check"><input type="checkbox" name="vatIncluded" checked> Includes 12% VAT (from a VAT-registered seller)</label>
      </div>
      <div class="fin-form-foot"><button class="btn primary" type="submit">Add expense</button></div></form>`;
    const list = c.exps;
    const table = list.length ? `<div class="fin-card flush"><div class="fin-card-head pad"><div><h3>Expenses · ${esc(c.r.label)}</h3><p>${list.length} item${list.length === 1 ? '' : 's'} · ${peso(c.opex)}</p></div></div>
      <table class="fin-table"><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Paid to</th><th>OR no.</th><th class="num">Amount</th><th></th></tr></thead><tbody>
      ${list.map((e) => `<tr><td>${esc(e.date)}</td><td>${esc(e.category)}</td><td>${esc(e.description)}</td><td>${esc(e.payee || '—')}</td><td>${esc(e.receipt || '—')}</td>
        <td class="num"><b>${peso(e.amount)}</b>${e.vatIncluded ? '<small>VAT incl.</small>' : ''}</td>
        <td class="num"><button class="btn ghost-danger sm" data-del-exp="${esc(e.id)}">Delete</button></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="fin-card"><p class="muted fin-empty">No expenses recorded for ${esc(c.r.label)}.</p></div>`;
    return `<div class="fin-grid exp">${form}<div class="fin-card"><div class="fin-card-head"><div><h3>By category</h3><p>${esc(c.r.label)}</p></div></div>${mix(list, 'category', 12, 'amount')}</div></div>${table}`;
  }

  function bir(c) {
    const keys = [...new Set([...F.data.orders.filter((o) => o.status === 'COMPLETED').map((o) => ym(o.date)),
      ...F.data.expenses.map((e) => e.date.slice(0, 7))])].filter((k) => k + '-31' >= c.r.from).sort().reverse();
    const rows = keys.map((k) => {
      const done = F.data.orders.filter((o) => o.status === 'COMPLETED' && ym(o.date) === k);
      const ex = F.data.expenses.filter((e) => e.date.slice(0, 7) === k);
      const input = sum(ex.filter((e) => e.vatIncluded), (e) => e.amount * 12 / 112);
      const output = sum(done, 'vat');
      return { k, n: done.length, gross: sum(done, 'total'), vatable: sum(done, 'vatableSales'), output,
        zero: sum(done, 'zeroRated'), exempt: sum(done, 'exempt'), disc: sum(done, 'discount'), input, payable: r2(output - input) };
    });
    const tot = (f) => sum(rows, f);
    const quarters = new Map();
    rows.forEach((x) => { const [y, m] = x.k.split('-'); const q = `${y} Q${Math.ceil(Number(m) / 3)}`;
      const a = quarters.get(q) || { output: 0, input: 0 }; a.output = r2(a.output + x.output); a.input = r2(a.input + x.input); quarters.set(q, a); });
    return `
      <div class="fin-kpis">${kpi('Gross sales', peso(tot('gross')), `${tot('n')} invoices · ${esc(c.r.label)}`)}
        ${kpi('VATable sales', peso(tot('vatable')), 'sales before 12% VAT')}
        ${kpi('Output VAT', peso(tot('output')), '12% VAT on your sales')}
        ${kpi('Input VAT', peso(tot('input')), 'from expenses marked "includes VAT"')}
        ${kpi('VAT payable', peso(tot('payable')), 'output VAT − input VAT', tot('payable') > 0 ? 'warn' : '')}
        ${kpi('Zero-rated / exempt', peso(r2(tot('zero') + tot('exempt'))), 'no VAT charged')}</div>
      <div class="fin-card flush"><div class="fin-card-head pad"><div><h3>Monthly sales summary</h3><p>For your BIR 2550Q (quarterly VAT) and books of accounts</p></div></div>
      ${rows.length ? `<table class="fin-table"><thead><tr><th>Month</th><th class="num">Invoices</th><th class="num">Gross sales</th><th class="num">VATable sales</th><th class="num">Output VAT</th>
        <th class="num">Zero-rated</th><th class="num">Exempt</th><th class="num">Discounts</th><th class="num">Input VAT</th><th class="num">VAT payable</th></tr></thead><tbody>
        ${rows.map((x) => `<tr><td><b>${monthName(x.k, true)}</b></td><td class="num">${x.n}</td><td class="num">${peso(x.gross)}</td><td class="num">${peso(x.vatable)}</td><td class="num">${peso(x.output)}</td>
          <td class="num">${peso(x.zero)}</td><td class="num">${peso(x.exempt)}</td><td class="num">${peso(x.disc)}</td><td class="num">${peso(x.input)}</td><td class="num"><b>${peso(x.payable)}</b></td></tr>`).join('')}
        </tbody><tfoot><tr><td>Total</td><td class="num">${tot('n')}</td><td class="num">${peso(tot('gross'))}</td><td class="num">${peso(tot('vatable'))}</td><td class="num">${peso(tot('output'))}</td>
          <td class="num">${peso(tot('zero'))}</td><td class="num">${peso(tot('exempt'))}</td><td class="num">${peso(tot('disc'))}</td><td class="num">${peso(tot('input'))}</td><td class="num">${peso(tot('payable'))}</td></tr></tfoot></table>`
        : '<p class="muted fin-empty">No completed sales yet.</p>'}</div>
      ${quarters.size ? `<div class="fin-card"><div class="fin-card-head"><div><h3>By quarter</h3><p>Output VAT − input VAT</p></div></div>
        <ul class="fin-quarters">${[...quarters.entries()].map(([q, a]) => `<li><span>${q}</span><b>${peso(r2(a.output - a.input))}</b><small>${peso(a.output)} output − ${peso(a.input)} input</small></li>`).join('')}</ul></div>` : ''}
      <p class="muted small fin-note">Sales are counted on the day an order is completed, at the invoice amount. Input VAT is estimated as 12/112 of expenses marked "includes VAT" — keep the official receipts. Have your accountant confirm the figures before filing.</p>`;
  }

  function ledger(c) {
    const list = F.data.orders.filter((o) => inRange(o.date, c.r)).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (!list.length) return `<div class="fin-card"><p class="muted fin-empty">No orders for ${esc(c.r.label)}.</p></div>`;
    return `<div class="fin-card flush"><div class="fin-card-head pad"><div><h3>Order ledger · ${esc(c.r.label)}</h3><p>Every order with its price, cost and profit</p></div></div>
      <table class="fin-table"><thead><tr><th>Order</th><th>Customer</th><th>Service</th><th>Status</th><th>Date</th><th class="num">Price</th><th class="num">Trucking cost</th><th class="num">Profit</th><th class="num">Margin</th><th>Paid</th></tr></thead><tbody>
      ${list.map((o) => { const p = r2(o.total - o.cost); return `<tr class="${o.status === 'CANCELLED' ? 'void' : ''}">
        <td><a href="/invoice/${encodeURIComponent(o.id)}" target="_blank" rel="noopener">${esc(o.id)}</a><small>${esc(o.invoiceNo || '')}</small></td>
        <td>${esc(o.customer)}</td><td>${esc(o.kind)}<small>${esc(o.vehicle)}</small></td>
        <td><span class="badge s-${esc(o.status.toLowerCase())}">${esc(o.status.charAt(0) + o.status.slice(1).toLowerCase())}</span></td>
        <td>${dateTxt(o.date)}</td><td class="num">${peso(o.total)}</td><td class="num">${peso(o.cost)}</td>
        <td class="num ${p < 0 ? 'neg' : ''}"><b>${peso(p)}</b></td><td class="num">${pctTxt(pct(p, o.total))}</td>
        <td>${o.paid ? '✓ ' + dateTxt(o.paidAt) : o.status === 'CANCELLED' ? '—' : '<span class="late">Unpaid</span>'}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  }

  // ----------------------------------------------------------- export --
  function exportCsv() {
    if (!F.data) return;
    const c = compute();
    const q = (v) => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    let rows, name;
    if (F.view === 'expenses') {
      rows = [['Date', 'Category', 'Description', 'Paid to', 'OR no.', 'Amount', 'Includes VAT']]
        .concat(c.exps.map((e) => [e.date, e.category, e.description, e.payee, e.receipt, e.amount, e.vatIncluded ? 'yes' : 'no']));
      name = 'expenses';
    } else {
      const list = F.view === 'receivables' ? c.recv : F.data.orders.filter((o) => inRange(o.date, c.r));
      rows = [['Order', 'Invoice no.', 'Customer', 'Service', 'Vehicle', 'Status', 'Date', 'Price (VAT incl.)', 'VATable sales', 'Output VAT',
        'Zero-rated', 'Exempt', 'Discount', 'Trucking cost', 'Profit', 'Payment', 'Paid on']]
        .concat(list.map((o) => [o.id, o.invoiceNo, o.customer, o.kind, o.vehicle, o.status, ymd(o.date), o.total, o.vatableSales, o.vat,
          o.zeroRated, o.exempt, o.discount, o.cost, r2(o.total - o.cost), o.paymentMethod, o.paidAt ? ymd(o.paidAt) : '']));
      name = F.view === 'receivables' ? 'receivables' : 'orders';
    }
    const csv = '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `kargada-${name}-${F.period}-${ymd(new Date().toISOString())}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ------------------------------------------------------------- wire --
  function wire() {
    if (F.wired) return; F.wired = true;
    $('#finSub').addEventListener('click', (e) => { const b = e.target.closest('[data-fin]'); if (b) { F.view = b.dataset.fin; render(); } });
    $('#finPeriod').addEventListener('click', (e) => { const b = e.target.closest('[data-period]'); if (b) { F.period = b.dataset.period; render(); } });
    $('#finExport').addEventListener('click', exportCsv);
    $('#finBody').addEventListener('change', (e) => { if (e.target.id === 'finShowPaid') { F.showPaid = e.target.checked; render(); } });
    $('#finBody').addEventListener('click', async (e) => {
      const go = e.target.closest('[data-fin-go]'); if (go) { F.view = go.dataset.finGo; render(); return; }
      const paid = e.target.closest('[data-paid],[data-unpaid]');
      if (paid) {
        const id = paid.dataset.paid || paid.dataset.unpaid;
        paid.disabled = true;
        try {
          const row = await api('/api/admin/bookings/' + encodeURIComponent(id) + '/paid', { method: 'POST', body: JSON.stringify({ paid: !!paid.dataset.paid }) });
          Object.assign(F.data.orders.find((o) => o.id === id), row);
          toast(row.paid ? `${id} marked paid.` : `${id} is unpaid again.`); render();
        } catch (err) { toast(err.message, true); paid.disabled = false; }
        return;
      }
      const del = e.target.closest('[data-del-exp]');
      if (del) {
        const ex = F.data.expenses.find((x) => x.id === del.dataset.delExp);
        if (!ex || !window.confirm(`Delete this expense?\n\n${ex.description} — ${peso(ex.amount)}`)) return;
        try {
          await api('/api/admin/expenses/' + encodeURIComponent(ex.id) + '/delete', { method: 'POST', body: '{}' });
          F.data.expenses = F.data.expenses.filter((x) => x.id !== ex.id); toast('Expense deleted.'); render();
        } catch (err) { toast(err.message, true); }
      }
    });
    $('#finBody').addEventListener('submit', async (e) => {
      if (e.target.id !== 'finExpForm') return;
      e.preventDefault();
      const f = e.target, btn = f.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const ex = await api('/api/admin/expenses', { method: 'POST', body: JSON.stringify({
          date: f.date.value, category: f.category.value, description: f.description.value, payee: f.payee.value,
          amount: f.amount.value, receipt: f.receipt.value, vatIncluded: f.vatIncluded.checked }) });
        F.data.expenses.unshift(ex);
        F.data.expenses.sort((a, b) => String(b.date).localeCompare(String(a.date)));
        toast('Expense added.'); render();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    });
  }

  async function load() {
    wire();
    try { F.data = await api('/api/admin/finance'); render(); }
    catch (err) { $('#finBody').innerHTML = `<div class="fin-card"><p class="muted fin-empty">${esc(err.message)}</p></div>`; }
  }

  window.KargadaFinance = { load };
})();
