// Client portal (SRV-02): accounts, cashier, transfers, transactions, statements, documents, support, complaints.
import { S, t, L, html, raw, api, fmt, toast, act, formData, route, go, query, $, $$, refreshMe, table, badge, errMsg, modal, uid, afterRender, onLeave, logo, signCls, confirmBox } from './core.js';
import { with2fa } from './account.js';

const NAV = [['', 'Overview'], ['cashier', 'Deposit and withdraw'], ['transfer', 'Transfer between accounts'], ['transactions', 'Transactions'], ['statements', 'Statements'], ['documents', 'Documents'], ['support', 'Support'], ['complaints', 'Complaints']];
function shell(sec, body) {
  return html`<div class="side-layout"><nav class="side" aria-label="${t('Client portal')}">${logo()}<h5>${t('Client portal')}</h5>
    ${NAV.map(([k, l]) => html`<a href="#/portal${k ? '/' + k : ''}" class="${sec === k ? 'on' : ''}">${t(l)}</a>`)}
    <h5>${t('Trading')}</h5><a href="#/trader">${t('ZeroSeven Trader')}</a><a href="#/tools">${t('Calculators')}</a><a href="#/calendar">${t('Economic calendar')}</a>
    <h5>${t('Account')}</h5><a href="#/security">${t('Security')}</a><a href="#/notifications">${t('Notifications')} <span class="bell-count cnt" ${S.unread ? '' : 'hidden'}>${S.unread}</span></a>
    ${S.me.partner ? html`<a href="#/partner">${t('Partner portal')}</a>` : ''}<a href="#/">${t('Website')}</a>
    <button class="btn xs ghost" style="margin:12px;color:#cfd7ea" data-lang="${S.lang === 'ar' ? 'en' : 'ar'}">${S.lang === 'ar' ? 'English' : 'عربي'}</button><button class="btn xs ghost" style="color:#cfd7ea" data-logout>${t('Log out')}</button></nav>
    <div class="content">${reacceptBanner()}${body}</div></div>`;
}
function reacceptBanner() {
  const r = S.me && S.me.reaccept; if (!r || !r.length) return '';
  return html`<div class="note warn" style="margin-bottom:16px"><b>${t('Updated documents')}:</b> ${r.map((d) => html`<a href="#/legal/${d.code}" target="_blank">${S.lang === 'ar' ? d.title_ar : d.title_en} (${d.version})</a> `)}
    <button class="btn xs gold" data-reaccept="${r.map((d) => d.code).join(',')}">${t('I have read and accept')}</button></div>`;
}
const acctName = (a) => `${a.login} · ${t(a.isDemo ? 'Demo' : a.type[0].toUpperCase() + a.type.slice(1))} · ${a.currency}`;
let summary = null;
async function loadSummary() { summary = await api('/api/portal/summary'); return summary; }
function needClient() { if (S.me && !S.me.client) { go(S.me.partner ? '#/partner' : S.me.user.staff ? '#/bo' : '#/'); return true; } return false; }

