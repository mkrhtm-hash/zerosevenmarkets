'use strict';
// Back office API (section 14): compliance, dealing, finance, partners, reports, audit. Role-based (BO-06).
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { HttpError } = require('../lib/http');

module.exports = function (r, app, { STAFF }) {
  const R = {
    all: STAFF,
    comp: ['compliance', 'mlro', 'admin'],
    clients: ['support', 'compliance', 'mlro', 'finance', 'partnerships', 'dealer', 'admin'],
    deal: ['dealer', 'admin'],
    fin: ['finance', 'admin'],
    finComp: ['finance', 'compliance', 'mlro', 'admin'],
    part: ['partnerships', 'compliance', 'mlro', 'admin'],
    mgmt: ['admin', 'compliance', 'mlro', 'finance', 'dealer', 'partnerships'],
    support: ['support', 'compliance', 'mlro', 'admin']
  };
  const staff = (ctx) => ({ id: ctx.user.id, role: ctx.user.role });
  const range = (ctx, days = 1) => {
    const now = app.clock.now();
    const from = ctx.query.from ? Date.parse(ctx.query.from) : now - days * 86400000;
    const to = ctx.query.to ? Date.parse(ctx.query.to) + 86399999 : now;
    return [from, to];
  };
  const rows = (sql, p) => app.db.all(sql, p || {});

  // ---------- dashboard (BO-07) ----------
  r.get('/api/bo/dashboard', { roles: R.all }, (ctx) => {
    const [f, t] = range(ctx, 1);
    const m = app.reports.management(f, t);
    const recon = app.db.get("SELECT id, run_date, status, created_at, signed_off_by FROM reconciliations WHERE kind='client_money' ORDER BY id DESC LIMIT 1");
    return { ...m, recon, role: ctx.user.role, queue: rows("SELECT kind, queue, COUNT(*) n FROM cases WHERE status='open' GROUP BY kind, queue") };
  });

  // ---------- compliance queue (BO-01) ----------
  r.get('/api/bo/cases', { roles: R.all }, (ctx) => {
    const st = ctx.query.status || 'open';
    const allowed = { support: [], compliance: ['compliance'], mlro: ['compliance', 'mlro'], finance: ['finance'], dealer: [], partnerships: [], admin: ['compliance', 'mlro', 'finance'] }[ctx.user.role] || [];
    if (!allowed.length) return [];
    return rows(`SELECT cs.*, c.first_name, c.last_name, c.country, c.risk_rating FROM cases cs LEFT JOIN clients c ON c.id=cs.client_id
      WHERE cs.status=@s AND cs.queue IN (${allowed.map((q) => `'${q}'`).join(',')}) ORDER BY CASE cs.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, cs.id DESC LIMIT 300`, { s: st })
      .map((x) => ({ ...x, details: JSON.parse(x.details || '{}'), overdue: x.status === 'open' && x.due_at < app.clock.now() }));
  });
  r.post('/api/bo/cases/:id/resolve', { roles: [...R.comp, 'finance'] }, (ctx) => { app.compliance.resolveCase(+ctx.params.id, ctx.body, staff(ctx)); return { ok: true }; });
  r.post('/api/bo/clients/:id/approve', { roles: R.comp }, (ctx) => app.clients.approve(+ctx.params.id, ctx.user.id, 'manual', ctx.user.role));
  r.post('/api/bo/clients/:id/reject', { roles: R.comp }, (ctx) => { app.clients.reject(+ctx.params.id, ctx.user.id, ctx.body.reason || 'Not approved', ctx.user.role); return { ok: true }; });
  r.post('/api/bo/clients/:id/request-info', { roles: R.comp }, (ctx) => { app.clients.requestInfo(+ctx.params.id, ctx.user.id, ctx.body.message || 'Please upload a clearer document.', ctx.user.role); return { ok: true }; });
  r.post('/api/bo/clients/:id/edd', { roles: R.comp }, (ctx) => {
    const c = app.clients.get(+ctx.params.id); if (!c) throw new HttpError(404, 'NOT_FOUND');
    const cur = JSON.parse(c.edd_checklist || '{}');
    const next = { ...cur, ...ctx.body.checklist, updatedBy: ctx.user.id, updatedAt: app.clock.now() };
    app.db.run('UPDATE clients SET edd_checklist=@e WHERE id=@id', { e: next, id: c.id });
    app.audit.record({ actor: ctx.user.id, role: ctx.user.role, action: 'client.edd_updated', targetType: 'client', targetId: c.id, before: cur, after: next });
    return next;
  });
  r.post('/api/bo/clients/:id/rescreen', { roles: R.comp }, (ctx) => app.clients.screen(app.clients.get(+ctx.params.id), { daily: true }));
  r.post('/api/bo/clients/:id/linked-group', { roles: R.comp }, (ctx) => {
    app.db.run('UPDATE clients SET linked_group=@g WHERE id=@id', { g: ctx.body.group || null, id: +ctx.params.id });
    app.audit.record({ actor: ctx.user.id, role: ctx.user.role, action: 'client.linked_group', targetType: 'client', targetId: ctx.params.id, after: { group: ctx.body.group } });
    return { ok: true };
  });
  r.post('/api/bo/clients/:id/ib', { roles: ['partnerships', 'admin'] }, (ctx) => { app.ib.reassign(+ctx.params.id, ctx.body.partnerId ? +ctx.body.partnerId : null, staff(ctx), ctx.body.reason); return { ok: true }; });

  // ---------- client search and Client 360 (BO-05), filtered by role (BO-06) ----------
  r.get('/api/bo/clients', { roles: R.clients }, (ctx) => {
    const q = String(ctx.query.q || '').trim();
    const like = `%${q.toLowerCase()}%`;
    const kyc = ctx.query.kyc || null;
    return rows(`SELECT c.id, c.first_name, c.last_name, c.country, c.kyc_status, c.risk_rating, c.status, c.screening_status, c.ib_partner_id, c.created_at, c.account_kind, u.email,
      (SELECT GROUP_CONCAT(login) FROM trading_accounts a WHERE a.client_id=c.id) logins
      FROM clients c JOIN users u ON u.id=c.user_id
      WHERE (@q='' OR LOWER(c.first_name||' '||c.last_name) LIKE @like OR LOWER(u.email) LIKE @like OR u.phone LIKE @like
        OR EXISTS (SELECT 1 FROM trading_accounts a WHERE a.client_id=c.id AND CAST(a.login AS TEXT)=@q)
        OR EXISTS (SELECT 1 FROM partners p WHERE p.id=c.ib_partner_id AND (p.code=UPPER(@q) OR CAST(p.id AS TEXT)=@q)))
        AND (@kyc IS NULL OR c.kyc_status=@kyc) ORDER BY c.id DESC LIMIT 100`, { q, like, kyc });
  });
  r.get('/api/bo/clients/:id', { roles: R.clients }, (ctx) => {
    const id = +ctx.params.id; const role = ctx.user.role;
    const c = app.clients.get(id); if (!c) throw new HttpError(404, 'NOT_FOUND');
    app.compliance.logAccess(staff(ctx), id, 'client360');
    const u = app.auth.user(c.user_id);
    const sees = (sec) => ({
      kyc: ['compliance', 'mlro', 'admin'], docs: ['compliance', 'mlro', 'admin'], funding: ['finance', 'compliance', 'mlro', 'admin', 'support'],
      trading: ['dealer', 'compliance', 'mlro', 'admin', 'support', 'finance'], ib: ['partnerships', 'compliance', 'mlro', 'admin'], cases: ['compliance', 'mlro', 'admin', 'finance'],
      complaints: ['compliance', 'mlro', 'admin', 'support'], personal: ['compliance', 'mlro', 'admin', 'support', 'finance']
    }[sec] || []).includes(role);
    const out = {
      profile: { id: c.id, name: `${c.first_name} ${c.last_name}`, kind: c.account_kind, country: c.country, status: c.status, kycStatus: c.kyc_status, riskRating: c.risk_rating,
        screening: c.screening_status, createdAt: c.created_at, approvedAt: c.approved_at, partnerId: c.ib_partner_id, channel: c.channel, linkedGroup: c.linked_group, frozen: c.frozen_cents / 100 },
      accounts: rows('SELECT * FROM trading_accounts WHERE client_id=@c', { c: id }).map((a) => { const m = app.engine.accounts.get(a.id); const s = m ? app.engine.state(m) : {}; return { ...a, balance: s.balance, equity: s.equity, marginLevel: s.marginLevel }; })
    };
    if (sees('personal')) Object.assign(out.profile, { email: u.email, phone: u.phone, dob: c.dob, address: `${c.address || ''}, ${c.city || ''} ${c.postcode || ''}`, nationality: c.nationality, taxResidency: c.tax_residency });
    if (sees('kyc')) out.kyc = { employment: c.employment, income: c.income_band, netWorth: c.net_worth_band, sourceOfFunds: c.source_of_funds, expectedActivity: c.expected_activity, approp: { status: c.approp_status, score: c.approp_score },
      edd: { status: c.edd_status, checklist: JSON.parse(c.edd_checklist || '{}') }, extra: JSON.parse(c.extra || '{}'), screenings: rows('SELECT * FROM screenings WHERE client_id=@c ORDER BY id DESC LIMIT 20', { c: id }),
      acceptances: rows('SELECT doc_code, version, accepted_at FROM acceptances WHERE user_id=@u ORDER BY id', { u: c.user_id }) };
    if (sees('docs')) out.documents = rows('SELECT id, kind, filename, mime, size, status, vendor_result, vendor_reason, issued_on, uploaded_at FROM documents WHERE client_id=@c ORDER BY id DESC', { c: id });
    if (sees('funding')) out.transactions = rows('SELECT * FROM transactions WHERE client_id=@c ORDER BY id DESC LIMIT 50', { c: id }).map((t) => app.payments.publicTx(t));
    if (sees('trading')) out.trades = rows('SELECT * FROM deals WHERE client_id=@c ORDER BY id DESC LIMIT 50', { c: id });
    if (sees('cases')) out.cases = rows('SELECT * FROM cases WHERE client_id=@c ORDER BY id DESC', { c: id }).map((x) => ({ ...x, details: JSON.parse(x.details || '{}') }));
    if (sees('complaints')) out.complaints = rows('SELECT * FROM complaints WHERE client_id=@c ORDER BY id DESC', { c: id });
    if (sees('ib') && c.ib_partner_id) out.ib = app.ib.get(c.ib_partner_id);
    out.visibleSections = ['kyc', 'docs', 'funding', 'trading', 'ib', 'cases', 'complaints', 'personal'].filter(sees);
    return out;
  });
  // Decrypted ID document view: compliance only, every access logged.
  r.get('/api/bo/documents/:id', { roles: R.comp }, (ctx) => {
    const d = app.db.get('SELECT * FROM documents WHERE id=@id', { id: +ctx.params.id }); if (!d) throw new HttpError(404, 'NOT_FOUND');
    app.compliance.logAccess(staff(ctx), d.client_id, 'document:' + d.id);
    app.audit.record({ actor: ctx.user.id, role: ctx.user.role, action: 'document.viewed', targetType: 'document', targetId: d.id });
    return { __raw: true, body: app.clients.readDocument(d), headers: { 'Content-Type': d.mime, 'Content-Disposition': `inline; filename="doc-${d.id}"`, 'Cache-Control': 'no-store' } };
  });
  r.get('/api/bo/access-log', { roles: ['mlro', 'admin'] }, () => rows('SELECT l.*, u.email staff FROM data_access_log l JOIN users u ON u.id=l.staff_id ORDER BY l.id DESC LIMIT 200'));

  // ---------- dealing desk (BO-02, BO-03) ----------
  r.get('/api/bo/dealing', { roles: [...R.deal, 'mlro', 'compliance'] }, () => {
    const since = app.clock.now() - 86400000;
    return {
      exposure: app.engine.exposure(), atRisk: app.engine.accountsAtRisk().slice(0, 50),
      stopouts: rows('SELECT s.*, a.login FROM stopouts s JOIN trading_accounts a ON a.id=s.account_id WHERE s.at>@s ORDER BY s.id DESC LIMIT 100', { s: since }),
      largestPnl: rows("SELECT d.account_id, a.login, SUM(d.profit) pnl, COUNT(*) n FROM deals d JOIN trading_accounts a ON a.id=d.account_id WHERE d.is_demo=0 AND d.at>@s GROUP BY d.account_id ORDER BY ABS(pnl) DESC LIMIT 10", { s: since }),
      latency: app.reports.latency(), hubFlushMs: app.hub.lastFlushMs, connections: app.hub.clients.size, ticks: app.prices.ticks,
      windows: rows("SELECT * FROM market_windows WHERE kind='volatility' AND active=1"),
      upcomingNews: rows("SELECT * FROM economic_events WHERE impact='high' AND at BETWEEN @a AND @b ORDER BY at", { a: app.clock.now() - 3600000, b: app.clock.now() + 2 * 86400000 })
    };
  });
  r.get('/api/bo/instruments', { roles: R.all }, () => ({
    instruments: [...app.engine.instruments.values()].map((i) => ({ ...i, open: app.schedule.isOpen(i), cap: app.conditions.capFor(i) })),
    groups: [...app.engine.groups.values()], tiers: app.settings.json('leverage.exposureTiers'), equityTiers: app.settings.json('leverage.equityTiers'), windows: app.settings.json('leverage.windows')
  }));
  r.post('/api/bo/instruments/:symbol/dividend', { roles: R.deal }, (ctx) => ({ positions: app.engine.dividendAdjust(ctx.params.symbol, +ctx.body.points, ctx.user.id) }));
  // Price shock tool for risk drills (dealer only, audited).
  r.post('/api/bo/instruments/:symbol/shock', { roles: R.deal }, (ctx) => {
    const pct = +ctx.body.pct; if (!(Math.abs(pct) > 0 && Math.abs(pct) <= 20)) throw new HttpError(422, 'INVALID_PCT');
    app.engine.inst(ctx.params.symbol);
    const steps = 10; const f = Math.pow(1 + pct / 100, 1 / steps);
    for (let i = 0; i < steps; i++) setTimeout(() => app.feed.shock(ctx.params.symbol, f, app.onTick), i * 100);
    app.audit.record({ actor: ctx.user.id, role: ctx.user.role, action: 'drill.price_shock', targetType: 'instrument', targetId: ctx.params.symbol, after: { pct } });
    return { ok: true };
  });
  r.post('/api/bo/calendar', { roles: R.deal }, (ctx) => {
    const b = ctx.body; const at = Date.parse(b.at);
    if (!at || !b.ccy || !b.title_en) throw new HttpError(422, 'MISSING_FIELDS');
    app.db.run('INSERT INTO economic_events(at, ccy, title_en, title_ar, impact, consensus, previous) VALUES(@at,@c,@te,@ta,@i,@cs,@p)', { at, c: b.ccy, te: b.title_en, ta: b.title_ar || b.title_en, i: b.impact || 'high', cs: b.consensus || '', p: b.previous || '' });
    app.conditions.invalidate();
    app.audit.record({ actor: ctx.user.id, role: ctx.user.role, action: 'calendar.event_added', targetType: 'economic_event', after: b });
    return { ok: true };
  });

  // ---------- four-eyes change control ----------
  r.get('/api/bo/changes', { roles: R.all }, (ctx) => rows(`SELECT cr.*, u.email requester, d.email decider FROM change_requests cr LEFT JOIN users u ON u.id=cr.requested_by LEFT JOIN users d ON d.id=cr.decided_by
    WHERE (@s='all' OR cr.status=@s) ORDER BY cr.id DESC LIMIT 200`, { s: ctx.query.status || 'all' }).map((x) => ({ ...x, payload: JSON.parse(x.payload), before: JSON.parse(x.before || 'null') })));
  r.post('/api/bo/changes', { roles: R.all }, (ctx) => app.changes.request({ ...ctx.body, by: ctx.user.id, role: ctx.user.role }));
  r.post('/api/bo/changes/:id/approve', { roles: R.all }, (ctx) => app.changes.decide(+ctx.params.id, { approve: true, by: ctx.user.id, role: ctx.user.role, note: ctx.body.note }));
  r.post('/api/bo/changes/:id/reject', { roles: R.all }, (ctx) => app.changes.decide(+ctx.params.id, { approve: false, by: ctx.user.id, role: ctx.user.role, note: ctx.body.note }));

  // ---------- finance (BO-04) ----------
  r.get('/api/bo/finance/transactions', { roles: R.finComp }, (ctx) => {
    const st = ctx.query.status || 'open';
    const where = st === 'open' ? "t.status IN ('pending_approval','pending','held','processing')" : st === 'all' ? '1=1' : 't.status=@s';
    return rows(`SELECT t.*, c.first_name, c.last_name, c.risk_rating, p.code partner_code, a.login FROM transactions t LEFT JOIN clients c ON c.id=t.client_id LEFT JOIN partners p ON p.id=t.partner_id
      LEFT JOIN trading_accounts a ON a.id=t.account_id WHERE ${where} ORDER BY t.id DESC LIMIT 300`, { s: st })
      .map((t) => ({ ...app.payments.publicTx(t), client: t.first_name ? `${t.first_name} ${t.last_name}` : null, clientId: t.client_id, riskRating: t.risk_rating, partnerCode: t.partner_code, login: t.login,
        payerName: t.payer_name, psp: t.psp, pspRef: t.psp_ref, riskScore: t.risk_score, slaBreached: t.status === 'pending_approval' && t.sla_due < app.clock.now(),
        legs: t.direction.includes('withdrawal') ? rows('SELECT l.*, pi.label FROM payout_legs l LEFT JOIN payment_instruments pi ON pi.id=l.instrument_id WHERE tx_id=@t', { t: t.id }) : undefined }));
  });
  r.post('/api/bo/finance/withdrawals/:id/approve', { roles: R.fin }, (ctx) => app.payments.approveWithdrawal(+ctx.params.id, staff(ctx)));
  r.post('/api/bo/finance/withdrawals/:id/reject', { roles: R.fin }, (ctx) => app.payments.rejectWithdrawal(+ctx.params.id, staff(ctx), ctx.body.reason || 'Rejected by Finance'));
  r.post('/api/bo/finance/wires/:id/confirm', { roles: R.fin }, (ctx) => app.payments.confirmWire(+ctx.params.id, ctx.body, staff(ctx)));
  r.post('/api/bo/finance/held/:id/release', { roles: R.comp }, (ctx) => app.payments.releaseHeld(+ctx.params.id, true, staff(ctx)));
  r.post('/api/bo/finance/held/:id/return', { roles: R.comp }, (ctx) => app.payments.releaseHeld(+ctx.params.id, false, staff(ctx)));
  r.post('/api/bo/finance/chargeback/:txId', { roles: R.fin }, (ctx) => { app.psp.chargeback(+ctx.params.txId, ctx.body.reason); return { ok: true }; });
  r.post('/api/bo/finance/chargeback-case/:id/resolve', { roles: R.fin }, (ctx) => app.payments.resolveChargeback(+ctx.params.id, ctx.body.outcome === 'lost' ? 'lost' : 'won', staff(ctx)));
  r.post('/api/bo/finance/recon/run', { roles: R.fin }, () => { app.payments.settle(); return app.payments.reconcile(); });
  r.get('/api/bo/finance/recon', { roles: R.finComp }, () => rows("SELECT r.*, u.email signed_by FROM reconciliations r LEFT JOIN users u ON u.id=r.signed_off_by ORDER BY r.id DESC LIMIT 30").map((x) => ({ ...x, details: JSON.parse(x.details) })));
  r.post('/api/bo/finance/recon/:id/signoff', { roles: R.fin }, (ctx) => {
    app.db.run('UPDATE reconciliations SET signed_off_by=@u, signed_off_at=@at WHERE id=@id AND signed_off_by IS NULL', { u: ctx.user.id, at: app.clock.now(), id: +ctx.params.id });
    app.audit.record({ actor: ctx.user.id, role: ctx.user.role, action: 'recon.signed_off', targetType: 'reconciliation', targetId: ctx.params.id });
    return { ok: true };
  });
  r.post('/api/bo/finance/ib-posting/run', { roles: R.fin }, () => app.ib.postDaily(app.clock.now()));
  r.get('/api/bo/finance/bank-accounts', { roles: R.fin }, () => rows("SELECT pi.id, pi.client_id, pi.partner_id, pi.label, pi.holder_name, pi.verified, pi.created_at, c.first_name, c.last_name FROM payment_instruments pi LEFT JOIN clients c ON c.id=pi.client_id WHERE pi.kind='bank' ORDER BY pi.id DESC LIMIT 200"));
  r.post('/api/bo/finance/bank-accounts/:id/verify', { roles: R.fin }, (ctx) => {
    app.db.run('UPDATE payment_instruments SET verified=@v WHERE id=@id', { v: ctx.body.verified === false ? 0 : 1, id: +ctx.params.id });
    app.audit.record({ actor: ctx.user.id, role: ctx.user.role, action: 'bank_account.verified', targetType: 'payment_instrument', targetId: ctx.params.id, after: { verified: ctx.body.verified !== false } });
    return { ok: true };
  });
  r.get('/api/bo/finance/ledger', { roles: R.fin }, () => ({ verify: app.ledger.verify(), accounts: rows("SELECT account, currency, SUM(amount)/100.0 balance, COUNT(*) n FROM ledger_entries WHERE account NOT LIKE 'client:%' GROUP BY account, currency ORDER BY account") }));

  // ---------- partners ----------
  r.get('/api/bo/partners', { roles: R.part }, () => rows(`SELECT p.*, u.email, (SELECT COUNT(*) FROM clients c WHERE c.ib_partner_id=p.id) clients,
    (SELECT COUNT(*) FROM documents d WHERE d.partner_id=p.id) docs FROM partners p JOIN users u ON u.id=p.user_id ORDER BY p.id DESC`).map((p) => ({ ...p, wallet: app.ledger.balance('ibwallet:' + p.id, 'USD') / 100 })));
  r.post('/api/bo/partners/:id/approve', { roles: R.comp }, (ctx) => app.ib.approve(+ctx.params.id, staff(ctx)));
  r.post('/api/bo/partners/:id/reject', { roles: R.comp }, (ctx) => { app.ib.reject(+ctx.params.id, staff(ctx), ctx.body.reason || 'Not approved'); return { ok: true }; });
  r.post('/api/bo/partners/:id/terminate', { roles: [...R.comp, 'partnerships'] }, (ctx) => { app.ib.terminate(+ctx.params.id, staff(ctx), ctx.body.reason || 'Breach of IB agreement'); return { ok: true }; });
  r.post('/api/bo/partners/:id/overrides', { roles: ['partnerships', 'admin'] }, (ctx) => {
    const p = app.ib.get(+ctx.params.id); if (!p) throw new HttpError(404, 'NOT_FOUND');
    const ov = ctx.body.overrides || {};
    for (const [k, v] of Object.entries(ov)) if (!(+v >= 0) || +v > 50) throw new HttpError(422, 'INVALID_RATE', null, { key: k });
    if (ov.rawShare > app.config.ib.rawCommissionShareMaxPerLot) throw new HttpError(422, 'RAW_SHARE_TOO_HIGH');
    app.db.run('UPDATE partners SET overrides=@o WHERE id=@id', { o: ov, id: p.id });
    app.audit.record({ actor: ctx.user.id, role: ctx.user.role, action: 'partner.overrides', targetType: 'partner', targetId: p.id, before: JSON.parse(p.overrides || '{}'), after: ov });
    return { ok: true, effective: 'next trading day' };
  });

  // ---------- complaints and support ----------
  r.get('/api/bo/complaints', { roles: R.support }, () => app.compliance.complaintAgeing());
  r.post('/api/bo/complaints/:id/ack', { roles: R.support }, (ctx) => { app.compliance.ackComplaint(+ctx.params.id, staff(ctx)); return { ok: true }; });
  r.post('/api/bo/complaints/:id/resolve', { roles: R.comp }, (ctx) => { app.compliance.resolveComplaint(+ctx.params.id, ctx.body.outcome || 'Resolved', staff(ctx)); return { ok: true }; });
  r.get('/api/bo/tickets', { roles: R.support }, () => rows("SELECT t.*, u.email FROM tickets t LEFT JOIN users u ON u.id=t.user_id ORDER BY CASE t.status WHEN 'open' THEN 0 ELSE 1 END, t.id DESC LIMIT 200")
    .map((t) => ({ ...t, messages: rows('SELECT * FROM ticket_messages WHERE ticket_id=@t ORDER BY id', { t: t.id }) })));
  r.post('/api/bo/tickets/:id/reply', { roles: R.support }, (ctx) => {
    const t = app.db.get('SELECT * FROM tickets WHERE id=@id', { id: +ctx.params.id }); if (!t) throw new HttpError(404, 'NOT_FOUND');
    app.db.run('INSERT INTO ticket_messages(ticket_id, author_id, staff, body, at) VALUES(@t,@u,1,@b,@at)', { t: t.id, u: ctx.user.id, b: String(ctx.body.message || '').slice(0, 5000), at: app.clock.now() });
    app.db.run('UPDATE tickets SET status=@s, first_response_at=COALESCE(first_response_at,@at), resolved_at=CASE WHEN @s=\'resolved\' THEN @at ELSE resolved_at END WHERE id=@id', { s: ctx.body.resolve ? 'resolved' : 'answered', at: app.clock.now(), id: t.id });
    if (t.user_id) app.notifier.notify(t.user_id, 'support', { en: 'Support replied', ar: 'رد فريق الدعم' }, { en: `Ticket #${t.id}: ${t.subject}`, ar: `التذكرة رقم ${t.id}: ${t.subject}` });
    return { ok: true };
  });

  // ---------- reports (section 17) ----------
  r.get('/api/bo/reports/:name', { roles: R.mgmt }, (ctx) => {
    const n = ctx.params.name; const [f, t] = range(ctx, n === 'leverage' || n === 'islamic' ? 7 : 30);
    switch (n) {
      case 'management': return app.reports.management(f, t);
      case 'funnel': return app.reports.funnel(f, t, ctx.query.by);
      case 'best-execution': return app.reports.bestExecution(f, t);
      case 'leverage': return app.reports.leverageWeekly(f, t);
      case 'psp': return app.reports.pspPerformance(f, t);
      case 'ib': return app.reports.ibPerformance(f, t);
      case 'aml': return rows("SELECT kind, status, priority, COUNT(*) n FROM cases WHERE kind IN ('aml','sanctions','pep','chargeback') AND created_at BETWEEN @f AND @t GROUP BY kind, status, priority", { f, t });
      case 'complaints': return app.compliance.complaintAgeing();
      case 'islamic': return app.compliance.islamicMonitor(f);
      case 'exposure': return app.engine.exposure();
      case 'trades.csv': return { __raw: true, body: app.reports.tradeReportCsv(f, t), headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="trade-report.csv"' } };
      case 'archive': return fs.existsSync(app.reportsDir || '') ? fs.readdirSync(app.reportsDir).sort().reverse() : [];
      default: throw new HttpError(404, 'UNKNOWN_REPORT');
    }
  });

  // ---------- audit (REG-20) ----------
  r.get('/api/bo/audit', { roles: ['compliance', 'mlro', 'admin'] }, (ctx) => rows(`SELECT a.*, u.email actor FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id
    WHERE (@q='' OR a.action LIKE @like OR a.target_id=@q) ORDER BY a.id DESC LIMIT 300`, { q: String(ctx.query.q || ''), like: `%${ctx.query.q || ''}%` }));
  r.get('/api/bo/audit/verify', { roles: ['compliance', 'mlro', 'admin'] }, () => app.audit.verifyChain());
  r.get('/api/bo/jobs', { roles: ['admin', 'finance', 'dealer'] }, () => rows('SELECT * FROM job_runs ORDER BY id DESC LIMIT 100'));
  r.post('/api/bo/jobs/:name/run', { roles: ['admin'] }, (ctx) => ({ result: app.jobs.runNow(ctx.params.name) ?? null }));

  // ---------- staff administration ----------
  r.get('/api/bo/staff', { roles: ['admin'] }, () => rows(`SELECT id, role, email, name, status, totp_enabled, last_login_at FROM users WHERE role IN (${STAFF.map((s) => `'${s}'`).join(',')}) ORDER BY id`));
  r.post('/api/bo/staff', { roles: ['admin'] }, (ctx) => {
    const b = ctx.body; if (!STAFF.includes(b.role)) throw new HttpError(422, 'INVALID_ROLE');
    const id = app.auth.createUser({ role: b.role, email: b.email, name: b.name, password: b.password });
    app.audit.record({ actor: ctx.user.id, role: 'admin', action: 'staff.created', targetType: 'user', targetId: id, after: { role: b.role } });
    return { id };
  });
  r.post('/api/bo/staff/:id/status', { roles: ['admin'] }, (ctx) => {
    app.db.run('UPDATE users SET status=@s WHERE id=@id', { s: ctx.body.active ? 'active' : 'disabled', id: +ctx.params.id });
    app.audit.record({ actor: ctx.user.id, role: 'admin', action: 'staff.status', targetType: 'user', targetId: ctx.params.id, after: { active: !!ctx.body.active } });
    return { ok: true };
  });

  // ---------- hard-rules test report (section 16) ----------
  const reportFile = path.join(app.dataDir === ':memory:' ? process.cwd() : app.dataDir, 'hard-rules-report.json');
  let running = null;
  r.get('/api/bo/hard-rules', { roles: R.all }, () => ({ running: !!running, report: fs.existsSync(reportFile) ? JSON.parse(fs.readFileSync(reportFile, 'utf8')) : null }));
  r.post('/api/bo/hard-rules/run', { roles: ['admin', 'dealer', 'compliance', 'mlro'] }, (ctx) => {
    if (running) return { running: true };
    const root = path.join(__dirname, '..', '..');
    running = spawn(process.execPath, ['--test', '--test-concurrency=1', 'test/critical-rules.test.js'], { cwd: root, env: { ...process.env, ZS_REPORT_FILE: reportFile }, stdio: 'ignore' });
    running.on('exit', () => { running = null; });
    app.audit.record({ actor: ctx.user.id, role: ctx.user.role, action: 'hard_rules.run', targetType: 'system' });
    return { running: true };
  });
};
