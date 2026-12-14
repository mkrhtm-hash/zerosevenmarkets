'use strict';
// Double-entry ledger (PAY-05, critical rule 2). Amounts are integer minor units (cents).
// Sign convention: credit-normal. A positive client:<id> balance is money owed to the client;
// asset accounts (banks, PSP receivables) therefore carry negative balances. Every journal sums
// to zero per currency, so the whole ledger always sums to zero per currency.
//
// Ledger accounts:
//   client:<tradingAccountId>      client trading account balance (liability)
//   ibwallet:<partnerId>           IB commission wallet (liability, USD)
//   pending_wd:<ccy>               withdrawals approved for payment / in flight (liability)
//   psp:<psp>:<ccy>                PSP receivable (asset)
//   bank:seg:<ccy>                 segregated client money bank account (asset)
//   bank:house:<ccy>               company bank account (asset)
//   income:dealing|commission|swap|fees, expense:ib_rebate|cpa|nbp, adjust:manual, demo:funding

const toCents = (x) => Math.round(x * 100);

class Ledger {
  constructor({ db, clock }) {
    this.db = db; this.clock = clock; this.bal = new Map(); this.listeners = [];
    for (const r of db.all('SELECT account, currency, SUM(amount) s FROM ledger_entries GROUP BY account, currency')) this.bal.set(r.account + '|' + r.currency, r.s);
  }
  balance(account, ccy) { return this.bal.get(account + '|' + ccy) || 0; }
  /** lines: [{account, currency, amount (cents, integer)}] */
  post({ kind, refType = null, refId = null, memo = null, idemKey = null, by = null, lines }) {
    if (idemKey) {
      const ex = this.db.get('SELECT id FROM journals WHERE idem_key=@k', { k: idemKey });
      if (ex) return { id: ex.id, duplicate: true };
    }
    const sums = {};
    const clean = lines.filter((l) => l.amount !== 0);
    for (const l of clean) {
      if (!Number.isInteger(l.amount)) throw new Error('Ledger amounts must be integer cents');
      sums[l.currency] = (sums[l.currency] || 0) + l.amount;
    }
    for (const [c, s] of Object.entries(sums)) if (s !== 0) throw new Error(`Unbalanced journal ${kind}: ${c} ${s}`);
    if (!clean.length) return { id: null, empty: true };
    const now = this.clock.now();
    return this.db.tx(() => {
      const j = this.db.run('INSERT INTO journals(kind, ref_type, ref_id, memo, idem_key, created_at, created_by) VALUES(@kind,@rt,@ri,@memo,@k,@now,@by)',
        { kind, rt: refType, ri: refId == null ? null : String(refId), memo, k: idemKey, now, by });
      const id = Number(j.lastInsertRowid);
      for (const l of clean) {
        this.db.run('INSERT INTO ledger_entries(journal_id, account, currency, amount, created_at) VALUES(@j,@a,@c,@m,@now)', { j: id, a: l.account, c: l.currency, m: l.amount, now });
        const k = l.account + '|' + l.currency;
        this.bal.set(k, (this.bal.get(k) || 0) + l.amount);
      }
      for (const fn of this.listeners) fn(clean);
      return { id };
    });
  }
  // Proof that the ledger balances (critical rule 2): per-currency totals must all be zero,
  // and the in-memory balance cache must equal the stored entries.
  verify() {
    const totals = this.db.all('SELECT currency, SUM(amount) s, COUNT(*) n FROM ledger_entries GROUP BY currency');
    const unbalanced = totals.filter((t) => t.s !== 0);
    const stored = this.db.all('SELECT account, currency, SUM(amount) s FROM ledger_entries GROUP BY account, currency');
    const mismatches = stored.filter((r) => (this.bal.get(r.account + '|' + r.currency) || 0) !== r.s);
    const unbal = this.db.all('SELECT journal_id, currency, SUM(amount) s FROM ledger_entries GROUP BY journal_id, currency HAVING s <> 0');
    return { ok: !unbalanced.length && !mismatches.length && !unbal.length, totals, unbalanced, mismatches, unbalancedJournals: unbal.length };
  }
  entriesFor(account, ccy, from = 0, to = Infinity) {
    return this.db.all(`SELECT e.amount, e.created_at, j.kind, j.memo, j.ref_type, j.ref_id, j.id journal_id FROM ledger_entries e JOIN journals j ON j.id=e.journal_id
      WHERE e.account=@a AND e.currency=@c AND e.created_at BETWEEN @f AND @t ORDER BY e.id`, { a: account, c: ccy, f: from, t: to === Infinity ? 8.64e15 : to });
  }
  sumBefore(account, ccy, before) {
    return this.db.get('SELECT COALESCE(SUM(amount),0) s FROM ledger_entries WHERE account=@a AND currency=@c AND created_at < @b', { a: account, c: ccy, b: before }).s;
  }
}

module.exports = { Ledger, toCents };
