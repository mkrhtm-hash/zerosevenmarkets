// Back office (section 14, BO-01..07): role-based menus for Compliance, MLRO, Dealing, Finance,
// Partnerships, Support and Admin. Every action is audited server-side.
import { S, t, L, html, raw, api, fmt, toast, act, formData, route, go, query, $, $$, table, badge, modal, afterRender, logo, signCls, confirmBox, esc } from './core.js';
import { ensure2fa } from './account.js';

const MENU = [
  ['', 'Dashboard', 'all'], ['cases', 'Compliance queue', ['compliance', 'mlro', 'admin', 'finance']], ['clients', 'Clients', ['support', 'compliance', 'mlro', 'finance', 'partnerships', 'dealer', 'admin']],
  ['dealing', 'Dealing desk', ['dealer', 'admin', 'mlro', 'compliance']], ['instruments', 'Instruments and leverage', 'all'], ['changes', 'Change approvals', 'all'],
  ['finance', 'Finance', ['finance', 'compliance', 'mlro', 'admin']], ['recon', 'Reconciliation', ['finance', 'compliance', 'mlro', 'admin']], ['partners', 'Partners', ['partnerships', 'compliance', 'mlro', 'admin']],
  ['complaints', 'Complaints', ['support', 'compliance', 'mlro', 'admin']], ['tickets', 'Support tickets', ['support', 'compliance', 'mlro', 'admin']],
  ['reports', 'Reports', ['admin', 'compliance', 'mlro', 'finance', 'dealer', 'partnerships']], ['audit', 'Audit trail', ['compliance', 'mlro', 'admin']],
  ['hard-rules', 'Critical rules tests', 'all'], ['admin', 'Staff and jobs', ['admin']]
];
const can = (roles) => roles === 'all' || roles.includes(S.me.user.role);
function shell(sec, body) {
  return html`<div class="side-layout"><nav class="side" aria-label="${t('Back office')}">${logo()}<h5>${t('Back office')} · ${t(S.me.user.role)}</h5>
    ${MENU.filter((m) => can(m[2])).map(([k, l]) => html`<a href="#/bo${k ? '/' + k : ''}" class="${sec === k ? 'on' : ''}">${t(l)}</a>`)}
    <h5>${t('Account')}</h5><a href="#/security">${t('Security')}</a><a href="#/notifications">${t('Notifications')}</a>
    <button class="btn xs ghost" style="margin:12px;color:#cfd7ea" data-lang="${S.lang === 'ar' ? 'en' : 'ar'}">${S.lang === 'ar' ? 'English' : 'عربي'}</button><button class="btn xs ghost" style="color:#cfd7ea" data-logout>${t('Log out')}</button></nav><div class="content">${body}</div></div>`;
}
const opts = { auth: true, layout: 'app' };
async function guard() {
  if (!S.me.user.staff) { go('#/'); return false; }
  if (!S.me.twofa) { if (!(await ensure2fa())) return false; }
  return true;
}
// generic renderer for report objects
function auto(v, depth = 0) {
  if (v == null) return '–';
  if (Array.isArray(v)) { if (!v.length) return html`<span class="muted">${t('none')}</span>`; if (typeof v[0] !== 'object') return v.join(', '); const keys = [...new Set(v.flatMap((r) => Object.keys(r)))].slice(0, 14); return table(keys.map((k) => ({ label: k, render: (r) => (typeof r[k] === 'object' && r[k] !== null ? raw(JSON.stringify(r[k]).slice(0, 160)) : fmtCell(k, r[k])) })), v); }
  if (typeof v === 'object') return html`<table class="tbl">${Object.entries(v).map(([k, x]) => html`<tr><th style="width:30%">${k}</th><td>${typeof x === 'object' && x !== null ? (depth < 2 ? auto(x, depth + 1) : JSON.stringify(x)) : fmtCell(k, x)}</td></tr>`)}</table>`;
  return String(v);
}
function fmtCell(k, x) { if (typeof x === 'number' && /(_at|^at$|Due|due|created|time)/i.test(k) && x > 1e12) return fmt.dt(x); if (typeof x === 'number' && !Number.isInteger(x)) return fmt.num(x, 2); return x == null ? '' : String(x); }
const kv = (pairs) => html`<div class="grid4">${pairs.map(([l, v, cls]) => html`<div class="card"><div class="kpi-l">${t(l)}</div><div class="kpi ${cls || ''}">${v}</div></div>`)}</div>`;

// ---------- dashboard (BO-07) ----------
route('/bo', async () => {
  if (!(await guard())) return;
  const d = await api('/api/bo/dashboard');
  const r = d.revenue, c = d.costs;
  return shell('', html`<div class="topline"><h1>${t('Management dashboard')}</h1><span class="muted small">${t('Last 24 hours')}</span></div>
    ${kv([['New applications', d.newAccounts], ['Approved', d.verifiedAccounts], ['Demo accounts', d.demoAccounts], ['Closed trades', d.closedTrades]])}<div style="height:14px"></div>${kv([['Deposits (USD)', fmt.num(d.depositsUSD, 2)], ['Withdrawals (USD)', fmt.num(d.withdrawalsUSD, 2)], ['Net deposits (USD)', fmt.num(d.depositsUSD - d.withdrawalsUSD, 2), signCls(d.depositsUSD - d.withdrawalsUSD)], ['New funded clients', d.fundedAccounts ?? '–'],
      ['Lots traded', fmt.num(d.lotsTraded, 2)], ['Total revenue (USD)', fmt.num(r.total, 2), signCls(r.total)], ['IB and CPA costs (USD)', fmt.num(d.ibCommission, 2)], ['Stop-outs', d.stopOuts]])}
    <div class="grid3" style="margin-top:16px"><div class="card"><h3>${t('Revenue breakdown')}</h3>${auto(r)}</div><div class="card"><h3>${t('Costs')}</h3>${auto(c)}<h3 style="margin-top:12px">${t('Order latency (ms)')}</h3>${auto(d.latency)}</div>
    <div class="card"><h3>${t('Open work')}</h3>${table([{ label: t('Case type'), render: (q) => t(q.kind) }, { label: t('Queue'), render: (q) => t(q.queue) }, { label: t('Open'), num: 1, key: 'n' }], d.queue)}
      <p>${t('Pending withdrawals')}: <b>${d.pendingWithdrawals}</b></p><p>${t('Last client-money reconciliation')}: ${d.recon ? html`${badge(d.recon.status)} ${d.recon.run_date} ${d.recon.signed_off_by ? t('signed off') : t('not signed off')}` : '–'}</p></div></div>`);
}, opts);

