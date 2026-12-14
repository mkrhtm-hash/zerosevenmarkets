// Open an Account (section 7): chooser, registration, demo, login with 2FA, the 10-step journey,
// security settings, notifications and development helpers.
import { S, t, L, html, raw, api, fmt, toast, act, formData, route, go, query, $, $$, refreshMe, connectStream, countryOptions, table, badge, errMsg, fileToB64, modal, uid, afterRender, onLeave } from './core.js';

const pageH = (title, sub) => html`<div class="page-h"><div class="wrap"><h1>${title}</h1>${sub ? html`<p>${sub}</p>` : ''}</div></div>`;
const devTools = () => (S.cfg && S.cfg.dev ? html`<p class="small muted">${t('Test environment')}: <a href="#/dev">${t('see simulated e-mails, SMS and authenticator codes')}</a></p>` : '');

// ---------- chooser (OAA-02) ----------
route('/open-account', () => {
  const q = query();
  if (q.ref) sessionStorage.setItem('zs_ref', q.ref);
  if (q.demo) return demoForm();
  if (S.me && S.me.client && !S.me.client.demoOnly) { go('#/onboarding'); return; }
  const opts = [
    ['individual', 'Live account', 'For individuals. Standard, Raw or Islamic.', '#/register?kind=individual'],
    ['demo', 'Demo account', 'USD 10,000 virtual money. Ready in under a minute, e-mail only.', '#/open-account?demo=1'],
    ['joint', 'Joint account', 'For two account holders. Both are verified.', '#/register?kind=joint'],
    ['corporate', 'Corporate account', 'For companies. We verify the company, directors and owners.', '#/register?kind=corporate'],
    ['partner', 'Partner (IB)', 'Introduce clients and earn rebates.', '#/partner/apply']
  ];
  return html`${pageH(t('Open an Account'), t('Choose the type of account you want to open. Your progress is saved for 30 days.'))}
  <section class="sec"><div class="wrap"><div class="grid3">${opts.map(([k, h, p, href]) => html`<a class="card" href="${href}" style="color:inherit"><h3>${t(h)}</h3><p class="muted">${t(p)}</p><span class="btn ${k === 'individual' ? 'gold' : 'ghost'} sm">${t('Start')}</span></a>`)}</div>
  ${S.me && S.me.client && S.me.client.demoOnly ? html`<div class="note" style="margin-top:16px">${t('You have a demo profile. To open a live account, register with your full details.')}</div>` : ''}
  <p class="small muted" style="margin-top:16px">${t('Already have an account?')} <a href="#/login">${t('Log in')}</a> · ${t('Need an additional live account? Open it from the client portal.')}</p></div></section>`;
});

// ---------- demo in under a minute (OAA-02, SRV-08) ----------
function demoForm() {
  return html`<div class="auth card"><h2>${t('Open a free demo account')}</h2><p class="muted">${t('USD 10,000 of virtual money, live prices, no deposit.')}</p>
    <form id="demo-f"><div class="f"><label for="de">${t('E-mail')}</label><input id="de" name="email" type="email" required autocomplete="email"></div>
    <div class="f"><label for="dn">${t('Name (optional)')}</label><input id="dn" name="name" autocomplete="name"></div>
    <div class="f"><label for="dc">${t('Country of residence')}</label><select id="dc" name="country">${countryOptions('AE', { allowRestricted: false })}</select></div>
    <button class="btn gold block">${t('Start trading on demo')}</button></form>
    <p class="small muted" style="margin-top:12px">${t('By continuing you accept our')} <a href="#/legal/privacy">${t('Privacy Policy')}</a>.</p></div>`;
}

