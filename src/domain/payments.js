'use strict';
// Funding and client money (section 12): cashier, PSP callbacks, withdrawals, chargebacks,
// settlement, client-money segregation and daily reconciliation.
const C = require('../lib/crypto');
const { HttpError } = require('../lib/http');
const { toCents } = require('./ledger');
const { addBusinessDays, serverParts } = require('../lib/clock');
const { PdfDoc } = require('../lib/pdf');

const T = (en, ar) => ({ en, ar });

const METHODS = {
  card: { psps: ['checkout', 'nuvei'], currencies: ['USD', 'EUR', 'AED'], countries: '*', label: T('Visa / Mastercard (incl. Apple Pay, Google Pay)', 'فيزا / ماستركارد (بما فيها Apple Pay وGoogle Pay)'),
    depositTime: T('Instant', 'فوري'), withdrawalTime: T('1 business day to approve; 3 to 7 days to reach card', 'يوم عمل للموافقة؛ 3 إلى 7 أيام للوصول إلى البطاقة'), fee: T('None', 'لا يوجد') },
  wire: { psps: ['swift'], currencies: ['USD', 'EUR'], countries: '*', label: T('International bank wire (SWIFT)', 'حوالة مصرفية دولية (سويفت)'),
    depositTime: T('1 to 3 business days', '1 إلى 3 أيام عمل'), withdrawalTime: T('1 to 3 business days', '1 إلى 3 أيام عمل'), fee: T('None from ZeroSevenMarkets; bank charges may apply', 'لا رسوم من ZeroSevenMarkets؛ قد تُطبق رسوم مصرفية') },
  local_bank: { psps: ['localpay'], currencies: ['USD', 'EUR', 'AED'], countries: ['AE', 'SA', 'KW', 'QA', 'BH', 'OM', 'JO', 'EG'], label: T('Local bank transfer (GCC and MENA)', 'تحويل مصرفي محلي (الخليج والشرق الأوسط)'),
    depositTime: T('Same day', 'نفس اليوم'), withdrawalTime: T('1 business day', 'يوم عمل واحد'), fee: T('None', 'لا يوجد') },
  skrill: { psps: ['skrill'], currencies: ['USD', 'EUR'], countries: '*', label: T('Skrill', 'سكريل'), depositTime: T('Instant', 'فوري'), withdrawalTime: T('Within 24 hours', 'خلال 24 ساعة'), fee: T('None', 'لا يوجد') },
  neteller: { psps: ['neteller'], currencies: ['USD', 'EUR'], countries: '*', label: T('Neteller', 'نيتيلر'), depositTime: T('Instant', 'فوري'), withdrawalTime: T('Within 24 hours', 'خلال 24 ساعة'), fee: T('None', 'لا يوجد') },
  usdt: { psps: ['cryptopay'], currencies: ['USD'], countries: '*', label: T('Stablecoin USDT (TRC-20, ERC-20), credited as USD', 'عملة USDT المستقرة (TRC-20، ERC-20) تُضاف بالدولار'),
    depositTime: T('After network confirmations', 'بعد تأكيدات الشبكة'), withdrawalTime: T('Within 24 hours', 'خلال 24 ساعة'), fee: T('Network fee only', 'رسوم الشبكة فقط') }
};

function normName(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z]/g, ''); }
function namesMatch(a, b) {
  const x = normName(a), y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const ta = String(a).toLowerCase().split(/\s+/).map(normName).filter(Boolean);
  const tb = String(b).toLowerCase().split(/\s+/).map(normName).filter(Boolean);
  return ta.length >= 2 && tb.length >= 2 && ta[0] === tb[0] && ta[ta.length - 1] === tb[tb.length - 1];
}

class Payments {
  constructor(app) { this.app = app; this.pspSecrets = {}; for (const p of ['checkout', 'nuvei', 'swift', 'localpay', 'skrill', 'neteller', 'cryptopay']) this.pspSecrets[p] = process.env['ZS_PSP_SECRET_' + p.toUpperCase()] || C.sha256('psp-secret:' + p + ':' + (app.secretSalt || '')); }
  get db() { return this.app.db; }
  now() { return this.app.clock.now(); }
  usd(amount, ccy) { return this.app.prices.convert(amount, ccy, 'USD'); }

  methodsFor(client, acct) {
    const out = [];
    for (const [id, m] of Object.entries(METHODS)) {
      if (m.countries !== '*' && !m.countries.includes(client.country)) continue;
      if (acct && !m.currencies.includes(acct.currency)) continue;
      out.push({ id, label: m.label, depositTime: m.depositTime, withdrawalTime: m.withdrawalTime, fee: m.fee, currencies: m.currencies,
        localCurrency: id === 'local_bank' ? this.app.config.payments.localCountries[client.country] : null });
    }
    return out;
  }
  limits(client) { return this.app.config.payments.limits[client.risk_rating || 'medium']; }
  dayTotalUSD(clientId, direction) {
    const since = this.now() - 86400000;
    return this.db.all("SELECT amount_cents, currency FROM transactions WHERE client_id=@c AND direction=@d AND created_at>@s AND status NOT IN ('failed','rejected','cancelled')", { c: clientId, d: direction, s: since })
      .reduce((s, r) => s + this.usd(r.amount_cents / 100, r.currency), 0);
  }
  receiptNo(prefix) { return prefix + '-' + this.now().toString(36).toUpperCase() + '-' + C.randInt(100, 999); }

