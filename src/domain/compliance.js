'use strict';
// Compliance: cases, AML transaction monitoring (REG-17), complaints (REG-16), legal documents (REG-03/04),
// daily re-screening (REG-07), Islamic account abuse monitoring (ACC-02), data-access logging.
const { HttpError } = require('../lib/http');
const { addBusinessDays } = require('../lib/clock');

const T = (en, ar) => ({ en, ar });

class Compliance {
  constructor(app) { this.app = app; }
  get db() { return this.app.db; }
  now() { return this.app.clock.now(); }

  openCase({ kind, clientId = null, partnerId = null, priority = 'normal', queue = 'compliance', details = {}, dueAt = null }) {
    const r = this.db.run(`INSERT INTO cases(kind, client_id, partner_id, priority, queue, details, created_at, due_at, ref) VALUES(@k,@c,@p,@pr,@q,@d,@at,@due,@ref)`,
      { k: kind, c: clientId, p: partnerId, pr: priority, q: queue, d: details, at: this.now(), due: dueAt || addBusinessDays(this.now(), 1), ref: kind.toUpperCase().slice(0, 3) + '-' + this.now().toString(36).toUpperCase() });
    const id = Number(r.lastInsertRowid);
    const roles = queue === 'mlro' ? ['mlro'] : queue === 'finance' ? ['finance'] : ['compliance', 'mlro'];
    for (const u of this.db.all(`SELECT id FROM users WHERE role IN (${roles.map((x) => `'${x}'`).join(',')})`)) {
      this.app.notifier.notify(u.id, 'case', T(`New ${kind.replace(/_/g, ' ')} case`, `حالة جديدة: ${kind.replace(/_/g, ' ')}`), T(`Priority ${priority}. Open the compliance queue.`, `الأولوية ${priority}. افتح قائمة الامتثال.`), { caseId: id });
    }
    return id;
  }
  resolveCase(id, { resolution, notes }, staff) {
    const cs = this.db.get('SELECT * FROM cases WHERE id=@id', { id });
    if (!cs || cs.status !== 'open') throw new HttpError(422, 'NOT_OPEN');
    if (['sanctions', 'pep'].includes(cs.kind) && !['mlro', 'admin'].includes(staff.role)) throw new HttpError(403, 'MLRO_ONLY');
    this.db.tx(() => {
      this.db.run("UPDATE cases SET status='resolved', resolution=@r, notes=@n, resolved_by=@by, resolved_at=@at WHERE id=@id", { r: resolution, n: notes, by: staff.id, at: this.now(), id });
      if (cs.kind === 'sanctions' && resolution === 'false_positive') {
        this.db.run("UPDATE clients SET screening_status='clear', status=CASE WHEN kyc_status='approved' THEN 'active' ELSE status END WHERE id=@c", { c: cs.client_id });
        for (const a of this.db.all('SELECT id FROM trading_accounts WHERE client_id=@c', { c: cs.client_id })) {
          this.db.run("UPDATE trading_accounts SET status='active' WHERE id=@id", { id: a.id });
          const acct = this.app.engine.accounts.get(a.id); if (acct) acct.status = 'active';
        }
        this.db.run("UPDATE screenings SET status='false_positive' WHERE client_id=@c AND list_name='sanctions' AND status='open'", { c: cs.client_id });
      }
      if (cs.kind === 'sanctions' && resolution === 'confirmed_match') this.db.run("UPDATE clients SET status='blocked' WHERE id=@c", { c: cs.client_id });
      this.app.audit.record({ actor: staff.id, role: staff.role, action: 'case.resolved', targetType: 'case', targetId: id, after: { kind: cs.kind, resolution } });
    });
  }