// ---------- registration (step 1) ----------
route('/register', () => {
  const q = query();
  const kind = ['individual', 'joint', 'corporate'].includes(q.kind) ? q.kind : 'individual';
  const ref = q.ref || sessionStorage.getItem('zs_ref') || (document.cookie.match(/zs_ref=([A-Z0-9]+)/) || [])[1] || '';
  return html`<div class="auth card" style="max-width:560px"><h2>${t('Create your account')}</h2><p class="muted">${t('Step 1 of 10')} · ${t(kind === 'joint' ? 'Joint account' : kind === 'corporate' ? 'Corporate account' : 'Live account')}</p>
  <form id="reg-f" autocomplete="on"><input type="hidden" name="kind" value="${kind}">
    <div class="grid2"><div class="f"><label for="rf">${t(kind === 'corporate' ? 'Contact first name' : 'First name')}</label><input id="rf" name="firstName" required autocomplete="given-name"></div>
    <div class="f"><label for="rl">${t(kind === 'corporate' ? 'Contact last name' : 'Last name')}</label><input id="rl" name="lastName" required autocomplete="family-name"></div></div>
    <div class="f"><label for="re">${t('E-mail')}</label><input id="re" name="email" type="email" required autocomplete="email"></div>
    <div class="f"><label for="rp">${t('Mobile number')}</label><input id="rp" name="phone" type="tel" required placeholder="+971 50 123 4567" autocomplete="tel" dir="ltr"></div>
    <div class="f"><label for="rc">${t('Country of residence')}</label><select id="rc" name="country" required>${countryOptions('AE')}</select>
      <div class="hint" id="rc-h"></div></div>
    <div class="f"><label for="rpw">${t('Password')}</label><input id="rpw" name="password" type="password" required minlength="10" autocomplete="new-password"><div class="hint">${t('At least 10 characters with letters and numbers.')}</div></div>
    <div class="f"><label for="rr">${t('Referral code (optional)')}</label><input id="rr" name="refCode" value="${ref}" dir="ltr"></div>
    <label class="check"><input type="checkbox" name="acceptPrivacy" value="1" required> <span>${t('I have read the')} <a href="#/legal/privacy" target="_blank">${t('Privacy Policy')}</a> ${t('and agree to the processing of my data to open an account.')}</span></label>
    <button class="btn gold block">${t('Continue')}</button></form>
  <p class="small muted" style="margin-top:12px">${t('Already registered?')} <a href="#/login">${t('Log in to continue where you left off')}</a></p></div>`;
});

// ---------- login with 2FA (PLT-14, NFR) ----------
route('/login', () => html`<div class="auth card"><h2>${t('Log in')}</h2>
  <form id="login-f"><div class="f"><label for="le">${t('E-mail')}</label><input id="le" name="email" type="email" required autocomplete="username"></div>
  <div class="f"><label for="lp">${t('Password')}</label><input id="lp" name="password" type="password" required autocomplete="current-password"></div>
  <button class="btn gold block">${t('Log in')}</button></form>
  <form id="totp-f" hidden><p>${t('Enter the 6-digit code from your authenticator app.')}</p><div class="f"><input class="otp" name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required></div>
  <button class="btn gold block">${t('Verify')}</button><p class="small muted" style="margin-top:8px">${t('You need to enter a code on every new login. This protects your account if your password is stolen.')}</p></form>
  ${devTools()}<p class="small" style="margin-top:12px"><a href="#/open-account">${t('Open an Account')}</a></p></div>`);

export function landingFor(me) {
  if (!me) return '#/';
  if (me.user.staff) return '#/bo';
  if (me.user.role === 'ib' && !me.client) return '#/partner';
  if (me.client && me.client.demoOnly) return '#/trader';
  if (me.client && me.client.kycStatus !== 'approved') return '#/onboarding';
  return '#/portal';
}
export async function afterLogin(next) {
  const me = await refreshMe(); connectStream();
  go(next && next.startsWith('#/') && !next.startsWith('#/login') ? next : landingFor(me));
}

// ---------- 2FA setup (required before trading/payments on live accounts and for staff) ----------
export function twofaSetup(onDone) {
  return modal(html`<div id="tf"><p>${t('Two-factor authentication protects your account. Add ZeroSevenMarkets to an authenticator app (Google Authenticator, Microsoft Authenticator or similar).')}</p><button class="btn gold" data-start>${t('Set up now')}</button></div>`, { title: t('Set up two-factor authentication'),
    onMount: (b, close) => {
      b.querySelector('[data-start]').onclick = (e) => act(e.target, async () => {
        const r = await api('/api/auth/2fa/setup', { method: 'POST', body: {} });
        b.querySelector('#tf').innerHTML = html`<ol><li>${t('In your authenticator app, add an account using this key:')}<div class="note" style="margin:6px 0;font-family:monospace;word-break:break-all" dir="ltr">${r.secret.replace(/(.{4})/g, '$1 ')}</div><div class="small muted" dir="ltr" style="word-break:break-all">${r.uri}</div></li>
          <li>${t('Enter the 6-digit code the app shows:')}</li></ol><form id="tf-f"><input class="otp" name="code" inputmode="numeric" maxlength="6" required><button class="btn gold" style="margin-top:10px">${t('Turn on 2FA')}</button></form>
          ${S.cfg.dev ? html`<p class="small muted">${t('Test environment')}: <button type="button" class="btn xs ghost" data-dev>${t('fill code')}</button></p>` : ''}`.s;
        const f = b.querySelector('#tf-f');
        const dv = b.querySelector('[data-dev]'); if (dv) dv.onclick = async () => { const c = await api('/api/dev/totp'); f.code.value = c.code; };
        f.onsubmit = (ev) => { ev.preventDefault(); act(f.querySelector('button'), async () => { await api('/api/auth/2fa/enable', { method: 'POST', body: { code: f.code.value.trim() } }); await refreshMe(); close(); toast(t('Two-factor authentication is on.'), 'ok'); if (onDone) onDone(); }); };
      });
    } });
}
// Ask for a 2FA code when the session is not yet verified on this device.
export async function ensure2fa() {
  if (S.me && S.me.twofa) return true;
  if (!S.me.user.totpEnabled) { await new Promise((res) => twofaSetup(res)); return !!(S.me && S.me.twofa); }
  return new Promise((res) => {
    modal(html`<p>${t('Enter the 6-digit code from your authenticator app to continue.')}</p><form><input class="otp" name="code" inputmode="numeric" maxlength="6" required><div class="row" style="margin-top:10px"><button class="btn gold">${t('Verify')}</button>
      ${S.cfg.dev ? html`<button type="button" class="btn xs ghost" data-dev>${t('fill code (test)')}</button>` : ''}</div></form>`, { title: t('Verify it is you'),
      onMount: (b, close) => {
        const f = b.querySelector('form');
        const dv = b.querySelector('[data-dev]'); if (dv) dv.onclick = async () => { f.code.value = (await api('/api/dev/totp')).code; };
        f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await api('/api/auth/totp', { method: 'POST', body: { code: f.code.value.trim() } }); await refreshMe(); close(); res(true); }); };
      } });
  });
}
// Wrap an API call that may need 2FA.
export async function with2fa(fn) {
  try { return await fn(); } catch (e) {
    if (e.code === 'TWO_FACTOR_REQUIRED' || e.code === 'DEVICE_NOT_VERIFIED') { if (await ensure2fa()) return fn(); }
    throw e;
  }
}

