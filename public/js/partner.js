// Partner (IB) portal (section 13, IB-01..12).
import { S, t, L, html, api, fmt, toast, act, formData, route, go, query, $, $$, refreshMe, connectStream, table, badge, modal, uid, afterRender, logo, countryOptions, fileToB64 } from './core.js';
import { with2fa } from './account.js';

const NAV = [['', 'Dashboard'], ['links', 'Links and campaigns'], ['clients', 'Clients'], ['commissions', 'Commissions'], ['network', 'Sub-partners'], ['payouts', 'Wallet and payouts'], ['materials', 'Marketing material']];
function shell(sec, body) {
  return html`<div class="side-layout"><nav class="side" aria-label="${t('Partner portal')}">${logo()}<h5>${t('Partner portal')}</h5>
    ${NAV.map(([k, l]) => html`<a href="#/partner${k ? '/' + k : ''}" class="${sec === k ? 'on' : ''}">${t(l)}</a>`)}
    <h5>${t('Account')}</h5>${S.me.client ? html`<a href="#/portal">${t('Client portal')}</a>` : ''}<a href="#/security">${t('Security')}</a><a href="#/notifications">${t('Notifications')}</a><a href="#/">${t('Website')}</a>
    <button class="btn xs ghost" style="margin:12px;color:#cfd7ea" data-lang="${S.lang === 'ar' ? 'en' : 'ar'}">${S.lang === 'ar' ? 'English' : 'عربي'}</button><button class="btn xs ghost" style="color:#cfd7ea" data-logout>${t('Log out')}</button></nav><div class="content">${body}</div></div>`;
}
const opts = { auth: true, layout: 'app' };

// ---------- apply (IB-01) ----------
route('/partner/apply', () => {
  if (S.me && S.me.partner) { go('#/partner'); return; }
  const parent = query().parent || '';
  return html`<div class="page-h"><div class="wrap"><h1>${t('Apply to become a partner')}</h1><p>${t('Compliance checks every partner before activation, usually within 2 business days.')}</p></div></div><section class="sec"><div class="wrap" style="max-width:640px"><form class="card" id="pa-f">
    ${S.me ? html`<p>${t('Applying as')} <b>${S.me.user.email}</b></p>` : html`<div class="grid2"><div class="f"><label>${t('Full name')}</label><input name="name" required></div><div class="f"><label>${t('E-mail')}</label><input name="email" type="email" required></div>
      <div class="f"><label>${t('Mobile number')}</label><input name="phone" type="tel" required dir="ltr"></div><div class="f"><label>${t('Password')}</label><input name="password" type="password" minlength="10" required></div></div>`}
    <div class="grid2"><div class="f"><label>${t('Partner type')}</label><select name="kind"><option value="individual">${t('Individual')}</option><option value="corporate">${t('Company')}</option></select></div>
      <div class="f"><label>${t('Company name (companies only)')}</label><input name="companyName"></div>
      <div class="f"><label>${t('Country')}</label><select name="country">${countryOptions('AE', { allowRestricted: false })}</select></div>
      <div class="f"><label>${t('Website or social media')}</label><input name="website" dir="ltr"></div>
      <div class="f"><label>${t('Plan')}</label><select name="plan"><option value="ib">${t('Rebate per lot (IB)')}</option><option value="cpa">${t('CPA (per qualified client)')}</option></select></div>
      <div class="f"><label>${t('Master partner code (if any)')}</label><input name="parentCode" value="${parent}" dir="ltr"></div></div>
    <label class="check"><input type="checkbox" name="acceptAgreement" value="1" required> <span>${t('I accept the')} <a href="#/legal/ib_agreement" target="_blank">${t('Introducing Broker Agreement')}</a>. ${t('I will use only approved marketing material, will not hold client money and will not trade for clients.')}</span></label>
    <button class="btn gold">${t('Submit application')}</button></form></div></section>`;
});
afterRender.push((path, root) => {
  if (path !== '/partner/apply') return; const f = $('#pa-f', root); if (!f) return;
  f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => {
    const b = formData(f); b.acceptAgreement = !!b.acceptAgreement; b.lang = S.lang;
    if (S.me) await api('/api/partner/apply', { method: 'POST', body: b }); else await api('/api/partner/register', { method: 'POST', body: b });
    await refreshMe(); connectStream(); go('#/partner');
  }, t('Application received.')); };
});

