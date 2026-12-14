'use strict';
// Simulated payment service providers in TEST MODE (stand-ins for the candidate PSPs in 12.2).
// They behave like hosted payment pages: card numbers are entered on the PSP page and never reach
// the broker's application, database or logs (PAY-07). Results come back as signed callbacks.
const C = require('../lib/crypto');
const { serverParts } = require('../lib/clock');

const TEST_CARDS = {
  '4242424242424242': { brand: 'Visa', outcome: 'approve', tds: 'frictionless' },
  '5555555555554444': { brand: 'Mastercard', outcome: 'approve', tds: 'frictionless' },
  '4000002760003184': { brand: 'Visa', outcome: 'approve', tds: 'challenge' },
  '4000000000000002': { brand: 'Visa', outcome: 'decline', reason: 'do_not_honor' },
  '4000000000009995': { brand: 'Visa', outcome: 'decline', reason: 'insufficient_funds' },
  '4000000000000119': { brand: 'Visa', outcome: 'primary_unavailable', tds: 'frictionless' }
};
function luhn(n) { let s = 0, alt = false; for (let i = n.length - 1; i >= 0; i--) { let d = +n[i]; if (alt) { d *= 2; if (d > 9) d -= 9; } s += d; alt = !alt; } return s % 10 === 0; }
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

class PspSim {
  constructor(app) { this.app = app; this.vault = new Map(); this.pending3ds = new Map(); this.delayMs = 300; }
  get db() { return this.app.db; }
  ref(psp) { return psp.toUpperCase().slice(0, 3) + '-' + C.token(9); }
  // Send a signed callback to the broker (in-process transport with network-like delay).
  callback(psp, body, delay = this.delayMs) {
    const raw = JSON.stringify({ eventId: C.token(10), ...body });
    const sig = this.app.payments.sign(psp, raw);
    const go = () => { try { this.app.payments.handleCallback(psp, raw, sig); } catch (e) { this.app.log.error('psp callback failed', { psp, err: e.message }); } };
    if (delay <= 0) go(); else setTimeout(go, delay);
  }
  settle(psp, ref, cents, currency, kind = 'capture') {
    const date = serverParts(this.app.clock.now(), this.app.config.serverUtcOffsetHours).date;
    this.db.run('INSERT INTO psp_settlements(psp, settle_date, psp_ref, kind, amount_cents, currency, fee_cents) VALUES(@p,@d,@r,@k,@a,@c,@f)',
      { p: psp, d: date, r: ref, k: kind, a: cents, c: currency, f: kind === 'capture' ? Math.round(cents * 0.018) : 0 });
  }
  tx(uid) { return this.db.get('SELECT t.*, c.first_name, c.last_name FROM transactions t JOIN clients c ON c.id=t.client_id WHERE t.uid=@u', { u: uid }); }