// ---------- the 10-step journey (OAA-01) ----------
const STEPS = ['Register', 'Verify e-mail and mobile', 'Your profile', 'Knowledge and experience', 'Identity documents', 'Choose your account', 'Agreements', 'Approval', 'Fund your account', 'Start trading'];
function stepOf(st) {
  if (!st.emailVerified || !st.phoneVerified) return 2;
  if (!st.profileDone) return 3;
  if (st.appropStatus !== 'passed') return 4;
  if (!st.docsComplete || st.kycStatus === 'info_requested') return 5;
  if (!st.data.accountChoice) return 6;
  if (!['client_agreement', 'risk_disclosure', 'execution_policy'].every((c) => st.accepted.includes(c))) return 7;
  if (st.kycStatus !== 'approved') return 8;
  return 9;
}
route('/onboarding', async () => {
  const st = await api('/api/onboarding');
  const cur = +(query().step) || stepOf(st);
  const real = stepOf(st);
  const step = Math.min(cur, real);
  const body = await stepView(step, st);
  return html`<div class="wrap wiz"><aside><ol class="steps">${STEPS.map((s, i) => html`<li class="${i + 1 < real ? 'done' : ''} ${i + 1 === step ? 'cur' : ''}">${i + 1 < real && i > 0 ? html`<a href="#/onboarding?step=${i + 1}" style="color:inherit">${t(s)}</a>` : t(s)}</li>`)}</ol>
    <div class="progress" style="margin-top:12px" aria-label="${t('Progress')}"><i style="width:${Math.round(((real - 1) / 10) * 100)}%"></i></div>
    <p class="small muted" style="margin-top:8px">${t('Your progress is saved automatically for 30 days.')}</p></aside>
    <div class="card" id="step" data-step="${step}">${body}</div></div>`;
}, { auth: true });