// ---------- overview ----------
route('/portal', async () => {
  if (needClient()) return;
  const s = await loadSummary();
  const c = s.client;
  const live = s.accounts.filter((a) => !a.isDemo), demo = s.accounts.filter((a) => a.isDemo);
  const pending = c.kycStatus !== 'approved' && !c.demoOnly;
  return shell('', html`<div class="topline"><h1>${t('Welcome, {n}', { n: c.firstName })}</h1><div class="row">
      ${c.kycStatus === 'approved' && live.length < s.maxLive ? html`<button class="btn gold sm" id="new-live">${t('Open additional account')}</button>` : ''}
      <button class="btn ghost sm" id="new-demo">${t('Open demo account')}</button></div></div>
    ${pending ? html`<div class="note warn" style="margin-bottom:16px">${t('Your live account is not yet active.')} <a href="#/onboarding">${t('Continue your application')} →</a></div>` : ''}
    ${c.demoOnly ? html`<div class="note" style="margin-bottom:16px">${t('You are using a demo profile.')} <a href="#/register">${t('Open a live account')} →</a></div>` : ''}
    ${!S.me.user.totpEnabled && !c.demoOnly ? html`<div class="note warn" style="margin-bottom:16px">${t('Set up two-factor authentication to deposit, withdraw and trade.')} <a href="#/security">${t('Set up now')} →</a></div>` : ''}
    ${s.frozen > 0 ? html`<div class="note bad" style="margin-bottom:16px">${t('Part of your funds is frozen while a payment dispute is investigated')}: ${fmt.money(s.frozen, 'USD')}</div>` : ''}
    <h2>${t('Live accounts')}</h2>${acctTable(live, true)}
    <h2 style="margin-top:24px">${t('Demo accounts')}</h2>${acctTable(demo, false)}
    <div class="grid3" style="margin-top:24px">
      <div class="card"><div class="kpi-l">${t('Verification')}</div><div class="kpi">${badge(c.kycStatus)}</div><div class="small muted">${t('Risk rating')}: ${t(c.riskRating || '–')}</div></div>
      <div class="card"><div class="kpi-l">${t('Knowledge test')}</div><div class="kpi">${badge(c.appropStatus || 'not_started')}</div></div>
      <div class="card"><div class="kpi-l">${t('Profile')}</div><div class="kpi">${t(c.kind)}</div><div class="small muted">${c.islamicDeclared ? t('Islamic declaration on file') : ''}</div></div></div>`);
}, { auth: true, layout: 'app' });
function acctTable(list, live) {
  return table([
    { label: t('Account'), render: (a) => html`<b>${a.login}</b> <span class="small muted">${t(a.type)}${a.group.startsWith('islamic') ? ' · ' + t('swap-free') : ''}</span>` },
    { label: t('Balance'), num: 1, render: (a) => fmt.money(a.balance, a.currency) }, { label: t('Equity'), num: 1, render: (a) => fmt.money(a.equity, a.currency) },
    { label: t('Free margin'), num: 1, render: (a) => fmt.money(a.freeMargin, a.currency) },
    { label: t('Margin level'), num: 1, render: (a) => (a.marginLevel == null ? '–' : html`<span class="${a.marginLevel < 100 ? 'neg' : ''}">${fmt.pct(a.marginLevel)}</span>`) },
    { label: t('Max leverage'), render: (a) => html`1:${a.maxLeverage} <button class="btn xs ghost" data-lev="${a.id}">${t('Change')}</button>${a.pendingTier ? html`<div class="small" style="color:var(--warn)">${t('Equity tier change pending')}</div>` : ''}` },
    { label: t('Status'), render: (a) => badge(a.status) },
    { label: '', render: (a) => html`<div class="row"><a class="btn xs" href="#/trader?account=${a.id}">${t('Trade')}</a>${live ? html`<a class="btn xs gold" href="#/portal/cashier?account=${a.id}">${t('Deposit')}</a>` : ''}</div>` }
  ], list, live ? t('No live accounts yet.') : t('No demo accounts.'));
}
afterRender.push((path, root) => {
  if (!path.startsWith('/portal')) return;
  for (const b of $$('[data-reaccept]', root)) b.onclick = () => act(b, async () => { await api('/api/portal/legal/accept', { method: 'POST', body: { codes: b.dataset.reaccept.split(',') } }); await refreshMe(); go(location.hash); }, t('Thank you. Your acceptance is recorded.'));
  if (path !== '/portal') return;
  const nd = $('#new-demo', root); if (nd) nd.onclick = () => act(nd, async () => { await api('/api/portal/accounts/demo', { method: 'POST', body: {} }); go('#/portal'); }, t('Demo account opened.'));
  const nl = $('#new-live', root); if (nl) nl.onclick = () => newLive();
  for (const b of $$('[data-lev]', root)) b.onclick = () => changeLev(+b.dataset.lev);
});
function newLive() {
  modal(html`<form><div class="choice">${[['standard', 'Standard'], ['raw', 'Raw'], ['islamic', 'Islamic']].map(([k, n], i) => html`<label><input type="radio" name="type" value="${k}" ${i === 0 ? 'checked' : ''}><b>${t(n)}</b></label>`)}</div>
    <div class="grid2" style="margin-top:12px"><div class="f"><label>${t('Base currency')}</label><select name="currency"><option>USD</option><option>EUR</option><option>AED</option></select></div>
    <div class="f"><label>${t('Maximum leverage')}</label><select name="maxLeverage">${S.cfg.leverage.choices.map((l) => html`<option value="${l}">1:${l}</option>`)}</select></div>
    <div class="f"><label>${t('Islamic account pricing')}</label><select name="pricing"><option value="standard">${t('Standard')}</option><option value="raw">${t('Raw')}</option></select></div></div>
    <label class="check"><input type="checkbox" name="islamicDeclaration" value="1"> ${t('For Islamic accounts: I confirm I need a swap-free account for religious reasons.')}</label>
    <button class="btn gold">${t('Open account')}</button></form>`, { title: t('Open additional account'), onMount: (b, close) => {
    const f = b.querySelector('form');
    f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { const d = formData(f); d.islamicDeclaration = !!d.islamicDeclaration; if (d.type !== 'islamic') delete d.pricing; await with2fa(() => api('/api/portal/accounts', { method: 'POST', body: d })); close(); go('#/portal'); }, t('Account opened.')); };
  } });
}
function changeLev(id) {
  const a = summary.accounts.find((x) => x.id === id);
  modal(html`<form><p class="small muted">${t('Applies to new positions. Dynamic leverage can still lower it for large positions, high account equity, news and weekends.')}</p>
    <div class="f"><label>${t('Maximum leverage')}</label><select name="maxLeverage">${S.cfg.leverage.choices.map((l) => html`<option value="${l}" ${l === a.maxLeverage ? 'selected' : ''}>1:${l}</option>`)}</select></div><button class="btn gold">${t('Save')}</button></form>`,
  { title: t('Maximum leverage') + ' · ' + a.login, onMount: (b, close) => { const f = b.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await with2fa(() => api(`/api/portal/accounts/${id}/leverage`, { method: 'POST', body: formData(f) })); close(); go('#/portal'); }, t('Saved.')); }; } });
}

