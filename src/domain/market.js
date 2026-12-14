'use strict';
// Market data: trading hours, price cache, currency conversion, candles, and the price feed adapters.
const fs = require('node:fs');
const { serverParts, serverToMs, DAY } = require('../lib/clock');

// ---------- trading hours (PLT-14, PRD-04) ----------
class Schedule {
  constructor(config, clock, opts = {}) { this.config = config; this.clock = clock; this.alwaysOpen = !!opts.alwaysOpen; }
  off() { return this.config.serverUtcOffsetHours; }
  isHoliday(inst, ms) { return (inst.holidays || []).includes(serverParts(ms, this.off()).date); }
  isOpen(inst, ms = this.clock.now()) {
    if (this.alwaysOpen) return true;
    const p = serverParts(ms, this.off());
    if ((inst.holidays || []).includes(p.date)) return false;
    const h = inst.hours;
    if (!h.days.includes(p.dow)) return false;
    return h.sessions.some(([o, c]) => p.minutes >= o && p.minutes < c);
  }
  // Weekend window: from N hours before Friday close until M hours after Monday open (11.3)
  inWeekendWindow(inst, ms, beforeH, afterH) {
    if (this.alwaysOpen) return false;
    const p = serverParts(ms, this.off());
    const sess = inst.hours.sessions;
    const friClose = Math.max(...sess.map((s) => s[1]));
    const monOpen = Math.min(...sess.map((s) => s[0]));
    if (p.dow === 6 || p.dow === 0) return true;
    if (p.dow === 5 && p.minutes >= friClose - beforeH * 60) return true;
    if (p.dow === 1 && p.minutes < monOpen + afterH * 60) return true;
    return false;
  }
  weekendWindowStart(inst, ms) {
    // next Friday close minus before-hours, as ms
    const p = serverParts(ms, this.off());
    const daysToFri = (5 - p.dow + 7) % 7;
    const friDate = new Date(Date.parse(p.date + 'T00:00:00Z') + daysToFri * DAY).toISOString().slice(0, 10);
    const friClose = Math.max(...inst.hours.sessions.map((s) => s[1]));
    return serverToMs(friDate, friClose - this.config.leverage.windows.weekendBeforeHours * 60, this.off());
  }
  inHolidayWindow(inst, ms, beforeH, afterH) {
    if (this.alwaysOpen) return false;
    for (const d of inst.holidays || []) {
      const start = serverToMs(d, 0, this.off()) - beforeH * 3600000;
      const end = serverToMs(d, 1440, this.off()) + (Math.min(...inst.hours.sessions.map((s) => s[0])) + afterH * 60) * 60000;
      if (ms >= start && ms < end) return true;
    }
    return false;
  }
}

// ---------- price cache and currency conversion ----------
class Prices {
  constructor() { this.q = new Map(); this.listeners = []; this.ticks = 0; }
  set(symbol, bid, ask, ts) {
    const prev = this.q.get(symbol);
    const o = { symbol, bid, ask, mid: (bid + ask) / 2, ts, dir: prev ? Math.sign((bid + ask) / 2 - prev.mid) : 0, open: prev ? prev.open : (bid + ask) / 2 };
    this.q.set(symbol, o);
    this.ticks++;
    return o;
  }
  get(symbol) { return this.q.get(symbol); }
  // Value of one unit of `ccy` in USD from live mids. Pegged currencies use fixed rates.
  usdValue(ccy) {
    if (ccy === 'USD' || ccy === 'USDT') return 1;
    if (ccy === 'AED') return 1 / 3.6725;
    let q = this.q.get(ccy + 'USD'); if (q) return q.mid;
    q = this.q.get('USD' + ccy); if (q) return 1 / q.mid;
    if (ccy === 'XAU') { q = this.q.get('XAUUSD'); if (q) return q.mid; }
    const FALLBACK = { EUR: 1.165, GBP: 1.335, JPY: 1 / 152.4, HKD: 1 / 7.78 };
    if (FALLBACK[ccy]) return FALLBACK[ccy];
    throw new Error('No conversion rate for ' + ccy);
  }
  convert(amount, from, to) { return from === to ? amount : amount * this.usdValue(from) / this.usdValue(to); }
}

