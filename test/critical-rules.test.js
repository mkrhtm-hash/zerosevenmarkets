'use strict';
// Section 16: the five critical business rules, each with an automated proof.
// Writes a JSON report (shown in Back Office > Hard rules) to ZS_REPORT_FILE or data/hard-rules-report.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/app');
const { buildServer } = require('../src/server');
const { Clock } = require('../src/lib/clock');
const { orderMargin, equityCap } = require('../src/domain/leverage');
const { toCents } = require('../src/domain/ledger');
const { makeApp, fastClient, fund, fresh, setMid, k, percentile } = require('./helpers');

const REPORT = process.env.ZS_REPORT_FILE || path.join(__dirname, '..', 'data', 'hard-rules-report.json');
const startedAt = Date.now();
const results = [];

function rule(id, title, text, fn) {
  test(`${id}: ${title}`, { timeout: 300000 }, async () => {
    const evidence = {}; const t0 = Date.now();
    try {
      await fn(evidence);
      results.push({ id, title, rule: text, passed: true, durationMs: Date.now() - t0, evidence });
    } catch (e) {
      results.push({ id, title, rule: text, passed: false, durationMs: Date.now() - t0, evidence, error: e.message });
      throw e;
    }
  });
}

test.after(() => {
  const report = { finishedAt: new Date().toISOString(), passed: results.length === 5 && results.every((r) => r.passed), durationMs: Date.now() - startedAt, node: process.version,
    rules: results.sort((a, b) => a.id.localeCompare(b.id)) };
  try { fs.mkdirSync(path.dirname(REPORT), { recursive: true }); fs.writeFileSync(REPORT, JSON.stringify(report, null, 2)); } catch (e) { console.error('Could not write report', e.message); }
});

// ---------------------------------------------------------------------------------------------
rule('CR-1', 'Negative balance protection and stop-out under a crash',
  'Margin call at 100%, stop-out at 50%; no retail client can lose more than their deposit. Crash test: 500 accounts, gold falls 6% within one second.',
  (ev) => {
    const app = makeApp();
    try {
      const mid0 = setMid(app, 'XAUUSD', 2600).bid;
      const accts = [];
      for (let i = 0; i < 500; i++) {
        // mix: heavy longs (wiped out), light longs (survive), shorts (profit)
        const kind = i % 5 === 0 ? 'short' : i % 5 === 1 ? 'light' : 'heavy';
        const c = fastClient(app, { deposit: kind === 'light' ? 20000 : 2000 });
        const vol = kind === 'heavy' ? [0.5, 0.6, 0.7][i % 3] : kind === 'light' ? 0.1 : 0.3;
        app.engine.placeOrder({ accountId: c.account.id, symbol: 'XAUUSD', side: kind === 'short' ? 'sell' : 'buy', volume: vol, clientKey: k('crash') }, c.ctx);
        accts.push({ ...c, kind });
      }
      const journalsBefore = app.db.get("SELECT COUNT(*) n FROM journals WHERE kind='nbp'").n;
      // 6% fall inside one second: 10 ticks 100 ms apart, the last one a gap.
      const t0 = performance.now(); const tickTimes = [];
      const path_ = [0.994, 0.988, 0.982, 0.976, 0.97, 0.964, 0.958, 0.952, 0.946, 0.94];
      for (let i = 0; i < path_.length; i++) {
        app.clock.advance(100);
        const s = performance.now();
        setMid(app, 'XAUUSD', mid0 * (i === path_.length - 1 ? 0.94 : path_[i]));
        tickTimes.push(performance.now() - s);
      }
      const elapsed = performance.now() - t0;
      app.engine.revalueAll();

      const lvl = app.config.stopOutLevel;
      let negative = 0, belowStopOut = 0, stoppedAccounts = 0, survivors = 0;
      for (const a of accts) {
        const st = app.engine.state(a.acct);
        if (st.balance < 0 || st.equity < -1e-9 && a.acct.positions.size === 0) negative++;
        if (st.marginLevel != null && st.marginLevel <= lvl) belowStopOut++;
        if (app.db.get('SELECT 1 FROM stopouts WHERE account_id=@a', { a: a.account.id })) stoppedAccounts++;
        if (a.acct.positions.size) survivors++;
      }
      const heavy = accts.filter((a) => a.kind === 'heavy');
      const mcNotified = app.db.get("SELECT COUNT(DISTINCT user_id) n FROM notifications WHERE kind='margin_call'").n;
      const lat = app.db.all('SELECT latency_ms l FROM stopouts').map((r) => r.l);
      const v = app.ledger.verify();
      Object.assign(ev, {
        accounts: accts.length, crashPct: -6, crashSimulatedMs: 1000, processingMs: +elapsed.toFixed(1), maxTickProcessingMs: +Math.max(...tickTimes).toFixed(2),
        stoppedOutAccounts: stoppedAccounts, heavyLongs: heavy.length, survivingAccounts: survivors, marginCallNotices: mcNotified,
        nbpResets: app.db.get("SELECT COUNT(*) n FROM journals WHERE kind='nbp'").n - journalsBefore,
        accountsWithNegativeBalance: negative, accountsBelowStopOutWithOpenPositions: belowStopOut,
        stopOutLatencyP99Ms: +percentile(lat, 99).toFixed(3), ledgerBalanced: v.ok
      });
      assert.equal(negative, 0, 'no account may finish with a negative balance');
      assert.equal(belowStopOut, 0, 'no account may remain at or below the stop-out level');
      assert.ok(heavy.every((a) => a.acct.positions.size === 0), 'every over-leveraged long was stopped out');
      assert.ok(ev.nbpResets > 0, 'the gap produced negative balances that were reset to zero');
      assert.ok(mcNotified > 0, 'margin call notices were sent');
      assert.ok(elapsed < 1000, 'the whole crash was processed within the one second it took to happen');
      assert.ok(v.ok, 'ledger balanced after the crash');
      // NBP absorbed by the firm, not the client: client balances are exactly zero, never negative
      assert.ok(heavy.every((a) => app.ledger.balance('client:' + a.account.id, 'USD') >= 0));
    } finally { app.stop(); }
  });