  // ---------- deposits ----------
  initiateDeposit(client, { accountId, method, amount, idemKey, network }) {
    if (!idemKey) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const dup = this.db.get('SELECT * FROM transactions WHERE idem_key=@k', { k: `dep:${client.id}:${idemKey}` });
    if (dup) return this.depositInstructions(dup, true);
    const allowUnverified = this.app.settings.json('payments.preVerificationLimitUSD', 0);
    if (client.kyc_status !== 'approved' && !(allowUnverified > 0)) throw new HttpError(422, 'KYC_REQUIRED');
    const acct = this.app.engine.accounts.get(+accountId);
    if (!acct || acct.clientId !== client.id || acct.isDemo) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
    if (acct.status !== 'active') throw new HttpError(422, 'ACCOUNT_NOT_ACTIVE');
    const m = METHODS[method];
    if (!m || !this.methodsFor(client, acct).some((x) => x.id === method)) throw new HttpError(422, 'METHOD_NOT_AVAILABLE');
    const amt = +amount; if (!(amt > 0)) throw new HttpError(422, 'INVALID_AMOUNT');
    const usd = this.usd(amt, acct.currency);
    const first = !this.db.get("SELECT 1 FROM transactions WHERE account_id=@a AND direction='deposit' AND status='completed'", { a: acct.id });
    const typeMin = this.app.config.accountTypes[acct.type].minDeposit;
    if (first && usd < typeMin - 1e-6) throw new HttpError(422, 'BELOW_MINIMUM_DEPOSIT', null, { min: typeMin, currency: 'USD' });
    if (usd < 10) throw new HttpError(422, 'BELOW_MINIMUM_DEPOSIT', null, { min: 10, currency: 'USD' });
    const lim = this.limits(client);
    if (usd > lim.perTx) throw new HttpError(422, 'LIMIT_PER_TRANSACTION', null, { limit: lim.perTx });
    if (this.dayTotalUSD(client.id, 'deposit') + usd > lim.perDay) throw new HttpError(422, 'LIMIT_PER_DAY', null, { limit: lim.perDay });
    if (client.kyc_status !== 'approved' && usd > allowUnverified) throw new HttpError(422, 'KYC_REQUIRED');
    let payCurrency = acct.currency, payAmount = amt;
    if (method === 'local_bank') {
      const r = this.app.config.payments.localRates;
      payCurrency = this.app.config.payments.localCountries[client.country];
      payAmount = +(usd * r[payCurrency]).toFixed(3);
    }
    if (method === 'usdt') { payCurrency = 'USDT'; payAmount = +usd.toFixed(2); }
    const uid = C.token(12);
    const r = this.db.run(`INSERT INTO transactions(uid, client_id, account_id, direction, method, psp, amount_cents, currency, pay_amount, pay_currency, status, created_at, updated_at, idem_key, note)
      VALUES(@uid,@c,@a,'deposit',@m,@psp,@amt,@cur,@pa,@pc,@st,@now,@now,@k,@note)`,
    { uid, c: client.id, a: acct.id, m: method, psp: m.psps[0], amt: toCents(amt), cur: acct.currency, pa: payAmount, pc: payCurrency, st: method === 'wire' ? 'pending' : 'initiated', now: this.now(), k: `dep:${client.id}:${idemKey}`, note: network ? 'network:' + network : null });
    return this.depositInstructions(this.db.get('SELECT * FROM transactions WHERE id=@id', { id: Number(r.lastInsertRowid) }));
  }
  depositInstructions(tx, duplicate = false) {
    const base = { transaction: this.publicTx(tx), duplicate };
    if (tx.method === 'wire') {
      return { ...base, wire: { beneficiary: 'ZeroSevenMarkets Ltd - Client Money Account', bank: '[Segregated client bank], Port Louis, Mauritius',
        iban: tx.currency === 'EUR' ? 'MU00 ZSMK 0000 0000 0000 EUR0 00' : 'MU00 ZSMK 0000 0000 0000 USD0 00', swift: 'ZSMKMUMUXXX', reference: 'ZS-' + tx.uid.toUpperCase().slice(0, 8) } };
    }
    if (tx.method === 'usdt') return { ...base, redirect: `/psp-sim/usdt/${tx.uid}` };
    return { ...base, redirect: `/psp-sim/${tx.method}/${tx.uid}` };
  }
  publicTx(t) {
    return { id: t.id, uid: t.uid, direction: t.direction, method: t.method, amount: t.amount_cents / 100, currency: t.currency, payAmount: t.pay_amount,
      payCurrency: t.pay_currency, status: t.status, holdReason: t.hold_reason, createdAt: t.created_at, completedAt: t.completed_at, receiptNo: t.receipt_no,
      accountId: t.account_id, toAccountId: t.to_account_id, partnerId: t.partner_id, slaDue: t.sla_due, threeDS: t.three_ds ? JSON.parse(t.three_ds) : null };
  }