// ---------- dashboard ----------
async function partnerOrPending() {
  const st = await api('/api/partner/status');
  if (!st) { go('#/partner/apply'); return null; }
  if (st.status !== 'approved') return { pending: st };
  if (!S.me.twofa) return { need2fa: true };
  return { st };
}
function pendingView(st) {
  return shell('', html`<h1>${t('Partner application')}</h1><div class="card"><p>${t('Status')}: ${badge(st.status)}</p>
    ${st.status === 'pending' ? html`<p>${t('Upload your documents so Compliance can check your application: ID and proof of address, or company registration for companies.')}</p>
    ${table([{ label: t('Document'), render: (d) => t(d.kind) }, { label: t('Status'), render: (d) => badge(d.status) }], st.docs, t('No documents yet.'))}
    <form id="pd-f" class="row" style="margin-top:12px"><select name="kind" style="max-width:240px"><option value="id">${t('ID document')}</option><option value="poa">${t('Proof of address')}</option><option value="company_registration">${t('Company registration')}</option><option value="bank_proof">${t('Bank account proof')}</option></select>
      <input type="file" name="file" accept="image/jpeg,image/png,application/pdf" required style="max-width:280px"><button class="btn sm gold">${t('Upload')}</button></form>` : ''}
    ${st.status === 'rejected' || st.status === 'terminated' ? html`<p class="muted">${t('Please contact partners support if you have questions.')}</p>` : ''}</div>`);
}
const need2faView = () => shell('', html`<h1>${t('Partner portal')}</h1><div class="note warn">${t('Verify with your authenticator app to open the partner portal.')} <button class="btn sm gold" id="p2fa">${t('Verify')}</button></div>`);
route('/partner', async () => {
  const s = await partnerOrPending(); if (!s) return;
  if (s.pending) return pendingView(s.pending);
  if (s.need2fa) return need2faView();
  const d = await api('/api/partner/dashboard');
  const st = d.stats;
  return shell('', html`<div class="topline"><h1>${d.partner.company || d.partner.name}</h1><span>${t('Partner code')}: <b dir="ltr">${d.partner.code}</b> · ${t('Plan')}: ${t(d.partner.plan === 'cpa' ? 'CPA' : 'IB')}</span></div>
    <div class="grid4">${[['Wallet balance', fmt.money(d.wallet, 'USD')], ['Clients', st.clients], ['Funded clients', st.funded], ['Lots (30 days)', fmt.num(st.lots30, 2)],
      ['Commission today (accrued)', fmt.money(st.accrued, 'USD')], ['Commission paid to wallet', fmt.money(st.posted, 'USD')], ['CPA earned', fmt.money(st.cpa, 'USD')], ['Sub-partners', st.subIbs]]
      .map(([l, v]) => html`<div class="card"><div class="kpi-l">${t(l)}</div><div class="kpi">${v}</div></div>`)}</div>
    <div class="grid2" style="margin-top:18px"><div class="card"><h3>${t('Your rates per round-turn lot')}</h3>${table([{ label: t('Product'), render: (r) => t(r[0]) }, { label: t('Rate'), num: 1, render: (r) => 'USD ' + r[1] }],
      Object.entries({ ...d.rates, ...d.overrides }).filter(([k]) => ['fx', 'bullion', 'index', 'energy'].includes(k)))}<p class="small muted">${t('Commission accrues when your client closes a trade and is posted to your wallet every day at 00:30 server time.')}</p></div>
    <div class="card"><h3>${t('Top links')}</h3>${table([{ label: t('Campaign'), key: 'campaign' }, { label: t('Clicks'), num: 1, key: 'clicks' }, { label: t('Registrations'), num: 1, key: 'registrations' }, { label: t('Funded'), num: 1, key: 'funded' }], d.links.slice(0, 6))}<a href="#/partner/links">${t('Manage links')} →</a></div></div>`);
}, opts);
afterRender.push((path, root) => {
  if (!path.startsWith('/partner') || path === '/partner/apply') return;
  const b = $('#p2fa', root); if (b) b.onclick = async () => { const { ensure2fa } = await import('./account.js'); if (await ensure2fa()) go(location.hash); };
  const pd = $('#pd-f', root);
  if (pd) pd.onsubmit = (e) => { e.preventDefault(); act(pd.querySelector('button'), async () => { const file = pd.file.files[0]; await api('/api/partner/documents', { method: 'POST', body: { kind: pd.kind.value, filename: file.name, mime: file.type, dataB64: await fileToB64(file) } }); go(location.hash); }, t('Uploaded.')); };
});

// ---------- links (IB-02) ----------
route('/partner/links', async () => {
  const s = await partnerOrPending(); if (!s) return; if (s.pending) return pendingView(s.pending); if (s.need2fa) return need2faView();
  const d = await api('/api/partner/dashboard');
  const base = location.origin;
  return shell('links', html`<h1>${t('Links and campaigns')}</h1><form class="card row" id="ln-f" style="margin-bottom:16px"><label style="margin:0">${t('Campaign name')}</label><input name="campaign" required placeholder="instagram-jan" style="max-width:260px" dir="ltr"><button class="btn sm gold">${t('Create link')}</button></form>
    <div class="card">${table([{ label: t('Campaign'), key: 'campaign' }, { label: t('Link'), render: (l) => html`<code dir="ltr">${base}/r/${l.code}</code> <button class="btn xs ghost" data-copy="${base}/r/${l.code}">${t('Copy')}</button>` },
      { label: t('Clicks'), num: 1, key: 'clicks' }, { label: t('Registrations'), num: 1, key: 'registrations' }, { label: t('Funded'), num: 1, key: 'funded' }, { label: t('Created'), render: (l) => fmt.date(l.created_at) }], d.links)}
    <p class="small muted">${t('Sub-partners can apply with your code to join your network')}: <code dir="ltr">${base}/#/partner/apply?parent=${d.links[0] ? d.links[0].code : ''}</code></p></div>`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/partner/links') return;
  const f = $('#ln-f', root); if (f) f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), () => api('/api/partner/links', { method: 'POST', body: formData(f) }), t('Link created.')).then(() => go(location.hash)); };
  for (const b of $$('[data-copy]', root)) b.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(b.dataset.copy); toast(t('Copied.'), 'ok'); };
});

// ---------- clients (IB-09: names masked) ----------
route('/partner/clients', async () => {
  const s = await partnerOrPending(); if (!s) return; if (s.pending) return pendingView(s.pending); if (s.need2fa) return need2faView();
  const list = await api('/api/partner/clients');
  return shell('clients', html`<h1>${t('Clients')}</h1><p class="small muted">${t('Names are masked to protect client privacy.')}</p><div class="card">${table([{ label: t('Client'), key: 'name' }, { label: t('Country'), key: 'country' }, { label: t('Status'), render: (c) => badge(c.status) },
    { label: t('Campaign'), render: (c) => c.campaign || '–' }, { label: t('Funded'), render: (c) => (c.funded ? t('Yes') : t('No')) }, { label: t('Lots'), num: 1, key: 'lots' }, { label: t('Joined'), render: (c) => fmt.date(c.joined) }], list)}</div>`);
}, opts);

// ---------- commissions (IB-06, IB-08) ----------
route('/partner/commissions', async () => {
  const s = await partnerOrPending(); if (!s) return; if (s.pending) return pendingView(s.pending); if (s.need2fa) return need2faView();
  const c = await api('/api/partner/commissions');
  return shell('commissions', html`<div class="topline"><h1>${t('Commissions')}</h1><a class="btn sm ghost" target="_blank" href="/api/partner/statement/${new Date().getFullYear()}">${t('Annual statement (PDF)')}</a></div>
    <div class="grid2"><div class="card"><h3>${t('By tier')}</h3>${table([{ label: t('Tier'), render: (r) => (r.tier === 1 ? t('Own clients') : t('Sub-partner level {n}', { n: r.tier - 1 })) }, { label: t('Lots'), num: 1, render: (r) => fmt.num(r.lots, 2) }, { label: t('Amount'), num: 1, render: (r) => fmt.money(r.amount, 'USD') }], c.byTier)}</div>
    <div class="card"><h3>${t('By day')}</h3>${table([{ label: t('Day'), key: 'day' }, { label: t('Product'), render: (r) => t(r.rebate_class) }, { label: t('Trades'), num: 1, key: 'trades' }, { label: t('Lots'), num: 1, render: (r) => fmt.num(r.lots, 2) }, { label: t('Amount'), num: 1, render: (r) => fmt.money(r.amount, 'USD') }], c.byDay.slice(0, 20))}</div></div>
    <div class="card" style="margin-top:16px"><h3>${t('Recent trades')}</h3>${table([{ label: t('Time'), render: (r) => fmt.dt(r.created_at) }, { label: t('Deal'), key: 'deal_id' }, { label: t('Symbol'), key: 'symbol' }, { label: t('Tier'), key: 'tier' }, { label: t('Lots'), num: 1, key: 'lots' }, { label: t('Rate'), num: 1, key: 'rate' },
      { label: t('Amount'), num: 1, render: (r) => fmt.money(r.amount, 'USD') }, { label: t('Status'), render: (r) => html`${badge(r.status)} <span class="small muted">${r.exclude_reason ? t(r.exclude_reason) : ''}</span>` }], c.recent)}
    <p class="small muted">${t('Trades held for less than 2 minutes and wash trades (opposite trades between linked accounts) do not earn commission.')}</p></div>`);
}, opts);

// ---------- network (IB-04) ----------
route('/partner/network', async () => {
  const s = await partnerOrPending(); if (!s) return; if (s.pending) return pendingView(s.pending); if (s.need2fa) return need2faView();
  const tree = await api('/api/partner/tree');
  const node = (n) => html`<li><b>${n.company_name || n.name}</b> <code dir="ltr">${n.code || ''}</code> ${badge(n.status)}${n.children.length ? html`<ul>${n.children.map(node)}</ul>` : ''}</li>`;
  return shell('network', html`<h1>${t('Sub-partners')}</h1><div class="card">${tree.length ? html`<ul>${tree.map(node)}</ul>` : html`<p class="muted">${t('No sub-partners yet.')}</p>`}
    <p class="small muted">${t('You earn {p}% of the rebate generated by the clients of your direct sub-partners.', { p: (S.cfg.ib.tierSharePct || [100, 25])[1] })}</p></div>`);
}, opts);

// ---------- payouts (IB-07) ----------
route('/partner/payouts', async () => {
  const s = await partnerOrPending(); if (!s) return; if (s.pending) return pendingView(s.pending); if (s.need2fa) return need2faView();
  const [d, list] = await Promise.all([api('/api/partner/dashboard'), api('/api/partner/payouts')]);
  const accts = S.me.client ? (await api('/api/portal/summary').catch(() => ({ accounts: [] }))).accounts.filter((a) => !a.isDemo && a.currency === 'USD') : [];
  return shell('payouts', html`<h1>${t('Wallet and payouts')}</h1><div class="grid2"><form class="card" id="pw-f"><div class="kpi-l">${t('Wallet balance')}</div><div class="kpi">${fmt.money(d.wallet, 'USD')}</div>
    <div class="f" style="margin-top:12px"><label>${t('Amount')} (USD)</label><input name="amount" type="number" step="0.01" min="1" required></div>
    <div class="f"><label>${t('Pay to')}</label><select name="method"><option value="bank">${t('Bank account')}</option>${accts.length ? html`<option value="transfer">${t('My trading account')}</option>` : ''}</select></div>
    ${accts.length ? html`<div class="f"><label>${t('Trading account')}</label><select name="accountId">${accts.map((a) => html`<option value="${a.id}">${a.login}</option>`)}</select></div>` : ''}
    <button class="btn gold">${t('Withdraw')}</button></form>
    <form class="card" id="pb-f"><h3>${t('Bank account for payouts')}</h3><div class="f"><label>${t('Bank name')}</label><input name="bankName" required></div><div class="f"><label>${t('IBAN or account number')}</label><input name="accountNumber" required dir="ltr"></div>
    <div class="f"><label>${t('Account holder name')}</label><input name="holderName" required></div><button class="btn sm">${t('Save bank account')}</button></form></div>
    <div class="card" style="margin-top:16px"><h3>${t('History')}</h3>${table([{ label: t('Date'), render: (x) => fmt.dt(x.createdAt) }, { label: t('Type'), render: (x) => t(x.method || x.direction) }, { label: t('Amount'), num: 1, render: (x) => fmt.money(x.amount, x.currency) }, { label: t('Status'), render: (x) => badge(x.status) }], list)}</div>`);
}, opts);
afterRender.push((path, root) => {
  if (path !== '/partner/payouts') return;
  const f = $('#pw-f', root); let key = uid();
  if (f) f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await with2fa(() => api('/api/partner/withdraw', { method: 'POST', body: { ...formData(f), idemKey: key } })); key = uid(); go(location.hash); }, t('Payout requested.')); };
  const b = $('#pb-f', root); if (b) b.onsubmit = (e) => { e.preventDefault(); act(b.querySelector('button'), () => with2fa(() => api('/api/partner/bank-accounts', { method: 'POST', body: formData(b) })), t('Saved. Finance will verify the account.')).then(() => b.reset()); };
});

// ---------- materials (IB-10) ----------
route('/partner/materials', async () => {
  const list = await api('/api/partner/materials');
  return shell('materials', html`<h1>${t('Marketing material')}</h1><p class="muted">${t('Use only this approved material. It carries the mandatory risk warning. Do not change it or promise profits.')}</p>
    <div class="grid2">${list.map((m) => html`<div class="card"><div class="row between"><b>${t(m.type)} ${m.size || ''}</b><span class="badge ok">${m.lang.toUpperCase()}</span></div>
      ${m.file.endsWith('.svg') ? html`<img src="${m.file}" alt="${t(m.type)}" style="margin:10px 0;border:1px solid var(--line)">` : html`<p><a href="${m.file}">${m.file}</a></p>`}<div class="small muted">${t('Approved')}: ${m.approved}</div>${m.file.endsWith('.svg') ? html`<a class="btn xs ghost" href="${m.file}" download>${t('Download')}</a>` : ''}</div>`)}</div>`);
}, opts);