// ---------------------------------------------------------------------------------------------
rule('CR-2', 'Exactly-once money movement and a ledger that always balances',
  'A duplicated order or payment callback never executes twice; after 100,000 random transactions every journal and the whole ledger sum to zero.',
  (ev) => {
    const app = makeApp();
    try {
      const c = fastClient(app, { deposit: 50000 });
      fresh(app, 'EURUSD');
      // duplicate order (double click / network retry)
      const key = k('dup');
      const a = app.engine.placeOrder({ accountId: c.account.id, symbol: 'EURUSD', side: 'buy', volume: 1, clientKey: key }, c.ctx);
      const b = app.engine.placeOrder({ accountId: c.account.id, symbol: 'EURUSD', side: 'buy', volume: 1, clientKey: key }, c.ctx);
      const positions = app.db.get('SELECT COUNT(*) n FROM positions WHERE account_id=@a', { a: c.account.id }).n;
      assert.equal(positions, 1, 'duplicate order opened one position');
      assert.ok(b.duplicate, 'second submission flagged duplicate');
      // duplicate close
      const ck = k('close');
      app.engine.closePosition({ accountId: c.account.id, positionId: a.position.id, clientKey: ck }, c.ctx);
      let dupCloseError = null;
      try { app.engine.closePosition({ accountId: c.account.id, positionId: a.position.id, clientKey: ck }, c.ctx); } catch (e) { dupCloseError = e.code || e.message; }
      const deals = app.db.get("SELECT COUNT(*) n FROM deals WHERE account_id=@a AND entry='out'", { a: c.account.id })?.n;

      // duplicate PSP callback (webhook redelivery) credits once
      const d = fastClient(app);
      const dep = app.payments.initiateDeposit(app.clients.get(d.clientId), { accountId: d.account.id, method: 'card', amount: 500, idemKey: 'cr2-dep' });
      const dep2 = app.payments.initiateDeposit(app.clients.get(d.clientId), { accountId: d.account.id, method: 'card', amount: 500, idemKey: 'cr2-dep' });
      assert.equal(dep.transaction.uid, dep2.transaction.uid, 'idempotent deposit initiation');
      const body = JSON.stringify({ eventId: 'evt-dup-1', event: 'deposit.captured', txUid: dep.transaction.uid, pspRef: 'CK-DUP-1', amount: 500, currency: 'USD', payerName: 'Test ' + app.clients.get(d.clientId).last_name, threeDS: { status: 'Y' }, instrument: { kind: 'card', token: 'tok_x', last4: '4242', brand: 'Visa' } });
      const sig = app.payments.sign('checkout', body);
      app.payments.handleCallback('checkout', body, sig);
      app.payments.handleCallback('checkout', body, sig);
      const bal = app.ledger.balance('client:' + d.account.id, 'USD');
      assert.equal(bal, 50000, 'credited exactly once');
      let badSig = null; try { app.payments.handleCallback('checkout', body.replace('500', '5000'), sig); } catch (e) { badSig = e.code || e.message; }
      assert.ok(badSig, 'tampered callback rejected');

      // unbalanced / fractional journals are refused and leave nothing behind
      const before = app.db.get('SELECT COUNT(*) n FROM ledger_entries').n;
      assert.throws(() => app.ledger.post({ kind: 'bad', lines: [{ account: 'a', currency: 'USD', amount: 100 }, { account: 'b', currency: 'USD', amount: -99 }] }));
      assert.throws(() => app.ledger.post({ kind: 'bad', lines: [{ account: 'a', currency: 'USD', amount: 1.5 }, { account: 'b', currency: 'USD', amount: -1.5 }] }));
      assert.equal(app.db.get('SELECT COUNT(*) n FROM ledger_entries').n, before);
      // ledger rows are immutable
      assert.throws(() => app.db.run('UPDATE ledger_entries SET amount=amount+1 WHERE id=1'));
      assert.throws(() => app.db.run('DELETE FROM ledger_entries WHERE id=1'));

      // 100,000 random transactions: random multi-leg journals across accounts and currencies,
      // interleaved with real trading (open/close, commissions, P&L) and replayed idempotency keys.
      const ccys = ['USD', 'EUR', 'AED'];
      const traders = [c, ...Array.from({ length: 20 }, () => fastClient(app, { deposit: 100000 }))];
      const syms = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'US500'];
      let posted = 0, replays = 0, trades = 0;
      const t0 = performance.now();
      const N = 100000;
      app.db.tx(() => {
        for (let i = 0; i < N; i++) {
          const r = Math.random();
          if (r < 0.02) {
            const tr = traders[i % traders.length]; const sym = syms[i % syms.length];
            fresh(app, sym, 1 + (Math.random() - 0.5) * 0.002);
            const open = [...tr.acct.positions];
            if (open.length > 3 || (open.length && Math.random() < 0.5)) app.engine.closePosition({ accountId: tr.account.id, positionId: open[0].id, clientKey: k('c') }, tr.ctx);
            else app.engine.placeOrder({ accountId: tr.account.id, symbol: sym, side: Math.random() < 0.5 ? 'buy' : 'sell', volume: 0.1, clientKey: k('o') }, tr.ctx);
            trades++; app.clock.advance(60);
            continue;
          }
          const ccy = ccys[i % 3];
          const legs = 2 + Math.floor(Math.random() * 3);
          const lines = []; let sum = 0;
          for (let j = 0; j < legs - 1; j++) { const amt = Math.floor((Math.random() - 0.5) * 2e7); sum += amt; lines.push({ account: `test:${Math.floor(Math.random() * 200)}`, currency: ccy, amount: amt }); }
          lines.push({ account: 'test:balancing', currency: ccy, amount: -sum });
          const idem = Math.random() < 0.05 ? `rand-${Math.floor(i / 2)}` : null; // some keys repeat -> must not post twice
          const res = app.ledger.post({ kind: 'random', idemKey: idem, lines });
          if (res.duplicate) replays++; else posted++;
        }
      });
      const ms = performance.now() - t0;
      const v = app.ledger.verify();
      const stmt = app.reports.statement(c.account.id, 0, app.clock.now() + 1);
      Object.assign(ev, {
        duplicateOrderPositions: positions, duplicateCloseResult: dupCloseError || 'no-op', closingDeals: deals, duplicateCallbackCreditedCents: bal,
        randomTransactions: N, journalsPosted: posted, idempotentReplaysIgnored: replays, realTrades: trades, durationMs: Math.round(ms),
        currencyTotals: Object.fromEntries(v.totals.map((t) => [t.currency, t.s])), unbalancedJournals: v.unbalancedJournals, cacheMismatches: v.mismatches.length,
        statementReconciles: stmt.reconciles
      });
      assert.ok(v.ok, 'ledger balanced: every currency sums to zero and the balance cache equals stored entries');
      assert.ok(v.totals.every((t) => t.s === 0));
      assert.equal(stmt.reconciles, true, 'statement opening + movements = closing = live balance');
      assert.ok(replays > 0, 'replayed keys were exercised');
    } finally { app.stop(); }
  });