  // ---------- PSP callbacks (PSP-04): verified, deduplicated, applied once ----------
  sign(psp, raw) { return C.hmac(this.pspSecrets[psp], raw); }
  handleCallback(psp, raw, signature) {
    if (!this.pspSecrets[psp]) throw new HttpError(404, 'UNKNOWN_PSP');
    let body; try { body = JSON.parse(raw); } catch { throw new HttpError(400, 'BAD_JSON'); }
    const ok = C.safeEqual(this.sign(psp, raw), signature || '');
    const ins = this.db.run('INSERT OR IGNORE INTO psp_callbacks(psp, event_id, event, psp_ref, signature_ok, received_at, processed) VALUES(@p,@e,@ev,@r,@ok,@at,0)',
      { p: psp, e: String(body.eventId) + (ok ? '' : ':unsigned:' + C.token(4)), ev: body.event, r: body.pspRef, ok, at: this.now() });
    if (!ok) throw new HttpError(401, 'BAD_SIGNATURE');
    if (!ins.changes) return { duplicate: true };
    const res = this.db.tx(() => this.applyEvent(psp, body));
    this.db.run('UPDATE psp_callbacks SET processed=1, result=@r WHERE psp=@p AND event_id=@e', { r: res.result, p: psp, e: String(body.eventId) });
    return res;
  }
  applyEvent(psp, b) {
    if (b.event === 'payout.completed' || b.event === 'payout.failed') return this.onPayout(psp, b);
    if (b.event === 'chargeback') return this.onChargeback(psp, b);
    const tx = this.db.get('SELECT * FROM transactions WHERE uid=@u', { u: b.txUid });
    if (!tx) return { result: 'unknown_tx' };
    if (b.event === 'deposit.declined') {
      if (b.cascaded) { this.db.run('UPDATE transactions SET note=COALESCE(note,\'\')||@n, updated_at=@now WHERE id=@id', { n: ` declined@${psp}(${b.reason});`, now: this.now(), id: tx.id }); return { result: 'cascaded' }; }
      if (!['initiated', 'pending'].includes(tx.status)) return { result: 'ignored' };
      this.db.run("UPDATE transactions SET status='failed', psp=@psp, psp_ref=@r, note=COALESCE(note,'')||@n, updated_at=@now WHERE id=@id", { psp, r: b.pspRef, n: ` declined:${b.reason}`, now: this.now(), id: tx.id });
      const c = this.app.clients.get(tx.client_id);
      this.app.notifier.notify(c.user_id, 'funding', T('Deposit declined', 'تم رفض الإيداع'), T(`Your payment was declined (${b.reason}). No money was taken.`, `تم رفض الدفع (${b.reason}). لم يتم خصم أي مبلغ.`), { txId: tx.id });
      return { result: 'declined' };
    }
    if (b.event !== 'deposit.captured') return { result: 'ignored' };
    if (!['initiated', 'pending'].includes(tx.status)) return { result: 'already_' + tx.status };
    if (toCents(b.amount) !== tx.amount_cents || b.currency !== tx.currency) {
      this.db.run("UPDATE transactions SET status='held', hold_reason='AMOUNT_MISMATCH', psp=@psp, psp_ref=@r, updated_at=@now WHERE id=@id", { psp, r: b.pspRef, now: this.now(), id: tx.id });
      this.app.compliance.openCase({ kind: 'aml', clientId: tx.client_id, details: { reason: 'AMOUNT_MISMATCH', txId: tx.id }, queue: 'compliance' });
      return { result: 'held' };
    }
    if (tx.method === 'card' && !(b.threeDS && ['Y', 'A'].includes(b.threeDS.status))) {
      this.db.run("UPDATE transactions SET status='failed', note='3DS_REQUIRED', updated_at=@now WHERE id=@id", { now: this.now(), id: tx.id });
      return { result: 'no_3ds' };
    }
    const client = this.app.clients.get(tx.client_id);
    let instrumentId = null;
    if (b.instrument) instrumentId = this.saveInstrument(client, psp, b.instrument, b.payerName);
    this.db.run('UPDATE transactions SET psp=@psp, psp_ref=@r, three_ds=@t, payer_name=@pn, risk_score=@rs, instrument_id=@i, updated_at=@now WHERE id=@id',
      { psp, r: b.pspRef, t: b.threeDS || null, pn: b.payerName, rs: b.riskScore ?? null, i: instrumentId, now: this.now(), id: tx.id });
    // PAY-04: no third-party deposits. PSP-07: high-risk crypto wallets held for Compliance.
    let hold = null;
    if (!namesMatch(b.payerName, `${client.first_name} ${client.last_name}`)) hold = 'THIRD_PARTY_PAYER';
    if (tx.method === 'usdt' && (b.riskScore ?? 0) >= 70) hold = 'HIGH_RISK_WALLET';
    if (hold) {
      this.db.run("UPDATE transactions SET status='held', hold_reason=@h WHERE id=@id", { h: hold, id: tx.id });
      this.app.compliance.openCase({ kind: 'aml', clientId: client.id, priority: 'high', queue: 'compliance', details: { reason: hold, txId: tx.id, payer: hold === 'THIRD_PARTY_PAYER' ? '[masked]' : undefined, riskScore: b.riskScore } });
      this.app.notifier.notify(client.user_id, 'funding', T('Deposit under review', 'الإيداع قيد المراجعة'), T('Your deposit is being reviewed by Compliance before it is credited.', 'يقوم فريق الامتثال بمراجعة إيداعك قبل إضافته.'), { txId: tx.id });
      return { result: 'held' };
    }
    this.creditDeposit(tx.id, `psp:${psp}:${tx.currency}`);
    return { result: 'credited' };
  }
  creditDeposit(txId, sourceAccount, by = null) {
    const tx = this.db.get('SELECT * FROM transactions WHERE id=@id', { id: txId });
    if (tx.status === 'completed') return tx;
    const j = this.app.ledger.post({ kind: 'deposit', refType: 'transaction', refId: tx.id, idemKey: 'deposit:' + tx.id, by, lines: [
      { account: 'client:' + tx.account_id, currency: tx.currency, amount: tx.amount_cents },
      { account: sourceAccount, currency: tx.currency, amount: -tx.amount_cents }] });
    this.db.run("UPDATE transactions SET status='completed', completed_at=@now, updated_at=@now, journal_id=@j, receipt_no=@rc WHERE id=@id",
      { now: this.now(), j: j.id, rc: this.receiptNo('DP'), id: tx.id });
    const client = this.app.clients.get(tx.client_id);
    this.app.funnel(client.id, 'funded');
    this.app.notifier.notify(client.user_id, 'funding', T('Deposit received', 'تم استلام الإيداع'), T(`${(tx.amount_cents / 100).toFixed(2)} ${tx.currency} credited to your account.`, `تمت إضافة ${(tx.amount_cents / 100).toFixed(2)} ${tx.currency} إلى حسابك.`), { txId: tx.id });
    this.app.notifier.pushAccount(client.user_id, { accountId: tx.account_id });
    const done = this.db.get('SELECT * FROM transactions WHERE id=@id', { id: tx.id });
    this.app.compliance.amlCheck(done);
    if (this.app.ib) this.app.ib.checkCpa(client.id);
    return done;
  }
  saveInstrument(client, psp, ins, holder) {
    const ex = this.db.get('SELECT id FROM payment_instruments WHERE client_id=@c AND token=@t', { c: client.id, t: ins.token });
    if (ex) return ex.id;
    const kind = ins.kind || 'card';
    const label = kind === 'card' ? `${ins.brand} •••• ${ins.last4}` : ins.label;
    const r = this.db.run('INSERT INTO payment_instruments(client_id, kind, psp, token, label, holder_name, verified, created_at) VALUES(@c,@k,@p,@t,@l,@h,1,@at)',
      { c: client.id, k: kind, p: psp, t: ins.token, l: label, h: holder, at: this.now() });
    return Number(r.lastInsertRowid);
  }
  // Finance confirms a SWIFT wire seen on the segregated bank statement.
  confirmWire(txId, { payerName, amount }, staff) {
    const tx = this.db.get("SELECT * FROM transactions WHERE id=@id AND method='wire'", { id: txId });
    if (!tx || tx.status !== 'pending') throw new HttpError(422, 'NOT_PENDING');
    const client = this.app.clients.get(tx.client_id);
    const cents = toCents(+amount || tx.amount_cents / 100);
    return this.db.tx(() => {
      if (cents !== tx.amount_cents) this.db.run('UPDATE transactions SET amount_cents=@c WHERE id=@id', { c: cents, id: tx.id });
      this.db.run('INSERT INTO bank_statement(bank_account, at, amount_cents, currency, ref, kind) VALUES(@b,@at,@a,@c,@r,\'wire_in\')', { b: 'seg:' + tx.currency, at: this.now(), a: cents, c: tx.currency, r: 'ZS-' + tx.uid.toUpperCase().slice(0, 8) });
      this.db.run('UPDATE transactions SET payer_name=@p, psp_ref=@r, settled=1 WHERE id=@id', { p: payerName, r: 'WIRE-' + tx.id, id: tx.id });
      this.app.audit.record({ actor: staff.id, role: staff.role, action: 'deposit.wire_confirmed', targetType: 'transaction', targetId: tx.id, after: { amount: cents / 100 } });
      if (!namesMatch(payerName, `${client.first_name} ${client.last_name}`)) {
        this.db.run("UPDATE transactions SET status='held', hold_reason='THIRD_PARTY_PAYER' WHERE id=@id", { id: tx.id });
        this.app.compliance.openCase({ kind: 'aml', clientId: client.id, priority: 'high', queue: 'compliance', details: { reason: 'THIRD_PARTY_PAYER', txId: tx.id } });
        return { held: true };
      }
      return this.creditDeposit(tx.id, 'bank:seg:' + tx.currency, staff.id);
    });
  }
  // Compliance releases or returns a held deposit.
  releaseHeld(txId, approve, staff) {
    const tx = this.db.get("SELECT * FROM transactions WHERE id=@id AND status='held'", { id: txId });
    if (!tx) throw new HttpError(422, 'NOT_HELD');
    return this.db.tx(() => {
      this.app.audit.record({ actor: staff.id, role: staff.role, action: approve ? 'deposit.released' : 'deposit.returned', targetType: 'transaction', targetId: tx.id, after: { reason: tx.hold_reason } });
      const source = tx.method === 'wire' ? 'bank:seg:' + tx.currency : `psp:${tx.psp}:${tx.currency}`;
      if (approve) return this.creditDeposit(tx.id, source, staff.id);
      this.db.run("UPDATE transactions SET status='returned', updated_at=@now WHERE id=@id", { now: this.now(), id: tx.id });
      if (tx.method === 'wire') this.db.run("INSERT INTO bank_statement(bank_account, at, amount_cents, currency, ref, kind) VALUES(@b,@at,@a,@c,@r,'wire_return')", { b: 'seg:' + tx.currency, at: this.now(), a: -tx.amount_cents, c: tx.currency, r: 'RET-' + tx.id });
      else this.app.psp.refundCapture(tx);
      return { returned: true };
    });
  }

