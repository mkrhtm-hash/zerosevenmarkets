'use strict';
// Funding (section 12) and the IB programme (section 13).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { makeApp, fastClient, fresh, k } = require('./helpers');

const card = (app, uid, holder) => app.psp.processCard(uid, { pan: '4242424242424242', exp: '12/29', cvv: '123', holder }, 0);
const holderOf = (app, clientId) => { const c = app.clients.get(clientId); return `${c.first_name} ${c.last_name}`; };

test('deposit idempotency keys are scoped to the client', () => {
  const app = makeApp();
  try {
    const a = fastClient(app), b = fastClient(app);
    const da = app.payments.initiateDeposit(app.clients.get(a.clientId), { accountId: a.account.id, method: 'card', amount: 500, idemKey: 'same-key' });
    const db = app.payments.initiateDeposit(app.clients.get(b.clientId), { accountId: b.account.id, method: 'card', amount: 500, idemKey: 'same-key' });
    assert.notEqual(da.transaction.uid, db.transaction.uid, 'another client never receives someone else\'s payment session');
    const again = app.payments.initiateDeposit(app.clients.get(a.clientId), { accountId: a.account.id, method: 'card', amount: 500, idemKey: 'same-key' });
    assert.equal(again.transaction.uid, da.transaction.uid);
  } finally { app.stop(); }
});

test('card deposit is credited once, minimum first deposit enforced, receipt issued', () => {
  const app = makeApp();
  try {
    const a = fastClient(app);
    assert.throws(() => app.payments.initiateDeposit(app.clients.get(a.clientId), { accountId: a.account.id, method: 'card', amount: 50, idemKey: k() }), { code: 'BELOW_MINIMUM_DEPOSIT' });
    const d = app.payments.initiateDeposit(app.clients.get(a.clientId), { accountId: a.account.id, method: 'card', amount: 1000, idemKey: k() });
    card(app, d.transaction.uid, holderOf(app, a.clientId));
    const r2 = card(app, d.transaction.uid, holderOf(app, a.clientId));
    assert.ok(r2.error, 'a completed payment session cannot be paid twice');
    assert.equal(app.ledger.balance('client:' + a.account.id, 'USD'), 100000);
    const tx = app.db.get('SELECT * FROM transactions WHERE uid=@u', { u: d.transaction.uid });
    assert.equal(tx.status, 'completed');
    assert.match(tx.receipt_no, /^DP/);
    const pdf = app.payments.receiptPdf(tx, holderOf(app, a.clientId)).toString('latin1');
    assert.ok(pdf.startsWith('%PDF') && pdf.includes(tx.receipt_no), 'PDF receipt');
  } finally { app.stop(); }
});

test('third-party card payer is held for compliance, not credited', () => {
  const app = makeApp();
  try {
    const a = fastClient(app);
    const d = app.payments.initiateDeposit(app.clients.get(a.clientId), { accountId: a.account.id, method: 'card', amount: 1000, idemKey: k() });
    card(app, d.transaction.uid, 'Somebody Else');
    assert.equal(app.ledger.balance('client:' + a.account.id, 'USD'), 0);
    assert.equal(app.db.get('SELECT status FROM transactions WHERE uid=@u', { u: d.transaction.uid }).status, 'held');
    assert.ok(app.db.get("SELECT 1 FROM cases WHERE client_id=@c AND kind='aml' AND status='open'", { c: a.clientId }));
  } finally { app.stop(); }
});

