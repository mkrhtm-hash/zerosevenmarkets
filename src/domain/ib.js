'use strict';
// Partnership and Introducing Broker programme (section 13).
const C = require('../lib/crypto');
const { HttpError } = require('../lib/http');
const { toCents } = require('./ledger');
const { serverParts, serverToMs } = require('../lib/clock');
const { PdfDoc } = require('../lib/pdf');

const T = (en, ar) => ({ en, ar });

class IB {
  constructor(app) { this.app = app; }
  get db() { return this.app.db; }
  now() { return this.app.clock.now(); }
  get(id) { return this.db.get('SELECT * FROM partners WHERE id=@id', { id }); }
  byUser(userId) { return this.db.get('SELECT * FROM partners WHERE user_id=@u', { u: userId }); }

  // IB-01: application with KYC, agreement acceptance and Compliance approval.
  apply(userId, { kind = 'individual', plan = 'ib', companyName, website, country, parentCode, acceptAgreement }) {
    if (this.byUser(userId)) throw new HttpError(409, 'ALREADY_APPLIED');
    if (!acceptAgreement) throw new HttpError(422, 'AGREEMENT_REQUIRED');
    if (!['individual', 'corporate'].includes(kind) || !['ib', 'cpa'].includes(plan)) throw new HttpError(422, 'INVALID_INPUT');
    if (kind === 'corporate' && !companyName) throw new HttpError(422, 'COMPANY_NAME_REQUIRED');
    country = String(country || '').toUpperCase();
    if (this.app.config.restrictedCountries.includes(country)) throw new HttpError(422, 'RESTRICTED_COUNTRY');
    let parent = null;
    if (parentCode) { const r = this.resolveCode(parentCode); if (!r) throw new HttpError(422, 'INVALID_REFERRAL_CODE'); parent = r.partner; }
    const u = this.app.auth.user(userId);
    const r = this.db.run(`INSERT INTO partners(user_id, kind, plan, parent_id, status, name, company_name, website, country, agreement_version, created_at)
      VALUES(@u,@k,@p,@par,'pending',@n,@cn,@w,@c,@v,@at)`,
    { u: userId, k: kind, p: plan, par: parent ? parent.id : null, n: u.name, cn: companyName || null, w: website || null, c: country, v: this.app.currentVersion('ib_agreement'), at: this.now() });
    const id = Number(r.lastInsertRowid);
    this.app.acceptDocs(userId, ['ib_agreement'], null);
    const hits = require('./clients').screenName(companyName ? `${companyName}` : u.name);
    this.app.compliance.openCase({ kind: 'ib_application', partnerId: id, queue: 'compliance', details: { kind, plan, country, screeningHits: hits.length } });
    return this.get(id);
  }
  approve(id, staff) {
    const p = this.get(id); if (!p || p.status !== 'pending') throw new HttpError(422, 'NOT_PENDING');
    const docs = this.db.get("SELECT COUNT(*) n FROM documents WHERE partner_id=@p AND status <> 'rejected'", { p: id }).n;
    if (!docs) throw new HttpError(422, 'PARTNER_KYC_REQUIRED');
    const code = this.newCode();
    this.db.tx(() => {
      this.db.run("UPDATE partners SET status='approved', kyc_status='approved', code=@c, approved_at=@at, approved_by=@by WHERE id=@id", { c: code, at: this.now(), by: staff.id, id });
      this.db.run("UPDATE users SET role=CASE WHEN role='client' THEN role ELSE 'ib' END WHERE id=@u", { u: p.user_id });
      this.db.run('INSERT INTO referral_links(partner_id, code, campaign, created_at) VALUES(@p,@c,@cm,@at)', { p: id, c: code, cm: 'default', at: this.now() });
      this.db.run("UPDATE cases SET status='resolved', resolution='approved', resolved_by=@by, resolved_at=@at WHERE partner_id=@p AND kind='ib_application' AND status='open'", { by: staff.id, at: this.now(), p: id });
      this.app.audit.record({ actor: staff.id, role: staff.role, action: 'partner.approved', targetType: 'partner', targetId: id });
    });
    this.app.notifier.notify(p.user_id, 'partner', T('Partner application approved', 'تمت الموافقة على طلب الشراكة'), T(`Your referral code is ${code}. Open the partner portal to get your links.`, `رمز الإحالة الخاص بك هو ${code}. افتح بوابة الشركاء للحصول على روابطك.`));
    return this.get(id);
  }
  reject(id, staff, reason) {
    this.db.run("UPDATE partners SET status='rejected' WHERE id=@id AND status='pending'", { id });
    this.db.run("UPDATE cases SET status='resolved', resolution=@r, resolved_by=@by, resolved_at=@at WHERE partner_id=@p AND kind='ib_application' AND status='open'", { r: 'rejected: ' + reason, by: staff.id, at: this.now(), p: id });
    this.app.audit.record({ actor: staff.id, role: staff.role, action: 'partner.rejected', targetType: 'partner', targetId: id, after: { reason } });
  }
  terminate(id, staff, reason) {
    this.db.run("UPDATE partners SET status='terminated', flags=@f WHERE id=@id", { f: JSON.stringify({ terminated: reason }), id });
    this.app.audit.record({ actor: staff.id, role: staff.role, action: 'partner.terminated', targetType: 'partner', targetId: id, after: { reason } });
  }
  newCode() { for (;;) { const c = 'ZS' + C.token(5).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6); if (c.length >= 6 && !this.db.get('SELECT 1 FROM referral_links WHERE code=@c', { c })) return c; } }

  // IB-02: referral links with campaign tags
  createLink(partner, campaign) {
    if (partner.status !== 'approved') throw new HttpError(422, 'PARTNER_NOT_APPROVED');
    const c = String(campaign || '').trim().replace(/[^\w-]/g, '').slice(0, 40);
    if (!c) throw new HttpError(422, 'CAMPAIGN_REQUIRED');
    const code = this.newCode();
    this.db.run('INSERT INTO referral_links(partner_id, code, campaign, created_at) VALUES(@p,@c,@cm,@at)', { p: partner.id, c: code, cm: c, at: this.now() });
    return this.db.get('SELECT * FROM referral_links WHERE code=@c', { c: code });
  }
  resolveCode(code) {
    const l = this.db.get('SELECT * FROM referral_links WHERE code=@c', { c: String(code).trim().toUpperCase() });
    if (!l) return null;
    const p = this.get(l.partner_id);
    if (!p || p.status !== 'approved') return null;
    return { partner: p, linkId: l.id, campaign: l.campaign };
  }
  click(code) { const r = this.db.run('UPDATE referral_links SET clicks=clicks+1 WHERE code=@c', { c: String(code).toUpperCase() }); return r.changes > 0; }
  // IB-03: reassignment only by Partnerships, audited.
  reassign(clientId, partnerId, staff, reason) {
    const c = this.app.clients.get(clientId); if (!c) throw new HttpError(404, 'NOT_FOUND');
    if (!reason) throw new HttpError(422, 'REASON_REQUIRED');
    if (partnerId) { const p = this.get(partnerId); if (!p || p.status !== 'approved') throw new HttpError(422, 'PARTNER_NOT_APPROVED'); }
    this.db.run('UPDATE clients SET ib_partner_id=@p WHERE id=@id', { p: partnerId || null, id: clientId });
    this.app.audit.record({ actor: staff.id, role: staff.role, action: 'client.ib_reassigned', targetType: 'client', targetId: clientId, before: { partner: c.ib_partner_id }, after: { partner: partnerId, reason } });
  }

  // Rebate rate per product and account type, with per-partner overrides (IB-05).
  rateFor(partner, rebateClass, accountType) {
    const plans = this.app.settings.json('ib.plans');
    const ov = JSON.parse(partner.overrides || '{}');
    let rate = ov[`${rebateClass}:${accountType}`] ?? ov[rebateClass] ?? plans.rates[`${rebateClass}:${accountType}`] ?? plans.rates[rebateClass] ?? 0;
    return +rate;
  }
  rawShare(partner) {
    const ov = JSON.parse(partner.overrides || '{}');
    return Math.min(+(ov.rawShare || 0), this.app.config.ib.rawCommissionShareMaxPerLot);
  }

  // IB-06/IB-07: accrue on closed trades only, exactly once per trade (unique deal+partner+kind).
  onDealClosed(deal, pos, acct) {
    const client = this.app.clients.get(acct.clientId);
    if (!client.ib_partner_id) return;
    const typeCfg = this.app.config.accountTypes[acct.type];
    if (!typeCfg || !typeCfg.ibEligible) return;
    const inst = this.app.engine.instruments.get(deal.symbol);
    const cfg = this.app.config.ib;
    let exclude = null;
    if (deal.hold_seconds < cfg.minHoldSeconds) exclude = 'HOLD_UNDER_2_MIN';
    else if (this.isWash(pos, acct, client)) exclude = 'WASH_TRADE';
    const shares = cfg.tierSharePct;
    let partner = this.get(client.ib_partner_id); let tier = 1;
    let baseRate = null;
    while (partner && tier <= shares.length) {
      if (tier > 1 && baseRate == null) break;
      if (partner.status === 'approved' && partner.plan === 'ib') {
        const own = this.rateFor(partner, inst.rebate_class, acct.type);
        if (tier === 1) baseRate = own;
        const rate = tier === 1 ? own : +(baseRate * shares[tier - 1] / 100).toFixed(4);
        let amount = toCents(rate * deal.volume);
        if (tier === 1 && acct.group.endsWith('raw')) amount += toCents(this.rawShare(partner) * deal.volume);
        this.db.run(`INSERT OR IGNORE INTO ib_commissions(partner_id, tier, kind, client_id, account_id, deal_id, symbol, rebate_class, lots, rate, amount_cents, status, exclude_reason, created_at)
          VALUES(@p,@t,'rebate',@c,@a,@d,@s,@rc,@l,@r,@amt,@st,@ex,@at)`,
        { p: partner.id, t: tier, c: client.id, a: acct.id, d: deal.id, s: deal.symbol, rc: inst.rebate_class, l: deal.volume, r: rate, amt: exclude ? 0 : amount, st: exclude ? 'excluded' : 'accrued', ex: exclude, at: this.now() });
      }
      if (!partner.parent_id) break;
      partner = this.get(partner.parent_id); tier++;
    }
  }
  isWash(pos, acct, client) {
    const w = this.app.config.ib.washWindowSeconds * 1000;
    const linked = this.db.all(`SELECT a.id FROM trading_accounts a JOIN clients c ON c.id=a.client_id
      WHERE a.id <> @a AND a.is_demo=0 AND (a.client_id=@c OR (c.linked_group IS NOT NULL AND c.linked_group=@g))`, { a: acct.id, c: client.id, g: client.linked_group });
    if (!linked.length) return false;
    const ids = linked.map((x) => x.id);
    const opp = this.db.all(`SELECT * FROM positions WHERE account_id IN (${ids.map(() => '?').join(',')}) AND symbol=? AND side<>? AND ABS(open_at-?)<=?`,
      [...ids, pos.symbol, pos.side, pos.open_at, w]);
    return opp.some((o) => Math.abs(o.initial_volume - pos.initial_volume) <= pos.initial_volume * 0.1);
  }
  // CPA affiliates: one-off payment per qualified client.
  checkCpa(clientId) {
    const c = this.app.clients.get(clientId);
    if (!c.ib_partner_id) return null;
    const p = this.get(c.ib_partner_id);
    if (!p || p.plan !== 'cpa' || p.status !== 'approved') return null;
    if (this.db.get('SELECT 1 FROM cpa_payouts WHERE client_id=@c', { c: clientId })) return null;
    const cfg = this.app.settings.json('ib.plans').cpa;
    const dep = this.db.all("SELECT amount_cents, currency FROM transactions WHERE client_id=@c AND direction='deposit' AND status='completed'", { c: clientId })
      .reduce((s, r) => s + this.app.prices.convert(r.amount_cents / 100, r.currency, 'USD'), 0);
    const lots = this.db.get("SELECT COALESCE(SUM(volume),0) l FROM deals WHERE client_id=@c AND entry='out' AND is_demo=0", { c: clientId }).l;
    if (dep < cfg.minDepositUSD || lots < cfg.minLots) return null;
    return this.db.tx(() => {
      const j = this.app.ledger.post({ kind: 'cpa', refType: 'client', refId: clientId, idemKey: 'cpa:' + clientId, lines: [
        { account: 'ibwallet:' + p.id, currency: 'USD', amount: toCents(cfg.amount) }, { account: 'expense:cpa', currency: 'USD', amount: -toCents(cfg.amount) }] });
      this.db.run('INSERT INTO cpa_payouts(client_id, partner_id, amount_cents, created_at, journal_id) VALUES(@c,@p,@a,@at,@j)', { c: clientId, p: p.id, a: toCents(cfg.amount), at: this.now(), j: j.id });
      this.app.notifier.notify(p.user_id, 'commission', T('CPA earned', 'تم كسب عمولة CPA'), T(`USD ${cfg.amount} for a new qualified client.`, `${cfg.amount} دولار مقابل عميل جديد مؤهل.`));
      return true;
    });
  }
  // IB-08: daily posting to the IB wallet (completes by 01:00 server time).
  postDaily(cutoff = this.now()) {
    const date = serverParts(cutoff, this.app.config.serverUtcOffsetHours).date;
    const rows = this.db.all("SELECT partner_id, SUM(amount_cents) s, COUNT(*) n FROM ib_commissions WHERE status='accrued' AND created_at < @c GROUP BY partner_id", { c: cutoff });
    let total = 0;
    for (const r of rows) {
      this.db.tx(() => {
        const ids = this.db.all("SELECT id FROM ib_commissions WHERE partner_id=@p AND status='accrued' AND created_at < @c", { p: r.partner_id, c: cutoff }).map((x) => x.id);
        const sum = this.db.get(`SELECT SUM(amount_cents) s FROM ib_commissions WHERE id IN (${ids.join(',')})`).s;
        const j = sum > 0 ? this.app.ledger.post({ kind: 'ib_rebate', refType: 'partner', refId: r.partner_id, memo: `IB commission ${date}`, idemKey: `ibpost:${r.partner_id}:${date}:${ids[0]}`, lines: [
          { account: 'ibwallet:' + r.partner_id, currency: 'USD', amount: sum }, { account: 'expense:ib_rebate', currency: 'USD', amount: -sum }] }) : { id: null };
        this.db.run(`UPDATE ib_commissions SET status='posted', posted_at=@at, journal_id=@j WHERE id IN (${ids.join(',')})`, { at: this.now(), j: j.id });
        total += sum;
        const p = this.get(r.partner_id);
        if (sum > 0) this.app.notifier.notify(p.user_id, 'commission', T('Commission posted', 'تم قيد العمولة'), T(`USD ${(sum / 100).toFixed(2)} added to your partner wallet.`, `تمت إضافة ${(sum / 100).toFixed(2)} دولار إلى محفظة الشريك.`));
      });
    }
    return { partners: rows.length, totalCents: total };
  }

  // ---- partner portal (IB-09) ----
  tree(partnerId, depth = 0) {
    const kids = this.db.all('SELECT id, name, company_name, status, code, created_at FROM partners WHERE parent_id=@p', { p: partnerId });
    return kids.map((k) => ({ ...k, children: depth < 3 ? this.tree(k.id, depth + 1) : [] }));
  }
  dashboard(partner) {
    const id = partner.id; const now = this.now();
    const sum = (sql, p = {}) => this.db.get(sql, { id, ...p });
    const clients = sum('SELECT COUNT(*) n FROM clients WHERE ib_partner_id=@id').n;
    const funded = sum("SELECT COUNT(DISTINCT client_id) n FROM transactions WHERE direction='deposit' AND status='completed' AND client_id IN (SELECT id FROM clients WHERE ib_partner_id=@id)").n;
    const lots30 = sum("SELECT COALESCE(SUM(lots),0) l FROM ib_commissions WHERE partner_id=@id AND tier=1 AND created_at>@s", { s: now - 30 * 86400000 }).l;
    const accrued = sum("SELECT COALESCE(SUM(amount_cents),0) s FROM ib_commissions WHERE partner_id=@id AND status='accrued'").s;
    const posted = sum("SELECT COALESCE(SUM(amount_cents),0) s FROM ib_commissions WHERE partner_id=@id AND status='posted'").s;
    const cpa = sum('SELECT COALESCE(SUM(amount_cents),0) s FROM cpa_payouts WHERE partner_id=@id').s;
    return {
      partner: { id, code: partner.code, plan: partner.plan, kind: partner.kind, status: partner.status, name: partner.name, company: partner.company_name, parentId: partner.parent_id },
      wallet: this.app.ledger.balance('ibwallet:' + id, 'USD') / 100,
      stats: { clients, funded, lots30: +lots30.toFixed(2), accrued: accrued / 100, posted: posted / 100, cpa: cpa / 100,
        subIbs: sum('SELECT COUNT(*) n FROM partners WHERE parent_id=@id').n },
      links: this.db.all(`SELECT l.*, (SELECT COUNT(*) FROM clients c WHERE c.ib_link_id=l.id) registrations,
        (SELECT COUNT(DISTINCT t.client_id) FROM transactions t JOIN clients c ON c.id=t.client_id WHERE c.ib_link_id=l.id AND t.direction='deposit' AND t.status='completed') funded
        FROM referral_links l WHERE partner_id=@id ORDER BY id`, { id }),
      rates: this.app.settings.json('ib.plans').rates, overrides: JSON.parse(partner.overrides || '{}')
    };
  }
  clientsOf(partner) {
    // IB-09: client names masked
    return this.db.all(`SELECT c.id, c.first_name, c.last_name, c.country, c.kyc_status, c.created_at, l.campaign,
      (SELECT COALESCE(SUM(volume),0) FROM deals d WHERE d.client_id=c.id AND d.entry='out' AND d.is_demo=0) lots,
      (SELECT COUNT(*) FROM transactions t WHERE t.client_id=c.id AND t.direction='deposit' AND t.status='completed') deposits
      FROM clients c LEFT JOIN referral_links l ON l.id=c.ib_link_id WHERE c.ib_partner_id=@p ORDER BY c.id DESC`, { p: partner.id })
      .map((c) => ({ id: c.id, name: `${(c.first_name || '?')[0]}*** ${(c.last_name || '?')[0]}***`, country: c.country, status: c.kyc_status, joined: c.created_at, campaign: c.campaign, lots: +c.lots.toFixed(2), funded: c.deposits > 0 }));
  }
  commissions(partner, { from, to }) {
    const f = from || this.now() - 30 * 86400000, t = to || this.now() + 1;
    return {
      byDay: this.db.all(`SELECT date((created_at/1000)+${this.app.config.serverUtcOffsetHours * 3600}, 'unixepoch') day, rebate_class, SUM(lots) lots, SUM(amount_cents)/100.0 amount, COUNT(*) trades
        FROM ib_commissions WHERE partner_id=@p AND created_at BETWEEN @f AND @t GROUP BY day, rebate_class ORDER BY day DESC`, { p: partner.id, f, t }),
      byTier: this.db.all('SELECT tier, SUM(lots) lots, SUM(amount_cents)/100.0 amount FROM ib_commissions WHERE partner_id=@p AND created_at BETWEEN @f AND @t GROUP BY tier', { p: partner.id, f, t }),
      excluded: this.db.all("SELECT id, deal_id, symbol, lots, exclude_reason, created_at FROM ib_commissions WHERE partner_id=@p AND status='excluded' AND created_at BETWEEN @f AND @t ORDER BY id DESC LIMIT 200", { p: partner.id, f, t }),
      recent: this.db.all('SELECT id, tier, deal_id, symbol, rebate_class, lots, rate, amount_cents/100.0 amount, status, exclude_reason, created_at FROM ib_commissions WHERE partner_id=@p ORDER BY id DESC LIMIT 100', { p: partner.id })
    };
  }
  payouts(partner) {
    return this.db.all("SELECT * FROM transactions WHERE partner_id=@p ORDER BY id DESC LIMIT 100", { p: partner.id }).map((t) => this.app.payments.publicTx(t));
  }
  statementPdf(partner, year) {
    const from = Date.parse(`${year}-01-01T00:00:00Z`), to = Date.parse(`${+year + 1}-01-01T00:00:00Z`);
    const rows = this.db.all(`SELECT strftime('%Y-%m', created_at/1000, 'unixepoch') m, rebate_class, SUM(lots) lots, SUM(amount_cents) s FROM ib_commissions
      WHERE partner_id=@p AND created_at BETWEEN @f AND @t GROUP BY m, rebate_class ORDER BY m`, { p: partner.id, f: from, t: to });
    const cpa = this.db.get('SELECT COALESCE(SUM(amount_cents),0) s, COUNT(*) n FROM cpa_payouts WHERE partner_id=@p AND created_at BETWEEN @f AND @t', { p: partner.id, f: from, t: to });
    const d = new PdfDoc({ title: `Partner statement ${year}`, header: 'Partner commission statement', footer: `${this.app.config.entity.legalName} - FSC Mauritius licence ${this.app.config.entity.licenceNo}` });
    d.text(`Annual commission summary ${year}`, { size: 15, bold: true }).text(`Partner: ${partner.company_name || partner.name} (code ${partner.code})`).space(6);
    d.table([{ label: 'Month', width: 8 }, { label: 'Product', width: 10 }, { label: 'Lots', width: 12, align: 'right' }, { label: 'Commission USD', width: 16, align: 'right' }],
      rows.map((r) => [r.m, r.rebate_class, r.lots.toFixed(2), (r.s / 100).toFixed(2)]));
    const total = rows.reduce((s, r) => s + r.s, 0) + cpa.s;
    d.space(6).text(`CPA payments: ${cpa.n} clients, USD ${(cpa.s / 100).toFixed(2)}`).text(`Total ${year}: USD ${(total / 100).toFixed(2)}`, { bold: true });
    d.space(10).wrap('Partners must not give investment advice or handle client funds. All marketing must carry the mandatory risk warning and be approved by Compliance.', { size: 8 });
    return d.build();
  }
}

module.exports = { IB };