  // ---------- withdrawals (PAY-02, PAY-03) ----------
  bankAccounts(clientId) { return this.db.all("SELECT id, kind, label, holder_name, verified, created_at FROM payment_instruments WHERE client_id=@c AND kind='bank'", { c: clientId }); }
  addBankAccount(client, { bankName, accountNumber, swift, holderName }) {
    if (!bankName || !accountNumber || !holderName) throw new HttpError(422, 'MISSING_FIELDS');
    const verified = namesMatch(holderName, `${client.first_name} ${client.last_name}`);
    const r = this.db.run("INSERT INTO payment_instruments(client_id, kind, psp, token, label, holder_name, details_enc, verified, created_at) VALUES(@c,'bank','swift',@t,@l,@h,@d,@v,@at)",
      { c: client.id, t: C.token(10), l: `${bankName} •••• ${String(accountNumber).replace(/\s/g, '').slice(-4)}`, h: holderName, d: C.encrypt(JSON.stringify({ bankName, accountNumber, swift })), v: verified, at: this.now() });
    if (!verified) this.app.compliance.openCase({ kind: 'bank_account', clientId: client.id, queue: 'finance', details: { reason: 'HOLDER_NAME_MISMATCH', instrumentId: Number(r.lastInsertRowid) } });
    return { id: Number(r.lastInsertRowid), verified };
  }
  // Source-of-funds-first routing: refunds to the original methods up to the net deposited amount, then bank.
  planWithdrawal(client, acct, cents) {
    const rows = this.db.all(`SELECT method, psp, instrument_id, SUM(CASE WHEN direction='deposit' THEN amount_cents ELSE 0 END) dep FROM transactions
      WHERE client_id=@c AND account_id=@a AND direction='deposit' AND status='completed' GROUP BY method, psp, instrument_id`, { c: client.id, a: acct.id });
    const paid = this.db.all(`SELECT l.method, l.instrument_id, SUM(l.amount_cents) s FROM payout_legs l JOIN transactions t ON t.id=l.tx_id
      WHERE t.client_id=@c AND t.account_id=@a AND l.status NOT IN ('failed') AND t.status NOT IN ('rejected','cancelled') GROUP BY l.method, l.instrument_id`, { c: client.id, a: acct.id });
    const paidMap = new Map(paid.map((p) => [`${p.method}:${p.instrument_id}`, p.s]));
    const order = ['card', 'skrill', 'neteller', 'usdt', 'local_bank'];
    rows.sort((a, b) => order.indexOf(a.method) - order.indexOf(b.method));
    const legs = []; let left = cents;
    for (const r of rows) {
      if (!order.includes(r.method) || left <= 0) continue;
      const room = r.dep - (paidMap.get(`${r.method}:${r.instrument_id}`) || 0);
      if (room <= 0) continue;
      const amt = Math.min(room, left);
      legs.push({ method: r.method, psp: r.psp, instrumentId: r.instrument_id, cents: amt }); left -= amt;
    }
    if (left > 0) {
      const bank = this.db.get("SELECT * FROM payment_instruments WHERE client_id=@c AND kind='bank' AND verified=1 ORDER BY id DESC LIMIT 1", { c: client.id });
      if (!bank) throw new HttpError(422, 'VERIFIED_BANK_ACCOUNT_REQUIRED', 'Add a bank account in your own name to withdraw profits', { remaining: left / 100 });
      legs.push({ method: 'wire', psp: 'swift', instrumentId: bank.id, cents: left });
    }
    return legs;
  }
  requestWithdrawal(client, { accountId, amount, idemKey }) {
    if (!idemKey) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const dup = this.db.get('SELECT * FROM transactions WHERE idem_key=@k', { k: `wd:${client.id}:${idemKey}` });
    if (dup) return { transaction: this.publicTx(dup), duplicate: true };
    const acct = this.app.engine.accounts.get(+accountId);
    if (!acct || acct.clientId !== client.id || acct.isDemo) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
    if (client.screening_status === 'match' || client.status === 'blocked') throw new HttpError(422, 'ACCOUNT_BLOCKED');
    const cents = toCents(+amount); if (!(cents > 0)) throw new HttpError(422, 'INVALID_AMOUNT');
    const usd = this.usd(cents / 100, acct.currency);
    if (usd < this.app.config.payments.minWithdrawalUSD - 1e-6) throw new HttpError(422, 'BELOW_MINIMUM_WITHDRAWAL', null, { min: this.app.config.payments.minWithdrawalUSD });
    const st = this.app.engine.state(acct);
    const frozen = (client.frozen_cents || 0) / 100;
    const available = Math.min(st.freeMargin, st.balance) - frozen;
    if (cents / 100 > available + 1e-9) throw new HttpError(422, 'EXCEEDS_FREE_MARGIN', null, { available: Math.max(0, +available.toFixed(2)) });
    const lim = this.limits(client);
    if (usd > lim.perTx) throw new HttpError(422, 'LIMIT_PER_TRANSACTION', null, { limit: lim.perTx });
    if (this.dayTotalUSD(client.id, 'withdrawal') + usd > lim.perDay) throw new HttpError(422, 'LIMIT_PER_DAY', null, { limit: lim.perDay });
    const legs = this.planWithdrawal(client, acct, cents);
    return this.db.tx(() => {
      const r = this.db.run(`INSERT INTO transactions(uid, client_id, account_id, direction, method, amount_cents, currency, status, created_at, updated_at, sla_due, idem_key)
        VALUES(@uid,@c,@a,'withdrawal',@m,@amt,@cur,'pending_approval',@now,@now,@sla,@k)`,
      { uid: C.token(12), c: client.id, a: acct.id, m: legs.map((l) => l.method).join('+'), amt: cents, cur: acct.currency, now: this.now(), sla: addBusinessDays(this.now(), this.app.config.payments.withdrawalSlaBusinessDays), k: `wd:${client.id}:${idemKey}` });
      const txId = Number(r.lastInsertRowid);
      for (const l of legs) this.db.run("INSERT INTO payout_legs(tx_id, instrument_id, method, psp, amount_cents, status) VALUES(@t,@i,@m,@p,@a,'pending')", { t: txId, i: l.instrumentId, m: l.method, p: l.psp, a: l.cents });
      const j = this.app.ledger.post({ kind: 'withdrawal_hold', refType: 'transaction', refId: txId, idemKey: 'wdhold:' + txId, lines: [
        { account: 'client:' + acct.id, currency: acct.currency, amount: -cents }, { account: 'pending_wd:' + acct.currency, currency: acct.currency, amount: cents }] });
      this.db.run('UPDATE transactions SET journal_id=@j WHERE id=@id', { j: j.id, id: txId });
      const tx = this.db.get('SELECT * FROM transactions WHERE id=@id', { id: txId });
      this.app.compliance.amlCheck(tx);
      this.app.notifier.pushAccount(client.user_id, { accountId: acct.id });
      return { transaction: this.publicTx(tx), legs };
    });
  }
  // IB wallet payout (IB-08): like a client withdrawal, or an internal transfer to the IB's own trading account.
  ibWithdraw(partner, { amount, method, accountId, idemKey }) {
    if (!idemKey) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const dup = this.db.get('SELECT * FROM transactions WHERE idem_key=@k', { k: `ibwd:p${partner.id}:${idemKey}` });
    if (dup) return { transaction: this.publicTx(dup), duplicate: true };
    const cents = toCents(+amount);
    const bal = this.app.ledger.balance('ibwallet:' + partner.id, 'USD');
    if (!(cents > 0) || cents > bal) throw new HttpError(422, 'INSUFFICIENT_WALLET_BALANCE', null, { available: bal / 100 });
    const now = this.now();
    return this.db.tx(() => {
      if (method === 'transfer') {
        const client = this.db.get('SELECT * FROM clients WHERE user_id=@u', { u: partner.user_id });
        const acct = client && this.app.engine.accounts.get(+accountId);
        if (!acct || acct.clientId !== client.id || acct.isDemo) throw new HttpError(422, 'TRADING_ACCOUNT_REQUIRED');
        const r = this.db.run(`INSERT INTO transactions(uid, client_id, partner_id, account_id, direction, method, amount_cents, currency, status, created_at, updated_at, completed_at, idem_key, receipt_no)
          VALUES(@uid,@c,@p,@a,'ib_transfer','internal',@amt,'USD','completed',@now,@now,@now,@k,@rc)`, { uid: C.token(12), c: client.id, p: partner.id, a: acct.id, amt: cents, now, k: `ibwd:p${partner.id}:${idemKey}`, rc: this.receiptNo('IT') });
        const txId = Number(r.lastInsertRowid);
        const toCents2 = toCents(this.app.prices.convert(cents / 100, 'USD', acct.currency));
        this.app.ledger.post({ kind: 'ib_transfer', refType: 'transaction', refId: txId, idemKey: 'ibtr:' + txId, lines: acct.currency === 'USD' ? [
          { account: 'ibwallet:' + partner.id, currency: 'USD', amount: -cents }, { account: 'client:' + acct.id, currency: 'USD', amount: cents }] : [
          { account: 'ibwallet:' + partner.id, currency: 'USD', amount: -cents }, { account: 'fx:conversion', currency: 'USD', amount: cents },
          { account: 'fx:conversion', currency: acct.currency, amount: -toCents2 }, { account: 'client:' + acct.id, currency: acct.currency, amount: toCents2 }] });
        return { transaction: this.publicTx(this.db.get('SELECT * FROM transactions WHERE id=@id', { id: txId })) };
      }
      const bank = this.db.get("SELECT * FROM payment_instruments WHERE partner_id=@p AND kind='bank' ORDER BY id DESC LIMIT 1", { p: partner.id })
        || this.db.get("SELECT pi.* FROM payment_instruments pi JOIN clients c ON c.id=pi.client_id WHERE c.user_id=@u AND pi.kind='bank' AND pi.verified=1 ORDER BY pi.id DESC LIMIT 1", { u: partner.user_id });
      if (!bank) throw new HttpError(422, 'VERIFIED_BANK_ACCOUNT_REQUIRED');
      const r = this.db.run(`INSERT INTO transactions(uid, partner_id, direction, method, amount_cents, currency, status, created_at, updated_at, sla_due, idem_key)
        VALUES(@uid,@p,'ib_withdrawal','wire',@amt,'USD','pending_approval',@now,@now,@sla,@k)`, { uid: C.token(12), p: partner.id, amt: cents, now, sla: addBusinessDays(now, 1), k: `ibwd:p${partner.id}:${idemKey}` });
      const txId = Number(r.lastInsertRowid);
      this.db.run("INSERT INTO payout_legs(tx_id, instrument_id, method, psp, amount_cents, status) VALUES(@t,@i,'wire','swift',@a,'pending')", { t: txId, i: bank.id, a: cents });
      this.app.ledger.post({ kind: 'withdrawal_hold', refType: 'transaction', refId: txId, idemKey: 'wdhold:' + txId, lines: [
        { account: 'ibwallet:' + partner.id, currency: 'USD', amount: -cents }, { account: 'pending_wd:USD', currency: 'USD', amount: cents }] });
      return { transaction: this.publicTx(this.db.get('SELECT * FROM transactions WHERE id=@id', { id: txId })) };
    });
  }
  approveWithdrawal(txId, staff) {
    const tx = this.db.get('SELECT * FROM transactions WHERE id=@id', { id: txId });
    if (!tx || tx.status !== 'pending_approval') throw new HttpError(422, 'NOT_PENDING');
    if (tx.client_id) {
      const c = this.app.clients.get(tx.client_id);
      if (c.screening_status === 'match') throw new HttpError(422, 'SCREENING_MATCH');
      if (this.db.get("SELECT 1 FROM cases WHERE client_id=@c AND kind IN ('aml','sanctions','chargeback') AND status='open' AND priority IN ('high','critical')", { c: tx.client_id })) throw new HttpError(422, 'OPEN_COMPLIANCE_CASE');
    }
    this.db.run("UPDATE transactions SET status='processing', approved_by=@by, updated_at=@now WHERE id=@id", { by: staff.id, now: this.now(), id: tx.id });
    this.app.audit.record({ actor: staff.id, role: staff.role, action: 'withdrawal.approved', targetType: 'transaction', targetId: tx.id, after: { amount: tx.amount_cents / 100, currency: tx.currency } });
    for (const leg of this.db.all('SELECT * FROM payout_legs WHERE tx_id=@t', { t: tx.id })) this.app.psp.payout(tx, leg);
    return this.publicTx(this.db.get('SELECT * FROM transactions WHERE id=@id', { id: tx.id }));
  }
  rejectWithdrawal(txId, staff, reason) {
    const tx = this.db.get('SELECT * FROM transactions WHERE id=@id', { id: txId });
    if (!tx || tx.status !== 'pending_approval') throw new HttpError(422, 'NOT_PENDING');
    return this.db.tx(() => {
      const holder = tx.partner_id && !tx.account_id ? 'ibwallet:' + tx.partner_id : 'client:' + tx.account_id;
      this.app.ledger.post({ kind: 'withdrawal_reversal', refType: 'transaction', refId: tx.id, idemKey: 'wdrev:' + tx.id, by: staff.id, lines: [
        { account: holder, currency: tx.currency, amount: tx.amount_cents }, { account: 'pending_wd:' + tx.currency, currency: tx.currency, amount: -tx.amount_cents }] });
      this.db.run("UPDATE transactions SET status='rejected', note=@n, updated_at=@now WHERE id=@id", { n: reason, now: this.now(), id: tx.id });
      this.db.run("UPDATE payout_legs SET status='cancelled' WHERE tx_id=@t", { t: tx.id });
      this.app.audit.record({ actor: staff.id, role: staff.role, action: 'withdrawal.rejected', targetType: 'transaction', targetId: tx.id, after: { reason } });
      const uid = tx.client_id ? this.app.clients.get(tx.client_id).user_id : this.db.get('SELECT user_id FROM partners WHERE id=@p', { p: tx.partner_id }).user_id;
      this.app.notifier.notify(uid, 'funding', T('Withdrawal rejected', 'تم رفض السحب'), T(`Your withdrawal was not approved: ${reason}. The funds are back in your account.`, `لم تتم الموافقة على السحب: ${reason}. أُعيدت الأموال إلى حسابك.`), { txId: tx.id });
      return this.publicTx(this.db.get('SELECT * FROM transactions WHERE id=@id', { id: tx.id }));
    });
  }
  onPayout(psp, b) {
    const leg = this.db.get('SELECT * FROM payout_legs WHERE id=@id', { id: +b.legId });
    if (!leg || leg.status !== 'processing') return { result: 'ignored' };
    const tx = this.db.get('SELECT * FROM transactions WHERE id=@id', { id: leg.tx_id });
    if (b.event === 'payout.failed') {
      this.db.run("UPDATE payout_legs SET status='failed', psp_ref=@r WHERE id=@id", { r: b.pspRef, id: leg.id });
      this.app.compliance.openCase({ kind: 'payout_failed', clientId: tx.client_id, partnerId: tx.partner_id, queue: 'finance', details: { txId: tx.id, legId: leg.id, reason: b.reason } });
      return { result: 'leg_failed' };
    }
    this.db.run("UPDATE payout_legs SET status='completed', psp_ref=@r WHERE id=@id", { r: b.pspRef, id: leg.id });
    this.app.ledger.post({ kind: 'withdrawal_paid', refType: 'payout_leg', refId: leg.id, idemKey: 'paid:' + leg.id, lines: [
      { account: 'pending_wd:' + tx.currency, currency: tx.currency, amount: -leg.amount_cents }, { account: 'bank:seg:' + tx.currency, currency: tx.currency, amount: leg.amount_cents }] });
    this.db.run('INSERT INTO bank_statement(bank_account, at, amount_cents, currency, ref, kind) VALUES(@b,@at,@a,@c,@r,@k)',
      { b: 'seg:' + tx.currency, at: this.now(), a: -leg.amount_cents, c: tx.currency, r: b.pspRef, k: 'payout:' + leg.method });
    const open = this.db.get("SELECT COUNT(*) n FROM payout_legs WHERE tx_id=@t AND status <> 'completed'", { t: tx.id }).n;
    if (!open) {
      this.db.run("UPDATE transactions SET status='completed', completed_at=@now, updated_at=@now, receipt_no=@rc WHERE id=@id", { now: this.now(), rc: this.receiptNo('WD'), id: tx.id });
      const uid = tx.client_id && !tx.partner_id ? this.app.clients.get(tx.client_id).user_id : this.db.get('SELECT user_id FROM partners WHERE id=@p', { p: tx.partner_id }).user_id;
      this.app.notifier.notify(uid, 'funding', T('Withdrawal sent', 'تم إرسال السحب'), T(`${(tx.amount_cents / 100).toFixed(2)} ${tx.currency} has been paid out.`, `تم دفع ${(tx.amount_cents / 100).toFixed(2)} ${tx.currency}.`), { txId: tx.id });
    }
    return { result: 'leg_completed' };
  }
  // PSP-06: chargeback -> case, freeze withdrawals for the amount, evidence pack.
  onChargeback(psp, b) {
    const tx = this.db.get('SELECT * FROM transactions WHERE psp_ref=@r', { r: b.pspRef });
    if (!tx) return { result: 'unknown_tx' };
    const cents = toCents(+b.amount || tx.amount_cents / 100);
    this.db.run('UPDATE clients SET frozen_cents=frozen_cents+@c WHERE id=@id', { c: cents, id: tx.client_id });
    const evidence = this.evidencePack(tx);
    this.app.compliance.openCase({ kind: 'chargeback', clientId: tx.client_id, priority: 'high', queue: 'finance', details: { txId: tx.id, amount: cents / 100, currency: tx.currency, reason: b.reason, psp, evidence } });
    return { result: 'chargeback_opened' };
  }
  evidencePack(tx) {
    const c = this.app.clients.get(tx.client_id);
    const ip = this.db.get('SELECT ip, ua FROM sessions WHERE user_id=@u ORDER BY created_at DESC LIMIT 1', { u: c.user_id });
    const trades = this.db.get('SELECT COUNT(*) n, COALESCE(SUM(volume),0) lots FROM deals WHERE client_id=@c AND entry=\'out\'', { c: c.id });
    return { txUid: tx.uid, pspRef: tx.psp_ref, threeDS: tx.three_ds ? JSON.parse(tx.three_ds) : null, kycApprovedAt: c.approved_at, acceptedAgreements: this.app.acceptedCodes(c.user_id),
      lastLoginIp: ip ? ip.ip : null, closedTrades: trades.n, lotsTraded: +trades.lots.toFixed(2) };
  }
  resolveChargeback(caseId, outcome, staff) {
    const cs = this.db.get("SELECT * FROM cases WHERE id=@id AND kind='chargeback' AND status='open'", { id: caseId });
    if (!cs) throw new HttpError(404, 'NOT_FOUND');
    const d = JSON.parse(cs.details); const tx = this.db.get('SELECT * FROM transactions WHERE id=@id', { id: d.txId }); const cents = toCents(d.amount);
    return this.db.tx(() => {
      if (outcome === 'lost') {
        this.app.ledger.post({ kind: 'chargeback', refType: 'case', refId: cs.id, idemKey: 'cb:' + cs.id, by: staff.id, lines: [
          { account: 'client:' + tx.account_id, currency: tx.currency, amount: -cents }, { account: 'bank:seg:' + tx.currency, currency: tx.currency, amount: cents }] });
        this.db.run("INSERT INTO bank_statement(bank_account, at, amount_cents, currency, ref, kind) VALUES(@b,@at,@a,@c,@r,'chargeback')", { b: 'seg:' + tx.currency, at: this.now(), a: -cents, c: tx.currency, r: 'CB-' + cs.id });
        const acct = this.app.engine.accounts.get(tx.account_id); if (acct) this.app.engine.checkMargin(acct);
      }
      this.db.run('UPDATE clients SET frozen_cents=MAX(0, frozen_cents-@c) WHERE id=@id', { c: cents, id: tx.client_id });
      this.db.run("UPDATE cases SET status='resolved', resolution=@r, resolved_by=@by, resolved_at=@at WHERE id=@id", { r: outcome, by: staff.id, at: this.now(), id: cs.id });
      this.app.audit.record({ actor: staff.id, role: staff.role, action: 'chargeback.' + outcome, targetType: 'case', targetId: cs.id });
      return { ok: true };
    });
  }