// ---------- cashier (section 12) ----------
route('/portal/cashier', async () => {
  if (needClient()) return;
  const s = await loadSummary();
  const live = s.accounts.filter((a) => !a.isDemo && a.status === 'active');
  if (!live.length) return shell('cashier', html`<h1>${t('Deposit and withdraw')}</h1><div class="note">${t('You need an approved live account first.')} <a href="#/onboarding">${t('Continue your application')}</a></div>`);
  const sel = +(query().account) || live[0].id;
  const acct = live.find((a) => a.id === sel) || live[0];
  const m = await api('/api/portal/cashier/methods?accountId=' + acct.id);
  const tab = query().tab || 'deposit';
  const tx = (await api('/api/portal/transactions')).filter((x) => x.accountId === acct.id).slice(0, 8);
  return shell('cashier', html`<div class="topline"><h1>${t('Deposit and withdraw')}</h1><select id="acct-sel" style="max-width:340px">${live.map((a) => html`<option value="${a.id}" ${a.id === acct.id ? 'selected' : ''}>${acctName(a)} · ${fmt.money(a.balance, a.currency)}</option>`)}</select></div>
    <div class="tabs"><a href="#/portal/cashier?account=${acct.id}&tab=deposit" class="${tab === 'deposit' ? 'on' : ''}">${t('Deposit')}</a><a href="#/portal/cashier?account=${acct.id}&tab=withdraw" class="${tab === 'withdraw' ? 'on' : ''}">${t('Withdraw')}</a><a href="#/portal/cashier?account=${acct.id}&tab=banks" class="${tab === 'banks' ? 'on' : ''}">${t('Bank accounts')}</a></div>
    ${tab === 'deposit' ? depositView(acct, m) : tab === 'withdraw' ? withdrawView(acct, m) : banksView(m)}
    <h3 style="margin-top:24px">${t('Recent transactions')}</h3>${txTable(tx)}`);
}, { auth: true, layout: 'app' });
function depositView(acct, m) {
  return html`<div class="grid2"><form class="card" id="dep-f"><input type="hidden" name="accountId" value="${acct.id}">
    <div class="f"><label>${t('Payment method')}</label><div class="choice" style="grid-template-columns:1fr">${m.methods.map((x, i) => html`<label><input type="radio" name="method" value="${x.id}" ${i === 0 ? 'checked' : ''}><b>${L(x.label)}</b><br><span class="small muted">${t('Deposit')}: ${L(x.depositTime)} · ${t('Fee')}: ${L(x.fee)}${x.localCurrency ? ' · ' + t('you pay in {c}', { c: x.localCurrency }) : ''}</span></label>`)}</div></div>
    <div class="f"><label>${t('Amount')} (${acct.currency})</label><input name="amount" type="number" min="1" step="0.01" required value="${acct.balance > 0 ? 500 : acct.type === 'raw' ? 500 : 100}"></div>
    <div class="f" id="net-f" hidden><label>${t('Network')}</label><select name="network"><option value="TRC-20">TRC-20</option><option value="ERC-20">ERC-20</option></select></div>
    <button class="btn gold block">${t('Continue to payment')}</button>
    <p class="small muted" style="margin-top:8px">${t('Pay only from accounts, cards or wallets in your own name. Payments from other people are returned.')}</p></form>
    <div class="card"><h3>${t('Limits')}</h3><p class="small">${t('Per transaction')}: USD ${fmt.num(m.limits.perTx, 0)}<br>${t('Per day')}: USD ${fmt.num(m.limits.perDay, 0)}</p>
    <p class="small muted">${t('First deposit minimum: USD 100 for Standard and Islamic accounts, USD 500 for Raw accounts. We never charge deposit fees.')}</p><div id="dep-out"></div></div></div>`;
}
function withdrawView(acct, m) {
  return html`<div class="grid2"><form class="card" id="wd-f"><input type="hidden" name="accountId" value="${acct.id}">
    <p>${t('Available to withdraw')}: <b>${fmt.money(Math.max(0, Math.min(acct.balance, acct.freeMargin)), acct.currency)}</b></p>
    <div class="f"><label>${t('Amount')} (${acct.currency})</label><input name="amount" type="number" min="1" step="0.01" required></div>
    <button class="btn gold block">${t('Request withdrawal')}</button>
    <p class="small muted" style="margin-top:8px">${t('We first return money to the card, wallet or account you deposited from, up to the amount deposited. Profits go to a verified bank account in your name. Finance approves withdrawals within one business day.')}</p></form>
    <div class="card"><h3>${t('Where your money goes')}</h3>${table([{ label: t('Method'), render: (x) => x.label }, { label: t('Verified'), render: (x) => (x.verified ? t('Yes') : t('No')) }], [...m.instruments, ...m.bankAccounts], t('No saved methods yet. Your first deposit method is saved automatically.'))}
    <p class="small muted">${t('Minimum withdrawal')}: USD ${m.minWithdrawalUSD}</p></div></div>`;
}
function banksView(m) {
  return html`<div class="grid2"><div class="card"><h3>${t('Your bank accounts')}</h3>${table([{ label: t('Bank'), key: 'label' }, { label: t('Holder'), key: 'holder_name' }, { label: t('Status'), render: (b) => badge(b.verified ? 'approved' : 'pending') }], m.bankAccounts)}</div>
    <form class="card" id="bank-f"><h3>${t('Add a bank account')}</h3><div class="f"><label>${t('Bank name')}</label><input name="bankName" required></div><div class="f"><label>${t('IBAN or account number')}</label><input name="accountNumber" required dir="ltr"></div>
    <div class="f"><label>SWIFT / BIC</label><input name="swift" dir="ltr"></div><div class="f"><label>${t('Account holder name')}</label><input name="holderName" required></div>
    <p class="small muted">${t('The account must be in your own name. Accounts in another name are checked by Finance.')}</p><button class="btn gold">${t('Add bank account')}</button></form></div>`;
}
export function txTable(list) {
  return table([{ label: t('Date'), render: (x) => fmt.dt(x.createdAt) }, { label: t('Type'), render: (x) => t(x.direction) }, { label: t('Method'), render: (x) => t(x.method || '–') },
    { label: t('Amount'), num: 1, render: (x) => html`<span class="${x.direction === 'deposit' || x.direction === 'transfer_in' ? 'pos' : ''}">${fmt.money(x.amount, x.currency)}</span>${x.payCurrency && x.payCurrency !== x.currency ? html`<div class="small muted">${x.payAmount} ${x.payCurrency}</div>` : ''}` },
    { label: t('Status'), render: (x) => html`${badge(x.status)}${x.holdReason ? html`<div class="small muted">${t(x.holdReason)}</div>` : ''}` },
    { label: '', render: (x) => html`${x.receiptNo ? html`<a class="btn xs ghost" href="/api/portal/transactions/${x.id}/receipt" target="_blank">${t('Receipt')}</a>` : ''}${x.status === 'pending_approval' && x.direction === 'withdrawal' ? html` <button class="btn xs ghost" data-cancel-wd="${x.id}">${t('Cancel')}</button>` : ''}` }], list, t('No transactions yet.'));
}
afterRender.push((path, root) => {
  if (path !== '/portal/cashier') return;
  const sel = $('#acct-sel', root); if (sel) sel.onchange = () => go(`#/portal/cashier?account=${sel.value}&tab=${query().tab || 'deposit'}`);
  const dep = $('#dep-f', root);
  if (dep) {
    const upd = () => { $('#net-f', root).hidden = dep.method.value !== 'usdt'; };
    dep.addEventListener('change', upd); upd();
    let key = uid();
    dep.onsubmit = (e) => { e.preventDefault(); act(dep.querySelector('button'), async () => {
      const b = { ...formData(dep), idemKey: key };
      const r = await with2fa(() => api('/api/portal/deposit', { method: 'POST', body: b }));
      key = uid();
      if (r.wire) {
        $('#dep-out', root).innerHTML = html`<div class="note"><h3>${t('Bank wire instructions')}</h3><table class="tbl small"><tr><th>${t('Beneficiary')}</th><td>${r.wire.beneficiary}</td></tr><tr><th>${t('Bank')}</th><td>${r.wire.bank}</td></tr>
          <tr><th>IBAN</th><td dir="ltr">${r.wire.iban}</td></tr><tr><th>SWIFT</th><td dir="ltr">${r.wire.swift}</td></tr><tr><th>${t('Reference (required)')}</th><td dir="ltr"><b>${r.wire.reference}</b></td></tr><tr><th>${t('Amount')}</th><td>${fmt.money(r.transaction.amount, r.transaction.currency)}</td></tr></table>
          <p class="small">${t('Send the wire from a bank account in your name and include the reference. We credit your account when the money arrives, usually in 1 to 3 business days.')}</p></div>`.s;
      } else if (r.redirect) {
        window.open(r.redirect, '_blank', 'noopener');
        $('#dep-out', root).innerHTML = html`<div class="note">${t('The secure payment page opened in a new tab. Your account is credited as soon as the payment is approved; you will get a notification.')} <a href="${r.redirect}" target="_blank" rel="noopener">${t('Open payment page')}</a></div>`.s;
      }
    }); };
  }
  const wd = $('#wd-f', root);
  if (wd) { let key = uid(); wd.onsubmit = (e) => { e.preventDefault(); act(wd.querySelector('button'), async () => {
    const r = await with2fa(() => api('/api/portal/withdraw', { method: 'POST', body: { ...formData(wd), idemKey: key } })); key = uid();
    toast(t('Withdrawal requested: {a}. Status: {s}.', { a: fmt.money(r.transaction.amount, r.transaction.currency), s: t(r.transaction.status) }), 'ok', 8000); go(location.hash);
  }); }; }
  const bf = $('#bank-f', root);
  if (bf) bf.onsubmit = (e) => { e.preventDefault(); act(bf.querySelector('button'), async () => { const r = await with2fa(() => api('/api/portal/bank-accounts', { method: 'POST', body: formData(bf) })); toast(r.verified ? t('Bank account added and verified.') : t('Bank account added. The name does not match your profile, so Finance will check it.'), r.verified ? 'ok' : 'warn', 8000); go(location.hash); }); };
  bindCancel(root);
});
function bindCancel(root) {
  for (const b of $$('[data-cancel-wd]', root)) b.onclick = async () => { if (await confirmBox(t('Cancel this withdrawal?'))) act(b, () => with2fa(() => api(`/api/portal/withdrawals/${b.dataset.cancelWd}/cancel`, { method: 'POST', body: {} })), t('Withdrawal cancelled.')).then(() => go(location.hash)); };
}