  // REG-17: AML red flags on every money movement.
  amlCheck(tx) {
    if (!tx.client_id) return [];
    const cfg = this.app.config.payments.aml; const flags = [];
    const usd = this.app.prices.convert(tx.amount_cents / 100, tx.currency, 'USD');
    if (usd >= cfg.largeUSD) flags.push('LARGE_TRANSACTION');
    if (tx.direction === 'deposit') {
      const since = this.now() - 86400000;
      const band = this.db.all("SELECT amount_cents, currency FROM transactions WHERE client_id=@c AND direction='deposit' AND status='completed' AND created_at>@s", { c: tx.client_id, s: since })
        .filter((r) => { const u = this.app.prices.convert(r.amount_cents / 100, r.currency, 'USD'); return u >= cfg.structuringBandLowUSD && u < cfg.largeUSD; });
      if (band.length >= cfg.structuringCount) flags.push('STRUCTURING');
    }
    if (tx.direction === 'withdrawal') {
      const dep = this.db.get("SELECT MAX(completed_at) t FROM transactions WHERE client_id=@c AND direction='deposit' AND status='completed'", { c: tx.client_id }).t;
      if (dep && this.now() - dep < cfg.rapidHours * 3600000) {
        const lots = this.db.get("SELECT COALESCE(SUM(volume),0) l FROM deals WHERE client_id=@c AND entry='out' AND at>@s AND is_demo=0", { c: tx.client_id, s: dep }).l;
        if (lots < cfg.rapidMaxLots) flags.push('RAPID_IN_OUT');
      }
    }
    if (flags.length) this.openCase({ kind: 'aml', clientId: tx.client_id, priority: flags.includes('STRUCTURING') || flags.includes('RAPID_IN_OUT') ? 'high' : 'normal', queue: 'compliance', details: { flags, txId: tx.id, direction: tx.direction, amountUSD: Math.round(usd) } });
    return flags;
  }

  rescreenAll() {
    let n = 0;
    for (const c of this.db.all("SELECT * FROM clients WHERE demo_only=0 AND kyc_status IN ('approved','pending','referred')")) { this.app.clients.screen(c, { daily: true }); n++; }
    return n;
  }

  // ---- complaints (REG-16) ----
  fileComplaint(user, client, { subject, details }) {
    if (!subject || !details) throw new HttpError(422, 'MISSING_FIELDS');
    const cfg = this.app.config.complaints; const now = this.now();
    const r = this.db.run('INSERT INTO complaints(client_id, user_id, subject, details, created_at, ack_due, resolve_due) VALUES(@c,@u,@s,@d,@at,@ack,@res)',
      { c: client ? client.id : null, u: user.id, s: subject, d: details, at: now, ack: addBusinessDays(now, cfg.acknowledgeBusinessDays), res: addBusinessDays(now, cfg.resolveBusinessDays) });
    const id = Number(r.lastInsertRowid);
    this.app.audit.record({ actor: user.id, role: user.role, action: 'complaint.filed', targetType: 'complaint', targetId: id });
    return this.db.get('SELECT * FROM complaints WHERE id=@id', { id });
  }
  ackComplaint(id, staff) {
    this.db.run("UPDATE complaints SET status='acknowledged', acknowledged_at=@at, handled_by=@by WHERE id=@id AND acknowledged_at IS NULL", { at: this.now(), by: staff.id, id });
    const c = this.db.get('SELECT * FROM complaints WHERE id=@id', { id });
    this.app.notifier.notify(c.user_id, 'complaint', T('Complaint acknowledged', 'تم استلام الشكوى'), T(`We are investigating complaint #${id} and will reply by ${new Date(c.resolve_due).toDateString()}.`, `نحقق في الشكوى رقم ${id} وسنرد قبل ${new Date(c.resolve_due).toDateString()}.`));
    this.app.audit.record({ actor: staff.id, role: staff.role, action: 'complaint.acknowledged', targetType: 'complaint', targetId: id });
  }
  resolveComplaint(id, outcome, staff) {
    const e = this.app.config.entity;
    this.db.run("UPDATE complaints SET status='resolved', resolved_at=@at, outcome=@o, handled_by=@by WHERE id=@id", { at: this.now(), o: outcome, by: staff.id, id });
    const c = this.db.get('SELECT * FROM complaints WHERE id=@id', { id });
    this.app.notifier.notify(c.user_id, 'complaint', T('Complaint outcome', 'نتيجة الشكوى'),
      T(`Our final response: ${outcome}. If you are not satisfied, you may refer your complaint to the ${e.regulator.en} or the ${e.ombudsperson.en}.`,
        `ردنا النهائي: ${outcome}. إذا لم تكن راضياً، يمكنك إحالة شكواك إلى ${e.regulator.ar} أو ${e.ombudsperson.ar}.`));
    this.app.audit.record({ actor: staff.id, role: staff.role, action: 'complaint.resolved', targetType: 'complaint', targetId: id, after: { outcome } });
  }
  complaintAgeing() {
    const now = this.now();
    return this.db.all('SELECT * FROM complaints ORDER BY id DESC').map((c) => ({
      ...c, ageDays: Math.floor((now - c.created_at) / 86400000),
      ackBreach: !c.acknowledged_at ? now > c.ack_due : c.acknowledged_at > c.ack_due,
      resolveBreach: !c.resolved_at ? now > c.resolve_due : c.resolved_at > c.resolve_due
    }));
  }