test('withdrawal: limited to free margin, held in the ledger, refunded to the card first', () => {
  const app = makeApp();
  try {
    const a = fastClient(app);
    const d = app.payments.initiateDeposit(app.clients.get(a.clientId), { accountId: a.account.id, method: 'card', amount: 2000, idemKey: k() });
    card(app, d.transaction.uid, holderOf(app, a.clientId));
    fresh(app, 'XAUUSD');
    app.engine.placeOrder({ accountId: a.account.id, symbol: 'XAUUSD', side: 'buy', volume: 0.5, clientKey: k() }, a.ctx);
    const st = app.engine.state(a.acct);
    assert.throws(() => app.payments.requestWithdrawal(app.clients.get(a.clientId), { accountId: a.account.id, amount: Math.ceil(st.freeMargin) + 1, idemKey: k() }), { code: 'EXCEEDS_FREE_MARGIN' });
    const before = app.ledger.balance('client:' + a.account.id, 'USD');
    const w = app.payments.requestWithdrawal(app.clients.get(a.clientId), { accountId: a.account.id, amount: 100, idemKey: 'wd-1' });
    const w2 = app.payments.requestWithdrawal(app.clients.get(a.clientId), { accountId: a.account.id, amount: 100, idemKey: 'wd-1' });
    assert.ok(w2.duplicate);
    assert.equal(app.ledger.balance('client:' + a.account.id, 'USD'), before - 10000, 'held once');
    const legs = app.db.all('SELECT * FROM payout_legs WHERE tx_id=@t', { t: w.transaction.id });
    assert.equal(legs[0].method, 'card', 'card refund first (anti-money-laundering: return to source)');
    assert.ok(app.ledger.verify().ok);
  } finally { app.stop(); }
});

test('IB rebates: accrue on closed trades, exclude scalps, master IB gets its tier-2 share, posted once', () => {
  const app = makeApp();
  try {
    const staff = { id: app.auth.createUser({ role: 'partnerships', email: 'p@test.example', name: 'P', password: null }), role: 'partnerships' };
    const mkPartner = (email, parentCode) => {
      const uid = app.auth.createUser({ role: 'ib', email, name: email, password: null, phone: '+97150' + crypto.randomInt(1e6, 9e6) });
      const p = app.ib.apply(uid, { kind: 'individual', country: 'AE', parentCode, acceptAgreement: true });
      app.clients.uploadDocument(null, { kind: 'partner_kyc', filename: 'id.pdf', mime: 'application/pdf', dataB64: crypto.randomBytes(512).toString('base64') }, p.id);
      return app.ib.approve(p.id, staff);
    };
    const master = mkPartner('master@test.example');
    const masterCode = app.db.get('SELECT code FROM referral_links WHERE partner_id=@p', { p: master.id }).code;
    const sub = mkPartner('sub@test.example', masterCode);
    const c = fastClient(app, { deposit: 50000 });
    app.db.run('UPDATE clients SET ib_partner_id=@p WHERE id=@c', { p: sub.id, c: c.clientId });

    fresh(app, 'EURUSD');
    const o = app.engine.placeOrder({ accountId: c.account.id, symbol: 'EURUSD', side: 'buy', volume: 2, clientKey: k() }, c.ctx);
    app.clock.advance(5 * 60000); fresh(app, 'EURUSD');
    app.engine.closePosition({ accountId: c.account.id, positionId: o.position.id, clientKey: k() }, c.ctx);
    const scalp = app.engine.placeOrder({ accountId: c.account.id, symbol: 'EURUSD', side: 'buy', volume: 1, clientKey: k() }, c.ctx);
    app.clock.advance(30000); fresh(app, 'EURUSD');
    app.engine.closePosition({ accountId: c.account.id, positionId: scalp.position.id, clientKey: k() }, c.ctx);

    const rows = app.db.all('SELECT partner_id, tier, lots, rate, amount_cents, status, exclude_reason FROM ib_commissions ORDER BY id');
    const t1 = rows.filter((r) => r.partner_id === sub.id), t2 = rows.filter((r) => r.partner_id === master.id);
    assert.equal(t1[0].amount_cents, 8 * 2 * 100, 'USD 8 per lot on FX, 2 lots');
    assert.equal(t2[0].amount_cents, 2 * 2 * 100, 'master: 25% of the sub-IB rate');
    assert.equal(t1[1].status, 'excluded'); assert.equal(t1[1].exclude_reason, 'HOLD_UNDER_2_MIN');
    assert.equal(t1[1].amount_cents, 0);

    app.clock.advance(1000);
    const p1 = app.ib.postDaily(app.clock.now());
    const p2 = app.ib.postDaily(app.clock.now());
    assert.equal(p1.totalCents, 1600 + 400);
    assert.equal(p2.totalCents, 0, 'nothing posted twice');
    assert.equal(app.ledger.balance('ibwallet:' + sub.id, 'USD'), 1600);
    assert.equal(app.ledger.balance('ibwallet:' + master.id, 'USD'), 400);
    assert.ok(app.ledger.verify().ok);
  } finally { app.stop(); }
});