async function stepView(step, st) {
  const q = st.questions;
  switch (step) {
    case 2: return html`<h2>${t('Verify your e-mail and mobile')}</h2><p class="muted">${t('We sent a 6-digit code to each. Codes are valid for 10 minutes.')}</p>
      <div class="grid2">${['email', 'sms'].map((ch) => { const done = ch === 'email' ? st.emailVerified : st.phoneVerified; return html`<form class="otp-f card" data-ch="${ch}"><h3>${t(ch === 'email' ? 'E-mail code' : 'SMS code')} ${done ? badge('passed') : ''}</h3>
        ${done ? html`<p class="pos">${t('Verified')}</p>` : html`<input class="otp" name="code" inputmode="numeric" maxlength="6" required aria-label="${t('Code')}"><div class="row" style="margin-top:10px"><button class="btn gold sm">${t('Verify')}</button><button type="button" class="btn ghost sm" data-resend>${t('Send a new code')}</button></div>`}</form>`; })}</div>${devTools()}`;
    case 3: return profileStep(st);
    case 4: {
      if (st.appropStatus === 'failed' && st.appropRetryAt > Date.now()) {
        return html`<h2>${t('Knowledge and experience')}</h2><div class="note warn"><p><b>${t('Based on your answers, CFD trading may not be appropriate for you.')}</b></p><p>${t('CFDs are complex and you could lose your money quickly. We recommend you learn more before trading. You can take the test again after {d}.', { d: fmt.dt(st.appropRetryAt) })}</p></div>
          <div class="row" style="margin-top:12px"><a class="btn ghost" href="#/education">${t('Go to Education')}</a><a class="btn ghost" href="#/trader">${t('Practise on demo')}</a></div>`;
      }
      return html`<h2>${t('Knowledge and experience')}</h2><p class="muted">${t('The law requires us to check that CFD trading is appropriate for you. Answer {n} questions; you need {p} correct answers.', { n: q.total, p: q.passMark })}</p>
        <form id="ap-f">${q.experience.map((x) => html`<fieldset class="q"><legend><b>${L(x.q)}</b></legend>${x.a.map((a, i) => html`<label class="check"><input type="radio" name="${x.id}" value="${i}" required> ${L(a)}</label>`)}</fieldset>`)}
        ${q.scored.map((x, n) => html`<fieldset class="q"><legend><b>${n + 1}. ${L(x.q)}</b></legend>${x.a.map((a, i) => html`<label class="check"><input type="radio" name="${x.id}" value="${i}" required> ${L(a)}</label>`)}</fieldset>`)}
        <button class="btn gold">${t('Submit answers')}</button></form>`;
    }
    case 5: return docsStep(st);
    case 6: return accountStep(st);
    case 7: {
      const docs = await api('/api/public/legal');
      const need = ['client_agreement', 'risk_disclosure', 'execution_policy', 'conflicts', 'complaints'];
      return html`<h2>${t('Agreements')}</h2><p class="muted">${t('Please read and accept the documents below. We record the version you accept and the time.')}</p>
        <form id="ag-f">${docs.filter((d) => need.includes(d.code)).map((d) => html`<label class="check"><input type="checkbox" name="${d.code}" ${['client_agreement', 'risk_disclosure', 'execution_policy'].includes(d.code) ? 'required' : ''} ${st.accepted.includes(d.code) ? 'checked' : ''}> <span>${t('I have read and accept the')} <a href="#/legal/${d.code}" target="_blank">${S.lang === 'ar' ? d.title_ar : d.title_en}</a> (${t('version')} ${d.version})</span></label>`)}
        <div class="note warn" style="margin:12px 0">${t('CFDs are complex instruments and come with a high risk of losing money rapidly due to leverage. You should consider whether you understand how CFDs work and whether you can afford to take the high risk of losing your money.')}</div>
        <button class="btn gold">${t('Accept and continue')}</button></form>`;
    }
    case 8: {
      const map = { not_started: t('Ready to submit'), pending: t('We are checking your application'), referred: t('Your application is with our Compliance team'), rejected: t('We could not approve your application'), approved: t('Approved') };
      return html`<h2>${t('Approval')}</h2><p>${t('Status')}: ${badge(st.kycStatus)} <b>${map[st.kycStatus] || ''}</b></p>
        ${st.kycStatus === 'not_started' ? html`<p class="muted">${t('Most applications are approved automatically within 15 minutes. If we need to check something by hand, we aim to reply within 4 business hours.')}</p><button class="btn gold" id="submit-app">${t('Submit application')}</button>` : ''}
        ${st.kycStatus === 'referred' || st.kycStatus === 'pending' ? html`<p class="muted">${t('We aim to reply within 4 business hours. We will notify you by e-mail and in the portal. Meanwhile you can practise on a demo account.')}</p><a class="btn ghost" href="#/trader">${t('Open the demo platform')}</a>` : ''}
        ${st.kycStatus === 'rejected' ? html`<p class="muted">${t('Please contact support if you have any questions.')}</p>` : ''}`;
    }
    default: return html`<h2>${t('Your account is approved')}</h2><p>${t('Fund your account to start trading. Your first deposit must meet the minimum for your account type.')}</p>
      <div class="row"><a class="btn gold" href="#/portal/cashier">${t('Deposit now')}</a><a class="btn ghost" href="#/trader">${t('Open ZeroSeven Trader')}</a><a class="btn ghost" href="#/portal">${t('Go to the client portal')}</a></div>`;
  }
}
const BANDS = { income: ['< 25,000', '25,000–50,000', '50,000–100,000', '100,000–250,000', '> 250,000'], worth: ['< 10,000', '10,000–50,000', '50,000–250,000', '250,000–1,000,000', '> 1,000,000'] };
function profileStep(st) {
  const d = st.data.profile || {};
  const sel = (name, opts, v) => html`<select name="${name}" required><option value="">${t('Select')}</option>${opts.map(([k, l]) => html`<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`)}</select>`;
  return html`<h2>${t('Your profile')}</h2><p class="muted">${t('You must be 18 or over. We ask about tax residence because of CRS and FATCA rules.')}</p>
  <form id="pr-f" autocomplete="on"><div class="grid2">
    <div class="f"><label>${t('Date of birth')}</label><input name="dob" type="date" required value="${d.dob || ''}"></div>
    <div class="f"><label>${t('Nationality')}</label><select name="nationality" required>${countryOptions(d.nationality || st.country)}</select></div>
    <div class="f" style="grid-column:1/-1"><label>${t('Street address')}</label><input name="address" required value="${d.address || ''}" autocomplete="street-address"></div>
    <div class="f"><label>${t('City')}</label><input name="city" required value="${d.city || ''}"></div>
    <div class="f"><label>${t('Postcode / P.O. Box')}</label><input name="postcode" required value="${d.postcode || ''}"></div>
    <div class="f"><label>${t('Country of tax residence')}</label><select name="taxResidency" required>${countryOptions(d.taxResidency || st.country)}</select></div>
    <div class="f"><label>${t('Tax identification number (if any)')}</label><input name="taxId" dir="ltr"></div>
    <div class="f"><label>${t('Employment status')}</label>${sel('employment', [['employed', t('Employed')], ['self_employed', t('Self-employed')], ['business_owner', t('Business owner')], ['retired', t('Retired')], ['student', t('Student')], ['unemployed', t('Unemployed')]], d.employment)}</div>
    <div class="f"><label>${t('Annual income (USD)')}</label>${sel('incomeBand', BANDS.income.map((b) => [b, b]), d.incomeBand)}</div>
    <div class="f"><label>${t('Net worth (USD)')}</label>${sel('netWorthBand', BANDS.worth.map((b) => [b, b]), d.netWorthBand)}</div>
    <div class="f"><label>${t('Main source of funds')}</label>${sel('sourceOfFunds', [['salary', t('Salary')], ['business', t('Business income')], ['savings', t('Savings')], ['investments', t('Investments')], ['inheritance', t('Inheritance')], ['property', t('Sale of property')]], d.sourceOfFunds)}</div>
    <div class="f"><label>${t('Expected deposits in the first year (USD)')}</label>${sel('expectedActivity', [['< 5,000', '< 5,000'], ['5,000–25,000', '5,000–25,000'], ['25,000–100,000', '25,000–100,000'], ['> 100,000', '> 100,000']], d.expectedActivity)}</div>
  </div>
  ${st.kind === 'joint' ? html`<h3>${t('Second account holder')}</h3><div class="grid2"><div class="f"><label>${t('First name')}</label><input name="h2_firstName" required></div><div class="f"><label>${t('Last name')}</label><input name="h2_lastName" required></div>
    <div class="f"><label>${t('Date of birth')}</label><input name="h2_dob" type="date" required></div><div class="f"><label>${t('Nationality')}</label><select name="h2_nationality">${countryOptions(st.country)}</select></div></div>` : ''}
  ${st.kind === 'corporate' ? html`<h3>${t('Company')}</h3><div class="grid2"><div class="f"><label>${t('Company name')}</label><input name="co_name" required></div><div class="f"><label>${t('Registration number')}</label><input name="co_regNo" required></div>
    <div class="f"><label>${t('Country of incorporation')}</label><select name="co_country">${countryOptions(st.country)}</select></div><div class="f"><label>${t('Beneficial owners with 25% or more (name, %)')}</label><textarea name="co_ubos" required placeholder="Ahmed Ali, 60%&#10;Sara Ali, 40%"></textarea></div></div>` : ''}
  <button class="btn gold">${t('Save and continue')}</button></form>`;
}
function docsStep(st) {
  const kinds = [['id', 'Passport or national ID (front and back)'], ['poa', 'Proof of address (utility bill or bank statement, less than 3 months old)'], ['selfie', 'Or: selfie for electronic verification (instead of proof of address)']];
  if (st.kind === 'joint') kinds.push(['joint_id', 'Second holder: passport or national ID'], ['joint_poa', 'Second holder: proof of address']);
  if (st.kind === 'corporate') kinds.push(['company_registration', 'Certificate of incorporation'], ['board_resolution', 'Board resolution to open the account'], ['ubo_id', 'ID of each beneficial owner']);
  return html`<h2>${t('Identity documents')}</h2><p class="muted">${t('Upload clear photos or PDFs (JPG, PNG or PDF, up to 8 MB). Files are encrypted and only Compliance can see them.')}</p>
    ${st.kycStatus === 'info_requested' ? html`<div class="note warn">${t('Compliance asked for more information. Please upload a new document.')}</div>` : ''}
    ${table([{ label: t('Document'), render: (d) => t(d.kind) }, { label: t('File'), key: 'filename' }, { label: t('Result'), render: (d) => html`${badge(d.status)} <span class="small muted">${d.vendor_reason ? t(d.vendor_reason) : ''}</span>` }, { label: t('Uploaded'), render: (d) => fmt.dt(d.uploaded_at) }], st.docs, t('No documents yet.'))}
    <form id="doc-f" style="margin-top:16px"><div class="grid2">
      <div class="f"><label>${t('Document type')}</label><select name="kind">${kinds.map(([k, l]) => html`<option value="${k}">${t(l)}</option>`)}</select></div>
      <div class="f"><label>${t('File')}</label><input name="file" type="file" accept="image/jpeg,image/png,application/pdf" required ${'capture' in document.createElement('input') ? '' : ''}></div>
      <div class="f"><label>${t('Document number (ID only)')}</label><input name="idNumber" dir="ltr"></div>
      <div class="f"><label>${t('Expiry date (ID) or issue date (proof of address)')}</label><input name="date" type="date"></div>
    </div><button class="btn gold">${t('Upload')}</button></form>
    ${st.docsComplete ? html`<div class="row end" style="margin-top:16px"><a class="btn gold" href="#/onboarding?step=6">${t('Continue')}</a></div>` : ''}`;
}
function accountStep(st) {
  const ch = st.data.accountChoice || {};
  return html`<h2>${t('Choose your account')}</h2><form id="ac-f">
    <div class="choice">${[['standard', 'Standard', 'From 1.2 pips, no commission. Minimum deposit USD 100.'], ['raw', 'Raw', 'From 0.0 pips + USD 3.50 per lot per side. Minimum deposit USD 500.'], ['islamic', 'Islamic', 'Swap-free, Standard or Raw pricing. Minimum deposit USD 100.']]
      .map(([k, n, d]) => html`<label><input type="radio" name="type" value="${k}" ${(ch.type || 'standard') === k ? 'checked' : ''}><b>${t(n)}</b><br><span class="small muted">${t(d)}</span></label>`)}</div>
    <div class="grid3" style="margin-top:14px">
      <div class="f"><label>${t('Base currency')}</label><select name="currency">${['USD', 'EUR', 'AED'].map((c) => html`<option ${ch.currency === c ? 'selected' : ''}>${c}</option>`)}</select></div>
      <div class="f"><label>${t('Maximum leverage')}</label><select name="maxLeverage">${S.cfg.leverage.choices.map((l) => html`<option value="${l}" ${+ch.maxLeverage === l ? 'selected' : ''}>1:${l}</option>`)}</select><div class="hint">${t('Dynamic leverage may lower this for large positions, news and weekends.')}</div></div>
      <div class="f" id="pricing-f" hidden><label>${t('Islamic account pricing')}</label><select name="pricing"><option value="standard">${t('Standard')}</option><option value="raw">${t('Raw')}</option></select></div>
    </div>
    <div id="isl" hidden class="note"><label class="check"><input type="checkbox" name="islamicDeclaration" value="1"> <span>${t('I confirm that I need a swap-free account because of my Islamic faith. I understand that the account must not be used to gain from swap-free conditions, and that ZeroSevenMarkets may convert it to a standard account if it is misused.')}</span></label></div>
    <button class="btn gold" style="margin-top:12px">${t('Continue')}</button></form>`;
}