// ---------------------------------------------------------------------------------------------
rule('CR-3', 'Real-time performance under load',
  'With 20,000 price ticks per second and 1,000 orders per second, p99 latency stays under 100 ms, and price/notification fan-out to connected clients keeps up.',
  (ev) => {
    const app = makeApp();
    try {
      const syms = [...app.engine.instruments.values()].filter((i) => i.status === 'active').map((i) => i.symbol);
      const traders = Array.from({ length: 300 }, () => fastClient(app, { deposit: 1e6 }));
      // background book: open positions on every symbol so each tick revalues real positions
      for (let i = 0; i < 1500; i++) {
        const tr = traders[i % traders.length]; const sym = syms[i % syms.length]; fresh(app, sym);
        const inst = app.engine.instruments.get(sym);
        app.engine.placeOrder({ accountId: tr.account.id, symbol: sym, side: i % 2 ? 'buy' : 'sell', volume: inst.min_lot, clientKey: k('bk') }, tr.ctx);
      }
      // mock SSE subscribers (one per trader plus anonymous website visitors)
      let bytes = 0, frames = 0;
      const sink = (userId) => ({ userId, write(m) { bytes += m.length; frames++; } });
      for (const tr of traders) app.hub.add(sink(tr.userId));
      for (let i = 0; i < 700; i++) app.hub.add(sink(null));

      const TICKS = 20000, ORDERS = 1000, SECONDS = 3;
      const tickLat = [], orderLat = [], flushLat = [];
      let ti = 0, oi = 0, nextFlush = 0, rejected = 0;
      const start = performance.now();
      const end = start + SECONDS * 1000;
      const base = new Map(syms.map((s) => [s, app.prices.get(s)]));
      while (true) {
        const now = performance.now(); if (now >= end) break;
        const el = now - start;
        // ticks due by now (scheduled at a uniform 20k/s); latency = completion time - scheduled time
        while (ti < (el / 1000) * TICKS) {
          const due = start + (ti / TICKS) * 1000;
          const sym = syms[ti % syms.length]; const b = base.get(sym);
          const f = 1 + Math.sin(ti / 500) * 0.0005;
          app.clock.set(app.clock.now() + 0.05);
          app.onTick(sym, b.bid * f, b.ask * f, app.clock.now());
          tickLat.push(performance.now() - due); ti++;
        }
        while (oi < (el / 1000) * ORDERS) {
          const due = start + (oi / ORDERS) * 1000;
          const tr = traders[oi % traders.length];
          const open = [...tr.acct.positions];
          try {
            if (open.length > 8) app.engine.closePosition({ accountId: tr.account.id, positionId: open[0].id, clientKey: k('pc') }, tr.ctx);
            else { const sym = syms[oi % syms.length]; app.engine.placeOrder({ accountId: tr.account.id, symbol: sym, side: oi % 2 ? 'buy' : 'sell', volume: app.engine.instruments.get(sym).min_lot, clientKey: k('po') }, tr.ctx); }
          } catch { rejected++; }
          orderLat.push(performance.now() - due); oi++;
        }
        if (now - start >= nextFlush) { const s = performance.now(); app.hub.flush(); flushLat.push(performance.now() - s); nextFlush += app.hub.flushMs; }
      }
      const wall = (performance.now() - start) / 1000;
      Object.assign(ev, {
        durationS: +wall.toFixed(2), ticksProcessed: ti, ticksPerSecond: Math.round(ti / wall), ordersProcessed: oi, ordersPerSecond: Math.round(oi / wall), ordersRejected: rejected,
        openPositions: app.engine.positions.size, sseSubscribers: app.hub.clients.size,
        tickLatencyP50Ms: +percentile(tickLat, 50).toFixed(3), tickLatencyP99Ms: +percentile(tickLat, 99).toFixed(3),
        orderLatencyP50Ms: +percentile(orderLat, 50).toFixed(3), orderLatencyP99Ms: +percentile(orderLat, 99).toFixed(3),
        broadcastFlushP99Ms: +percentile(flushLat, 99).toFixed(3), sseFramesWritten: frames, sseMB: +(bytes / 1048576).toFixed(1)
      });
      assert.ok(ti >= TICKS * SECONDS * 0.95, 'sustained 20,000 ticks per second');
      assert.ok(oi >= ORDERS * SECONDS * 0.95, 'sustained 1,000 orders per second');
      assert.ok(ev.tickLatencyP99Ms < 100, 'tick p99 < 100 ms');
      assert.ok(ev.orderLatencyP99Ms < 100, 'order p99 < 100 ms');
      assert.ok(ev.broadcastFlushP99Ms < 100, 'broadcast p99 < 100 ms');
      assert.ok(rejected / oi < 0.01, 'orders were genuinely executed, not rejected');
    } finally { app.stop(); }
  });