  // ---- legal documents with versions (REG-03, REG-04) ----
  publishLegalDoc({ code, version, title_en, title_ar, body_en, body_ar, requiresReacceptance }, by) {
    if (!code || !version) throw new HttpError(422, 'MISSING_FIELDS');
    this.db.tx(() => {
      this.db.run('UPDATE legal_docs SET current=0 WHERE code=@c', { c: code });
      this.db.run(`INSERT INTO legal_docs(code, version, title_en, title_ar, body_en, body_ar, published_at, requires_reacceptance, current) VALUES(@c,@v,@te,@ta,@be,@ba,@at,@r,1)`,
        { c: code, v: version, te: title_en, ta: title_ar, be: body_en, ba: body_ar, at: this.now(), r: requiresReacceptance ? 1 : 0 });
    });
    this.app.broadcastClients('legal', T(`Updated: ${title_en}`, `تحديث: ${title_ar}`), T(requiresReacceptance ? 'Please review and accept the new version in your portal.' : 'A new version is published.', requiresReacceptance ? 'يرجى مراجعة الإصدار الجديد وقبوله في بوابتك.' : 'تم نشر إصدار جديد.'));
  }
  pendingReacceptance(userId) {
    return this.db.all(`SELECT d.code, d.version, d.title_en, d.title_ar FROM legal_docs d WHERE d.current=1 AND d.requires_reacceptance=1
      AND NOT EXISTS (SELECT 1 FROM acceptances a WHERE a.user_id=@u AND a.doc_code=d.code AND a.version=d.version)
      AND EXISTS (SELECT 1 FROM acceptances a2 WHERE a2.user_id=@u AND a2.doc_code=d.code)`, { u: userId });
  }

  // ACC-02: Islamic accounts used for carry trades (large waived swaps on long-held positions).
  islamicMonitor(from = this.now() - 7 * 86400000) {
    return this.db.all(`SELECT a.login, a.id account_id, c.id client_id, c.first_name, c.last_name, COUNT(DISTINCT p.id) positions,
        SUM(sc.amount) waived, MAX(p.volume) max_lots, COUNT(sc.roll_date) nights
      FROM swap_charges sc JOIN positions p ON p.id=sc.position_id JOIN trading_accounts a ON a.id=p.account_id JOIN clients c ON c.id=a.client_id
      WHERE sc.waived=1 AND p.open_at <= @now GROUP BY a.id ORDER BY waived ASC`, { now: this.now() })
      .map((r) => ({ ...r, name: `${r.first_name} ${r.last_name}`, waived: +(r.waived || 0).toFixed(2), flagged: (r.waived || 0) < -200 || (r.nights >= 10 && r.max_lots >= 5) }));
  }

  logAccess(staff, clientId, what) { this.db.run('INSERT INTO data_access_log(staff_id, client_id, what, at) VALUES(@s,@c,@w,@at)', { s: staff.id, c: clientId, w: what, at: this.now() }); }
}

module.exports = { Compliance };