// ---------- binding for auth and onboarding pages ----------
afterRender.push(async (path, root) => {
  if (path === '/open-account' && $('#demo-f', root)) {
    const f = $('#demo-f', root);
    f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await api('/api/auth/demo', { method: 'POST', body: { ...formData(f), lang: S.lang } }); await refreshMe(); connectStream(); go('#/trader'); }); };
  }
  if (path === '/register') {
    const f = $('#reg-f', root);
    const chk = () => { const c = f.country.value; $('#rc-h', root).innerHTML = S.cfg.restrictedCountries.includes(c) ? html`<span class="err">${t('We cannot open accounts for residents of this country.')}</span>`.s : ''; };
    f.country.onchange = chk; chk();
    f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => {
      const b = formData(f); b.acceptPrivacy = !!b.acceptPrivacy; b.lang = S.lang; if (!b.refCode) delete b.refCode;
      const camp = query().campaign; if (camp) b.campaign = camp;
      await api('/api/auth/register', { method: 'POST', body: b }); sessionStorage.removeItem('zs_ref'); await refreshMe(); connectStream(); go('#/onboarding');
    }); };
  }
  if (path === '/login') {
    const f = $('#login-f', root), tf = $('#totp-f', root);
    f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => {
      const r = await api('/api/auth/login', { method: 'POST', body: formData(f) });
      if (r.needTotp) { f.hidden = true; tf.hidden = false; tf.code.focus(); return; }
      await afterLogin(query().next);
    }); };
    tf.onsubmit = (e) => { e.preventDefault(); act(tf.querySelector('button'), async () => { await api('/api/auth/totp', { method: 'POST', body: { code: tf.code.value.trim() } }); await afterLogin(query().next); }); };
  }
  if (path === '/onboarding') bindOnboarding(root);
});