// ---------- candles ----------
const TF = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800, MN1: 2592000 };
class Candles {
  constructor(prices, instruments) { this.prices = prices; this.inst = instruments; this.series = new Map(); }
  key(s, tf) { return s + ':' + tf; }
  bucket(ts, tf) { const sec = TF[tf]; return Math.floor(ts / 1000 / sec) * sec; }
  // Synthesise history ending at the current price the first time a series is requested.
  history(symbol, tf, now) {
    const k = this.key(symbol, tf);
    let s = this.series.get(k);
    if (!s) {
      const inst = this.inst(symbol); const q = this.prices.get(symbol);
      const last = q ? q.bid : inst.base_price;
      const sec = TF[tf]; const n = 400;
      const sd = inst.volatility * Math.sqrt(sec / 86400);
      let seed = [...k].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
      const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
      const bars = []; let c = last; const t0 = this.bucket(now, tf);
      for (let i = 0; i < n; i++) {
        const o = c / Math.exp(gauss() * sd);
        const hi = Math.max(o, c) * (1 + Math.abs(gauss()) * sd * 0.4);
        const lo = Math.min(o, c) * (1 - Math.abs(gauss()) * sd * 0.4);
        bars.push({ t: t0 - i * sec, o, h: hi, l: lo, c });
        c = o;
      }
      s = bars.reverse();
      this.series.set(k, s);
    }
    return s;
  }
  onTick(symbol, bid, ts) {
    for (const tf of Object.keys(TF)) {
      const s = this.series.get(this.key(symbol, tf));
      if (!s) continue;
      const b = this.bucket(ts, tf);
      const last = s[s.length - 1];
      if (last.t === b) { last.c = bid; if (bid > last.h) last.h = bid; if (bid < last.l) last.l = bid; }
      else if (b > last.t) { s.push({ t: b, o: last.c, h: Math.max(last.c, bid), l: Math.min(last.c, bid), c: bid }); if (s.length > 1500) s.shift(); }
    }
  }
}

// ---------- feed adapters ----------
// Any liquidity-provider adapter implements { start(emit), stop() } and calls emit(symbol, bid, ask, ts).
class SimFeed {
  constructor({ instruments, schedule, clock, intervalMs = 200, speed = 1 }) {
    this.instruments = instruments; this.schedule = schedule; this.clock = clock;
    this.intervalMs = intervalMs; this.speed = speed; this.mid = new Map(); this.timer = null; this.spreadMult = new Map();
  }
  init() { for (const i of this.instruments()) if (!this.mid.has(i.symbol)) this.mid.set(i.symbol, i.base_price); }
  gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  quoteFor(inst, mid) {
    const sp = inst.raw_spread * inst.pip_size * (0.55 + Math.random() * 0.9) * (this.spreadMult.get(inst.symbol) || 1);
    return [mid - sp / 2, mid + sp / 2];
  }
  step(emit) {
    const now = this.clock.now();
    for (const inst of this.instruments()) {
      if (inst.status === 'delisted' || !this.schedule.isOpen(inst, now)) continue;
      let m = this.mid.get(inst.symbol) ?? inst.base_price;
      const sd = inst.volatility * Math.sqrt((this.intervalMs / 1000) / 86400) * this.speed;
      m = m * Math.exp(sd * this.gauss() - 0.0005 * Math.log(m / inst.base_price)); // mean-reverting walk
      this.mid.set(inst.symbol, m);
      const [b, a] = this.quoteFor(inst, m);
      emit(inst.symbol, b, a, now);
    }
  }
  // Used by Dealing tools and tests (e.g. price shock); moves the mid by a factor.
  shock(symbol, factor, emit) {
    const inst = this.instruments().find((i) => i.symbol === symbol);
    const m = (this.mid.get(symbol) ?? inst.base_price) * factor;
    this.mid.set(symbol, m);
    const [b, a] = this.quoteFor(inst, m);
    emit(symbol, b, a, this.clock.now());
  }
  rebase(symbol, delta) { this.mid.set(symbol, (this.mid.get(symbol) || 0) + delta); }
  start(emit) { this.init(); this.step(emit); this.timer = setInterval(() => this.step(emit), this.intervalMs); }
  stop() { clearInterval(this.timer); }
}

// Replays recorded ticks (CSV: ts,symbol,bid,ask) at original pace; a template for real LP adapters.
class ReplayFeed {
  constructor(file, clock) { this.file = file; this.clock = clock; this.timer = null; }
  start(emit) {
    const rows = fs.readFileSync(this.file, 'utf8').trim().split('\n').map((l) => l.split(','));
    let i = 0; const t0 = +rows[0][0]; const start = Date.now();
    this.timer = setInterval(() => {
      const el = Date.now() - start;
      while (i < rows.length && +rows[i][0] - t0 <= el) { const [, s, b, a] = rows[i++]; emit(s, +b, +a, this.clock.now()); }
      if (i >= rows.length) { i = 0; }
    }, 50);
  }
  stop() { clearInterval(this.timer); }
}

// Append-only tick log (best execution / audit of prices, NFR-08). Buffered for throughput.
class TickLog {
  constructor(dir) { this.dir = dir; this.buf = []; this.stream = null; this.day = null; }
  push(ts, s, b, a) { if (!this.dir) return; this.buf.push(`${ts},${s},${b},${a}`); if (this.buf.length > 2000) this.flush(); }
  flush() {
    if (!this.dir || !this.buf.length) return;
    const day = new Date().toISOString().slice(0, 10);
    if (day !== this.day) { if (this.stream) this.stream.end(); fs.mkdirSync(this.dir, { recursive: true }); this.stream = fs.createWriteStream(`${this.dir}/${day}.csv`, { flags: 'a' }); this.day = day; }
    this.stream.write(this.buf.join('\n') + '\n'); this.buf = [];
  }
  close() { this.flush(); return new Promise((r) => { if (!this.stream) return r(); this.stream.end(r); this.stream = null; this.day = null; }); }
}

module.exports = { Schedule, Prices, Candles, SimFeed, ReplayFeed, TickLog, TF };