  // ---------- settlement and reconciliation ----------
  // PSP funds arrive in the segregated account per the PSP settlement report.
  settle() {
    let n = 0;
    for (const s of this.db.all("SELECT s.*, t.id tx_id, t.currency tcur, t.amount_cents tamt, t.settled FROM psp_settlements s JOIN transactions t ON t.psp_ref=s.psp_ref AND t.direction='deposit' WHERE t.status='completed' AND t.settled=0 AND s.kind='capture'")) {
      this.db.tx(() => {
        this.app.ledger.post({ kind: 'psp_settlement', refType: 'transaction', refId: s.tx_id, idemKey: 'settle:' + s.tx_id, lines: [
          { account: `psp:${s.psp}:${s.tcur}`, currency: s.tcur, amount: s.tamt }, { account: 'bank:seg:' + s.tcur, currency: s.tcur, amount: -s.tamt }] });
        this.db.run('INSERT INTO bank_statement(bank_account, at, amount_cents, currency, ref, kind) VALUES(@b,@at,@a,@c,@r,\'psp_settlement\')', { b: 'seg:' + s.tcur, at: this.now(), a: s.tamt, c: s.tcur, r: s.psp_ref });
        this.db.run('UPDATE transactions SET settled=1 WHERE id=@id', { id: s.tx_id });
      });
      n++;
    }
    return n;
  }
  // Client money requirement per currency (PAY-06).
  clientMoneyRequirement(ccy) {
    let req = 0;
    for (const a of this.db.all('SELECT id FROM trading_accounts WHERE is_demo=0 AND currency=@c', { c: ccy })) req += Math.max(0, this.app.ledger.balance('client:' + a.id, ccy));
    if (ccy === 'USD') for (const p of this.db.all('SELECT id FROM partners')) req += Math.max(0, this.app.ledger.balance('ibwallet:' + p.id, 'USD'));
    req += Math.max(0, this.app.ledger.balance('pending_wd:' + ccy, ccy));
    return req;
  }
  reconcile({ sweep = true, by = null } = {}) {
    const date = serverParts(this.now(), this.app.config.serverUtcOffsetHours).date;
    const details = { currencies: {}, ledger: null, psp: null };
    let ok = true;
    for (const ccy of this.app.config.baseCurrencies) {
      const req = this.clientMoneyRequirement(ccy);
      const segLedger = -this.app.ledger.balance('bank:seg:' + ccy, ccy);
      const bankStmt = this.db.get('SELECT COALESCE(SUM(amount_cents),0) s FROM bank_statement WHERE bank_account=@b', { b: 'seg:' + ccy }).s;
      const stmtBreak = segLedger - bankStmt;
      let swept = 0;
      if (sweep && stmtBreak === 0 && segLedger !== req) {
        swept = req - segLedger; // + = top up from house, - = release surplus to house
        this.app.ledger.post({ kind: 'client_money_sweep', refType: 'recon', refId: date, memo: 'Daily client money sweep', lines: [
          { account: 'bank:seg:' + ccy, currency: ccy, amount: -swept }, { account: 'bank:house:' + ccy, currency: ccy, amount: swept }] });
        this.db.run("INSERT INTO bank_statement(bank_account, at, amount_cents, currency, ref, kind) VALUES(@b,@at,@a,@c,@r,'sweep')", { b: 'seg:' + ccy, at: this.now(), a: swept, c: ccy, r: 'SWEEP-' + date });
        this.db.run("INSERT INTO bank_statement(bank_account, at, amount_cents, currency, ref, kind) VALUES(@b,@at,@a,@c,@r,'sweep')", { b: 'house:' + ccy, at: this.now(), a: -swept, c: ccy, r: 'SWEEP-' + date });
      }
      const segAfter = -this.app.ledger.balance('bank:seg:' + ccy, ccy);
      const pass = stmtBreak === 0 && segAfter >= req;
      if (!pass) ok = false;
      details.currencies[ccy] = { requirement: req / 100, segregatedLedger: segAfter / 100, bankStatement: (bankStmt + swept) / 100, statementBreak: stmtBreak / 100, swept: swept / 100, pass };
    }
    const v = this.app.ledger.verify();
    details.ledger = { balanced: v.ok, totals: v.totals };
    if (!v.ok) ok = false;
    details.psp = this.pspRecon(date);
    if (details.psp.unexplained > 0) ok = false;
    const r = this.db.run('INSERT INTO reconciliations(kind, run_date, status, details, created_at) VALUES(\'client_money\',@d,@s,@det,@at)', { d: date, s: ok ? 'pass' : 'break', det: details, at: this.now() });
    if (!ok) {
      this.app.compliance.openCase({ kind: 'recon_break', queue: 'finance', priority: 'critical', details: { reconId: Number(r.lastInsertRowid), date } });
      for (const u of this.db.all("SELECT id FROM users WHERE role IN ('finance','compliance','mlro')")) this.app.notifier.notify(u.id, 'recon', T('Reconciliation break', 'فرق في التسوية'), T(`Client money reconciliation for ${date} has a break. Escalate today.`, `توجد فروقات في تسوية أموال العملاء بتاريخ ${date}. يجب التصعيد اليوم.`));
    }
    return { id: Number(r.lastInsertRowid), date, status: ok ? 'pass' : 'break', details };
  }
  // PSP-04: daily PSP reconciliation against settlement reports.
  pspRecon(date) {
    const ours = this.db.all("SELECT psp_ref, psp, amount_cents FROM transactions WHERE direction='deposit' AND status='completed' AND method NOT IN ('wire') AND psp_ref IS NOT NULL");
    const theirs = this.db.all("SELECT psp_ref, psp, amount_cents FROM psp_settlements WHERE kind='capture'");
    const tMap = new Map(theirs.map((t) => [t.psp_ref, t]));
    const oMap = new Map(ours.map((t) => [t.psp_ref, t]));
    const missingAtPsp = ours.filter((o) => !tMap.has(o.psp_ref) || tMap.get(o.psp_ref).amount_cents !== o.amount_cents).map((o) => o.psp_ref);
    const unknownAtUs = theirs.filter((t) => !oMap.has(t.psp_ref)).map((t) => t.psp_ref);
    const heldOk = unknownAtUs.filter((r) => this.db.get("SELECT 1 FROM transactions WHERE psp_ref=@r AND status IN ('held','returned')", { r }));
    const unexplained = missingAtPsp.length + unknownAtUs.length - heldOk.length;
    return { date, matched: ours.length - missingAtPsp.length, missingAtPsp, unknownAtUs, explainedHeld: heldOk.length, unexplained };
  }