// ---------- compliance queue (BO-01) ----------
route('/bo/cases', async () => {
  if (!(await guard())) return;
  const st = query().status || 'open';
  const list = await api('/api/bo/cases?status=' + st);
  return shell('cases', html`<div class="topline"><h1>${t('Compliance queue')}</h1><div class="tabs" style="margin:0">${['open', 'resolved'].map((s) => html`<a href="#/bo/cases?status=${s}" class="${s === st ? 'on' : ''}">${t(s)}</a>`)}</div></div>
    <div class="card">${table([{ label: '#', key: 'id' }, { label: t('Type'), render: (c) => html`<b>${t(c.kind)}</b>` }, { label: t('Priority'), render: (c) => html`<span class="badge ${c.priority === 'critical' || c.priority === 'high' ? 'bad' : ''}">${t(c.priority)}</span>` },
      { label: t('Queue'), render: (c) => t(c.queue) }, { label: t('Client'), render: (c) => (c.client_id ? html`<a href="#/bo/clients/${c.client_id}">${c.first_name} ${c.last_name}</a> <span class="small muted">${c.country} · ${t(c.risk_rating || '')}</span>` : c.partner_id ? `${t('Partner')} #${c.partner_id}` : '–') },
      { label: t('Details'), render: (c) => html`<span class="small">${Object.entries(c.details || {}).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ').slice(0, 220)}</span>` },
      { label: t('Due'), render: (c) => html`<span class="${c.overdue ? 'neg' : ''}">${fmt.dt(c.due_at)}</span>` },
      { label: '', render: (c) => (c.status === 'open' ? html`<button class="btn xs" data-case="${c.id}">${t('Decide')}</button>` : html`<span class="small">${t(c.resolution || '')}</span>`) }], list, t('The queue is empty.'))}</div>`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/bo/cases') return;
  for (const b of $$('[data-case]', root)) b.onclick = async () => {
    const list = await api('/api/bo/cases?status=open'); const cs = list.find((x) => x.id === +b.dataset.case);
    const kyc = ['kyc', 'pep', 'edd', 'sanctions'].includes(cs.kind) && cs.client_id;
    modal(html`<p><b>${t(cs.kind)}</b> · ${cs.first_name || ''} ${cs.last_name || ''}</p><div class="note small" style="margin-bottom:12px">${auto(cs.details)}</div>
      ${cs.client_id ? html`<p><a href="#/bo/clients/${cs.client_id}" target="_blank">${t('Open Client 360')} →</a></p>` : ''}
      <form><div class="f"><label>${t('Decision')}</label><select name="resolution">${(cs.kind === 'sanctions' ? ['false_positive', 'confirmed_match'] : kyc ? ['approve', 'reject', 'request_info'] : cs.kind === 'held_payment' ? ['release', 'return'] : ['no_action', 'escalated', 'reported_to_fiu', 'closed']).map((r) => html`<option value="${r}">${t(r)}</option>`)}</select></div>
      <div class="f"><label>${t('Notes (kept in the audit trail)')}</label><textarea name="notes" required></textarea></div><button class="btn gold">${t('Save decision')}</button></form>`, { title: t('Case') + ' #' + cs.id, wide: true,
      onMount: (mb, close) => { const f = mb.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => {
        const d = formData(f);
        if (kyc && d.resolution === 'approve') await api(`/api/bo/clients/${cs.client_id}/approve`, { method: 'POST', body: {} });
        if (kyc && d.resolution === 'reject') await api(`/api/bo/clients/${cs.client_id}/reject`, { method: 'POST', body: { reason: d.notes } });
        if (kyc && d.resolution === 'request_info') await api(`/api/bo/clients/${cs.client_id}/request-info`, { method: 'POST', body: { message: d.notes } });
        if (cs.kind === 'held_payment' && cs.details.txId) await api(`/api/bo/finance/held/${cs.details.txId}/${d.resolution === 'release' ? 'release' : 'return'}`, { method: 'POST', body: {} });
        const still = (await api('/api/bo/cases?status=open')).some((x) => x.id === cs.id);
        if (still) await api(`/api/bo/cases/${cs.id}/resolve`, { method: 'POST', body: d });
        close(); go(location.hash);
      }, t('Decision saved.')); }; } });
  };
});

// ---------- clients and Client 360 (BO-05, BO-06) ----------
route('/bo/clients', async () => {
  if (!(await guard())) return;
  const q = query(); const list = await api(`/api/bo/clients?q=${encodeURIComponent(q.q || '')}${q.kyc ? '&kyc=' + q.kyc : ''}`);
  return shell('clients', html`<h1>${t('Clients')}</h1><form class="row card" id="cs-f" style="margin-bottom:16px"><input name="q" value="${q.q || ''}" placeholder="${t('Name, e-mail, phone, account number or IB code')}" style="max-width:420px">
    <select name="kyc" style="max-width:200px"><option value="">${t('All statuses')}</option>${['not_started', 'pending', 'referred', 'info_requested', 'approved', 'rejected'].map((s) => html`<option value="${s}" ${q.kyc === s ? 'selected' : ''}>${t(s)}</option>`)}</select><button class="btn sm">${t('Search')}</button></form>
    <div class="card">${table([{ label: '#', key: 'id' }, { label: t('Name'), render: (c) => html`<a href="#/bo/clients/${c.id}">${c.first_name} ${c.last_name}</a>` }, { label: t('E-mail'), key: 'email' }, { label: t('Country'), key: 'country' }, { label: t('Type'), render: (c) => t(c.account_kind) },
      { label: t('KYC'), render: (c) => badge(c.kyc_status) }, { label: t('Risk'), render: (c) => t(c.risk_rating || '–') }, { label: t('Screening'), render: (c) => badge(c.screening_status) }, { label: t('Accounts'), key: 'logins' }, { label: 'IB', key: 'ib_partner_id' }, { label: t('Created'), render: (c) => fmt.date(c.created_at) }], list)}</div>`);
}, opts);
afterRender.push((path, root) => { if (path !== '/bo/clients') return; const f = $('#cs-f', root); f.onsubmit = (e) => { e.preventDefault(); go('#/bo/clients?' + new URLSearchParams(formData(f))); }; });

route('/bo/clients/:id', async ({ id }) => {
  if (!(await guard())) return;
  const c = await api('/api/bo/clients/' + id); const p = c.profile;
  const comp = ['compliance', 'mlro', 'admin'].includes(S.me.user.role);
  return shell('clients', html`<div class="topline"><h1>${p.name} <span class="small muted">#${p.id}</span></h1><div class="row">${badge(p.kycStatus)} ${badge(p.status)} <span class="badge">${t('risk')}: ${t(p.riskRating || '–')}</span> ${badge(p.screening)}</div></div>
    ${comp ? html`<div class="row card" style="margin-bottom:16px"><button class="btn sm green" data-ca="approve">${t('Approve')}</button><button class="btn sm red" data-ca="reject">${t('Reject')}</button><button class="btn sm ghost" data-ca="request-info">${t('Request information')}</button><button class="btn sm ghost" data-ca="rescreen">${t('Re-screen now')}</button><button class="btn sm ghost" data-ca="linked">${t('Set linked group')}</button></div>` : ''}
    <div class="grid2"><div class="card"><h3>${t('Profile')}</h3>${auto(p)}</div>
    <div class="card"><h3>${t('Trading accounts')}</h3>${table([{ label: t('Login'), key: 'login' }, { label: t('Type'), key: 'type' }, { label: t('Currency'), key: 'currency' }, { label: t('Balance'), num: 1, render: (a) => fmt.num(a.balance, 2) }, { label: t('Equity'), num: 1, render: (a) => fmt.num(a.equity, 2) }, { label: t('Margin level'), num: 1, render: (a) => fmt.pct(a.marginLevel) }, { label: t('Status'), render: (a) => badge(a.status) }], c.accounts)}
      ${['finance', 'admin'].includes(S.me.user.role) && c.accounts.length ? html`<button class="btn xs ghost" data-adj>${t('Request balance adjustment (four-eyes)')}</button>` : ''}</div></div>
    ${c.kyc ? html`<div class="card" style="margin-top:16px"><h3>${t('KYC and appropriateness')}</h3>${auto({ employment: c.kyc.employment, income: c.kyc.income, netWorth: c.kyc.netWorth, sourceOfFunds: c.kyc.sourceOfFunds, expectedActivity: c.kyc.expectedActivity, appropriateness: c.kyc.approp, extra: c.kyc.extra })}
      <h3 style="margin-top:12px">${t('Enhanced due diligence')}</h3><form id="edd-f" class="row">${['sourceOfWealth', 'seniorApproval', 'adverseMedia', 'pepConfirmed'].map((k) => html`<label class="check"><input type="checkbox" name="${k}" ${c.kyc.edd.checklist[k] ? 'checked' : ''}> ${t(k)}</label>`)}<button class="btn xs">${t('Save EDD checklist')}</button></form>
      <h3 style="margin-top:12px">${t('Screening results')}</h3>${auto(c.kyc.screenings)}<h3 style="margin-top:12px">${t('Accepted documents')}</h3>${auto(c.kyc.acceptances)}</div>` : ''}
    ${c.documents ? html`<div class="card" style="margin-top:16px"><h3>${t('Identity documents')}</h3>${table([{ label: t('Type'), render: (d) => t(d.kind) }, { label: t('File'), key: 'filename' }, { label: t('Vendor result'), render: (d) => html`${d.vendor_result} <span class="small muted">${d.vendor_reason || ''}</span>` }, { label: t('Status'), render: (d) => badge(d.status) }, { label: t('Uploaded'), render: (d) => fmt.dt(d.uploaded_at) }, { label: '', render: (d) => html`<a class="btn xs ghost" target="_blank" href="/api/bo/documents/${d.id}">${t('View (logged)')}</a>` }], c.documents)}</div>` : ''}
    ${c.transactions ? html`<div class="card" style="margin-top:16px"><h3>${t('Funding')}</h3>${table([{ label: '#', key: 'id' }, { label: t('Date'), render: (x) => fmt.dt(x.createdAt) }, { label: t('Type'), key: 'direction' }, { label: t('Method'), key: 'method' }, { label: t('Amount'), num: 1, render: (x) => fmt.money(x.amount, x.currency) }, { label: t('Status'), render: (x) => badge(x.status) }, { label: t('Hold'), key: 'holdReason' }], c.transactions)}</div>` : ''}
    ${c.trades ? html`<div class="card" style="margin-top:16px"><h3>${t('Trades')}</h3>${table([{ label: t('Time'), render: (d) => fmt.dt(d.at) }, { label: t('Symbol'), key: 'symbol' }, { label: t('Side'), key: 'side' }, { label: t('Entry'), key: 'entry' }, { label: t('Lots'), num: 1, key: 'volume' }, { label: t('Price'), num: 1, key: 'price' }, { label: t('Profit'), num: 1, render: (d) => fmt.num(d.profit, 2) }, { label: t('Reason'), key: 'reason' }], c.trades)}</div>` : ''}
    ${c.cases ? html`<div class="card" style="margin-top:16px"><h3>${t('Cases')}</h3>${table([{ label: '#', key: 'id' }, { label: t('Type'), key: 'kind' }, { label: t('Status'), render: (x) => badge(x.status) }, { label: t('Resolution'), key: 'resolution' }, { label: t('Created'), render: (x) => fmt.dt(x.created_at) }], c.cases)}</div>` : ''}
    ${c.complaints ? html`<div class="card" style="margin-top:16px"><h3>${t('Complaints')}</h3>${auto(c.complaints)}</div>` : ''}
    ${c.ib ? html`<div class="card" style="margin-top:16px"><h3>${t('Introducing broker')}</h3>${auto({ id: c.ib.id, name: c.ib.company_name || c.ib.name, code: c.ib.code, status: c.ib.status })}</div>` : ''}
    <p class="small muted" style="margin-top:12px">${t('Sections shown for your role')}: ${c.visibleSections.join(', ')}. ${t('This view was logged.')}</p>`);
}, opts);
afterRender.push((path, root, params) => {
  if (!/^\/bo\/clients\/\d+$/.test(path)) return; const id = path.split('/').pop();
  for (const b of $$('[data-ca]', root)) b.onclick = async () => {
    const a = b.dataset.ca;
    if (a === 'approve') return act(b, () => api(`/api/bo/clients/${id}/approve`, { method: 'POST', body: {} }), t('Approved.')).then(() => go(location.hash));
    if (a === 'rescreen') return act(b, () => api(`/api/bo/clients/${id}/rescreen`, { method: 'POST', body: {} }), t('Screening done.')).then(() => go(location.hash));
    const label = { reject: t('Reason for rejection'), 'request-info': t('Message to the client'), linked: t('Linked group name (accounts of related people)') }[a];
    modal(html`<form><div class="f"><label>${label}</label><input name="v" required></div><button class="btn gold">${t('Save')}</button></form>`, { title: t('Client') + ' #' + id, onMount: (mb, close) => { const f = mb.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => {
      if (a === 'reject') await api(`/api/bo/clients/${id}/reject`, { method: 'POST', body: { reason: f.v.value } });
      if (a === 'request-info') await api(`/api/bo/clients/${id}/request-info`, { method: 'POST', body: { message: f.v.value } });
      if (a === 'linked') await api(`/api/bo/clients/${id}/linked-group`, { method: 'POST', body: { group: f.v.value } });
      close(); go(location.hash); }, t('Saved.')); }; } });
  };
  const edd = $('#edd-f', root); if (edd) edd.onsubmit = (e) => { e.preventDefault(); const ck = {}; for (const i of $$('input[type=checkbox]', edd)) ck[i.name] = i.checked; act(edd.querySelector('button'), () => api(`/api/bo/clients/${id}/edd`, { method: 'POST', body: { checklist: ck } }), t('Saved.')); };
  const adj = $('[data-adj]', root); if (adj) adj.onclick = () => changeModal('adjustment', { accountId: '', amount: '', reasonCode: 'goodwill', memo: '' });
});

// ---------- dealing (BO-02, BO-03) ----------
route('/bo/dealing', async () => {
  if (!(await guard())) return;
  const d = await api('/api/bo/dealing');
  return shell('dealing', html`<div class="topline"><h1>${t('Dealing desk')}</h1><button class="btn sm ghost" data-refresh>${t('Refresh')}</button></div>
    ${kv([['Ticks processed', fmt.num(d.ticks, 0)], ['Live connections', d.connections], ['Price push (ms)', fmt.num(d.hubFlushMs, 2)], ['Order latency p99 (ms)', d.latency.p99 ?? '–']])}
    <div class="card" style="margin-top:16px"><h3>${t('Net client exposure')}</h3>${table([{ label: t('Instrument'), key: 'display' }, { label: t('Buy lots'), num: 1, key: 'buyLots' }, { label: t('Sell lots'), num: 1, key: 'sellLots' }, { label: t('Net lots'), num: 1, key: 'net' }, { label: t('Net USD'), num: 1, render: (e) => fmt.num(e.netUSD, 0) }, { label: t('Clients'), num: 1, key: 'clients' }, { label: t('Client P/L USD'), num: 1, render: (e) => html`<span class="${signCls(e.clientPnlUSD)}">${fmt.num(e.clientPnlUSD, 2)}</span>` }], d.exposure)}</div>
    <div class="grid2" style="margin-top:16px"><div class="card"><h3>${t('Accounts closest to stop-out')}</h3>${table([{ label: t('Login'), key: 'login' }, { label: t('Equity'), num: 1, render: (a) => fmt.money(a.equity, a.currency) }, { label: t('Margin'), num: 1, render: (a) => fmt.num(a.usedMargin, 2) }, { label: t('Margin level'), num: 1, render: (a) => html`<span class="${a.marginLevel < 100 ? 'neg' : ''}">${fmt.pct(a.marginLevel)}</span>` }, { label: t('Positions'), num: 1, key: 'positions' }], d.atRisk.slice(0, 15))}</div>
      <div class="card"><h3>${t('Stop-outs (24 hours)')}</h3>${table([{ label: t('Time'), render: (s) => fmt.dt(s.at) }, { label: t('Login'), key: 'login' }, { label: t('Level before'), num: 1, render: (s) => fmt.pct(s.level_before) }, { label: t('Level after'), num: 1, render: (s) => fmt.pct(s.level_after) }, { label: t('Positions closed'), num: 1, key: 'positions_closed' }, { label: t('Latency (ms)'), num: 1, render: (s) => fmt.num(s.latency_ms, 1) }], d.stopouts)}</div></div>
    <div class="grid2" style="margin-top:16px"><div class="card"><h3>${t('Largest client P/L (24 hours)')}</h3>${auto(d.largestPnl)}</div>
      <div class="card"><h3>${t('Extreme volatility windows')}</h3>${table([{ label: t('Title'), key: 'title' }, { label: t('Max leverage'), render: (w) => '1:' + w.max_leverage }, { label: t('Symbols'), key: 'symbols' }, { label: '', render: (w) => html`<button class="btn xs ghost" data-vcancel="${w.id}">${t('End (four-eyes)')}</button>` }], d.windows, t('No active windows.'))}
      <button class="btn sm gold" data-vol>${t('Request volatility window')}</button></div></div>
    <div class="card" style="margin-top:16px"><h3>${t('High-impact news (next 48 hours)')}</h3>${table([{ label: t('Time'), render: (e) => fmt.dt(e.at) }, { label: t('Currency'), key: 'ccy' }, { label: t('Event'), key: 'title_en' }], d.upcomingNews)}
      <form class="row" id="ev-f" style="margin-top:10px"><input name="at" type="datetime-local" required style="max-width:220px"><input name="ccy" placeholder="USD" required style="max-width:80px"><input name="title_en" placeholder="${t('Event title')}" required style="max-width:260px"><input name="title_ar" placeholder="${t('Arabic title')}" style="max-width:220px" dir="rtl"><button class="btn sm">${t('Add event')}</button></form></div>
    <div class="card" style="margin-top:16px"><h3>${t('Test tools (simulated feed)')}</h3><form class="row" id="sh-f"><select name="symbol" style="max-width:160px">${['XAUUSD', 'EURUSD', 'US500', 'UKOIL', 'GBPUSD'].map((s) => html`<option>${s}</option>`)}</select><input name="pct" type="number" step="0.1" value="-6" style="max-width:100px"> %<button class="btn sm red">${t('Price shock over 1 second')}</button></form>
      <p class="small muted">${t('Moves the simulated price in 10 steps over 1 second to test margin call, stop-out and negative balance protection.')}</p></div>`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/bo/dealing') return;
  $('[data-refresh]', root).onclick = () => go(location.hash);
  const v = $('[data-vol]', root); if (v) v.onclick = () => changeModal('volatility_window', { title: 'Extreme volatility', symbols: ['XAUUSD'], max_leverage: 100 });
  for (const b of $$('[data-vcancel]', root)) b.onclick = () => changeModal('volatility_cancel', {}, b.dataset.vcancel);
  const ev = $('#ev-f', root); ev.onsubmit = (e) => { e.preventDefault(); const d = formData(ev); d.at = new Date(d.at).toISOString(); act(ev.querySelector('button'), () => api('/api/bo/calendar', { method: 'POST', body: d }), t('Event added.')).then(() => go(location.hash)); };
  const sh = $('#sh-f', root); sh.onsubmit = async (e) => { e.preventDefault(); if (await confirmBox(t('Apply a price shock to the simulated feed?'))) act(sh.querySelector('button'), () => api(`/api/bo/instruments/${sh.symbol.value}/shock`, { method: 'POST', body: { pct: +sh.pct.value } }), t('Shock applied.')).then(() => setTimeout(() => go(location.hash), 1500)); };
});

// ---------- four-eyes change requests ----------
function changeModal(kind, payload, target) {
  modal(html`<form><p class="small muted">${t('A second authorised person must approve this change before it takes effect. Everything is recorded in the audit trail.')}</p>
    <div class="f"><label>${t('Change type')}</label><input name="kind" value="${kind}" readonly></div>
    <div class="f"><label>${t('Target')}</label><input name="target" value="${target ?? ''}"></div>
    <div class="f"><label>${t('New values (JSON)')}</label><textarea name="payload" style="font-family:monospace;min-height:140px" dir="ltr">${JSON.stringify(payload, null, 2)}</textarea></div>
    <div class="f"><label>${t('Reason')}</label><input name="reason" required minlength="3"></div><button class="btn gold">${t('Submit for approval')}</button></form>`, { title: t('Request a change'), wide: true,
    onMount: (mb, close) => { const f = mb.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => {
      let p; try { p = JSON.parse(f.payload.value); } catch { throw Object.assign(new Error('BAD_JSON'), { code: 'BAD_JSON' }); }
      await api('/api/bo/changes', { method: 'POST', body: { kind: f.kind.value, target: f.target.value || null, payload: p, reason: f.reason.value } }); close();
    }, t('Change submitted for approval.')); }; } });
}
route('/bo/changes', async () => {
  if (!(await guard())) return;
  const st = query().status || 'pending';
  const list = await api('/api/bo/changes?status=' + st);
  return shell('changes', html`<div class="topline"><h1>${t('Change approvals')}</h1><div class="tabs" style="margin:0">${['pending', 'approved', 'rejected', 'all'].map((s) => html`<a href="#/bo/changes?status=${s}" class="${s === st ? 'on' : ''}">${t(s)}</a>`)}</div></div>
    <div class="card">${table([{ label: '#', key: 'id' }, { label: t('Type'), render: (c) => html`<b>${t(c.kind)}</b> ${c.target || ''}` }, { label: t('Before'), render: (c) => html`<code class="small">${JSON.stringify(c.before).slice(0, 160)}</code>` }, { label: t('After'), render: (c) => html`<code class="small">${JSON.stringify(c.payload).slice(0, 200)}</code>` },
      { label: t('Reason'), key: 'reason' }, { label: t('Requested by'), render: (c) => html`${c.requester}<div class="small muted">${fmt.dt(c.requested_at)}</div>` }, { label: t('Status'), render: (c) => html`${badge(c.status)} ${c.decider ? html`<div class="small muted">${c.decider}</div>` : ''}` },
      { label: '', render: (c) => (c.status === 'pending' ? html`<button class="btn xs green" data-ap="${c.id}">${t('Approve')}</button> <button class="btn xs red" data-rj="${c.id}">${t('Reject')}</button>` : '') }], list, t('Nothing waiting for approval.'))}
    <p class="small muted">${t('You cannot approve a change you requested yourself.')}</p></div>`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/bo/changes') return;
  for (const b of $$('[data-ap]', root)) b.onclick = () => act(b, () => api(`/api/bo/changes/${b.dataset.ap}/approve`, { method: 'POST', body: {} }), t('Approved and applied.')).then(() => go(location.hash));
  for (const b of $$('[data-rj]', root)) b.onclick = () => act(b, () => api(`/api/bo/changes/${b.dataset.rj}/reject`, { method: 'POST', body: { note: 'Rejected' } }), t('Rejected.')).then(() => go(location.hash));
});

// ---------- instruments & leverage config (PRD-04, LEV) ----------
route('/bo/instruments', async () => {
  if (!(await guard())) return;
  const d = await api('/api/bo/instruments');
  const dealer = ['dealer', 'admin'].includes(S.me.user.role);
  return shell('instruments', html`<h1>${t('Instruments and leverage')}</h1>
    <div class="card"><h3>${t('Instruments')} (${d.instruments.length})</h3>${table([{ label: t('Symbol'), key: 'display' }, { label: t('Class'), key: 'asset_class' }, { label: t('Status'), render: (i) => badge(i.status) }, { label: t('Open'), render: (i) => (i.open ? t('Yes') : t('No')) },
      { label: t('Max leverage'), render: (i) => '1:' + i.max_leverage }, { label: t('Current cap'), render: (i) => (Number.isFinite(i.cap.cap) ? html`<span class="neg">1:${i.cap.cap}</span>` : '–') }, { label: t('Raw spread'), key: 'raw_spread' }, { label: t('Swaps L/S'), render: (i) => `${i.swap_long} / ${i.swap_short}` }, { label: t('Expiry'), key: 'expiry' },
      { label: '', render: (i) => (dealer ? html`<button class="btn xs ghost" data-ie="${i.symbol}">${t('Change')}</button>` : '') }], d.instruments)}</div>
    <div class="grid2" style="margin-top:16px"><div class="card"><h3>${t('Pricing groups')}</h3>${table([{ label: t('Group'), key: 'id' }, { label: t('Markup (pips)'), render: (g) => html`<code class="small">${JSON.stringify(g.markup)}</code>` }, { label: t('Commission / lot / side'), key: 'commission_per_lot_side' }, { label: t('Swap-free'), render: (g) => (g.swap_free ? t('Yes') : t('No')) }, { label: t('Hedged %'), key: 'hedged_margin_pct' },
      { label: '', render: (g) => (dealer ? html`<button class="btn xs ghost" data-ge="${g.id}">${t('Change')}</button>` : '') }], d.groups)}</div>
    <div class="card"><h3>${t('Dynamic leverage settings')}</h3>${auto({ exposureTiers: Object.fromEntries(Object.entries(d.tiers).map(([k, v]) => [k, v.map((x) => `${x.upTo ?? '∞'}: 1:${x.lev}`).join(' · ')])), equityTiers: d.equityTiers.map((x) => `${x.upTo ?? '∞'}: 1:${x.lev}`).join(' · '), windows: d.windows })}
      ${dealer ? html`<div class="row" style="margin-top:10px"><button class="btn xs ghost" data-lt>${t('Change exposure tiers')}</button><button class="btn xs ghost" data-et>${t('Change equity tiers')}</button><button class="btn xs ghost" data-lw>${t('Change window rules')}</button></div>` : ''}</div></div>`);
}, opts);
afterRender.push(async (path, root) => {
  if (path !== '/bo/instruments') return;
  const d = await api('/api/bo/instruments');
  for (const b of $$('[data-ie]', root)) b.onclick = () => { const i = d.instruments.find((x) => x.symbol === b.dataset.ie); changeModal('instrument', { status: i.status, max_leverage: i.max_leverage, raw_spread: i.raw_spread, swap_long: i.swap_long, swap_short: i.swap_short }, i.symbol); };
  for (const b of $$('[data-ge]', root)) b.onclick = () => { const g = d.groups.find((x) => x.id === b.dataset.ge); changeModal('pricing_group', { markup: g.markup, commission_per_lot_side: g.commission_per_lot_side, hedged_margin_pct: g.hedged_margin_pct, max_leverage: g.max_leverage }, g.id); };
  const lt = $('[data-lt]', root); if (lt) lt.onclick = () => changeModal('leverage_tiers', { tiers: d.tiers.fx_major }, 'fx_major');
  const et = $('[data-et]', root); if (et) et.onclick = () => changeModal('equity_tiers', { tiers: d.equityTiers });
  const lw = $('[data-lw]', root); if (lw) lw.onclick = () => changeModal('leverage_windows', d.windows);
});

// ---------- finance (BO-04) ----------
route('/bo/finance', async () => {
  if (!(await guard())) return;
  const st = query().status || 'open';
  const [list, banks] = await Promise.all([api('/api/bo/finance/transactions?status=' + st), ['finance', 'admin'].includes(S.me.user.role) ? api('/api/bo/finance/bank-accounts') : Promise.resolve([])]);
  return shell('finance', html`<div class="topline"><h1>${t('Finance')}</h1><div class="row"><div class="tabs" style="margin:0">${['open', 'completed', 'all'].map((s) => html`<a href="#/bo/finance?status=${s}" class="${s === st ? 'on' : ''}">${t(s)}</a>`)}</div>
    <button class="btn sm ghost" data-ibpost>${t('Run IB posting')}</button><a class="btn sm ghost" href="#/bo/recon">${t('Reconciliation')}</a></div></div>
    <div class="card">${table([{ label: '#', key: 'id' }, { label: t('Date'), render: (x) => fmt.dt(x.createdAt) }, { label: t('Client'), render: (x) => (x.clientId ? html`<a href="#/bo/clients/${x.clientId}">${x.client}</a> <span class="small muted">${t(x.riskRating || '')}</span>` : x.partnerCode ? `IB ${x.partnerCode}` : '–') }, { label: t('Account'), key: 'login' },
      { label: t('Type'), render: (x) => t(x.direction) }, { label: t('Method'), render: (x) => html`${t(x.method || '')} <span class="small muted">${x.psp || ''}</span>` }, { label: t('Amount'), num: 1, render: (x) => fmt.money(x.amount, x.currency) },
      { label: t('Status'), render: (x) => html`${badge(x.status)} ${x.holdReason ? html`<div class="small">${t(x.holdReason)}</div>` : ''}${x.slaBreached ? html`<div class="small neg">${t('SLA breached')}</div>` : ''}${x.riskScore ? html`<div class="small">${t('risk score')} ${x.riskScore}</div>` : ''}` },
      { label: t('Payer'), key: 'payerName' },
      { label: '', render: (x) => html`<div class="row" style="gap:4px">${x.status === 'pending_approval' ? html`<button class="btn xs green" data-wa="${x.id}">${t('Approve')}</button><button class="btn xs red" data-wr="${x.id}">${t('Reject')}</button>` : ''}
        ${x.status === 'pending' && x.method === 'wire' && x.direction === 'deposit' ? html`<button class="btn xs" data-wc="${x.id}" data-amt="${x.amount}">${t('Confirm wire received')}</button>` : ''}
        ${x.status === 'held' ? html`<button class="btn xs green" data-hr="${x.id}">${t('Release')}</button><button class="btn xs red" data-hx="${x.id}">${t('Return')}</button>` : ''}
        ${x.status === 'completed' && x.direction === 'deposit' && x.method === 'card' ? html`<button class="btn xs ghost" data-cb="${x.id}">${t('Simulate chargeback')}</button>` : ''}</div>` }], list, t('No transactions.'))}</div>
    ${banks.length ? html`<div class="card" style="margin-top:16px"><h3>${t('Bank accounts awaiting verification')}</h3>${table([{ label: '#', key: 'id' }, { label: t('Owner'), render: (b) => (b.client_id ? `${b.first_name} ${b.last_name}` : `IB #${b.partner_id}`) }, { label: t('Bank'), key: 'label' }, { label: t('Holder'), key: 'holder_name' }, { label: '', render: (b) => (b.verified ? badge('approved') : html`<button class="btn xs" data-bv="${b.id}">${t('Verify')}</button>`) }], banks)}</div>` : ''}`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/bo/finance') return;
  const reload = () => go(location.hash);
  const ib = $('[data-ibpost]', root); if (ib) ib.onclick = () => act(ib, () => api('/api/bo/finance/ib-posting/run', { method: 'POST', body: {} }), t('IB commission posted.')).then(reload);
  for (const b of $$('[data-wa]', root)) b.onclick = () => act(b, () => api(`/api/bo/finance/withdrawals/${b.dataset.wa}/approve`, { method: 'POST', body: {} }), t('Withdrawal approved and sent to the PSP.')).then(reload);
  for (const b of $$('[data-wr]', root)) b.onclick = () => act(b, () => api(`/api/bo/finance/withdrawals/${b.dataset.wr}/reject`, { method: 'POST', body: { reason: 'Rejected by Finance' } }), t('Rejected. Funds returned to the account.')).then(reload);
  for (const b of $$('[data-wc]', root)) b.onclick = () => modal(html`<form><div class="f"><label>${t('Payer name on the bank statement')}</label><input name="payerName" required></div><div class="f"><label>${t('Amount received')}</label><input name="amount" type="number" step="0.01" value="${b.dataset.amt}"></div><button class="btn gold">${t('Confirm')}</button></form>`, { title: t('Confirm wire received'),
    onMount: (mb, close) => { const f = mb.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await api(`/api/bo/finance/wires/${b.dataset.wc}/confirm`, { method: 'POST', body: formData(f) }); close(); reload(); }, t('Saved.')); }; } });
  for (const b of $$('[data-hr]', root)) b.onclick = () => act(b, () => api(`/api/bo/finance/held/${b.dataset.hr}/release`, { method: 'POST', body: {} }), t('Released.')).then(reload);
  for (const b of $$('[data-hx]', root)) b.onclick = () => act(b, () => api(`/api/bo/finance/held/${b.dataset.hx}/return`, { method: 'POST', body: {} }), t('Returned to sender.')).then(reload);
  for (const b of $$('[data-cb]', root)) b.onclick = async () => { if (await confirmBox(t('Simulate a chargeback from the card PSP for this deposit?'))) act(b, () => api(`/api/bo/finance/chargeback/${b.dataset.cb}`, { method: 'POST', body: { reason: 'fraudulent' } }), t('Chargeback received. A case was opened.')).then(reload); };
  for (const b of $$('[data-bv]', root)) b.onclick = () => act(b, () => api(`/api/bo/finance/bank-accounts/${b.dataset.bv}/verify`, { method: 'POST', body: {} }), t('Verified.')).then(reload);
});