  // ---- card (orchestrated: primary checkout, cascade to nuvei; PSP-02, PSP-03) ----
  processCard(uid, { pan, exp, cvv, holder }, delay) {
    const tx = this.tx(uid); if (!tx || tx.status !== 'initiated') return { error: 'Payment session expired' };
    pan = String(pan || '').replace(/\D/g, '');
    if (pan.length < 13 || !luhn(pan)) return { error: 'Invalid card number' };
    const [mm, yy] = String(exp || '').split('/').map((x) => +x);
    if (!mm || !yy || new Date(2000 + yy, mm, 1) < new Date()) return { error: 'Card expired' };
    if (!/^\d{3,4}$/.test(String(cvv || ''))) return { error: 'Invalid CVV' };
    const card = TEST_CARDS[pan] || { brand: pan[0] === '5' ? 'Mastercard' : 'Visa', outcome: 'approve', tds: 'frictionless' };
    const token = 'tok_' + C.sha256('card:' + pan).slice(0, 20); // network token; PAN discarded after this point
    this.vault.set(token, { last4: pan.slice(-4), brand: card.brand });
    const instrument = { kind: 'card', token, last4: pan.slice(-4), brand: card.brand };
    if (card.outcome === 'decline') { this.callback('checkout', { event: 'deposit.declined', txUid: uid, pspRef: this.ref('checkout'), reason: card.reason }, delay); return { done: true, declined: card.reason }; }
    let psp = 'checkout';
    if (card.outcome === 'primary_unavailable') {
      this.callback('checkout', { event: 'deposit.declined', txUid: uid, pspRef: this.ref('checkout'), reason: 'processor_unavailable', cascaded: true }, delay);
      psp = 'nuvei';
    }
    if (card.tds === 'challenge') { const ch = C.token(8); this.pending3ds.set(ch, { uid, psp, instrument, holder }); return { challenge: ch }; }
    this.capture(uid, psp, instrument, holder, { status: 'Y', eci: '05', flow: 'frictionless' }, delay);
    return { done: true };
  }
  complete3ds(ch, code, delay) {
    const p = this.pending3ds.get(ch); if (!p) return { error: 'Session expired' };
    this.pending3ds.delete(ch);
    if (String(code) !== '1234') { this.callback(p.psp, { event: 'deposit.declined', txUid: p.uid, pspRef: this.ref(p.psp), reason: '3ds_failed' }, delay); return { done: true, declined: '3ds_failed' }; }
    this.capture(p.uid, p.psp, p.instrument, p.holder, { status: 'Y', eci: '05', flow: 'challenge' }, delay);
    return { done: true };
  }
  capture(uid, psp, instrument, payerName, threeDS, delay, extra = {}) {
    const tx = this.tx(uid);
    const ref = this.ref(psp);
    this.settle(psp, ref, tx.amount_cents, tx.currency);
    this.callback(psp, { event: 'deposit.captured', txUid: uid, pspRef: ref, amount: tx.amount_cents / 100, currency: tx.currency, payerName, threeDS, instrument, ...extra }, delay);
    return ref;
  }
  ewallet(uid, psp, { email, payerName }, delay) {
    const tx = this.tx(uid); if (!tx || tx.status !== 'initiated') return { error: 'Payment session expired' };
    if (!/@/.test(email || '')) return { error: 'Enter your wallet e-mail' };
    const token = 'ew_' + C.sha256(psp + email).slice(0, 16);
    this.capture(uid, psp, { kind: 'ewallet', token, label: `${psp === 'skrill' ? 'Skrill' : 'Neteller'} ${email.replace(/^(.).*@/, '$1***@')}` }, payerName, null, delay);
    return { done: true };
  }
  local(uid, { bank, payerName }, delay) {
    const tx = this.tx(uid); if (!tx || tx.status !== 'initiated') return { error: 'Payment session expired' };
    this.capture(uid, 'localpay', { kind: 'local_bank', token: 'lb_' + C.sha256(bank + payerName).slice(0, 16), label: `${bank} (local transfer)` }, payerName, null, delay);
    return { done: true };
  }
  crypto(uid, { fromAddress, network }, delay) {
    const tx = this.tx(uid); if (!tx || tx.status !== 'initiated') return { error: 'Payment session expired' };
    if (!fromAddress || fromAddress.length < 10) return { error: 'Enter the sending wallet address' };
    // Blockchain analytics (PSP-07): simulated risk score
    const risky = /^(bad|mix|tornado|dark)/i.test(fromAddress);
    const riskScore = risky ? 88 : 5 + C.randInt(0, 20);
    this.capture(uid, 'cryptopay', { kind: 'usdt', token: 'w_' + C.sha256(fromAddress).slice(0, 16), label: `USDT ${network} ${fromAddress.slice(0, 6)}…${fromAddress.slice(-4)}` },
      `${tx.first_name} ${tx.last_name}`, null, delay > 0 ? delay * 6 : delay, { riskScore, network });
    return { done: true, pendingConfirmations: true };
  }
  refundCapture(tx) {
    this.settle(tx.psp, 'RF-' + tx.psp_ref, -tx.amount_cents, tx.currency, 'refund');
  }
  payout(tx, leg, delay = this.delayMs) {
    this.db.run("UPDATE payout_legs SET status='processing' WHERE id=@id", { id: leg.id });
    const ref = this.ref(leg.psp || 'swift');
    if (leg.psp && leg.psp !== 'swift') this.settle(leg.psp, ref, -leg.amount_cents, tx.currency, 'payout');
    this.callback(leg.psp || 'swift', { event: 'payout.completed', legId: leg.id, pspRef: ref, amount: leg.amount_cents / 100, currency: tx.currency }, delay);
  }
  chargeback(txId, reason = 'fraudulent') {
    const tx = this.db.get('SELECT * FROM transactions WHERE id=@id', { id: txId });
    this.callback(tx.psp, { event: 'chargeback', pspRef: tx.psp_ref, amount: tx.amount_cents / 100, reason }, 0);
  }

