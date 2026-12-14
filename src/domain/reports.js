'use strict';
// Reporting (section 17), management dashboard (BO-07), funnel (OAA-05), statements (SRV-10).
const fs = require('node:fs');
const path = require('node:path');
const { PdfDoc } = require('../lib/pdf');
const { serverParts, serverToMs } = require('../lib/clock');

class Reports {
  constructor(app) { this.app = app; }
  get db() { return this.app.db; }
  usd(a, c) { return this.app.prices.convert(a, c, 'USD'); }

  management(from, to) {
    const p = { f: from, t: to };
    const db = this.db;
    const sumUSD = (dir) => db.all(`SELECT amount_cents, currency FROM transactions WHERE direction=@d AND status='completed' AND completed_at BETWEEN @f AND @t`, { d: dir, ...p })
      .reduce((s, r) => s + this.usd(r.amount_cents / 100, r.currency), 0);
    const ledgerUSD = (acc) => db.all(`SELECT e.currency, SUM(e.amount) s FROM ledger_entries e WHERE e.account=@a AND e.created_at BETWEEN @f AND @t GROUP BY e.currency`, { a: acc, ...p })
      .reduce((s, r) => s + this.usd(-r.s / 100, r.currency), 0);
    const commission = ledgerUSD('income:commission'), swap = ledgerUSD('income:swap'), dealing = ledgerUSD('income:dealing');
    const ibRebate = -ledgerUSD('expense:ib_rebate'), cpa = -ledgerUSD('expense:cpa'), nbp = -ledgerUSD('expense:nbp');
    let markup = 0;
    for (const d of db.all(`SELECT d.symbol, d.volume, a.pricing_group FROM deals d JOIN trading_accounts a ON a.id=d.account_id WHERE d.is_demo=0 AND d.at BETWEEN @f AND @t`, p)) {
      const inst = this.app.engine.instruments.get(d.symbol); const g = this.app.engine.groups.get(d.pricing_group);
      if (!inst || !g) continue;
      markup += this.usd((g.markup[inst.tier_group] || 0) * inst.pip_size / 2 * inst.contract_size * d.volume, inst.quote_ccy);
    }
    const lots = db.get("SELECT COALESCE(SUM(volume),0) l, COUNT(*) n FROM deals WHERE is_demo=0 AND entry='out' AND at BETWEEN @f AND @t", p);
    const r2 = (x) => Math.round(x * 100) / 100;
    return {
      from, to,
      newAccounts: db.get('SELECT COUNT(*) n FROM clients WHERE demo_only=0 AND created_at BETWEEN @f AND @t', p).n,
      demoAccounts: db.get('SELECT COUNT(*) n FROM trading_accounts WHERE is_demo=1 AND created_at BETWEEN @f AND @t', p).n,
      verifiedAccounts: db.get('SELECT COUNT(*) n FROM clients WHERE approved_at BETWEEN @f AND @t', p).n,
      fundedAccounts: db.get("SELECT COUNT(*) n FROM funnel_events WHERE step='funded' AND at BETWEEN @f AND @t", p).n,
      depositsUSD: r2(sumUSD('deposit')), withdrawalsUSD: r2(sumUSD('withdrawal')),
      lotsTraded: r2(lots.l), closedTrades: lots.n,
      revenue: { commission: r2(commission), swap: r2(swap), dealingPnl: r2(dealing), spreadMarkup: r2(markup), total: r2(commission + swap + dealing + markup) },
      costs: { ibCommission: r2(ibRebate), cpa: r2(cpa), negativeBalanceProtection: r2(nbp) },
      ibCommission: r2(ibRebate + cpa),
      stopOuts: db.get('SELECT COUNT(*) n FROM stopouts WHERE at BETWEEN @f AND @t', p).n,
      openCases: db.get("SELECT COUNT(*) n FROM cases WHERE status='open'").n,
      pendingWithdrawals: db.get("SELECT COUNT(*) n FROM transactions WHERE status='pending_approval'").n,
      latency: this.latency()
    };
  }
  latency() {
    const a = [...this.app.engine.metrics.orderLatency].sort((x, y) => x - y);
    const q = (p) => (a.length ? +a[Math.min(a.length - 1, Math.floor(p * a.length))].toFixed(3) : null);
    return { samples: a.length, p50: q(0.5), p99: q(0.99), max: a.length ? +a[a.length - 1].toFixed(3) : null };
  }
  funnel(from, to, by = 'country') {
    const col = { country: 'country', channel: 'channel', ib: 'partner_id' }[by] || 'country';
    const rows = this.db.all(`SELECT ${col} k, step, COUNT(*) n FROM funnel_events WHERE at BETWEEN @f AND @t GROUP BY k, step`, { f: from, t: to });
    const out = {};
    for (const r of rows) { const k = r.k == null ? '(none)' : String(r.k); (out[k] ||= { key: k, started: 0, verified: 0, approved: 0, funded: 0, traded: 0 })[r.step] = r.n; }
    const total = { key: 'Total', started: 0, verified: 0, approved: 0, funded: 0, traded: 0 };
    for (const v of Object.values(out)) for (const s of ['started', 'verified', 'approved', 'funded', 'traded']) total[s] += v[s];
    const med = this.db.all(`SELECT (a.at - s.at) d FROM funnel_events s JOIN funnel_events a ON a.client_id=s.client_id AND a.step='approved' WHERE s.step='started' AND s.at BETWEEN @f AND @t ORDER BY d`, { f: from, t: to });
    return { by, rows: Object.values(out).sort((a, b) => b.started - a.started), total, medianMinutesToApproval: med.length ? Math.round(med[Math.floor(med.length / 2)].d / 60000) : null };
  }
  bestExecution(from, to) {
    const p = { f: from, t: to };
    const fills = this.db.all("SELECT symbol, slippage_pips s FROM deals WHERE entry='in' AND is_demo=0 AND at BETWEEN @f AND @t", p);
    const by = {};
    for (const d of fills) {
      const e = by[d.symbol] ||= { symbol: d.symbol, fills: 0, positive: 0, negative: 0, zero: 0, sum: 0 };
      e.fills++; e.sum += d.s || 0;
      if ((d.s || 0) < 0) e.positive++; else if ((d.s || 0) > 0) e.negative++; else e.zero++;
    }
    const rejects = this.db.all("SELECT reject_code code, COUNT(*) n FROM orders WHERE status='rejected' AND created_at BETWEEN @f AND @t GROUP BY reject_code ORDER BY n DESC", p);
    return { from, to, totalFills: fills.length, venue: 'ZSM-AGENCY (LP: simulated feed)', bySymbol: Object.values(by).map((e) => ({ ...e, avgSlippagePips: +(e.sum / e.fills).toFixed(3) })), rejects,
      note: 'Slippage in pips: negative = price improvement for the client (positive slippage), positive = adverse.' };
  }
  tradeReportCsv(from, to) {
    const rows = this.db.all(`SELECT d.id, d.at, a.login, d.client_id, d.symbol, d.side, d.entry, d.volume, d.price, d.bid, d.ask, d.venue, d.profit, d.commission, d.reason
      FROM deals d JOIN trading_accounts a ON a.id=d.account_id WHERE d.is_demo=0 AND d.at BETWEEN @f AND @t ORDER BY d.id`, { f: from, t: to });
    const head = 'deal_id,timestamp_utc,account,client_id,instrument,side,entry,lots,price,bid,ask,venue,profit,commission,reason';
    return [head, ...rows.map((r) => [r.id, new Date(r.at).toISOString(), r.login, r.client_id, r.symbol, r.side, r.entry, r.volume, r.price, r.bid, r.ask, r.venue, r.profit, r.commission, r.reason].join(','))].join('\n');
  }
  archiveDaily(now) {
    const off = this.app.config.serverUtcOffsetHours;
    const today = serverParts(now, off).date;
    const y = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
    const from = serverToMs(y, 0, off), to = serverToMs(today, 0, off) - 1;
    if (!this.app.reportsDir) return null;
    fs.mkdirSync(this.app.reportsDir, { recursive: true });
    const f = path.join(this.app.reportsDir, `trade-report-${y}.csv`);
    fs.writeFileSync(f, this.tradeReportCsv(from, to));
    fs.writeFileSync(path.join(this.app.reportsDir, `client-money-${y}.json`), JSON.stringify(this.db.get("SELECT * FROM reconciliations WHERE kind='client_money' ORDER BY id DESC LIMIT 1") || {}, null, 2));
    return f;
  }
  leverageWeekly(from, to) {
    const p = { f: from, t: to };
    return {
      changes: this.db.all('SELECT l.*, a.login FROM leverage_changes l JOIN trading_accounts a ON a.id=l.account_id WHERE l.at BETWEEN @f AND @t ORDER BY l.id DESC LIMIT 500', p),
      windowPositions: this.db.all(`SELECT window_reason, COUNT(*) n, SUM(volume) lots FROM positions WHERE is_demo=0 AND window_reason IS NOT NULL AND open_at BETWEEN @f AND @t GROUP BY window_reason ORDER BY n DESC`, p),
      volatilityWindows: this.db.all('SELECT * FROM market_windows WHERE kind=\'volatility\' AND (end_at IS NULL OR end_at >= @f) ORDER BY id DESC', p),
      newsEvents: this.db.all("SELECT * FROM economic_events WHERE impact='high' AND at BETWEEN @f AND @t ORDER BY at", p),
      configChanges: this.db.all("SELECT * FROM change_requests WHERE kind IN ('leverage_tiers','equity_tiers','leverage_windows','volatility_window','volatility_cancel') AND requested_at BETWEEN @f AND @t", p)
    };
  }
  pspPerformance(from, to) {
    const p = { f: from, t: to };
    const cb = this.db.all(`SELECT psp, SUM(event='deposit.captured') captured, SUM(event='deposit.declined') declined, SUM(event LIKE 'payout.%') payouts, SUM(event='chargeback') chargebacks,
      SUM(signature_ok=0) bad_signatures FROM psp_callbacks WHERE received_at BETWEEN @f AND @t GROUP BY psp`, p);
    const fees = this.db.all("SELECT psp, SUM(fee_cents)/100.0 fees, SUM(CASE WHEN kind='capture' THEN amount_cents ELSE 0 END)/100.0 volume FROM psp_settlements GROUP BY psp");
    const settle = this.db.all("SELECT psp, AVG(updated_at-created_at)/60000.0 avg_min FROM transactions WHERE direction='deposit' AND status='completed' AND created_at BETWEEN @f AND @t GROUP BY psp", p);
    return cb.map((r) => {
      const f = fees.find((x) => x.psp === r.psp) || {}; const s = settle.find((x) => x.psp === r.psp) || {};
      const att = r.captured + r.declined;
      return { ...r, approvalRate: att ? +(100 * r.captured / att).toFixed(1) : null, fees: f.fees || 0, volume: f.volume || 0, avgCreditMinutes: s.avg_min != null ? +s.avg_min.toFixed(2) : null };
    });
  }
  ibPerformance(from, to) {
    return this.db.all(`SELECT p.id, p.code, COALESCE(p.company_name, p.name) name, p.plan, p.parent_id, p.status,
      (SELECT COUNT(*) FROM clients c WHERE c.ib_partner_id=p.id) clients,
      COALESCE(SUM(CASE WHEN ic.tier=1 THEN ic.lots END),0) lots, COALESCE(SUM(ic.amount_cents),0)/100.0 commission,
      SUM(ic.status='excluded') excluded FROM partners p LEFT JOIN ib_commissions ic ON ic.partner_id=p.id AND ic.created_at BETWEEN @f AND @t
      GROUP BY p.id ORDER BY commission DESC`, { f: from, t: to });
  }

