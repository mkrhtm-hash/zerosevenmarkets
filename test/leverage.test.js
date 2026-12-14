'use strict';
// Dynamic leverage (BRD section 11): exposure tiers slice-by-slice, equity tiers, caps and hedging.
const test = require('node:test');
const assert = require('node:assert/strict');
const { slices, tierFor, equityCap, orderMargin } = require('../src/domain/leverage');
const cfg = require('../src/config');
const { makeApp, fastClient, setMid, k } = require('./helpers');

const FX = cfg.leverage.exposureTiers.fx_major; // 0-5 @500, 5-20 @200, 20-50 @100, 50+ @50
const GOLD = cfg.leverage.exposureTiers.gold;
const EURUSD = { symbol: 'EURUSD', contract_size: 100000, max_leverage: 500 };
const XAUUSD = { symbol: 'XAUUSD', contract_size: 100, max_leverage: 200 };
const none = { equity: Infinity, window: Infinity, client: Infinity, type: Infinity };
const cents = (x) => Math.round(x * 100) / 100;

test('tier lookup: upper bound belongs to the next tier', () => {
  assert.equal(tierFor(FX, 0), 0);
  assert.equal(tierFor(FX, 4.99), 0);
  assert.equal(tierFor(FX, 5), 1);
  assert.equal(tierFor(FX, 50), 3);
  assert.equal(tierFor(FX, 1e6), 3);
});

test('exposure is split slice by slice across tiers (LEV-02)', () => {
  assert.deepEqual(slices(FX, 0, 3), [{ tier: 1, lots: 3, lev: 500 }]);
  assert.deepEqual(slices(FX, 3, 8), [{ tier: 1, lots: 2, lev: 500 }, { tier: 2, lots: 3, lev: 200 }]);
  assert.deepEqual(slices(FX, 0, 60).map((s) => s.lots), [5, 15, 30, 10]);
  assert.deepEqual(slices(FX, 7, 7), []);
});

test('equity tiers use an inclusive upper bound (LEV-04)', () => {
  assert.equal(equityCap(cfg.leverage.equityTiers, 0), 500);
  assert.equal(equityCap(cfg.leverage.equityTiers, 10000), 500);
  assert.equal(equityCap(cfg.leverage.equityTiers, 10000.01), 200);
  assert.equal(equityCap(cfg.leverage.equityTiers, 50000), 200);
  assert.equal(equityCap(cfg.leverage.equityTiers, 200000), 100);
  assert.equal(equityCap(cfg.leverage.equityTiers, 250000), 50);
  assert.equal(equityCap(cfg.leverage.equityTiers, -500), 500, 'negative equity treated as zero');
});

test('margin matches the published worked example to the cent', () => {
  // 8 lots EURUSD @ 1.10000 from flat: 5 lots @1:500 + 3 lots @1:200
  const r = orderMargin({ inst: EURUSD, tiers: FX, netBefore: 0, side: 'buy', volume: 8, price: 1.1, caps: none, hedgedPct: 50, quoteToAcct: 1 });
  const expected = (5 * 100000 * 1.1) / 500 + (3 * 100000 * 1.1) / 200; // 1100 + 1650
  assert.equal(cents(r.margin), 2750);
  assert.equal(cents(r.margin), cents(expected));
  assert.equal(r.tierLabel, 'T1 5@1:500 + T2 3@1:200');
  assert.equal(r.effectiveLeverage, Math.round((8 * 110000) / 2750));
});

test('existing exposure moves new lots into higher tiers', () => {
  const r = orderMargin({ inst: EURUSD, tiers: FX, netBefore: 18, side: 'buy', volume: 4, price: 1.1, caps: none, hedgedPct: 50, quoteToAcct: 1 });
  assert.deepEqual(r.slices.map((s) => [s.tier, s.lots]), [[2, 2], [3, 2]]);
  assert.equal(cents(r.margin), cents((2 * 110000) / 200 + (2 * 110000) / 100));
});

test('opposite order offsets net exposure and charges hedged margin', () => {
  const r = orderMargin({ inst: EURUSD, tiers: FX, netBefore: 6, side: 'sell', volume: 10, price: 1.1, caps: none, hedgedPct: 50, quoteToAcct: 1 });
  // 6 lots offset at 50% of tier-1 margin; 4 new lots on the short side from zero (tier 1)
  assert.equal(r.hedged.lots, 6);
  assert.equal(cents(r.margin), cents(((6 * 110000) / 500) * 0.5 + (4 * 110000) / 500));
});

test('the lowest cap wins: window, equity, client, account type, instrument (LEV-01)', () => {
  const caps = { equity: 200, window: 100, client: 300, type: 500 };
  const r = orderMargin({ inst: EURUSD, tiers: FX, netBefore: 0, side: 'buy', volume: 1, price: 1.1, caps, hedgedPct: 50, quoteToAcct: 1 });
  assert.equal(r.cap, 100);
  assert.deepEqual(r.limiting, ['market']);
  assert.equal(cents(r.margin), 1100);
  const g = orderMargin({ inst: XAUUSD, tiers: GOLD, netBefore: 0, side: 'buy', volume: 1, price: 2000, caps: none, hedgedPct: 50, quoteToAcct: 1 });
  assert.equal(g.cap, 200);
  assert.ok(g.limiting.includes('instrument'));
  assert.equal(cents(g.margin), 1000);
});

test('quote-currency margin is converted to the account currency', () => {
  const r = orderMargin({ inst: { contract_size: 100000, max_leverage: 500 }, tiers: FX, netBefore: 0, side: 'buy', volume: 1, price: 150, caps: none, hedgedPct: 50, quoteToAcct: 1 / 150 });
  assert.equal(cents(r.margin), 200); // 100,000 USD notional / 500
});

test('engine margin equals the pure calculation and the margin actually charged', () => {
  const app = makeApp();
  try {
    const c = fastClient(app, { deposit: 5000 });
    setMid(app, 'EURUSD', 1.1);
    const q = app.engine.quote('EURUSD', c.acct.group);
    const inst = app.engine.instruments.get('EURUSD');
    const m = app.engine.marginFor(c.acct, inst, 'buy', 8, q.ask);
    const pure = orderMargin({ inst, tiers: app.engine.tiers[inst.tier_group], netBefore: 0, side: 'buy', volume: 8, price: q.ask,
      caps: { equity: 500, window: Infinity, client: 500, type: app.engine.groups.get(c.acct.group).max_leverage }, hedgedPct: 50, quoteToAcct: 1 });
    assert.equal(cents(m.margin), cents(pure.margin));
    const res = app.engine.placeOrder({ accountId: c.account.id, symbol: 'EURUSD', side: 'buy', volume: 8, clientKey: k() }, c.ctx);
    assert.equal(cents(res.position.margin), cents(m.margin), 'charged margin = quoted margin');
  } finally { app.stop(); }
});

test('equity above a tier lowers leverage for new positions', () => {
  const app = makeApp();
  try {
    const c = fastClient(app, { deposit: 60000 }); // 50k-200k tier -> 1:100
    const q = setMid(app, 'EURUSD', 1.1);
    const m = app.engine.marginFor(c.acct, app.engine.instruments.get('EURUSD'), 'buy', 1, q.ask);
    assert.equal(m.cap, 100);
    assert.ok(m.limiting.includes('equity'));
    assert.equal(cents(m.margin), cents((100000 * q.ask) / 100));
  } finally { app.stop(); }
});