  // ---- hosted pages (no scripts; CSP-compliant) ----
  page(title, body) {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font-family:system-ui,Segoe UI,Arial,sans-serif;background:#eef1f6;margin:0;color:#0f1d3a}.w{max-width:440px;margin:24px auto;background:#fff;border-radius:12px;box-shadow:0 4px 20px #0002;overflow:hidden}
.h{background:#1d2b4f;color:#fff;padding:14px 18px;font-weight:600}.tm{background:#fde68a;color:#713f12;font-size:12px;padding:6px 18px}.b{padding:18px}label{display:block;font-size:13px;margin:10px 0 4px}
input,select{width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:15px;box-sizing:border-box}button{margin-top:16px;width:100%;padding:12px;border:0;border-radius:8px;background:#0f766e;color:#fff;font-size:16px;cursor:pointer}
.amt{font-size:22px;font-weight:700;margin:4px 0 10px}.e{background:#fee2e2;color:#991b1b;padding:8px;border-radius:6px;font-size:13px}.s{font-size:12px;color:#475569;margin-top:12px}code{background:#f1f5f9;padding:1px 4px;border-radius:4px}</style></head>
<body><div class="w"><div class="h">${esc(title)}</div><div class="tm">TEST MODE: simulated payment provider. No real money moves.</div><div class="b">${body}</div></div></body></html>`;
  }
  render(method, uid, err) {
    const tx = this.tx(uid);
    if (!tx) return this.page('Payment', '<p>Payment session not found.</p>');
    if (tx.status !== 'initiated') return this.page('Payment', `<p>This payment is ${esc(tx.status)}.</p><p><a href="/#/portal/cashier">Back to ZeroSevenMarkets</a></p>`);
    const amt = `<div class="amt">${(tx.amount_cents / 100).toFixed(2)} ${esc(tx.currency)}</div><div>Merchant: ZeroSevenMarkets Ltd</div>`;
    const e = err ? `<p class="e">${esc(err)}</p>` : '';
    const name = esc(`${tx.first_name} ${tx.last_name}`);
    if (method === 'card') return this.page('Secure card payment · PraxisCashier (simulated)', `${amt}${e}<form method="post">
<label>Cardholder name</label><input name="holder" value="${name}" required><label>Card number</label><input name="pan" inputmode="numeric" autocomplete="cc-number" required>
<label>Expiry (MM/YY)</label><input name="exp" placeholder="12/29" required><label>CVV</label><input name="cvv" inputmode="numeric" required><button>Pay</button></form>
<div class="s">Test cards: <code>4242 4242 4242 4242</code> approve · <code>4000 0027 6000 3184</code> 3-D Secure challenge (code 1234) · <code>4000 0000 0000 0119</code> primary PSP down, cascades to backup · <code>4000 0000 0000 0002</code> declined. Any future expiry, any CVV.</div>`);
    if (method === 'skrill' || method === 'neteller') return this.page(`${method === 'skrill' ? 'Skrill' : 'Neteller'} (simulated)`, `${amt}${e}<form method="post">
<label>Wallet e-mail</label><input name="email" type="email" required><label>Wallet holder name</label><input name="payerName" value="${name}" required><label>Password</label><input name="pw" type="password" required><button>Pay now</button></form>
<div class="s">Change the holder name to test the third-party payment block.</div>`);
    if (method === 'local_bank') return this.page('Local bank transfer (simulated partner)', `${amt}<div>You pay: <b>${tx.pay_amount} ${esc(tx.pay_currency)}</b></div>${e}<form method="post">
<label>Your bank</label><select name="bank"><option>Emirates NBD</option><option>Al Rajhi Bank</option><option>National Bank of Kuwait</option><option>QNB</option><option>Bank Muscat</option><option>Arab Bank</option><option>CIB Egypt</option></select>
<label>Account holder name</label><input name="payerName" value="${name}" required><button>Confirm transfer</button></form>`);
    if (method === 'usdt') {
      const net = (tx.note || '').includes('ERC') ? 'ERC-20' : 'TRC-20';
      const addr = net === 'ERC-20' ? '0x' + C.sha256('erc' + uid).slice(0, 40) : 'T' + C.sha256('trc' + uid).slice(0, 33);
      return this.page('USDT deposit (simulated processor)', `<div class="amt">${tx.pay_amount} USDT</div><div>Network: <b>${net}</b></div><label>Send to this address</label><input readonly value="${addr}">${e}
<form method="post"><input type="hidden" name="network" value="${net}"><label>Your sending wallet address</label><input name="fromAddress" required><button>I have sent the funds</button></form>
<div class="s">Addresses starting with <code>mix</code> or <code>bad</code> score as high-risk in blockchain analytics and are held for Compliance.</div>`);
    }
    return this.page('Payment', '<p>Unsupported method.</p>');
  }
  render3ds(ch, err) {
    return this.page('3-D Secure verification (simulated issuer)', `${err ? `<p class="e">${esc(err)}</p>` : ''}<p>Your bank sent a one-time code to your phone.</p>
<form method="post" action="/psp-sim/3ds/${esc(ch)}"><label>Verification code</label><input name="code" inputmode="numeric" required><button>Verify</button></form><div class="s">Test code: <code>1234</code></div>`);
  }
}

module.exports = { PspSim, TEST_CARDS };
