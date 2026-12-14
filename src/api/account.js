'use strict';
// Auth, Open an Account onboarding, and the client portal.
const { HttpError, cookie } = require('../lib/http');
const C = require('../lib/crypto');

module.exports = function (r, app, { dev, STAFF }) {
  const sessionCookie = (ctx, tok) => ctx.setCookies.push(cookie('zs_sid', tok, { maxAge: app.config.session.absoluteHours * 3600 }));
  const client = (ctx) => { const c = app.clients.byUser(ctx.user.id); if (!c) throw new HttpError(404, 'NO_CLIENT_PROFILE'); return c; };
  const ownAcct = (ctx, id) => { const c = client(ctx); const a = app.engine.accounts.get(+id); if (!a || a.clientId !== c.id) throw new HttpError(404, 'ACCOUNT_NOT_FOUND'); return { c, a }; };
  const twofa = (ctx) => !!(ctx.sess && ctx.sess.twofa);

  // ---------------- auth ----------------
  r.post('/api/auth/register', (ctx) => {
    if (!app.rate.take('register:' + ctx.ip, 0.02, 5)) throw new HttpError(429, 'RATE_LIMIT');
    const b = ctx.body;
    const res = app.clients.register({ ...b, refCode: b.refCode || ctx.cookies.zs_ref || null, lang: b.lang || 'en' });
    sessionCookie(ctx, app.auth.startSession(res.userId, { deviceKey: ctx.devKey, ip: ctx.ip, ua: ctx.ua }));
    return { ok: true, clientId: res.clientId };
  });
  r.post('/api/auth/demo', (ctx) => {
    if (!app.rate.take('demo:' + ctx.ip, 0.05, 5)) throw new HttpError(429, 'RATE_LIMIT');
    const res = app.clients.createDemo(ctx.body);
    sessionCookie(ctx, app.auth.startSession(res.userId, { deviceKey: ctx.devKey, ip: ctx.ip, ua: ctx.ua }));
    return { ok: true, login: res.account.login, accountId: res.account.id };
  });
  r.post('/api/auth/login', (ctx) => {
    const res = app.auth.login({ email: ctx.body.email, password: ctx.body.password, deviceKey: ctx.devKey, ip: ctx.ip, ua: ctx.ua });
    sessionCookie(ctx, res.token);
    app.audit.record({ actor: res.user.id, role: res.user.role, action: 'user.login', targetType: 'user', targetId: res.user.id, ip: ctx.ip });
    return { needTotp: res.needTotp, mustSetup2fa: res.mustSetup2fa, role: res.user.role };
  });
  r.post('/api/auth/totp', { auth: true }, (ctx) => { app.auth.verifyTotp(ctx.sess, ctx.body.code); return { ok: true }; });
  r.post('/api/auth/logout', (ctx) => { if (ctx.cookies.zs_sid) app.auth.endSession(ctx.cookies.zs_sid); ctx.setCookies.push(cookie('zs_sid', '', { maxAge: 0 })); return { ok: true }; });
  r.get('/api/auth/me', (ctx) => {
    if (!ctx.user) return { user: null };
    const u = ctx.user; const c = app.clients.byUser(u.id); const p = app.ib.byUser(u.id);
    return {
      user: { id: u.id, role: u.role, email: u.email, name: u.name, lang: u.lang, totpEnabled: !!u.totp_enabled, isDemo: !!u.is_demo_user, staff: STAFF.includes(u.role), hasPassword: !!u.password_hash },
      twofa: twofa(ctx), client: c ? app.clients.status(c.id) : null,
      partner: p ? { id: p.id, status: p.status, code: p.code, plan: p.plan } : null,
      unread: app.db.get('SELECT COUNT(*) n FROM notifications WHERE user_id=@u AND read=0', { u: u.id }).n,
      reaccept: app.compliance.pendingReacceptance(u.id)
    };
  });
  r.post('/api/auth/2fa/setup', { auth: true }, (ctx) => app.auth.setupTotp(ctx.user.id));
  r.post('/api/auth/2fa/enable', { auth: true }, (ctx) => { app.auth.enableTotp(ctx.sess, ctx.body.code); return { ok: true }; });
  r.get('/api/auth/devices', { auth: true }, (ctx) => app.auth.devices(ctx.user.id).map((d) => ({ ...d, current: d.id === ctx.sess.device_id })));
  r.post('/api/auth/devices/:id/revoke', { twofa: true }, (ctx) => { app.auth.revokeDevice(ctx.user.id, +ctx.params.id); return { ok: true }; });
  r.post('/api/auth/password', { auth: true }, (ctx) => {
    if (ctx.user.password_hash && !twofa(ctx) && ctx.user.totp_enabled) throw new HttpError(401, 'TWO_FACTOR_REQUIRED');
    app.auth.changePassword(ctx.user.id, ctx.body.oldPassword, ctx.body.newPassword); return { ok: true };
  });
  r.post('/api/auth/lang', { auth: true }, (ctx) => { const l = ctx.body.lang === 'ar' ? 'ar' : 'en'; app.db.run('UPDATE users SET lang=@l WHERE id=@id', { l, id: ctx.user.id }); return { ok: true }; });

  if (dev) {
    // Development helpers (disabled with ZS_DEV=0): simulated e-mail/SMS outbox and authenticator codes for seeded users.
    r.get('/api/dev/outbox', (ctx) => app.db.all('SELECT * FROM outbox ORDER BY id DESC LIMIT 30'));
    r.get('/api/dev/totp', (ctx) => {
      const u = ctx.user || app.db.get('SELECT * FROM users WHERE email=@e', { e: String(ctx.query.email || '').toLowerCase() });
      if (!u || !u.totp_secret_enc) throw new HttpError(404, 'NO_TOTP');
      return { code: C.totp(C.decrypt(u.totp_secret_enc), app.clock.now()) };
    });
  }

  // ---------------- onboarding (section 7) ----------------
  r.get('/api/onboarding', { auth: true }, (ctx) => ({ ...app.clients.status(client(ctx).id), questions: app.clients.questions() }));
  r.post('/api/onboarding/resend', { auth: true }, (ctx) => { app.auth.sendOtp(ctx.user.id, ctx.body.channel === 'sms' ? 'sms' : 'email'); return { ok: true }; });
  r.post('/api/onboarding/verify', { auth: true }, (ctx) => app.clients.verifyContact(client(ctx), ctx.body.channel === 'sms' ? 'sms' : 'email', ctx.body.code));
  r.put('/api/onboarding/progress', { auth: true }, (ctx) => { app.clients.saveProgress(client(ctx), +ctx.body.step || 0, ctx.body.data || {}); return { ok: true }; });
  r.post('/api/onboarding/profile', { auth: true }, (ctx) => app.clients.saveProfile(client(ctx), ctx.body));
  r.post('/api/onboarding/appropriateness', { auth: true }, (ctx) => app.clients.answerAppropriateness(client(ctx), ctx.body.answers || {}));
  r.post('/api/onboarding/documents', { auth: true, bodyLimit: 12 * 1024 * 1024 }, (ctx) => app.clients.uploadDocument(client(ctx), ctx.body));
  r.post('/api/onboarding/account', { auth: true }, (ctx) => app.clients.chooseAccount(client(ctx), ctx.body));
  r.post('/api/onboarding/agreements', { auth: true }, (ctx) => app.clients.acceptAgreements(client(ctx), ctx.body.codes || [], ctx.ip));
  r.post('/api/onboarding/submit', { auth: true }, (ctx) => app.clients.submit(client(ctx)));

  // ---------------- portal ----------------
  const acctView = (a) => {
    const s = app.engine.state(a);
    const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
    return { id: a.id, login: a.login, type: a.type, group: a.group, currency: a.currency, isDemo: a.isDemo, maxLeverage: a.maxLeverage, status: a.status,
      equityTierLev: a.equityTierLev, pendingTier: a.pendingTier, positions: a.positions.size,
      balance: r2(s.balance), equity: r2(s.equity), usedMargin: r2(s.usedMargin), freeMargin: r2(s.freeMargin), marginLevel: r2(s.marginLevel), floating: r2(s.floating) };
  };
  r.get('/api/portal/summary', { auth: true }, (ctx) => {
    const c = client(ctx);
    const accts = [...(app.engine.clientAccounts.get(c.id) || [])].map((id) => app.engine.accounts.get(id)).filter(Boolean).map(acctView);
    return { client: app.clients.status(c.id), accounts: accts, frozen: c.frozen_cents / 100, reaccept: app.compliance.pendingReacceptance(ctx.user.id),
      maxLive: app.config.maxLiveAccountsPerProfile, choices: app.config.leverage.clientChoices };
  });
  r.post('/api/portal/accounts', { twofa: true }, (ctx) => acctView(app.engine.accounts.get(app.clients.createAccount(client(ctx), ctx.body).id)));
  r.post('/api/portal/accounts/demo', { auth: true }, (ctx) => {
    const c = client(ctx);
    const n = app.db.get('SELECT COUNT(*) n FROM trading_accounts WHERE client_id=@c AND is_demo=1', { c: c.id }).n;
    if (n >= 3) throw new HttpError(422, 'MAX_DEMO_ACCOUNTS');
    return acctView(app.engine.accounts.get(app.clients.createAccount(c, { maxLeverage: 500 }, { demo: true }).id));
  });
  r.post('/api/portal/accounts/:id/leverage', { auth: true }, (ctx) => {
    const { c, a } = ownAcct(ctx, ctx.params.id);
    if (!a.isDemo && !twofa(ctx)) throw new HttpError(401, 'TWO_FACTOR_REQUIRED');
    return app.clients.setLeverage(a.id, c, ctx.body.maxLeverage);
  });
  r.post('/api/portal/transfer', { twofa: true }, (ctx) => app.clients.transfer(client(ctx), ctx.body));
  r.get('/api/portal/cashier/methods', { auth: true }, (ctx) => {
    const c = client(ctx); const a = ctx.query.accountId ? ownAcct(ctx, ctx.query.accountId).a : null;
    return { methods: app.payments.methodsFor(c, a), limits: app.payments.limits(c), minWithdrawalUSD: app.config.payments.minWithdrawalUSD, bankAccounts: app.payments.bankAccounts(c.id),
      instruments: app.db.all("SELECT id, kind, label, verified FROM payment_instruments WHERE client_id=@c AND kind <> 'bank'", { c: c.id }) };
  });
  r.post('/api/portal/deposit', { twofa: true }, (ctx) => app.payments.initiateDeposit(client(ctx), ctx.body));
  r.post('/api/portal/withdraw', { twofa: true }, (ctx) => app.payments.requestWithdrawal(client(ctx), ctx.body));
  r.post('/api/portal/withdrawals/:id/cancel', { twofa: true }, (ctx) => {
    const c = client(ctx);
    const tx = app.db.get("SELECT * FROM transactions WHERE id=@id AND client_id=@c AND status='pending_approval'", { id: +ctx.params.id, c: c.id });
    if (!tx) throw new HttpError(404, 'NOT_FOUND');
    return app.payments.rejectWithdrawal(tx.id, { id: ctx.user.id, role: 'client' }, 'Cancelled by client');
  });
  r.get('/api/portal/bank-accounts', { auth: true }, (ctx) => app.payments.bankAccounts(client(ctx).id));
  r.post('/api/portal/bank-accounts', { twofa: true }, (ctx) => app.payments.addBankAccount(client(ctx), ctx.body));
  r.get('/api/portal/transactions', { auth: true }, (ctx) => {
    const c = client(ctx);
    return app.db.all('SELECT * FROM transactions WHERE client_id=@c ORDER BY id DESC LIMIT 200', { c: c.id }).map((t) => app.payments.publicTx(t));
  });
  r.get('/api/portal/transactions/:id/receipt', { auth: true }, (ctx) => {
    const c = client(ctx);
    const tx = app.db.get('SELECT * FROM transactions WHERE id=@id AND client_id=@c', { id: +ctx.params.id, c: c.id });
    if (!tx || !tx.receipt_no) throw new HttpError(404, 'NOT_FOUND');
    return { __raw: true, body: app.payments.receiptPdf(tx, `${c.first_name} ${c.last_name}`), headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="receipt-${tx.receipt_no}.pdf"` } };
  });
  r.get('/api/portal/statement/:id', { auth: true }, (ctx) => {
    const { c, a } = ownAcct(ctx, ctx.params.id);
    const now = app.clock.now();
    const from = ctx.query.from ? Date.parse(ctx.query.from) : Date.parse(new Date(now).toISOString().slice(0, 7) + '-01T00:00:00Z');
    const to = ctx.query.to ? Date.parse(ctx.query.to) + 86399999 : now;
    if (ctx.query.format === 'pdf') return { __raw: true, body: app.reports.statementPdf(a.id, from, to, `${c.first_name} ${c.last_name}`), headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="statement-${a.login}.pdf"` } };
    return app.reports.statement(a.id, from, to);
  });
  r.get('/api/portal/documents', { auth: true }, (ctx) => app.db.all('SELECT id, kind, filename, status, vendor_result, vendor_reason, uploaded_at FROM documents WHERE client_id=@c ORDER BY id DESC', { c: client(ctx).id }));
  r.post('/api/portal/legal/accept', { auth: true }, (ctx) => { app.acceptDocs(ctx.user.id, ctx.body.codes || [], ctx.ip); return { ok: true }; });
  r.post('/api/portal/risk-ack', { auth: true }, (ctx) => {
    const c = client(ctx);
    if (!c.risk_ack_at) app.db.run('UPDATE clients SET risk_ack_at=@at WHERE id=@id', { at: app.clock.now(), id: c.id });
    app.audit.record({ actor: ctx.user.id, role: 'client', action: 'client.risk_warning_acknowledged', targetType: 'client', targetId: c.id });
    return { ok: true };
  });
  r.post('/api/portal/islamic-declaration', { auth: true }, (ctx) => { const c = client(ctx); app.db.run('UPDATE clients SET islamic_declared_at=@at WHERE id=@id', { at: app.clock.now(), id: c.id }); return { ok: true }; });

  // notifications (SRV-09)
  r.get('/api/notifications', { auth: true }, (ctx) => app.db.all('SELECT * FROM notifications WHERE user_id=@u ORDER BY id DESC LIMIT 60', { u: ctx.user.id })
    .map((n) => ({ ...n, title: JSON.parse(n.title), body: JSON.parse(n.body), data: n.data ? JSON.parse(n.data) : null })));
  r.post('/api/notifications/read', { auth: true }, (ctx) => { app.db.run('UPDATE notifications SET read=1 WHERE user_id=@u', { u: ctx.user.id }); return { ok: true }; });

  // preferences: favourites, chart layouts, one-click (PLT-01, PLT-02, PLT-05)
  r.get('/api/prefs/:key', { auth: true }, (ctx) => { const p = app.db.get('SELECT value FROM prefs WHERE user_id=@u AND key=@k', { u: ctx.user.id, k: ctx.params.key }); return { value: p ? JSON.parse(p.value) : null }; });
  r.put('/api/prefs/:key', { auth: true }, (ctx) => {
    const v = JSON.stringify(ctx.body.value ?? null); if (v.length > 100000) throw new HttpError(413, 'TOO_LARGE');
    app.db.run('INSERT INTO prefs(user_id, key, value) VALUES(@u,@k,@v) ON CONFLICT(user_id, key) DO UPDATE SET value=@v', { u: ctx.user.id, k: ctx.params.key, v });
    return { ok: true };
  });

  // support tickets (SRV-03) and complaints (REG-16)
  r.get('/api/portal/tickets', { auth: true }, (ctx) => app.db.all('SELECT * FROM tickets WHERE user_id=@u ORDER BY id DESC', { u: ctx.user.id })
    .map((t) => ({ ...t, messages: app.db.all('SELECT id, staff, body, at FROM ticket_messages WHERE ticket_id=@t ORDER BY id', { t: t.id }) })));
  r.post('/api/portal/tickets', { auth: true }, (ctx) => {
    const b = ctx.body; if (!b.subject || !b.message) throw new HttpError(422, 'MISSING_FIELDS');
    const t = app.db.run('INSERT INTO tickets(user_id, subject, channel, lang, created_at) VALUES(@u,@s,\'portal\',@l,@at)', { u: ctx.user.id, s: String(b.subject).slice(0, 140), l: ctx.user.lang, at: app.clock.now() });
    app.db.run('INSERT INTO ticket_messages(ticket_id, author_id, staff, body, at) VALUES(@t,@u,0,@b,@at)', { t: Number(t.lastInsertRowid), u: ctx.user.id, b: String(b.message).slice(0, 5000), at: app.clock.now() });
    return { id: Number(t.lastInsertRowid) };
  });
  r.post('/api/portal/tickets/:id/messages', { auth: true }, (ctx) => {
    const t = app.db.get('SELECT * FROM tickets WHERE id=@id AND user_id=@u', { id: +ctx.params.id, u: ctx.user.id }); if (!t) throw new HttpError(404, 'NOT_FOUND');
    app.db.run('INSERT INTO ticket_messages(ticket_id, author_id, staff, body, at) VALUES(@t,@u,0,@b,@at)', { t: t.id, u: ctx.user.id, b: String(ctx.body.message || '').slice(0, 5000), at: app.clock.now() });
    app.db.run("UPDATE tickets SET status='open' WHERE id=@id", { id: t.id });
    return { ok: true };
  });
  r.get('/api/portal/complaints', { auth: true }, (ctx) => app.db.all('SELECT * FROM complaints WHERE user_id=@u ORDER BY id DESC', { u: ctx.user.id }));
  r.post('/api/portal/complaints', { auth: true }, (ctx) => app.compliance.fileComplaint(ctx.user, app.clients.byUser(ctx.user.id), ctx.body));
};