function saveDraft(step, data) { api('/api/onboarding/progress', { method: 'PUT', body: { step, data } }).catch(() => {}); }
function bindOnboarding(root) {
  const reload = () => go('#/onboarding');
  for (const f of $$('.otp-f', root)) {
    const ch = f.dataset.ch;
    f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await api('/api/onboarding/verify', { method: 'POST', body: { channel: ch, code: f.code.value.trim() } }); toast(t('Verified'), 'ok'); reload(); }); };
    const rs = f.querySelector('[data-resend]'); if (rs) rs.onclick = () => act(rs, () => api('/api/onboarding/resend', { method: 'POST', body: { channel: ch } }), t('A new code was sent.'));
  }
  const pr = $('#pr-f', root);
  if (pr) {
    pr.addEventListener('change', () => { const d = formData(pr); delete d.taxId; saveDraft(3, { profile: d }); });
    pr.onsubmit = (e) => { e.preventDefault(); act(pr.querySelector('button'), async () => {
      const d = formData(pr);
      if (d.h2_firstName) d.holder2 = { firstName: d.h2_firstName, lastName: d.h2_lastName, dob: d.h2_dob, nationality: d.h2_nationality };
      if (d.co_name) d.company = { name: d.co_name, regNo: d.co_regNo, country: d.co_country, ubos: d.co_ubos.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [name, pct] = l.split(','); return { name: name.trim(), pct: parseFloat(pct) || null }; }) };
      await api('/api/onboarding/profile', { method: 'POST', body: d }); reload();
    }); };
  }
  const ap = $('#ap-f', root);
  if (ap) ap.onsubmit = (e) => { e.preventDefault(); act(ap.querySelector('button'), async () => {
    const r = await api('/api/onboarding/appropriateness', { method: 'POST', body: { answers: formData(ap) } });
    toast(r.passed ? t('Passed: {s} of {n} correct.', { s: r.score, n: r.total }) : t('Score {s} of {n}.', { s: r.score, n: r.total }), r.passed ? 'ok' : 'warn'); reload();
  }); };
  const df = $('#doc-f', root);
  if (df) df.onsubmit = (e) => { e.preventDefault(); act(df.querySelector('button'), async () => {
    const file = df.file.files[0]; if (!file) return;
    if (file.size > 8 * 1024 * 1024) throw Object.assign(new Error('TOO_LARGE'), { code: 'TOO_LARGE' });
    const kind = df.kind.value; const dt = df.date.value;
    const r = await api('/api/onboarding/documents', { method: 'POST', body: { kind, filename: file.name, mime: file.type, dataB64: await fileToB64(file), idNumber: df.idNumber.value || undefined,
      expiresOn: ['id', 'joint_id', 'ubo_id'].includes(kind) ? dt || undefined : undefined, issuedOn: ['poa', 'joint_poa'].includes(kind) ? dt || undefined : undefined } });
    toast(r.result === 'pass' ? t('Document accepted.') : r.result === 'refer' ? t('Document received. Compliance will review it.') : t('Document rejected') + ': ' + t(r.reason || ''), r.result === 'reject' ? 'err' : 'ok', 7000);
    go('#/onboarding?step=5');
  }); };
  const ac = $('#ac-f', root);
  if (ac) {
    const upd = () => { const isl = ac.type.value === 'islamic'; $('#isl', root).hidden = !isl; $('#pricing-f', root).hidden = !isl; };
    ac.addEventListener('change', upd); upd();
    ac.onsubmit = (e) => { e.preventDefault(); act(ac.querySelector('button'), async () => { const b = formData(ac); b.islamicDeclaration = !!b.islamicDeclaration; if (b.type !== 'islamic') delete b.pricing; await api('/api/onboarding/account', { method: 'POST', body: b }); reload(); }); };
  }
  const ag = $('#ag-f', root);
  if (ag) ag.onsubmit = (e) => { e.preventDefault(); act(ag.querySelector('button'), async () => { const codes = $$('input[type=checkbox]:checked', ag).map((x) => x.name); await api('/api/onboarding/agreements', { method: 'POST', body: { codes } }); reload(); }); };
  const sb = $('#submit-app', root);
  if (sb) sb.onclick = () => act(sb, async () => { const r = await api('/api/onboarding/submit', { method: 'POST', body: {} }); await refreshMe(); toast(r.kycStatus === 'approved' ? t('Approved. Welcome to ZeroSevenMarkets!') : t('Submitted. We will notify you soon.'), 'ok', 7000); reload(); });
  // poll while waiting for approval
  if ($('#step', root)?.dataset.step === '8') { const iv = setInterval(async () => { const st = await api('/api/onboarding').catch(() => null); if (st && st.kycStatus === 'approved') { clearInterval(iv); await refreshMe(); reload(); } }, 15000); onLeave(() => clearInterval(iv)); }
}

