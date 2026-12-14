'use strict';
// Dynamic leverage (section 11, LEV-01..LEV-08). Pure functions plus the market-conditions evaluator.
// The lowest of instrument max, exposure tier, equity tier, market-condition cap, account-type max and
// the client's own chosen maximum always applies.

function tierFor(tiers, lots) {
  for (let i = 0; i < tiers.length; i++) if (tiers[i].upTo == null || lots < tiers[i].upTo) return i;
  return tiers.length - 1;
}

// Split exposure range [from, to) (absolute lots) into tier slices.
function slices(tiers, from, to) {
  const out = []; let lo = 0;
  for (let i = 0; i < tiers.length && from < to; i++) {
    const hi = tiers[i].upTo == null ? Infinity : tiers[i].upTo;
    const a = Math.max(from, lo), b = Math.min(to, hi);
    if (b > a + 1e-12) out.push({ tier: i + 1, lots: +(b - a).toFixed(8), lev: tiers[i].lev });
    lo = hi;
  }
  return out;
}

// Equity tiers use an inclusive upper bound: "0 to 10,000" includes exactly 10,000.
function equityCap(equityTiers, equityUSD) {
  const e = Math.max(0, equityUSD);
  for (const t of equityTiers) if (t.upTo == null || e <= t.upTo) return t.lev;
  return equityTiers[equityTiers.length - 1].lev;
}

/**
 * Margin for a new order.
 * netBefore: client's signed net lots in this instrument across all accounts on the profile (LEV-02).
 * caps: { equity, window, client, type } leverage caps (numbers; Infinity when not applicable)
 * quoteToAcct: conversion factor from instrument quote currency to account currency.
 */
function orderMargin({ inst, tiers, netBefore, side, volume, price, caps, hedgedPct, quoteToAcct }) {
  const dir = side === 'buy' ? 1 : -1;
  const absBefore = Math.abs(netBefore);
  const opposite = netBefore !== 0 && Math.sign(netBefore) !== dir;
  const offset = opposite ? Math.min(volume, absBefore) : 0;
  const increase = +(volume - offset).toFixed(8);
  const from = opposite ? 0 : absBefore;
  const cap = Math.min(inst.max_leverage, caps.equity ?? Infinity, caps.window ?? Infinity, caps.client ?? Infinity, caps.type ?? Infinity);
  const perLot = inst.contract_size * price; // notional per lot in quote currency
  const parts = slices(tiers, from, from + increase).map((s) => ({ ...s, lev: Math.min(s.lev, cap) }));
  let marginQuote = parts.reduce((m, s) => m + (s.lots * perLot) / s.lev, 0);
  let hedged = null;
  if (offset > 0) {
    const lev = Math.min(tiers[0].lev, cap);
    const m = (offset * perLot / lev) * (hedgedPct / 100);
    marginQuote += m;
    hedged = { lots: offset, lev, pct: hedgedPct };
  }
  const margin = marginQuote * quoteToAcct;
  const notional = volume * perLot;
  const effective = marginQuote > 0 ? notional / marginQuote : cap;
  const limiting = [];
  if (cap === caps.window) limiting.push('market');
  if (cap === caps.equity) limiting.push('equity');
  if (cap === caps.client) limiting.push('client');
  if (cap === inst.max_leverage) limiting.push('instrument');
  return {
    margin, marginQuote, effectiveLeverage: Math.round(effective), cap, slices: parts, hedged, limiting,
    tierLabel: parts.length ? parts.map((p) => `T${p.tier} ${p.lots}@1:${p.lev}`).join(' + ') : (hedged ? `hedged ${hedged.pct}%` : '')
  };
}

// Market condition caps (11.3): news, weekend, holiday, extreme volatility.
class MarketConditions {
  constructor({ db, config, schedule, clock }) {
    this.db = db; this.config = config; this.schedule = schedule; this.clock = clock;
    this.cacheAt = 0; this.events = []; this.vol = [];
  }
  refresh(now) {
    if (now - this.cacheAt < 5000 && this.cacheAt <= now) return;
    const w = this.config.leverage.windows;
    this.events = this.db.all(`SELECT * FROM economic_events WHERE impact='high' AND at BETWEEN @a AND @b`,
      { a: now - w.newsAfterMin * 60000 - 3600000, b: now + w.newsBeforeMin * 60000 + 3 * 3600000 });
    this.vol = this.db.all(`SELECT * FROM market_windows WHERE kind='volatility' AND active=1 AND start_at <= @now AND (end_at IS NULL OR end_at > @now)`, { now });
    this.cacheAt = now;
  }
  invalidate() { this.cacheAt = 0; }
  capFor(inst, now = this.clock.now()) {
    this.refresh(now);
    const w = this.config.leverage.windows;
    let cap = Infinity; const reasons = [];
    for (const e of this.events) {
      if (now >= e.at - w.newsBeforeMin * 60000 && now <= e.at + w.newsAfterMin * 60000 && (inst.news_ccys || []).includes(e.ccy)) {
        if (w.newsMaxLeverage < cap) cap = w.newsMaxLeverage;
        reasons.push(`news:${e.ccy}:${e.title_en}`);
      }
    }
    if (this.schedule.inWeekendWindow(inst, now, w.weekendBeforeHours, w.weekendAfterHours)) { cap = Math.min(cap, w.weekendMaxLeverage); reasons.push('weekend'); }
    if (this.schedule.inHolidayWindow(inst, now, w.holidayBeforeHours, w.holidayAfterHours)) { cap = Math.min(cap, w.holidayMaxLeverage); reasons.push('holiday'); }
    for (const v of this.vol) {
      const syms = JSON.parse(v.symbols || '[]');
      if (!syms.length || syms.includes(inst.symbol) || syms.includes(inst.asset_class)) { cap = Math.min(cap, v.max_leverage); reasons.push('volatility:' + v.title); }
    }
    return { cap, reasons };
  }
}

module.exports = { slices, tierFor, equityCap, orderMargin, MarketConditions };