  // Account statement (SRV-10): opening balance + ledger movements = closing balance, reconciled to the ledger.
  statement(acctId, from, to) {
    const eng = this.app.engine; const acct = eng.accounts.get(acctId);
    const ledgerAcc = 'client:' + acctId;
    const opening = this.app.ledger.sumBefore(ledgerAcc, acct.currency, from);
    const entries = this.app.ledger.entriesFor(ledgerAcc, acct.currency, from, to);
    const closing = opening + entries.reduce((s, e) => s + e.amount, 0);
    const deals = this.db.all("SELECT * FROM deals WHERE account_id=@a AND at BETWEEN @f AND @t ORDER BY id", { a: acctId, f: from, t: to });
    const open = [...acct.positions].map((p) => eng.publicPosition(p));
    const live = this.app.ledger.balance(ledgerAcc, acct.currency);
    return { account: { id: acct.id, login: acct.login, type: acct.type, currency: acct.currency }, from, to, opening: opening / 100, closing: closing / 100,
      entries: entries.map((e) => ({ ...e, amount: e.amount / 100 })), deals, openPositions: open, reconciles: to >= this.app.clock.now() ? closing === live : true };
  }
  statementPdf(acctId, from, to, clientName) {
    const s = this.statement(acctId, from, to);
    const e = this.app.config.entity;
    const d = new PdfDoc({ title: `Statement ${s.account.login}`, header: 'Account statement', footer: `${e.legalName} - regulated by the FSC Mauritius, licence ${e.licenceNo}, ${e.address.en}` });
    d.text('Account statement', { size: 16, bold: true });
    d.text(`Client: ${clientName}    Account: ${s.account.login} (${s.account.type}, ${s.account.currency})`);
    d.text(`Period: ${new Date(from).toISOString().slice(0, 10)} to ${new Date(Math.min(to, this.app.clock.now())).toISOString().slice(0, 10)}`).space(4);
    d.text(`Opening balance: ${s.opening.toFixed(2)} ${s.account.currency}`, { bold: true }).space(4);
    d.text('Cash movements (ledger)', { bold: true, size: 11 });
    d.table([{ label: 'Date (UTC)', width: 17 }, { label: 'Type', width: 18 }, { label: 'Reference', width: 22 }, { label: 'Amount', width: 14, align: 'right' }],
      s.entries.map((x) => [new Date(x.created_at).toISOString().slice(0, 16).replace('T', ' '), x.kind, `${x.ref_type || ''} ${x.ref_id || ''}`.trim(), x.amount.toFixed(2)]));
    d.space(4).text(`Closing balance: ${s.closing.toFixed(2)} ${s.account.currency}`, { bold: true }).space(6);
    d.text('Trades', { bold: true, size: 11 });
    d.table([{ label: 'Deal', width: 7 }, { label: 'Time (UTC)', width: 17 }, { label: 'Symbol', width: 8 }, { label: 'Side', width: 5 }, { label: 'In/Out', width: 6 }, { label: 'Lots', width: 7, align: 'right' },
      { label: 'Price', width: 11, align: 'right' }, { label: 'Comm.', width: 8, align: 'right' }, { label: 'Profit', width: 10, align: 'right' }],
    s.deals.map((x) => [x.id, new Date(x.at).toISOString().slice(0, 16).replace('T', ' '), x.symbol, x.side, x.entry, x.volume, x.price, (x.commission || 0).toFixed(2), (x.profit || 0).toFixed(2)]));
    if (s.openPositions.length) {
      d.space(6).text('Open positions', { bold: true, size: 11 });
      d.table([{ label: 'ID', width: 7 }, { label: 'Symbol', width: 8 }, { label: 'Side', width: 5 }, { label: 'Lots', width: 7, align: 'right' }, { label: 'Open', width: 11, align: 'right' }, { label: 'Margin', width: 10, align: 'right' }, { label: 'Lev', width: 7 }, { label: 'Float P/L', width: 11, align: 'right' }],
        s.openPositions.map((p) => [p.id, p.symbol, p.side, p.volume, p.openPrice, p.margin.toFixed(2), '1:' + p.leverage, p.pnl.toFixed(2)]));
    }
    d.space(10).wrap(this.app.config.riskWarning.en, { size: 7.5, color: '0.4 0.4 0.4', width: 120 });
    return d.build();
  }
}

module.exports = { Reports };