// ---------- internal transfer (ACC-04) ----------
route('/portal/transfer', async () => {
  if (needClient()) return;
  const s = await loadSummary();
  const live = s.accounts.filter((a) => !a.isDemo && a.status === 'active');
  const opt = (sel) => live.map((a, i) => html`<option value="${a.id}" ${i === sel ? 'selected' : ''}>${acctName(a)} · ${fmt.money(a.balance, a.currency)}</option>`);
  return shell('transfer', html`<h1>${t('Transfer between accounts')}</h1>${live.length < 2 ? html`<div class="note">${t('You need two live accounts in the same currency.')}</div>` : html`<form class="card" id="tr-f" style="max-width:520px">
    <div class="f"><label>${t('From')}</label><select name="fromId">${opt(0)}</select></div><div class="f"><label>${t('To')}</label><select name="toId">${opt(1)}</select></div>
    <div class="f"><label>${t('Amount')}</label><input name="amount" type="number" step="0.01" min="0.01" required></div><button class="btn gold">${t('Transfer')}</button>
    <p class="small muted" style="margin-top:8px">${t('Transfers are instant between accounts with the same currency. A transfer is blocked if it would bring the margin level of the sending account below 150%.')}</p></form>`}`);
}, { auth: true, layout: 'app' });
afterRender.push((path, root) => {
  if (path !== '/portal/transfer') return;
  const f = $('#tr-f', root); if (!f) return; let key = uid();
  f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await with2fa(() => api('/api/portal/transfer', { method: 'POST', body: { ...formData(f), idemKey: key } })); key = uid(); go('#/portal'); }, t('Transfer completed.')); };
});