// ---------- reconciliation (PAY-05) ----------
route('/bo/recon', async () => {
  if (!(await guard())) return;
  const [list, ledger] = await Promise.all([api('/api/bo/finance/recon'), ['finance', 'admin'].includes(S.me.user.role) ? api('/api/bo/finance/ledger') : Promise.resolve(null)]);
  return shell('recon', html`<div class="topline"><h1>${t('Reconciliation')}</h1>${['finance', 'admin'].includes(S.me.user.role) ? html`<button class="btn sm gold" data-run>${t('Run reconciliation now')}</button>` : ''}</div>
    <div class="card">${table([{ label: '#', key: 'id' }, { label: t('Type'), render: (r) => t(r.kind) }, { label: t('Date'), key: 'run_date' }, { label: t('Result'), render: (r) => badge(r.status) }, { label: t('Details'), render: (r) => html`<details><summary class="small">${t('show')}</summary>${auto(r.details)}</details>` },
      { label: t('Signed off'), render: (r) => (r.signed_by ? html`${r.signed_by}<div class="small muted">${fmt.dt(r.signed_off_at)}</div>` : ['finance', 'admin'].includes(S.me.user.role) ? html`<button class="btn xs" data-so="${r.id}">${t('Sign off')}</button>` : '–') }], list)}</div>
    ${ledger ? html`<div class="card" style="margin-top:16px"><h3>${t('Ledger')}: ${ledger.verify.ok ? badge('pass') : badge('break')}</h3>${auto(ledger.verify)}${auto(ledger.accounts)}</div>` : ''}`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/bo/recon') return;
  const r = $('[data-run]', root); if (r) r.onclick = () => act(r, () => api('/api/bo/finance/recon/run', { method: 'POST', body: {} }), t('Reconciliation complete.')).then(() => go(location.hash));
  for (const b of $$('[data-so]', root)) b.onclick = () => act(b, () => api(`/api/bo/finance/recon/${b.dataset.so}/signoff`, { method: 'POST', body: {} }), t('Signed off.')).then(() => go(location.hash));
});

// ---------- partners (IB-01, IB-11) ----------
route('/bo/partners', async () => {
  if (!(await guard())) return;
  const list = await api('/api/bo/partners');
  const comp = ['compliance', 'mlro', 'admin'].includes(S.me.user.role); const pm = ['partnerships', 'admin'].includes(S.me.user.role);
  return shell('partners', html`<h1>${t('Partners')}</h1><div class="card">${table([{ label: '#', key: 'id' }, { label: t('Name'), render: (p) => p.company_name || p.name }, { label: t('E-mail'), key: 'email' }, { label: t('Code'), key: 'code' }, { label: t('Plan'), key: 'plan' }, { label: t('Master'), key: 'parent_id' },
    { label: t('Clients'), num: 1, key: 'clients' }, { label: t('Status'), render: (p) => badge(p.status) }, { label: t('Overrides'), render: (p) => html`<code class="small">${p.overrides || ''}</code>` },
    { label: '', render: (p) => html`<div class="row" style="gap:4px">${comp && p.status === 'pending' ? html`<button class="btn xs green" data-pa="${p.id}">${t('Approve')}</button><button class="btn xs red" data-pr="${p.id}">${t('Reject')}</button>` : ''}
      ${p.status === 'approved' && (comp || pm) ? html`<button class="btn xs ghost" data-pt="${p.id}">${t('Terminate')}</button>` : ''}${pm ? html`<button class="btn xs ghost" data-po="${p.id}" data-ov="${esc(p.overrides || '{}')}">${t('Rates')}</button>` : ''}</div>` }], list)}</div>`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/bo/partners') return; const reload = () => go(location.hash);
  for (const b of $$('[data-pa]', root)) b.onclick = () => act(b, () => api(`/api/bo/partners/${b.dataset.pa}/approve`, { method: 'POST', body: {} }), t('Approved.')).then(reload);
  for (const b of $$('[data-pr]', root)) b.onclick = () => act(b, () => api(`/api/bo/partners/${b.dataset.pr}/reject`, { method: 'POST', body: { reason: 'Not approved' } }), t('Rejected.')).then(reload);
  for (const b of $$('[data-pt]', root)) b.onclick = async () => { if (await confirmBox(t('Terminate this partner? Commission stops immediately.'))) act(b, () => api(`/api/bo/partners/${b.dataset.pt}/terminate`, { method: 'POST', body: { reason: 'Breach of IB agreement' } }), t('Terminated.')).then(reload); };
  for (const b of $$('[data-po]', root)) b.onclick = () => modal(html`<form><p class="small muted">${t('Rate overrides in USD per round-turn lot (fx, bullion, index, energy, rawShare). Effective from the next trading day.')}</p><textarea name="ov" style="font-family:monospace" dir="ltr">${b.dataset.ov}</textarea><button class="btn gold" style="margin-top:8px">${t('Save')}</button></form>`, { title: t('Partner rates'),
    onMount: (mb, close) => { const f = mb.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await api(`/api/bo/partners/${b.dataset.po}/overrides`, { method: 'POST', body: { overrides: JSON.parse(f.ov.value || '{}') } }); close(); reload(); }, t('Saved.')); }; } });
});