// ---------- security: 2FA, devices, password ----------
route('/security', async () => {
  const devs = await api('/api/auth/devices');
  return html`<div class="wrap" style="margin:28px auto;max-width:860px"><h1>${t('Security')}</h1>
    <div class="card"><h3>${t('Two-factor authentication')}</h3>${S.me.user.totpEnabled ? html`<p>${badge('active')} ${t('Your account is protected with an authenticator app.')}</p>` : html`<p>${t('Not set up. You need it to trade on live accounts, deposit and withdraw.')}</p><button class="btn gold" id="tf-on">${t('Set up now')}</button>`}</div>
    <div class="card" style="margin-top:16px"><h3>${t('Devices')}</h3>${table([{ label: t('Device'), render: (d) => html`${d.label || t('Browser')} ${d.current ? html`<span class="badge ok">${t('this device')}</span>` : ''}` },
      { label: t('Verified'), render: (d) => (d.verified ? t('Yes') : t('No')) }, { label: t('Last seen'), render: (d) => fmt.dt(d.last_seen) },
      { label: '', render: (d) => (d.revoked ? badge('revoked') : d.current ? '' : html`<button class="btn xs ghost" data-revoke="${d.id}">${t('Sign out device')}</button>`) }], devs)}</div>
    ${S.me.user.hasPassword ? html`<div class="card" style="margin-top:16px"><h3>${t('Change password')}</h3><form id="pw-f" class="grid3"><div class="f"><label>${t('Current password')}</label><input name="oldPassword" type="password" required autocomplete="current-password"></div>
      <div class="f"><label>${t('New password')}</label><input name="newPassword" type="password" required minlength="10" autocomplete="new-password"></div><div class="f" style="align-self:end"><button class="btn">${t('Change password')}</button></div></form></div>` : ''}
    <p class="small muted" style="margin-top:12px">${t('For your security you are logged out after 30 minutes without activity.')}</p></div>`;
}, { auth: true });
afterRender.push((path, root) => {
  if (path !== '/security') return;
  const on = $('#tf-on', root); if (on) on.onclick = () => twofaSetup(() => go('#/security'));
  for (const b of $$('[data-revoke]', root)) b.onclick = () => act(b, () => with2fa(() => api(`/api/auth/devices/${b.dataset.revoke}/revoke`, { method: 'POST', body: {} })), t('Device signed out.')).then(() => go('#/security'));
  const pw = $('#pw-f', root); if (pw) pw.onsubmit = (e) => { e.preventDefault(); act(pw.querySelector('button'), () => with2fa(() => api('/api/auth/password', { method: 'POST', body: formData(pw) })), t('Password changed.')).then(() => pw.reset()); };
});