// ---------------------------------------------------------------------------------------------
rule('CR-4', 'Only eligible clients trade, at the correct margin, always warned of the risk',
  'Unverified, unscreened, unassessed or restricted-country clients cannot trade live; margin always follows the leverage rules; the risk warning is on every page.',
  async (ev) => {
    const app = makeApp();
    try {
      fresh(app, 'EURUSD');
      const cases = {
        KYC_REQUIRED: { kyc_status: 'pending' },
        SCREENING_BLOCK: { screening_status: 'pending' },
        APPROPRIATENESS_REQUIRED: { approp_status: 'failed' },
        RESTRICTED_COUNTRY: { country: 'US' },
        CLIENT_NOT_ACTIVE: { status: 'suspended' },
        RISK_WARNING_REQUIRED: { risk_ack_at: null }
      };
      const blocked = {};
      for (const [code, status] of Object.entries(cases)) {
        const c = fastClient(app, { deposit: 1000, status });
        let got = null;
        try { app.engine.placeOrder({ accountId: c.account.id, symbol: 'EURUSD', side: 'buy', volume: 0.01, clientKey: k('elig') }, c.ctx); } catch (e) { got = e.code; }
        blocked[code] = got;
        assert.equal(got, code, `${code} blocks live trading`);
        assert.equal(app.db.get('SELECT COUNT(*) n FROM positions WHERE account_id=@a', { a: c.account.id }).n, 0);
        assert.ok(app.db.get("SELECT 1 FROM orders WHERE account_id=@a AND status='rejected' AND reject_code=@c", { a: c.account.id, c: code }), 'rejection recorded');
      }
      { // no verified device (2FA) for live trading
        const c = fastClient(app, { deposit: 1000 }); let got = null;
        try { app.engine.placeOrder({ accountId: c.account.id, symbol: 'EURUSD', side: 'buy', volume: 0.01, clientKey: k('2fa') }, { ...c.ctx, twofa: false }); } catch (e) { got = e.code; }
        blocked.DEVICE_NOT_VERIFIED = got; assert.equal(got, 'DEVICE_NOT_VERIFIED');
      }
      { // someone else's account
        const c = fastClient(app, { deposit: 1000 }); const other = fastClient(app); let got = null;
        try { app.engine.placeOrder({ accountId: c.account.id, symbol: 'EURUSD', side: 'buy', volume: 0.01, clientKey: k('own') }, other.ctx); } catch (e) { got = e.code; }
        blocked.FORBIDDEN = got; assert.equal(got, 'FORBIDDEN');
      }
      // restricted country cannot even register
      let regErr = null;
      try { app.clients.register({ firstName: 'A', lastName: 'B', email: 'us@test.example', phone: '+12025550100', country: 'US', password: 'Trader#2026x', acceptPrivacy: true }); } catch (e) { regErr = e.code; }
      assert.ok(regErr, 'restricted-country registration refused');
      const ok = fastClient(app, { deposit: 1000 });
      assert.ok(app.engine.placeOrder({ accountId: ok.account.id, symbol: 'EURUSD', side: 'buy', volume: 0.01, clientKey: k('ok') }, ok.ctx).position, 'eligible client trades');

      // margin always follows the rules: 300 random orders, independent recomputation to the cent
      const syms = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'XAGUSD', 'US500', 'UKOIL', 'EURTRY'].filter((s) => app.engine.instruments.has(s));
      const traders = [5000, 30000, 120000, 400000].map((d) => fastClient(app, { deposit: d, maxLeverage: [500, 200, 100, 500][d % 4] }));
      let checked = 0, maxDiff = 0;
      for (let i = 0; i < 300; i++) {
        const tr = traders[i % traders.length]; const sym = syms[i % syms.length]; const inst = app.engine.instruments.get(sym);
        fresh(app, sym, 1 + (Math.random() - 0.5) * 0.001);
        const side = Math.random() < 0.6 ? 'buy' : 'sell';
        const volume = +(inst.min_lot * (1 + Math.floor(Math.random() * 20))).toFixed(2);
        const q = app.engine.quote(sym, tr.acct.group);
        const price = side === 'buy' ? q.ask : q.bid;
        const net = app.engine.netLots(tr.clientId, sym, false);
        const g = app.engine.groups.get(tr.acct.group);
        const st = app.engine.state(tr.acct);
        const expected = orderMargin({ inst, tiers: app.engine.tiers[inst.tier_group], netBefore: net, side, volume, price,
          caps: { equity: equityCap(app.engine.equityTiers, app.prices.convert(st.equity, tr.acct.currency, 'USD')), window: app.conditions.capFor(inst).cap, client: tr.acct.maxLeverage, type: g.max_leverage },
          hedgedPct: g.hedged_margin_pct, quoteToAcct: app.prices.convert(1, inst.quote_ccy, tr.acct.currency) });
        let res;
        try { res = app.engine.placeOrder({ accountId: tr.account.id, symbol: sym, side, volume, clientKey: k('m') }, tr.ctx); } catch (e) { if (e.code === 'INSUFFICIENT_MARGIN' || e.code === 'NO_MONEY') continue; throw e; }
        const diff = Math.abs(Math.round(res.position.margin * 100) - Math.round(expected.margin * 100));
        maxDiff = Math.max(maxDiff, diff); checked++;
        assert.ok(diff <= 1, `${sym} ${side} ${volume}: margin ${res.position.margin} vs rule ${expected.margin}`);
        app.clock.advance(100);
        if (tr.acct.positions.size > 12) app.engine.closePosition({ accountId: tr.account.id, positionId: [...tr.acct.positions][0].id, clientKey: k('mc') }, tr.ctx);
      }

      // the risk warning is on every page: server-rendered shell, every SPA layout, PDFs, banners
      const server = buildServer(app);
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${server.address().port}`;
      const pages = ['/', '/index.html', '/products', '/does-not-exist'];
      const served = {};
      try {
        for (const p of pages) { const t = await (await fetch(base + p)).text(); served[p] = /Risk warning/.test(t); }
      } finally { server.close(); }
      assert.ok(Object.values(served).every(Boolean), 'server-rendered shell carries the warning');
      const root = path.join(__dirname, '..', 'public', 'js');
      const core = fs.readFileSync(path.join(root, 'core.js'), 'utf8');
      const layoutFn = core.slice(core.indexOf('function layout('), core.indexOf('function layout(') + 800);
      const kinds = [...layoutFn.matchAll(/kind === '(\w+)'\) return riskBar\(\)/g)].map((m) => m[1]);
      assert.ok(kinds.includes('bare') && kinds.includes('app') && /return riskBar\(\)\.s \+ html`<header/.test(layoutFn), 'every layout starts with the risk bar');
      const routeLayouts = new Set();
      for (const f of fs.readdirSync(root).filter((x) => x.endsWith('.js'))) {
        for (const m of fs.readFileSync(path.join(root, f), 'utf8').matchAll(/layout:\s*'(\w+)'/g)) routeLayouts.add(m[1]);
      }
      assert.ok([...routeLayouts].every((x) => ['site', 'app', 'bare'].includes(x)), 'no route bypasses the layouts');
      const pdf = app.reports.statementPdf(ok.account.id, 0, app.clock.now() + 1, 'Test Client').toString('latin1');
      assert.ok(pdf.includes('Risk warning'), 'statement PDF carries the warning');
      const banners = fs.readdirSync(path.join(__dirname, '..', 'public', 'img')).filter((f) => f.startsWith('banner'));
      for (const b of banners) assert.ok(/[Rr]isk|مخاطر/.test(fs.readFileSync(path.join(__dirname, '..', 'public', 'img', b), 'utf8')), `${b} carries the warning`);

      Object.assign(ev, { blockedReasons: blocked, restrictedRegistration: regErr, marginOrdersChecked: checked, maxMarginDifferenceCents: maxDiff,
        pagesChecked: served, layoutsWithRiskBar: ['site', ...kinds], routeLayouts: [...routeLayouts], statementPdfWarning: true, bannersChecked: banners.length });
      assert.ok(checked >= 200, 'enough orders checked');
    } finally { app.stop(); }
  });