  // ---------- documents ----------
  receiptPdf(tx, ownerName) {
    const d = new PdfDoc({ title: 'Receipt ' + tx.receipt_no, header: 'Transaction receipt', footer: `${this.app.config.entity.legalName} - regulated by the FSC Mauritius, licence ${this.app.config.entity.licenceNo}` });
    d.text('Transaction receipt', { size: 16, bold: true }).space(6);
    const rows = [['Receipt number', tx.receipt_no || '-'], ['Client', ownerName], ['Type', tx.direction], ['Method', tx.method], ['Amount', `${(tx.amount_cents / 100).toFixed(2)} ${tx.currency}`],
      ['Paid amount', tx.pay_amount ? `${tx.pay_amount} ${tx.pay_currency}` : '-'], ['Status', tx.status], ['Created', new Date(tx.created_at).toISOString()],
      ['Completed', tx.completed_at ? new Date(tx.completed_at).toISOString() : '-'], ['Reference', tx.uid], ['Trading account', tx.account_id ? String(this.app.engine.accounts.get(tx.account_id)?.login || '') : '-']];
    for (const [k, v] of rows) d.text(`${k.padEnd(18)} ${v}`, { mono: true, size: 10 });
    d.space(10).wrap(this.app.config.riskWarning.en, { size: 7.5, color: '0.4 0.4 0.4', width: 120 });
    return d.build();
  }
}

module.exports = { Payments, METHODS, namesMatch };