// ---------- complaints and tickets ----------
route('/bo/complaints', async () => {
  if (!(await guard())) return;
  const list = await api('/api/bo/complaints');
  return shell('complaints', html`<h1>${t('Complaints')}</h1><div class="card">${table([{ label: '#', key: 'id' }, { label: t('Subject'), render: (c) => html`<b>${c.subject}</b><div class="small muted">${c.details.slice(0, 160)}</div>` }, { label: t('Status'), render: (c) => badge(c.status) }, { label: t('Age (days)'), num: 1, key: 'ageDays' },
    { label: t('Acknowledge by'), render: (c) => html`<span class="${c.ackBreach ? 'neg' : ''}">${fmt.date(c.ack_due)}</span>` }, { label: t('Resolve by'), render: (c) => html`<span class="${c.resolveBreach ? 'neg' : ''}">${fmt.date(c.resolve_due)}</span>` }, { label: t('Outcome'), key: 'outcome' },
    { label: '', render: (c) => html`${!c.acknowledged_at ? html`<button class="btn xs" data-ack="${c.id}">${t('Acknowledge')}</button>` : ''} ${!c.resolved_at && ['compliance', 'mlro', 'admin'].includes(S.me.user.role) ? html`<button class="btn xs gold" data-res="${c.id}">${t('Resolve')}</button>` : ''}` }], list)}</div>`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/bo/complaints') return;
  for (const b of $$('[data-ack]', root)) b.onclick = () => act(b, () => api(`/api/bo/complaints/${b.dataset.ack}/ack`, { method: 'POST', body: {} }), t('Acknowledged. The client was notified.')).then(() => go(location.hash));
  for (const b of $$('[data-res]', root)) b.onclick = () => modal(html`<form><div class="f"><label>${t('Final response to the client')}</label><textarea name="outcome" required></textarea></div><p class="small muted">${t('The response tells the client they can refer the complaint to the Ombudsperson for Financial Services if they are not satisfied.')}</p><button class="btn gold">${t('Send final response')}</button></form>`, { title: t('Resolve complaint'),
    onMount: (mb, close) => { const f = mb.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await api(`/api/bo/complaints/${b.dataset.res}/resolve`, { method: 'POST', body: formData(f) }); close(); go(location.hash); }, t('Saved.')); }; } });
});
route('/bo/tickets', async () => {
  if (!(await guard())) return;
  const list = await api('/api/bo/tickets');
  return shell('tickets', html`<h1>${t('Support tickets')}</h1><div class="stack">${list.map((tk) => html`<details class="card" ${tk.status === 'open' ? 'open' : ''}><summary><b>#${tk.id} ${tk.subject}</b> ${badge(tk.status)} <span class="small muted">${tk.email || t('website')} · ${tk.lang} · ${fmt.dt(tk.created_at)}</span></summary>
    ${tk.messages.map((m) => html`<div class="note ${m.staff ? 'ok' : ''}" style="margin-top:8px"><div class="small muted">${m.staff ? t('Staff') : t('Client')} · ${fmt.dt(m.at)}</div><div style="white-space:pre-wrap">${m.body}</div></div>`)}
    <form class="row" data-tr="${tk.id}" style="margin-top:8px"><input name="message" required style="flex:1" placeholder="${t('Reply')}"><label class="check" style="margin:0"><input type="checkbox" name="resolve" value="1"> ${t('Resolve')}</label><button class="btn sm">${t('Send')}</button></form></details>`)}</div>`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/bo/tickets') return;
  for (const f of $$('[data-tr]', root)) f.onsubmit = (e) => { e.preventDefault(); const d = formData(f); act(f.querySelector('button'), () => api(`/api/bo/tickets/${f.dataset.tr}/reply`, { method: 'POST', body: { message: d.message, resolve: !!d.resolve } }), t('Sent.')).then(() => go(location.hash)); };
});

// ---------- reports (section 17) ----------
const REPORTS = [['management', 'Management dashboard'], ['funnel', 'Onboarding funnel'], ['best-execution', 'Best execution'], ['leverage', 'Dynamic leverage (weekly)'], ['psp', 'PSP performance'], ['ib', 'IB performance'], ['aml', 'AML cases'], ['complaints', 'Complaints ageing'], ['islamic', 'Islamic account monitoring'], ['exposure', 'Exposure'], ['archive', 'Daily regulatory archive']];
route('/bo/reports', async () => {
  if (!(await guard())) return;
  const q = query(); const name = q.r || 'management';
  const now = new Date(); const from = q.from || new Date(now - 30 * 86400000).toISOString().slice(0, 10); const to = q.to || now.toISOString().slice(0, 10);
  const data = await api(`/api/bo/reports/${name}?from=${from}&to=${to}${q.by ? '&by=' + q.by : ''}`).catch((e) => ({ error: e.code }));
  return shell('reports', html`<h1>${t('Reports')}</h1><form class="row card" id="rp-f" style="margin-bottom:16px"><select name="r" style="max-width:280px">${REPORTS.map(([k, l]) => html`<option value="${k}" ${k === name ? 'selected' : ''}>${t(l)}</option>`)}</select>
    <label>${t('From')} <input type="date" name="from" value="${from}"></label><label>${t('To')} <input type="date" name="to" value="${to}"></label>${name === 'funnel' ? html`<select name="by" style="max-width:160px">${['country', 'channel', 'ib'].map((b) => html`<option ${q.by === b ? 'selected' : ''}>${b}</option>`)}</select>` : ''}
    <button class="btn sm">${t('Show')}</button><a class="btn sm ghost" href="/api/bo/reports/trades.csv?from=${from}&to=${to}">${t('Trade report CSV')}</a></form><div class="card">${auto(data)}</div>`);
}, opts);
afterRender.push((path, root) => { if (path !== '/bo/reports') return; const f = $('#rp-f', root); f.onsubmit = (e) => { e.preventDefault(); go('#/bo/reports?' + new URLSearchParams(formData(f))); }; });

// ---------- audit (REG-20) ----------
route('/bo/audit', async () => {
  if (!(await guard())) return;
  const q = query().q || '';
  const [list, chain, access] = await Promise.all([api('/api/bo/audit?q=' + encodeURIComponent(q)), api('/api/bo/audit/verify'), ['mlro', 'admin'].includes(S.me.user.role) ? api('/api/bo/access-log') : Promise.resolve(null)]);
  return shell('audit', html`<div class="topline"><h1>${t('Audit trail')}</h1><span>${t('Hash chain')}: ${chain.ok ? badge('pass') : badge('break')} <span class="small muted">${chain.checked ?? ''} ${t('records')}</span></span></div>
    <form class="row card" id="au-f" style="margin-bottom:16px"><input name="q" value="${q}" placeholder="${t('Action or target id')}" style="max-width:320px"><button class="btn sm">${t('Search')}</button></form>
    <div class="card">${table([{ label: '#', key: 'id' }, { label: t('Time'), render: (a) => fmt.dt(a.at) }, { label: t('Actor'), render: (a) => html`${a.actor || 'system'} <span class="small muted">${a.actor_role}</span>` }, { label: t('Action'), key: 'action' }, { label: t('Target'), render: (a) => `${a.target_type || ''} ${a.target_id || ''}` },
      { label: t('Before'), render: (a) => html`<code class="small">${(a.before || '').slice(0, 120)}</code>` }, { label: t('After'), render: (a) => html`<code class="small">${(a.after || '').slice(0, 160)}</code>` }], list)}</div>
    ${access ? html`<div class="card" style="margin-top:16px"><h3>${t('Personal data access log')}</h3>${table([{ label: t('Time'), render: (a) => fmt.dt(a.at) }, { label: t('Staff'), key: 'staff' }, { label: t('Client'), key: 'client_id' }, { label: t('What'), key: 'what' }], access)}</div>` : ''}`);
}, opts);
afterRender.push((path, root) => { if (path !== '/bo/audit') return; const f = $('#au-f', root); f.onsubmit = (e) => { e.preventDefault(); go('#/bo/audit?' + new URLSearchParams(formData(f))); }; });

// ---------- critical rules (section 16) ----------
route('/bo/hard-rules', async () => {
  if (!(await guard())) return;
  const r = await api('/api/bo/hard-rules');
  const rep = r.report;
  return shell('hard-rules', html`<div class="topline"><h1>${t('Critical business rules: automated proof')}</h1>${['admin', 'dealer', 'compliance', 'mlro'].includes(S.me.user.role) ? html`<button class="btn sm gold" data-hr ${r.running ? 'disabled' : ''}>${r.running ? t('Running…') : t('Run all tests now')}</button>` : ''}</div>
    <p class="muted">${t('These tests run against a separate in-memory copy of the system on every release and can be run here at any time. Results are kept with the release record.')}</p>
    ${rep ? html`<p>${t('Last run')}: ${fmt.dt(rep.finishedAt)} · ${rep.passed ? badge('pass') : badge('failed')} · ${t('duration')} ${fmt.num(rep.durationMs / 1000, 1)} s</p>
      <div class="stack">${(rep.rules || []).map((x) => html`<div class="card"><div class="row between"><h3 style="margin:0">${x.id}. ${x.title}</h3>${x.passed ? badge('pass') : badge('failed')}</div><p class="small muted">${x.rule}</p>${auto(x.evidence || {})}${x.error ? html`<div class="note bad">${x.error}</div>` : ''}</div>`)}</div>` : html`<div class="note">${t('No report yet. Run the tests.')}</div>`}`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/bo/hard-rules') return; const b = $('[data-hr]', root);
  if (b) b.onclick = () => act(b, () => api('/api/bo/hard-rules/run', { method: 'POST', body: {} }), t('Tests started. This takes about a minute.')).then(() => { const iv = setInterval(async () => { const r = await api('/api/bo/hard-rules'); if (!r.running) { clearInterval(iv); go(location.hash); } }, 3000); });
});

// ---------- admin: staff and jobs ----------
route('/bo/admin', async () => {
  if (!(await guard())) return;
  const [staff, jobs] = await Promise.all([api('/api/bo/staff'), api('/api/bo/jobs')]);
  const jobNames = ['swaps', 'ib_posting', 'reconciliation', 'regulatory_archive', 'rescreen', 'reminders', 'rollover', 'dormant', 'onboarding_purge', 'equity_tiers', 'window_warnings'];
  return shell('admin', html`<h1>${t('Staff and jobs')}</h1><div class="grid2"><div class="card"><h3>${t('Staff users')}</h3>${table([{ label: t('E-mail'), key: 'email' }, { label: t('Role'), render: (s) => t(s.role) }, { label: '2FA', render: (s) => (s.totp_enabled ? t('Yes') : t('No')) }, { label: t('Status'), render: (s) => badge(s.status) }, { label: t('Last login'), render: (s) => fmt.dt(s.last_login_at) },
      { label: '', render: (s) => html`<button class="btn xs ghost" data-st="${s.id}" data-on="${s.status === 'active' ? 0 : 1}">${s.status === 'active' ? t('Disable') : t('Enable')}</button>` }], staff)}
    <form id="sf-f" class="grid2" style="margin-top:12px"><input name="name" placeholder="${t('Name')}" required><input name="email" type="email" placeholder="${t('E-mail')}" required><select name="role">${['support', 'compliance', 'mlro', 'dealer', 'finance', 'partnerships', 'admin'].map((r) => html`<option value="${r}">${t(r)}</option>`)}</select><input name="password" type="password" placeholder="${t('Temporary password')}" minlength="10" required><button class="btn sm">${t('Add staff user')}</button></form></div>
    <div class="card"><h3>${t('Scheduled jobs')}</h3><div class="row" style="margin-bottom:10px">${jobNames.map((j) => html`<button class="btn xs ghost" data-job="${j}">${t('Run')} ${j}</button>`)}</div>
      ${table([{ label: t('Job'), key: 'name' }, { label: t('Run key'), key: 'run_key' }, { label: t('Status'), render: (j) => badge(j.status) }, { label: t('Attempts'), num: 1, key: 'attempts' }, { label: t('Finished'), render: (j) => fmt.dt(j.finished_at) }, { label: t('Error'), key: 'error' }], jobs.slice(0, 40))}</div></div>`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/bo/admin') return; const reload = () => go(location.hash);
  for (const b of $$('[data-st]', root)) b.onclick = () => act(b, () => api(`/api/bo/staff/${b.dataset.st}/status`, { method: 'POST', body: { active: b.dataset.on === '1' } }), t('Saved.')).then(reload);
  for (const b of $$('[data-job]', root)) b.onclick = () => act(b, () => api(`/api/bo/jobs/${b.dataset.job}/run`, { method: 'POST', body: {} }), t('Job finished.')).then(reload);
  const f = $('#sf-f', root); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), () => api('/api/bo/staff', { method: 'POST', body: formData(f) }), t('Staff user created.')).then(reload); };
});