// ---------- transactions ----------
route('/portal/transactions', async () => {
  if (needClient()) return;
  const list = await api('/api/portal/transactions');
  return shell('transactions', html`<h1>${t('Transactions')}</h1><div class="card">${txTable(list)}</div>`);
}, { auth: true, layout: 'app' });
afterRender.push((path, root) => { if (path === '/portal/transactions') bindCancel(root); });

// ---------- statements (SRV-10) ----------
route('/portal/statements', async () => {
  if (needClient()) return;
  const s = await loadSummary();
  const q = query(); const acct = s.accounts.find((a) => a.id === +q.account) || s.accounts[0];
  if (!acct) return shell('statements', html`<h1>${t('Statements')}</h1><p class="muted">${t('No accounts yet.')}</p>`);
  const now = new Date(); const from = q.from || new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10); const to = q.to || now.toISOString().slice(0, 10);
  const st = await api(`/api/portal/statement/${acct.id}?from=${from}&to=${to}`);
  return shell('statements', html`<h1>${t('Statements')}</h1><form class="row card" id="st-f" style="margin-bottom:16px"><select name="account" style="max-width:300px">${s.accounts.map((a) => html`<option value="${a.id}" ${a.id === acct.id ? 'selected' : ''}>${acctName(a)}</option>`)}</select>
    <label>${t('From')} <input type="date" name="from" value="${from}"></label><label>${t('To')} <input type="date" name="to" value="${to}"></label><button class="btn sm">${t('Show')}</button>
    <a class="btn sm gold" target="_blank" href="/api/portal/statement/${acct.id}?from=${from}&to=${to}&format=pdf">${t('Download PDF')}</a></form>
    <div class="grid3"><div class="card"><div class="kpi-l">${t('Opening balance')}</div><div class="kpi">${fmt.money(st.opening, acct.currency)}</div></div><div class="card"><div class="kpi-l">${t('Closing balance')}</div><div class="kpi">${fmt.money(st.closing, acct.currency)}</div></div>
    <div class="card"><div class="kpi-l">${t('Reconciles to ledger')}</div><div class="kpi">${st.reconciles ? badge('pass') : badge('break')}</div></div></div>
    <h3 style="margin-top:20px">${t('Cash movements')}</h3>${table([{ label: t('Date'), render: (e) => fmt.dt(e.created_at) }, { label: t('Description'), render: (e) => e.memo || t(e.kind) }, { label: t('Amount'), num: 1, render: (e) => html`<span class="${signCls(e.amount)}">${fmt.num(e.amount, 2)}</span>` }], st.entries)}
    <h3 style="margin-top:20px">${t('Closed trades')}</h3>${table([{ label: t('Time'), render: (d) => fmt.dt(d.at) }, { label: t('Symbol'), key: 'symbol' }, { label: t('Side'), render: (d) => t(d.side) }, { label: t('Lots'), num: 1, key: 'volume' }, { label: t('Price'), num: 1, key: 'price' }, { label: t('Profit'), num: 1, render: (d) => html`<span class="${signCls(d.profit)}">${fmt.num(d.profit, 2)}</span>` }], st.deals.filter((d) => d.entry === 'out'))}`);
}, { auth: true, layout: 'app' });
afterRender.push((path, root) => { if (path !== '/portal/statements') return; const f = $('#st-f', root); f.onsubmit = (e) => { e.preventDefault(); go('#/portal/statements?' + new URLSearchParams(formData(f))); }; });