// ---------------------------------------------------------------------------------------------
rule('CR-5', 'Client money reconciles and sensitive data is never stored in clear',
  'The daily client money reconciliation passes after deposits, trading and withdrawals; card numbers and identity numbers never appear in plain text in the database, files or logs.',
  async (ev) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zs-cr5-'));
    const clock = new Clock(); clock.set(Date.now());
    const app = createApp({ dataDir: dir, clock, quiet: true, noJobs: true, alwaysOpen: true });
    app.psp.delayMs = 0;
    const PAN = '4242424242424242', PASSPORT = 'P7731942Q', TAXID = 'TIN-55-91827364';
    const server = buildServer(app);
    try {
      app.db.run('DELETE FROM economic_events'); app.conditions.invalidate();
      const staff = { id: app.auth.createUser({ role: 'compliance', email: 'cmp@test.example', name: 'Compliance', password: null }), role: 'compliance' };
      const fin = { id: app.auth.createUser({ role: 'finance', email: 'fin@test.example', name: 'Finance', password: null }), role: 'finance' };
      const { clientId } = app.clients.register({ firstName: 'Mariam', lastName: 'Aziz', email: 'mariam@test.example', phone: '+971501112233', country: 'AE', password: 'Trader#2026x', acceptPrivacy: true });
      app.db.run('UPDATE clients SET email_verified=1, phone_verified=1 WHERE id=@id', { id: clientId });
      app.clients.saveProfile(app.clients.get(clientId), { dob: '1990-02-02', address: '1 Palm', city: 'Dubai', postcode: '0000', nationality: 'AE', taxResidency: 'AE', taxId: TAXID,
        employment: 'employed', incomeBand: '100k_250k', netWorthBand: '250k_500k', sourceOfFunds: 'employment', expectedActivity: '10k_50k' });
      const { QUESTIONS } = require('../src/domain/clients');
      app.clients.answerAppropriateness(app.clients.get(clientId), Object.fromEntries(QUESTIONS.map((q) => [q.id, q.c])));
      const img = Buffer.from('fake passport image '.repeat(20)).toString('base64');
      app.clients.uploadDocument(app.clients.get(clientId), { kind: 'id', filename: 'passport.jpg', mime: 'image/jpeg', dataB64: img, idNumber: PASSPORT, expiresOn: '2031-01-01' });
      app.clients.uploadDocument(app.clients.get(clientId), { kind: 'poa', filename: 'bill.pdf', mime: 'application/pdf', dataB64: img, issuedOn: new Date(clock.now() - 10 * 86400000).toISOString().slice(0, 10) });
      app.clients.chooseAccount(app.clients.get(clientId), { type: 'standard', currency: 'USD', maxLeverage: 500 });
      app.clients.acceptAgreements(app.clients.get(clientId), ['client_agreement', 'risk_disclosure', 'execution_policy', 'conflicts', 'complaints'], '127.0.0.1');
      app.clients.submit(app.clients.get(clientId));
      let client = app.clients.get(clientId);
      if (client.kyc_status !== 'approved') { app.clients.approve(clientId, staff.id, 'manual', 'compliance'); client = app.clients.get(clientId); }
      app.db.run('UPDATE clients SET risk_ack_at=@t WHERE id=@id', { t: clock.now(), id: clientId });
      const acct = app.db.get('SELECT * FROM trading_accounts WHERE client_id=@c AND is_demo=0', { c: clientId });

      // card deposit through the hosted payment page over real HTTP (the PAN crosses the wire)
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      const base = `http://127.0.0.1:${server.address().port}`;
      const dep = app.payments.initiateDeposit(client, { accountId: acct.id, method: 'card', amount: 3000, idemKey: 'cr5-dep' });
      const form = new URLSearchParams({ holder: 'Mariam Aziz', pan: PAN, exp: '12/29', cvv: '123' });
      const resp = await (await fetch(base + dep.redirect, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form })).text();
      assert.ok(/approved/i.test(resp), 'card payment approved');
      // a malformed request that would be logged
      await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-zs': '1' }, body: JSON.stringify({ email: 'x@test.example', password: PAN, pan: PAN }) });
      assert.equal(app.ledger.balance('client:' + acct.id, 'USD'), 300000, 'deposit credited');

      // trade
      const ctx = { userId: client.user_id, role: 'client', twofa: true };
      fresh(app, 'EURUSD');
      const o = app.engine.placeOrder({ accountId: acct.id, symbol: 'EURUSD', side: 'buy', volume: 1, clientKey: k('r5') }, ctx);
      clock.advance(10 * 60000); fresh(app, 'EURUSD', 1.0004);
      app.engine.closePosition({ accountId: acct.id, positionId: o.position.id, clientKey: k('r5c') }, ctx);
      fresh(app, 'XAUUSD');
      app.engine.placeOrder({ accountId: acct.id, symbol: 'XAUUSD', side: 'sell', volume: 0.1, clientKey: k('r5o') }, ctx);

      // withdrawal: requested, compliance review of any alert, approved, paid
      const wd = app.payments.requestWithdrawal(app.clients.get(clientId), { accountId: acct.id, amount: 400, idemKey: 'cr5-wd' });
      for (const cs of app.db.all("SELECT id FROM cases WHERE client_id=@c AND status='open' AND kind='aml'", { c: clientId })) app.compliance.resolveCase(cs.id, { resolution: 'cleared', notes: 'own funds' }, staff);
      app.payments.approveWithdrawal(wd.transaction.id, fin);
      const wdTx = app.db.get('SELECT status FROM transactions WHERE id=@id', { id: wd.transaction.id });

      app.payments.settle();
      const recon = app.payments.reconcile({ by: fin.id });
      const second = app.payments.reconcile({ by: fin.id });

      // scan everything persisted: database (WAL checkpointed), documents, logs, tick files, reports
      app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      app.stop(); await app.tickLog.close(); await app.log.close(); // flush logs and tick files to disk before scanning
      const files = []; const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(path.join(d, f.name)) : files.push(path.join(d, f.name)); };
      walk(dir);
      const needles = { PAN, PANspaced: '4242 4242 4242 4242', PASSPORT, TAXID };
      const leaks = [];
      for (const f of files) {
        const buf = fs.readFileSync(f);
        for (const [name, s] of Object.entries(needles)) {
          if (buf.includes(Buffer.from(s, 'utf8')) || buf.includes(Buffer.from(s, 'utf16le'))) leaks.push(`${name} in ${path.relative(dir, f)}`);
        }
      }
      const docRow = app.db.get("SELECT * FROM documents WHERE client_id=@c AND kind='id'", { c: clientId });
      Object.assign(ev, {
        reconciliation: { status: recon.status, rerun: second.status, currencies: recon.details.currencies, ledgerBalanced: recon.details.ledger.balanced, pspUnexplained: recon.details.psp.unexplained },
        withdrawalStatus: wdTx.status, filesScanned: files.length, bytesScanned: files.reduce((s, f) => s + fs.statSync(f).size, 0), leaks,
        cardStoredAs: app.db.get("SELECT kind, label FROM payment_instruments WHERE client_id=@c AND kind='card'", { c: clientId }) || null,
        idDocumentEncrypted: !!docRow && !fs.readFileSync(path.join(dir, 'docs', fs.readdirSync(path.join(dir, 'docs'))[0])).includes(Buffer.from('fake passport image'))
      });
      assert.equal(recon.status, 'pass', 'client money reconciliation passes');
      assert.equal(second.status, 'pass', 'and passes again on re-run (idempotent)');
      assert.equal(wdTx.status, 'completed', 'withdrawal paid out');
      assert.deepEqual(leaks, [], 'no PAN, ID number or tax ID in clear anywhere on disk');
      assert.ok(ev.idDocumentEncrypted, 'identity documents are encrypted at rest');
    } finally {
      server.close(); app.stop(); await app.tickLog.close(); await app.log.close(); app.db.close();
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });
