'use strict';
// Partner (IB) portal API (section 13).
const { HttpError, cookie } = require('../lib/http');

module.exports = function (r, app) {
  const partner = (ctx, approved = true) => {
    const p = app.ib.byUser(ctx.user.id);
    if (!p) throw new HttpError(404, 'NO_PARTNER');
    if (approved && p.status !== 'approved') throw new HttpError(403, 'PARTNER_NOT_APPROVED');
    return p;
  };

  // Partner sign-up for people without a client profile.
  r.post('/api/partner/register', (ctx) => {
    if (!app.rate.take('register:' + ctx.ip, 0.02, 5)) throw new HttpError(429, 'RATE_LIMIT');
    const b = ctx.body;
    if (!b.name) throw new HttpError(422, 'NAME_REQUIRED');
    const p = app.db.tx(() => {
      const userId = app.auth.createUser({ role: 'ib', email: b.email, phone: b.phone, name: b.name, password: b.password, lang: b.lang || 'en' });
      app.acceptDocs(userId, ['privacy'], ctx.ip);
      return app.ib.apply(userId, b);
    });
    ctx.setCookies.push(cookie('zs_sid', app.auth.startSession(p.user_id, { deviceKey: ctx.devKey, ip: ctx.ip, ua: ctx.ua }), { maxAge: 12 * 3600 }));
    return { id: p.id, status: p.status };
  });
  r.post('/api/partner/apply', { auth: true }, (ctx) => app.ib.apply(ctx.user.id, ctx.body));
  r.get('/api/partner/status', { auth: true }, (ctx) => {
    const p = app.ib.byUser(ctx.user.id);
    return p ? { id: p.id, status: p.status, code: p.code, plan: p.plan, kind: p.kind, docs: app.db.all('SELECT id, kind, status, uploaded_at FROM documents WHERE partner_id=@p', { p: p.id }) } : null;
  });
  r.post('/api/partner/documents', { auth: true, bodyLimit: 12 * 1024 * 1024 }, (ctx) => {
    const p = partner(ctx, false);
    return app.clients.uploadDocument(null, { ...ctx.body, kind: ['partner_kyc', 'id', 'poa', 'company_registration', 'bank_proof'].includes(ctx.body.kind) ? ctx.body.kind : 'partner_kyc' }, p.id);
  });
  r.get('/api/partner/dashboard', { twofa: true }, (ctx) => app.ib.dashboard(partner(ctx)));
  r.get('/api/partner/clients', { twofa: true }, (ctx) => app.ib.clientsOf(partner(ctx)));
  r.get('/api/partner/commissions', { twofa: true }, (ctx) => app.ib.commissions(partner(ctx), { from: +ctx.query.from, to: +ctx.query.to }));
  r.get('/api/partner/tree', { twofa: true }, (ctx) => app.ib.tree(partner(ctx).id));
  r.get('/api/partner/payouts', { twofa: true }, (ctx) => app.ib.payouts(partner(ctx)));
  r.post('/api/partner/links', { twofa: true }, (ctx) => app.ib.createLink(partner(ctx), ctx.body.campaign));
  r.post('/api/partner/withdraw', { twofa: true }, (ctx) => app.payments.ibWithdraw(partner(ctx), ctx.body));
  r.post('/api/partner/bank-accounts', { twofa: true }, (ctx) => {
    const p = partner(ctx); const b = ctx.body;
    if (!b.bankName || !b.accountNumber || !b.holderName) throw new HttpError(422, 'MISSING_FIELDS');
    const C = require('../lib/crypto');
    app.db.run("INSERT INTO payment_instruments(partner_id, kind, psp, token, label, holder_name, details_enc, verified, created_at) VALUES(@p,'bank','swift',@t,@l,@h,@d,0,@at)",
      { p: p.id, t: C.token(10), l: `${b.bankName} •••• ${String(b.accountNumber).slice(-4)}`, h: b.holderName, d: C.encrypt(JSON.stringify(b)), at: app.clock.now() });
    return { ok: true };
  });
  r.get('/api/partner/statement/:year', { twofa: true }, (ctx) => {
    const p = partner(ctx);
    return { __raw: true, body: app.ib.statementPdf(p, +ctx.params.year || new Date().getUTCFullYear()), headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="partner-statement-${ctx.params.year}.pdf"` } };
  });
  // IB-10: Compliance-approved marketing materials carrying the mandatory risk warning.
  r.get('/api/partner/materials', { auth: true }, () => ([
    { id: 'banner-728x90', type: 'banner', size: '728x90', lang: 'en', file: '/img/banner-728x90-en.svg', approved: 'Compliance 2026-12-01' },
    { id: 'banner-728x90-ar', type: 'banner', size: '728x90', lang: 'ar', file: '/img/banner-728x90-ar.svg', approved: 'Compliance 2026-12-01' },
    { id: 'banner-300x250', type: 'banner', size: '300x250', lang: 'en', file: '/img/banner-300x250-en.svg', approved: 'Compliance 2026-12-01' },
    { id: 'banner-300x250-ar', type: 'banner', size: '300x250', lang: 'ar', file: '/img/banner-300x250-ar.svg', approved: 'Compliance 2026-12-01' },
    { id: 'landing-islamic', type: 'landing page', lang: 'en+ar', file: '/#/account-types', approved: 'Compliance 2026-12-01' }
  ]));
};