// ---------- documents ----------
route('/portal/documents', async () => {
  if (needClient()) return;
  const docs = await api('/api/portal/documents');
  const legal = await api('/api/public/legal');
  return shell('documents', html`<h1>${t('Documents')}</h1><div class="grid2"><div class="card"><h3>${t('Your uploaded documents')}</h3>${table([{ label: t('Type'), render: (d) => t(d.kind) }, { label: t('Status'), render: (d) => badge(d.status) }, { label: t('Uploaded'), render: (d) => fmt.date(d.uploaded_at) }], docs)}
    <a class="btn sm ghost" href="#/onboarding?step=5">${t('Upload a document')}</a></div>
    <div class="card"><h3>${t('Legal documents you accepted')}</h3>${table([{ label: t('Document'), render: (d) => html`<a href="#/legal/${d.code}">${S.lang === 'ar' ? d.title_ar : d.title_en}</a>` }, { label: t('Version'), key: 'version' }, { label: t('Accepted'), render: (d) => ((S.me.client.accepted || []).includes(d.code) ? t('Yes') : '–') }], legal)}</div></div>`);
}, { auth: true, layout: 'app' });

// ---------- support (SRV-03) ----------
route('/portal/support', async () => {
  const list = await api('/api/portal/tickets');
  return shell('support', html`<h1>${t('Support')}</h1><div class="grid2"><form class="card" id="tk-f"><h3>${t('New request')}</h3><div class="f"><label>${t('Subject')}</label><input name="subject" required></div><div class="f"><label>${t('Message')}</label><textarea name="message" required></textarea></div><button class="btn gold">${t('Send')}</button>
    <p class="small muted" style="margin-top:8px">${t('We reply in Arabic or English within one business day.')}</p></form>
    <div class="stack">${list.length ? list.map((tk) => html`<details class="card"><summary><b>#${tk.id} ${tk.subject}</b> ${badge(tk.status)} <span class="small muted">${fmt.dt(tk.created_at)}</span></summary>
      ${tk.messages.map((m) => html`<div class="note ${m.staff ? 'ok' : ''}" style="margin-top:8px"><div class="small muted">${m.staff ? t('ZeroSevenMarkets support') : t('You')} · ${fmt.dt(m.at)}</div><div style="white-space:pre-wrap">${m.body}</div></div>`)}
      <form class="row" data-reply="${tk.id}" style="margin-top:8px"><input name="message" required placeholder="${t('Reply')}" style="flex:1"><button class="btn sm">${t('Send')}</button></form></details>`) : html`<p class="muted">${t('No requests yet.')}</p>`}</div></div>`);
}, { auth: true, layout: 'app' });
afterRender.push((path, root) => {
  if (path !== '/portal/support') return;
  const f = $('#tk-f', root); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), () => api('/api/portal/tickets', { method: 'POST', body: formData(f) }), t('Request sent.')).then(() => go(location.hash)); };
  for (const rf of $$('[data-reply]', root)) rf.onsubmit = (e) => { e.preventDefault(); act(rf.querySelector('button'), () => api(`/api/portal/tickets/${rf.dataset.reply}/messages`, { method: 'POST', body: formData(rf) })).then(() => go(location.hash)); };
});