// ---------- notifications (SRV-09) ----------
route('/notifications', async () => {
  const list = await api('/api/notifications');
  api('/api/notifications/read', { method: 'POST', body: {} }).then(() => { S.unread = 0; }).catch(() => {});
  return html`<div class="wrap" style="margin:28px auto;max-width:860px"><h1>${t('Notifications')}</h1><div class="card">${list.length ? list.map((n) => html`<div style="padding:10px 0;border-bottom:1px solid var(--line)">
    <div class="row between"><b>${L(n.title)}</b><span class="small muted">${fmt.dt(n.created_at)}</span></div><div>${L(n.body)}</div>${n.read ? '' : html`<span class="badge warn">${t('new')}</span>`}</div>`) : html`<p class="muted">${t('Nothing to show yet.')}</p>`}</div></div>`;
}, { auth: true });

// ---------- dev helpers: simulated outbox and authenticator ----------
route('/dev', async () => {
  const out = await api('/api/dev/outbox').catch(() => []);
  return html`<div class="wrap" style="margin:28px auto"><h1>${t('Test environment helpers')}</h1><div class="note warn">${t('Only available when ZS_DEV is on. Not part of the production system.')}</div>
    <div class="card" style="margin-top:16px"><h3>${t('Authenticator code for a seeded user')}</h3><form id="dt-f" class="row"><input name="email" type="email" placeholder="layla.haddad@example.com" style="max-width:320px" required><button class="btn sm">${t('Show code')}</button><b id="dt-o" dir="ltr"></b></form></div>
    <div class="card" style="margin-top:16px"><h3>${t('Simulated e-mail and SMS outbox')}</h3>${table([{ label: t('Time'), render: (m) => fmt.time(m.created_at) }, { label: t('Channel'), key: 'channel' }, { label: t('To'), key: 'recipient' }, { label: t('Subject'), key: 'subject' }, { label: t('Message'), key: 'body' }], out)}</div></div>`;
});
afterRender.push((path, root) => {
  if (path !== '/dev') return;
  const f = $('#dt-f', root); if (f) f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { const r = await api('/api/dev/totp?email=' + encodeURIComponent(f.email.value)); $('#dt-o', root).textContent = r.code; }); };
});
