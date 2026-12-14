'use strict';
// End-to-end HTTP smoke test against a running demo server (npm run demo, then npm run smoke).
// Walks the main journeys over HTTP: website, onboarding, 2FA, PSP payment, trading, statements,
// withdrawals, back office (four-eyes, finance, compliance, dealing, reports) and the partner portal.
// Uses the demo seed's staff accounts and TOTP secrets. Run it on a freshly started server:
// registration and login rate limits are deliberately strict.
const C = require('../src/lib/crypto');
const BASE = process.env.ZS_URL || 'http://localhost:' + (process.env.PORT || 3070);
let fails = 0;
function jar() {
  const c = {};
  async function req(path, { method = 'GET', body, form, raw } = {}) {
    const headers = { 'x-zs': '1', cookie: Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; ') };
    let payload;
    if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(form).toString(); }
    const r = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' });
    for (const sc of r.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); c[kv.slice(0, i)] = kv.slice(i + 1); }
    if (raw) return r;
    const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; }
    return { status: r.status, j };
  }
  return req;
}
function ok(cond, msg, extra) { if (!cond) { fails++; console.log('FAIL', msg, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); } else console.log('ok  ', msg); }
const totpFor = (secret) => C.totp(secret, Date.now());

let coJar;
(async () => {
  const pub = jar();
  let r = await pub('/api/public/config'); ok(r.status === 200 && r.j.entity.licenceNo, 'config');
  r = await pub('/api/public/instruments'); ok(r.j.length === 61, 'instruments 61', r.j.length);
  r = await pub('/api/public/calc', { method: 'POST', body: { symbol: 'EURUSD', volume: 30, side: 'buy', currency: 'USD', group: 'standard', equity: 5000 } }); ok(r.status === 200 && r.j.margin > 0 && r.j.tiers.length === 3, 'calc 30 lots tiers', r.j);
  r = await pub('/api/chart/XAUUSD?tf=H1'); ok(r.j.bars && r.j.bars.length > 100, 'chart bars');
  r = await pub('/api/public/calendar'); ok(r.j.events.length > 0, 'calendar');
  r = await pub('/api/public/legal/client_agreement'); ok(r.j.code === 'client_agreement', 'legal doc');
  r = await pub('/api/public/content?kind=education'); ok(r.j.length > 0, 'education');
  r = await pub('/'); ok(typeof r.j === 'string' && r.j.includes('main.js'), 'index.html');
  for (const f of ['/js/main.js', '/js/core.js', '/css/app.css', '/img/logo.svg', '/img/banner-728x90-ar.svg']) { const x = await pub(f, { raw: true }); ok(x.status === 200, 'static ' + f); }
  r = await pub('/api/public/contact', { method: 'POST', body: { email: 'a@b.example', message: 'hello', name: 'X' } }); ok(r.j.ok, 'contact');
  r = await fetch(BASE + '/api/public/contact', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); ok(r.status === 403, 'csrf blocked');

  // restricted country registration blocked
  const bad = jar();
  r = await bad('/api/auth/register', { method: 'POST', body: { firstName: 'A', lastName: 'B', email: 'us@x.example', phone: '+12025550100', country: 'US', password: 'Password1234', acceptPrivacy: true } });
  ok(r.status === 422 && r.j.error === 'RESTRICTED_COUNTRY', 'US blocked');

  // demo in under a minute
  const demo = jar(); const t0 = Date.now();
  r = await demo('/api/auth/demo', { method: 'POST', body: { email: `demo${Date.now()}@x.example`, country: 'AE' } }); ok(r.j.ok && Date.now() - t0 < 60000, 'demo account');
  r = await demo('/api/trader/bootstrap'); const dacct = r.j.accounts[0]; ok(dacct && dacct.isDemo, 'demo bootstrap');
  r = await demo('/api/trader/preview', { method: 'POST', body: { accountId: dacct.id, symbol: 'EURUSD', side: 'buy', volume: 1 } }); ok(r.j.margin > 0, 'demo preview', r.j);
  r = await demo('/api/trader/orders', { method: 'POST', body: { accountId: dacct.id, clientKey: 'k' + Date.now(), symbol: 'EURUSD', side: 'buy', type: 'market', volume: 1 } }); ok(r.j.position, 'demo order filled', r.j);
  const dpos = r.j.position;
  r = await demo('/api/trader/state?accountId=' + dacct.id); ok(r.j.positions.length === 1, 'demo state');
  r = await demo(`/api/trader/positions/${dpos.id}/close`, { method: 'POST', body: { accountId: dacct.id, clientKey: 'c' + Date.now() } }); ok(r.j.deal, 'demo close', r.j);
  r = await demo('/api/trader/alerts', { method: 'POST', body: { symbol: 'EURUSD', cond: 'above', price: 2 } }); ok(r.j.id, 'alert');

  // live onboarding journey
  const cl = jar(); const email = `sara${Date.now()}@x.example`;
  r = await cl('/api/auth/register', { method: 'POST', body: { firstName: 'Sara', lastName: 'Mansour', email, phone: '+971501234567', country: 'AE', password: 'Password1234', acceptPrivacy: true } }); ok(r.j.ok, 'register', r.j);
  r = await cl('/api/dev/outbox'); const codes = {};
  for (const m of r.j.filter((m) => m.recipient === email || m.recipient === '+971501234567')) { const c = (m.body.match(/\b(\d{6})\b/) || [])[1]; if (c && !codes[m.channel]) codes[m.channel] = c; }
  ok(codes.email && codes.sms, 'otp in outbox', codes);
  r = await cl('/api/onboarding/verify', { method: 'POST', body: { channel: 'email', code: codes.email } }); ok(r.j.emailVerified, 'verify email', r.j);
  r = await cl('/api/onboarding/verify', { method: 'POST', body: { channel: 'sms', code: codes.sms } }); ok(r.j.phoneVerified, 'verify sms', r.j);
  r = await cl('/api/onboarding/profile', { method: 'POST', body: { dob: '1990-05-01', address: '1 Sheikh Zayed Rd', city: 'Dubai', postcode: '00000', nationality: 'AE', taxResidency: 'AE', employment: 'employed', incomeBand: '50,000–100,000', netWorthBand: '50,000–250,000', sourceOfFunds: 'salary', expectedActivity: '5,000–25,000' } }); ok(r.j.profileDone, 'profile', r.j);
  r = await cl('/api/onboarding'); const qs = r.j.questions;
  // answer using the server-side correct answers via the module
  const { QUESTIONS } = require('c:/Users/Kalee/MENA Markets/zeroseven-markets/src/domain/clients.js');
  const answers = Object.fromEntries(QUESTIONS.map((q) => [q.id, q.c])); answers.e1 = 2; answers.e2 = 0;
  r = await cl('/api/onboarding/appropriateness', { method: 'POST', body: { answers } }); ok(r.j.passed, 'appropriateness', r.j);
  const png = Buffer.alloc(5000, 7).toString('base64');
  r = await cl('/api/onboarding/documents', { method: 'POST', body: { kind: 'id', filename: 'passport.jpg', mime: 'image/jpeg', dataB64: png, idNumber: 'P1234567', expiresOn: '2030-01-01' } }); ok(r.j.result === 'pass', 'upload id', r.j);
  r = await cl('/api/onboarding/documents', { method: 'POST', body: { kind: 'poa', filename: 'bill.pdf', mime: 'application/pdf', dataB64: png, issuedOn: '2026-11-20' } }); ok(r.j.result === 'pass', 'upload poa', r.j);
  r = await cl('/api/onboarding/account', { method: 'POST', body: { type: 'standard', currency: 'USD', maxLeverage: 500 } }); ok(r.j.type === 'standard', 'choose account', r.j);
  r = await cl('/api/onboarding/agreements', { method: 'POST', body: { codes: ['client_agreement', 'risk_disclosure', 'execution_policy', 'conflicts', 'complaints'] } }); ok(r.j.accepted, 'agreements', r.j);
  r = await cl('/api/onboarding/submit', { method: 'POST', body: {} }); ok(r.j.kycStatus === 'approved', 'auto-approved', r.j);
  r = await cl('/api/portal/summary'); const live = r.j.accounts.find((a) => !a.isDemo); ok(live, 'live account created', r.j);
  // 2FA
  r = await cl('/api/portal/deposit', { method: 'POST', body: { accountId: live.id, method: 'card', amount: 1000, idemKey: 'x1' } }); ok(r.status === 401, 'deposit needs 2FA', r.j);
  r = await cl('/api/auth/2fa/setup', { method: 'POST', body: {} }); const secret = r.j.secret; ok(secret, '2fa setup');
  r = await cl('/api/auth/2fa/enable', { method: 'POST', body: { code: totpFor(secret) } }); ok(r.j.ok, '2fa enable', r.j);
  r = await cl('/api/portal/deposit', { method: 'POST', body: { accountId: live.id, method: 'card', amount: 50, idemKey: 'x0' } }); ok(r.j.error === 'BELOW_MINIMUM_DEPOSIT', 'min deposit enforced', r.j);
  r = await cl('/api/portal/deposit', { method: 'POST', body: { accountId: live.id, method: 'card', amount: 1000, idemKey: 'x1' } }); ok(r.j.redirect, 'deposit redirect', r.j);
  const page = await cl(r.j.redirect); ok(String(page.j).includes('Card number'), 'psp page', [r.j.redirect, page.status, String(page.j).replace(/<style>[\s\S]*?<\/style>/,'').slice(0,900)]);
  r = await cl(r.j.redirect, { method: 'POST', form: { holder: 'Sara Mansour', pan: '4242424242424242', exp: '12/29', cvv: '123' } }); ok(String(r.j).includes('approved'), 'card paid');
  await new Promise((res) => setTimeout(res, 800));
  r = await cl('/api/portal/summary'); const bal = r.j.accounts.find((a) => a.id === live.id).balance; ok(bal === 1000, 'balance credited', bal);
  r = await cl('/api/portal/transactions'); ok(r.j[0].receiptNo, 'receipt no');
  const rc = await cl(`/api/portal/transactions/${r.j[0].id}/receipt`, { raw: true }); ok(rc.status === 200 && rc.headers.get('content-type') === 'application/pdf', 'receipt pdf');
  // trading
  r = await cl('/api/trader/orders', { method: 'POST', body: { accountId: live.id, clientKey: 'L' + Date.now(), symbol: 'XAUUSD', side: 'buy', type: 'market', volume: 0.1 } }); ok(r.j.error === 'RISK_WARNING_REQUIRED', 'risk warning before first trade', r.j);
  r = await cl('/api/portal/risk-ack', { method: 'POST', body: {} });
  const key = 'L' + Date.now();
  r = await cl('/api/trader/orders', { method: 'POST', body: { accountId: live.id, clientKey: key, symbol: 'XAUUSD', side: 'buy', type: 'market', volume: 0.1, sl: 1000 } }); ok(r.j.position, 'live order', r.j);
  const r2 = await cl('/api/trader/orders', { method: 'POST', body: { accountId: live.id, clientKey: key, symbol: 'XAUUSD', side: 'buy', type: 'market', volume: 0.1 } }); ok(r2.j.duplicate, 'idempotent duplicate', r2.j);
  r = await cl('/api/trader/state?accountId=' + live.id); ok(r.j.positions.length === 1, 'one position only');
  r = await cl('/api/trader/orders', { method: 'POST', body: { accountId: live.id, clientKey: 'P' + Date.now(), symbol: 'EURUSD', side: 'buy', type: 'limit', volume: 0.1, price: 0.5 } }); ok(r.j.order && r.j.order.status === 'pending', 'pending order', r.j);
  r = await cl(`/api/trader/orders/${r.j.order.id}?accountId=${live.id}`, { method: 'DELETE', body: { accountId: live.id } }); ok(r.j.ok, 'cancel order', r.j);
  r = await cl('/api/trader/history?accountId=' + live.id); ok(r.j.deals.length >= 1, 'history');
  r = await cl(`/api/portal/statement/${live.id}`); ok(r.j.reconciles === true, 'statement reconciles', r.j.reconciles);
  r = await cl('/api/portal/withdraw', { method: 'POST', body: { accountId: live.id, amount: 100, idemKey: 'w1' } }); ok(r.j.transaction && r.j.transaction.status === 'pending_approval', 'withdraw requested', r.j);
  const wdId = r.j.transaction && r.j.transaction.id;
  r = await cl('/api/portal/complaints', { method: 'POST', body: { subject: 'Slow', details: 'Test complaint' } }); ok(r.status === 200, 'complaint', r.j);
  r = await cl('/api/portal/tickets', { method: 'POST', body: { subject: 'Help', message: 'Question' } }); ok(r.j.id, 'ticket');
  r = await cl('/api/notifications'); ok(r.j.length > 0, 'notifications');

  // staff
  const st = jar();
  r = await st('/api/auth/login', { method: 'POST', body: { email: 'finance@zsm.example', password: 'Staff#2026zs' } }); ok(r.j.needTotp, 'staff login needs totp', r.j);
  r = await st('/api/bo/dashboard'); ok(r.status === 401, 'staff blocked without 2FA');
  r = await st('/api/auth/totp', { method: 'POST', body: { code: totpFor('JBSWY3DPEHPK3PXPFINAN234') } }); ok(r.j.ok, 'staff totp', r.j);
  r = await st('/api/bo/dashboard'); ok(r.j.revenue, 'bo dashboard', r.j);
  r = await st('/api/bo/finance/transactions'); ok(Array.isArray(r.j), 'finance tx');
  r = await st(`/api/bo/finance/withdrawals/${wdId}/approve`, { method: 'POST', body: {} });
  ok(r.status === 422 && r.j.error === 'OPEN_COMPLIANCE_CASE', 'rapid in/out withdrawal blocked by AML case', r.j);
  coJar = jar(); { const c0 = coJar;
    await c0('/api/auth/login', { method: 'POST', body: { email: 'compliance@zsm.example', password: 'Staff#2026zs' } });
    await c0('/api/auth/totp', { method: 'POST', body: { code: totpFor('JBSWY3DPEHPK3PXPCOMPL234') } });
    const cs = (await c0('/api/bo/cases')).j.find((c) => { try { return JSON.parse(c.details).txId === wdId; } catch { return c.details && c.details.txId === wdId; } });
    ok(cs, 'AML case found for withdrawal');
    r = await c0('/api/bo/cases/' + cs.id + '/resolve', { method: 'POST', body: { resolution: 'cleared', notes: 'Reviewed: own funds' } }); ok(r.j.ok, 'compliance clears case', r.j); }
  r = await st(`/api/bo/finance/withdrawals/${wdId}/approve`, { method: 'POST', body: {} }); ok(r.status === 200, 'approve withdrawal', r.j);
  r = await st('/api/bo/finance/recon/run', { method: 'POST', body: {} }); ok(r.status === 200, 'recon run', r.j && r.j.status);
  r = await st('/api/bo/finance/ledger'); ok(r.j.verify && r.j.verify.ok, 'ledger ok', r.j.verify);
  for (const n of ['management', 'funnel', 'best-execution', 'leverage', 'psp', 'ib', 'aml', 'complaints', 'islamic', 'exposure', 'archive']) { r = await st('/api/bo/reports/' + n); ok(r.status === 200, 'report ' + n, r.j); }
  r = await st('/api/bo/reports/trades.csv', { raw: true }); ok(r.status === 200, 'trades csv');
  r = await st('/api/bo/audit'); ok(r.status === 403, 'finance cannot see audit');
  const co = coJar;
  r = await co('/api/bo/cases'); ok(Array.isArray(r.j) && r.j.length > 0, 'compliance cases', r.j.length);
  r = await co('/api/bo/clients?q=layla'); ok(r.j.length === 1, 'client search'); const lid = r.j[0] && r.j[0].id;
  r = await co('/api/bo/clients/' + lid); ok(r.j.documents && r.j.kyc, 'client 360 compliance');
  if (r.j.documents && r.j.documents[0]) { const d = await co('/api/bo/documents/' + r.j.documents[0].id, { raw: true }); ok(d.status === 200, 'view document'); }
  r = await co('/api/bo/audit/verify'); ok(r.j.ok, 'audit chain', r.j);
  r = await co('/api/bo/partners'); ok(r.j.length >= 2, 'partners');
  r = await co('/api/bo/complaints'); ok(r.j.length >= 1, 'complaints list');
  const dl = jar();
  await dl('/api/auth/login', { method: 'POST', body: { email: 'dealer@zsm.example', password: 'Staff#2026zs' } });
  await dl('/api/auth/totp', { method: 'POST', body: { code: totpFor('JBSWY3DPEHPK3PXPDEALR234') } });
  r = await dl('/api/bo/dealing'); ok(r.j.exposure, 'dealing', r.j);
  r = await dl('/api/bo/instruments'); ok(r.j.instruments.length === 61, 'bo instruments');
  r = await dl('/api/bo/changes', { method: 'POST', body: { kind: 'volatility_window', payload: { title: 'Test', symbols: ['XAUUSD'], max_leverage: 100 }, reason: 'drill' } }); ok(r.status === 200, 'change request', r.j);
  const crId = r.j.id;
  r = await dl(`/api/bo/changes/${crId}/approve`, { method: 'POST', body: {} }); ok(r.j.error === 'FOUR_EYES_SAME_USER', 'four eyes enforced', r.j);
  const dl2 = jar();
  await dl2('/api/auth/login', { method: 'POST', body: { email: 'dealer2@zsm.example', password: 'Staff#2026zs' } });
  await dl2('/api/auth/totp', { method: 'POST', body: { code: totpFor('JBSWY3DPEHPK3PXPDEALS234') } });
  r = await dl2(`/api/bo/changes/${crId}/approve`, { method: 'POST', body: {} }); ok(r.status === 200, 'second approver', r.j);
  r = await cl('/api/trader/preview', { method: 'POST', body: { accountId: live.id, symbol: 'XAUUSD', side: 'buy', volume: 0.1 } }); ok(r.j.cap <= 100, 'volatility cap applied', r.j.cap);
  // partner
  const ib = jar();
  await ib('/api/auth/login', { method: 'POST', body: { email: 'ib.master@zsm.example', password: 'Trader#2026' } });
  await ib('/api/auth/totp', { method: 'POST', body: { code: totpFor('JBSWY3DPEHPK3PXPIBMAS234') } });
  r = await ib('/api/partner/dashboard'); ok(r.j.partner && r.j.wallet > 0, 'partner dashboard', r.j);
  r = await ib('/api/partner/clients'); ok(r.j.length > 0 && r.j[0].name.includes('***'), 'masked clients', r.j[0]);
  r = await ib('/api/partner/commissions'); ok(r.j.recent.length > 0, 'commissions');
  r = await ib('/api/partner/tree'); ok(r.j.length >= 1, 'tree');
  r = await ib('/api/partner/links', { method: 'POST', body: { campaign: 'tiktok' } }); ok(r.j.code, 'new link', r.j);
  const ref = await pub('/r/' + r.j.code, { raw: true }); ok(ref.status === 302, 'referral redirect');
  const sp = await ib('/api/partner/statement/2026', { raw: true }); ok(sp.status === 200, 'partner statement pdf');
  r = await st('/api/bo/hard-rules'); ok(r.status === 200, 'hard rules endpoint');
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
})().catch((e) => { console.error(e); process.exit(1); }).then(() => { if (fails) process.exitCode = 1; });