// ---------- complaints (REG-16) ----------
route('/portal/complaints', async () => {
  const list = await api('/api/portal/complaints');
  return shell('complaints', html`<h1>${t('Complaints')}</h1><div class="grid2"><form class="card" id="cp-f"><h3>${t('Make a complaint')}</h3>
    <p class="small muted">${t('We acknowledge complaints within 5 business days and aim to resolve them within 15 business days. If you are not satisfied with our answer, you can refer the complaint to the Ombudsperson for Financial Services, Mauritius.')}</p>
    <div class="f"><label>${t('Subject')}</label><input name="subject" required></div><div class="f"><label>${t('Details')}</label><textarea name="details" required></textarea></div><button class="btn gold">${t('Submit complaint')}</button></form>
    <div class="card"><h3>${t('Your complaints')}</h3>${table([{ label: '#', key: 'id' }, { label: t('Subject'), key: 'subject' }, { label: t('Status'), render: (c) => badge(c.status) }, { label: t('Received'), render: (c) => fmt.date(c.created_at) },
      { label: t('Outcome'), render: (c) => c.outcome || html`<span class="small muted">${t('Due')} ${fmt.date(c.resolve_due)}</span>` }], list)}</div></div>`);
}, { auth: true, layout: 'app' });
afterRender.push((path, root) => {
  if (path !== '/portal/complaints') return;
  const f = $('#cp-f', root); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), () => api('/api/portal/complaints', { method: 'POST', body: formData(f) }), t('Complaint received. We will acknowledge it within 5 business days.')).then(() => go(location.hash)); };
});
export { shell as portalShell };
