'use strict';
// Trading engine: orders, positions, margin, stop-out, negative balance protection, swaps.
// Hot state (accounts, open positions, pending orders) is held in memory and written through to SQLite
// inside the same transaction as the ledger postings, so state and money can never diverge.
const { HttpError } = require('../lib/http');
const { toCents } = require('./ledger');
const { orderMargin, equityCap } = require('./leverage');
const { nyParts } = require('../lib/clock');

const EPS = 1e-9;
// Decimal rounding on the hot path (toFixed is several times slower). Half-away-from-zero, like toFixed.
const POW = Array.from({ length: 16 }, (_, i) => 10 ** i);
const rnd = (x, d) => { const p = POW[d]; return x < 0 ? -Math.round(-x * p) / p : Math.round(x * p) / p; };
const T = (en, ar) => ({ en, ar });

class Engine {
  constructor(app) {
    this.app = app;
    this.accounts = new Map(); this.positions = new Map(); this.bySymbol = new Map();
    this.pending = new Map(); this.pendingBySymbol = new Map(); this.alerts = new Map();
    this.instruments = new Map(); this.groups = new Map(); this.clientAccounts = new Map();
    this.metrics = { orderLatency: [], stopouts: [], fills: 0, rejects: 0 };
    this.tiers = {}; this.equityTiers = [];
  }
  get db() { return this.app.db; }
  get clock() { return this.app.clock; }

  // ---------- loading ----------
  load() {
    this.reloadInstruments(); this.reloadGroups(); this.reloadLeverage();
    for (const a of this.db.all('SELECT a.*, c.user_id FROM trading_accounts a JOIN clients c ON c.id=a.client_id')) this._cacheAccount(a);
    for (const p of this.db.all("SELECT * FROM positions WHERE status='open'")) this._cachePosition(p);
    for (const o of this.db.all("SELECT * FROM orders WHERE status='pending'")) this._cachePending(o);
    for (const al of this.db.all('SELECT * FROM price_alerts WHERE active=1')) this._cacheAlert(al);
  }
  reloadInstruments() {
    this.instruments.clear();
    for (const i of this.db.all('SELECT * FROM instruments ORDER BY sort')) {
      i.hours = JSON.parse(i.hours); i.holidays = JSON.parse(i.holidays || '[]'); i.news_ccys = JSON.parse(i.news_ccys || '[]');
      this.instruments.set(i.symbol, i);
    }
  }
  reloadGroups() {
    this.groups.clear();
    for (const g of this.db.all('SELECT * FROM pricing_groups')) { g.markup = JSON.parse(g.markup); this.groups.set(g.id, g); }
    if (this.app.prices) for (const q of this.app.prices.q.values()) q.byGroup = null; // drop quotes cached with the old markup
  }
  reloadLeverage() {
    this.tiers = JSON.parse(this.app.settings.get('leverage.exposureTiers'));
    this.equityTiers = JSON.parse(this.app.settings.get('leverage.equityTiers'));
  }
  inst(symbol) { const i = this.instruments.get(symbol); if (!i) throw new HttpError(404, 'UNKNOWN_SYMBOL', 'Unknown instrument'); return i; }

  _cacheAccount(a) {
    const acct = {
      id: a.id, login: a.login, clientId: a.client_id, userId: a.user_id, type: a.type, group: a.pricing_group, currency: a.currency,
      isDemo: !!a.is_demo, maxLeverage: a.max_leverage, status: a.status, equityTierLev: a.equity_tier_lev,
      pendingTier: a.pending_tier ? JSON.parse(a.pending_tier) : null, positions: new Set(), mcActive: false
    };
    this.accounts.set(a.id, acct);
    if (!this.clientAccounts.has(a.client_id)) this.clientAccounts.set(a.client_id, new Set());
    this.clientAccounts.get(a.client_id).add(a.id);
    return acct;
  }
  addAccount(row) { const c = this.db.get('SELECT user_id FROM clients WHERE id=@id', { id: row.client_id }); return this._cacheAccount({ ...row, user_id: c.user_id }); }
  _cachePosition(p) {
    const pos = { ...p, pnl: 0 };
    this.positions.set(p.id, pos);
    const acct = this.accounts.get(p.account_id); if (acct) acct.positions.add(pos);
    if (!this.bySymbol.has(p.symbol)) this.bySymbol.set(p.symbol, new Set());
    this.bySymbol.get(p.symbol).add(pos);
    this._revalue(pos);
    return pos;
  }
  _uncachePosition(pos) {
    this.positions.delete(pos.id);
    const acct = this.accounts.get(pos.account_id); if (acct) acct.positions.delete(pos);
    const s = this.bySymbol.get(pos.symbol); if (s) s.delete(pos);
  }
  _cachePending(o) {
    this.pending.set(o.id, o);
    if (!this.pendingBySymbol.has(o.symbol)) this.pendingBySymbol.set(o.symbol, new Set());
    this.pendingBySymbol.get(o.symbol).add(o);
  }
  _uncachePending(o) { this.pending.delete(o.id); const s = this.pendingBySymbol.get(o.symbol); if (s) s.delete(o); }
  _cacheAlert(a) { if (!this.alerts.has(a.symbol)) this.alerts.set(a.symbol, new Set()); this.alerts.get(a.symbol).add(a); }

  // ---------- pricing ----------
  // Client quote for a pricing group (raw price + group markup). Cached on the tick object, which is
  // replaced on every tick, so the cache can never serve an old price.
  quote(symbol, groupId) {
    const q = this.app.prices.get(symbol); if (!q) return null;
    const c = q.byGroup || (q.byGroup = new Map());
    let out = c.get(groupId);
    if (out) return out;
    const inst = this.instruments.get(symbol); const g = this.groups.get(groupId);
    const half = ((g && g.markup[inst.tier_group]) || 0) * inst.pip_size / 2;
    out = { bid: rnd(q.bid - half, inst.digits), ask: rnd(q.ask + half, inst.digits), ts: q.ts, rawBid: q.bid, rawAsk: q.ask };
    c.set(groupId, out);
    return out;
  }
  conv(amount, from, to) { return this.app.prices.convert(amount, from, to); }

  _revalue(pos) {
    const acct = this.accounts.get(pos.account_id); if (!acct) return;
    const q = this.quote(pos.symbol, acct.group); if (!q) return;
    const inst = this.instruments.get(pos.symbol);
    const dir = pos.side === 'buy' ? 1 : -1;
    const cp = pos.side === 'buy' ? q.bid : q.ask;
    pos.pnl = this.conv((cp - pos.open_price) * dir * pos.volume * inst.contract_size, inst.quote_ccy, acct.currency);
    pos.current = cp;
  }

  state(acct) {
    const balance = (this.app.ledger.bal.get(acct.balKey || (acct.balKey = 'client:' + acct.id + '|' + acct.currency)) || 0) / 100;
    let floating = 0, used = 0;
    for (const p of acct.positions) { floating += p.pnl; used += p.margin; }
    const equity = balance + floating;
    return { balance, floating, equity, usedMargin: used, freeMargin: equity - used, marginLevel: used > 0 ? (equity / used) * 100 : null };
  }
  equityUSD(acct) { return this.conv(this.state(acct).equity, acct.currency, 'USD'); }

  // ---------- eligibility (critical rule 4) ----------
  tradeBlock(acct, ctx) {
    if (acct.status !== 'active') return 'ACCOUNT_NOT_ACTIVE';
    if (ctx.role === 'system') return null;
    if (ctx.userId !== acct.userId) return 'FORBIDDEN';
    if (acct.isDemo) return null;
    const c = this.db.get('SELECT * FROM clients WHERE id=@id', { id: acct.clientId });
    if (!c || c.status !== 'active') return 'CLIENT_NOT_ACTIVE';
    if (this.app.config.restrictedCountries.includes(c.country)) return 'RESTRICTED_COUNTRY';
    if (c.kyc_status !== 'approved') return 'KYC_REQUIRED';
    if (c.screening_status !== 'clear') return 'SCREENING_BLOCK';
    if (c.approp_status !== 'passed') return 'APPROPRIATENESS_REQUIRED';
    if (!ctx.twofa) return 'DEVICE_NOT_VERIFIED';
    if (!c.risk_ack_at) return 'RISK_WARNING_REQUIRED';
    return null;
  }

  netLots(clientId, symbol, isDemo) {
    let n = 0;
    for (const id of this.clientAccounts.get(clientId) || []) {
      const a = this.accounts.get(id); if (!a || a.isDemo !== isDemo) continue;
      for (const p of a.positions) if (p.symbol === symbol) n += p.side === 'buy' ? p.volume : -p.volume;
    }
    return rnd(n, 8);
  }

  // Effective margin requirement for a prospective order (used by order ticket, calculators and execution).
  marginFor(acct, inst, side, volume, price, now = this.clock.now()) {
    const g = this.groups.get(acct.group);
    const cond = this.app.conditions.capFor(inst, now);
    // LEV-04: a new equity tier applies to new positions immediately.
    const eqLev = equityCap(this.equityTiers, this.equityUSD(acct));
    const res = orderMargin({
      inst, tiers: this.tiers[inst.tier_group], netBefore: this.netLots(acct.clientId, inst.symbol, acct.isDemo), side, volume, price,
      caps: { equity: eqLev, window: cond.cap, client: acct.maxLeverage, type: g.max_leverage },
      hedgedPct: g.hedged_margin_pct, quoteToAcct: this.conv(1, inst.quote_ccy, acct.currency)
    });
    res.windowReasons = cond.reasons;
    return res;
  }
  commissionFor(acct, volume) {
    const g = this.groups.get(acct.group);
    return g.commission_per_lot_side > 0 ? this.conv(g.commission_per_lot_side * volume, 'USD', acct.currency) : 0;
  }

  // Order ticket preview (PLT-04, LEV-05): leverage, tier, margin, pip value, spread cost, swap.
  preview(acct, symbol, side, volume) {
    const inst = this.inst(symbol);
    const q = this.quote(symbol, acct.group); if (!q) throw new HttpError(422, 'NO_PRICE');
    const price = side === 'buy' ? q.ask : q.bid;
    const m = this.marginFor(acct, inst, side, volume, price);
    const g = this.groups.get(acct.group);
    const pipValue = this.conv(inst.pip_size * inst.contract_size * volume, inst.quote_ccy, acct.currency);
    const spreadCost = this.conv((q.ask - q.bid) * inst.contract_size * volume, inst.quote_ccy, acct.currency);
    const swapPts = side === 'buy' ? inst.swap_long : inst.swap_short;
    const swap = g.swap_free ? 0 : this.conv(swapPts * inst.tick_size * inst.contract_size * volume, inst.quote_ccy, acct.currency);
    const st = this.state(acct);
    return {
      symbol, side, volume, price, bid: q.bid, ask: q.ask, margin: rnd(m.margin, 2), effectiveLeverage: m.effectiveLeverage, cap: m.cap,
      tier: m.tierLabel, slices: m.slices, hedged: m.hedged, limiting: m.limiting, windowReasons: m.windowReasons,
      pipValue: rnd(pipValue, 2), spreadCost: rnd(spreadCost, 2), swapPerNight: rnd(swap, 2), swapFree: !!g.swap_free,
      commission: rnd(this.commissionFor(acct, volume) * 2, 2), freeMargin: rnd(st.freeMargin, 2), currency: acct.currency,
      open: this.app.schedule.isOpen(inst)
    };
  }

  // ---------- orders ----------
  _reject(acct, req, code, extra) {
    this.metrics.rejects++;
    if (req.clientKey && acct) {
      try {
        const r = this.db.run(`INSERT INTO orders(account_id, client_key, symbol, side, type, volume, price, sl, tp, status, reject_code, created_at, source)
          VALUES(@a,@k,@s,@side,@t,@v,@p,@sl,@tp,'rejected',@code,@now,@src)`,
        { a: acct.id, k: req.clientKey, s: req.symbol, side: req.side, t: req.type || 'market', v: req.volume, p: req.price, sl: req.sl, tp: req.tp, code, now: this.clock.now(), src: req.source || 'client' });
        this.db.run('INSERT INTO order_events(order_id, at, event, data) VALUES(@o,@at,@e,@d)', { o: Number(r.lastInsertRowid), at: this.clock.now(), e: 'rejected', d: { code, ...extra } });
      } catch { /* duplicate key: the original result stands */ }
    }
    throw new HttpError(422, code, code, extra);
  }

  _validateVolume(inst, v) {
    if (!(v > 0) || v < inst.min_lot - EPS || v > inst.max_lot + EPS) return false;
    const steps = v / inst.lot_step;
    return Math.abs(steps - Math.round(steps)) < 1e-6;
  }

  /**
   * Place an order. Every order carries a client key (PLT-13): a double click, retry or lost
   * connection with the same key returns the original result and never fills twice.
   */
  placeOrder(req, ctx) {
    const t0 = performance.now();
    if (!req.clientKey || String(req.clientKey).length < 8) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const acct = this.accounts.get(+req.accountId);
    if (!acct) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
    const existing = this.db.get('SELECT * FROM orders WHERE account_id=@a AND client_key=@k', { a: acct.id, k: String(req.clientKey) });
    if (existing) {
      if (existing.status === 'rejected') throw new HttpError(422, existing.reject_code, existing.reject_code, { duplicate: true });
      return { order: existing, duplicate: true };
    }
    if (ctx.role !== 'system' && ctx.userId !== acct.userId) throw new HttpError(403, 'FORBIDDEN');
    if (ctx.role !== 'system' && this.app.rate && !this.app.rate.take('order:' + acct.userId, 20, 40)) this._reject(acct, req, 'RATE_LIMIT');

    const block = this.tradeBlock(acct, ctx); if (block) this._reject(acct, req, block);
    const inst = this.instruments.get(req.symbol); if (!inst) this._reject(acct, req, 'UNKNOWN_SYMBOL');
    if (inst.status !== 'active') this._reject(acct, req, inst.status === 'close_only' ? 'INSTRUMENT_CLOSE_ONLY' : 'INSTRUMENT_UNAVAILABLE');
    if (!['buy', 'sell'].includes(req.side)) this._reject(acct, req, 'INVALID_SIDE');
    const type = req.type || 'market';
    if (!['market', 'limit', 'stop'].includes(type)) this._reject(acct, req, 'INVALID_TYPE');
    const volume = +req.volume;
    if (!this._validateVolume(inst, volume)) this._reject(acct, req, 'INVALID_VOLUME', { min: inst.min_lot, max: inst.max_lot, step: inst.lot_step });
    const now = this.clock.now();
    if (!this.app.schedule.isOpen(inst, now)) this._reject(acct, req, 'MARKET_CLOSED');
    const q = this.quote(inst.symbol, acct.group);
    if (!q || now - q.ts > this.app.config.stalePriceMs) this._reject(acct, req, 'STALE_PRICE');
    const ref = type === 'market' ? (req.side === 'buy' ? q.ask : q.bid) : +req.price;
    if (type !== 'market') {
      if (!(ref > 0)) this._reject(acct, req, 'INVALID_PRICE');
      const okPx = req.side === 'buy' ? (type === 'limit' ? ref < q.ask : ref > q.ask) : (type === 'limit' ? ref > q.bid : ref < q.bid);
      if (!okPx) this._reject(acct, req, 'INVALID_PENDING_PRICE');
    }
    const sl = req.sl ? +req.sl : null, tp = req.tp ? +req.tp : null;
    if (sl != null && (req.side === 'buy' ? sl >= ref : sl <= ref)) this._reject(acct, req, 'INVALID_SL');
    if (tp != null && (req.side === 'buy' ? tp <= ref : tp >= ref)) this._reject(acct, req, 'INVALID_TP');
    const trailing = req.trailing ? +req.trailing * inst.pip_size : null;

    if (type !== 'market') {
      const order = this.db.tx(() => {
        const r = this.db.run(`INSERT INTO orders(account_id, client_key, symbol, side, type, volume, price, sl, tp, trailing, status, created_at, source)
          VALUES(@a,@k,@s,@side,@t,@v,@p,@sl,@tp,@tr,'pending',@now,@src)`,
        { a: acct.id, k: String(req.clientKey), s: inst.symbol, side: req.side, t: type, v: volume, p: ref, sl, tp, tr: trailing, now, src: req.source || 'client' });
        const id = Number(r.lastInsertRowid);
        this.db.run('INSERT INTO order_events(order_id, at, event, data) VALUES(@o,@at,@e,@d)', { o: id, at: now, e: 'placed', d: { bid: q.bid, ask: q.ask } });
        return this.db.get('SELECT * FROM orders WHERE id=@id', { id });
      });
      this._cachePending(order);
      this.app.notifier.notify(acct.userId, 'order', T('Pending order placed', 'تم وضع أمر معلّق'),
        T(`${type.toUpperCase()} ${req.side.toUpperCase()} ${volume} ${inst.display} @ ${ref}`, `${type === 'limit' ? 'حدّي' : 'إيقاف'} ${req.side === 'buy' ? 'شراء' : 'بيع'} ${volume} ${inst.display} @ ${ref}`), { orderId: order.id });
      return { order };
    }

    const res = this._execute(acct, inst, { clientKey: String(req.clientKey), side: req.side, volume, sl, tp, trailing, requested: req.price ? +req.price : ref, source: req.source || 'client', type: 'market' }, q);
    if (res.rejected) this._reject(acct, req, res.rejected, res.extra);
    this._recordLatency(performance.now() - t0);
    return res;
  }

  _recordLatency(ms) { const a = this.metrics.orderLatency; a.push(ms); if (a.length > 5000) a.shift(); }

  // Fill an opening order at the current price. Returns {rejected} when margin is insufficient.
  _execute(acct, inst, o, q, pendingOrder = null) {
    const now = this.clock.now();
    const price = o.side === 'buy' ? q.ask : q.bid;
    const m = this.marginFor(acct, inst, o.side, o.volume, price, now);
    const commission = this.commissionFor(acct, o.volume);
    const st = this.state(acct);
    if (st.freeMargin + EPS < m.margin + commission) return { rejected: 'INSUFFICIENT_MARGIN', extra: { required: rnd(m.margin + commission, 2), free: rnd(st.freeMargin, 2) } };
    const slip = o.requested ? rnd(((price - o.requested) * (o.side === 'buy' ? 1 : -1)) / inst.pip_size, 2) : 0;
    const result = this.db.tx(() => {
      let orderId;
      if (pendingOrder) {
        orderId = pendingOrder.id;
      } else {
        const r = this.db.run(`INSERT INTO orders(account_id, client_key, symbol, side, type, volume, price, sl, tp, trailing, status, created_at, source)
          VALUES(@a,@k,@s,@side,'market',@v,@p,@sl,@tp,@tr,'filled',@now,@src)`,
        { a: acct.id, k: o.clientKey, s: inst.symbol, side: o.side, v: o.volume, p: o.requested, sl: o.sl, tp: o.tp, tr: o.trailing, now, src: o.source });
        orderId = Number(r.lastInsertRowid);
      }
      const pr = this.db.run(`INSERT INTO positions(account_id, client_id, symbol, side, volume, initial_volume, open_price, open_at, sl, tp, trailing, margin,
        leverage_eff, tier_desc, window_reason, commission, open_order_id, is_demo) VALUES(@a,@c,@s,@side,@v,@v,@p,@now,@sl,@tp,@tr,@m,@lev,@tier,@wr,@com,@o,@demo)`,
      { a: acct.id, c: acct.clientId, s: inst.symbol, side: o.side, v: o.volume, p: price, now, sl: o.sl, tp: o.tp, tr: o.trailing, m: m.margin,
        lev: m.effectiveLeverage, tier: m.tierLabel, wr: m.windowReasons.length ? m.windowReasons.join(';') : null, com: commission, o: orderId, demo: acct.isDemo });
      const posId = Number(pr.lastInsertRowid);
      this.db.run(`UPDATE orders SET status='filled', filled_at=@now, fill_price=@p, position_id=@pid WHERE id=@id`, { now, p: price, pid: posId, id: orderId });
      this.db.run('INSERT INTO order_events(order_id, at, event, data) VALUES(@o,@at,@e,@d)',
        { o: orderId, at: now, e: 'filled', d: { price, bid: q.bid, ask: q.ask, slippage: slip, margin: m.margin, lev: m.effectiveLeverage } });
      const dr = this.db.run(`INSERT INTO deals(account_id, client_id, position_id, order_id, symbol, side, entry, volume, price, requested_price, slippage_pips, bid, ask, venue, commission, reason, at, is_demo, account_type)
        VALUES(@a,@c,@pid,@o,@s,@side,'in',@v,@p,@rq,@sl,@bid,@ask,'ZSM-AGENCY',@com,@reason,@now,@demo,@type)`,
      { a: acct.id, c: acct.clientId, pid: posId, o: orderId, s: inst.symbol, side: o.side, v: o.volume, p: price, rq: o.requested, sl: slip, bid: q.bid, ask: q.ask, com: commission, reason: o.source, now, demo: acct.isDemo, type: acct.type });
      if (commission > 0) {
        this.app.ledger.post({ kind: 'commission', refType: 'deal', refId: Number(dr.lastInsertRowid), lines: [
          { account: 'client:' + acct.id, currency: acct.currency, amount: -toCents(commission) },
          { account: acct.isDemo ? 'demo:funding' : 'income:commission', currency: acct.currency, amount: toCents(commission) }] });
      }
      this.db.run('UPDATE trading_accounts SET last_activity_at=@now WHERE id=@id', { now, id: acct.id });
      return { posId, orderId };
    });
    const pos = this._cachePosition(this.db.get('SELECT * FROM positions WHERE id=@id', { id: result.posId }));
    if (pendingOrder) this._uncachePending(pendingOrder);
    this.metrics.fills++;
    if (!acct.isDemo) this.app.funnel(acct.clientId, 'traded');
    this.app.notifier.notify(acct.userId, 'fill', T('Order filled', 'تم تنفيذ الأمر'),
      T(`${o.side.toUpperCase()} ${o.volume} ${inst.display} @ ${price} (1:${m.effectiveLeverage})`, `${o.side === 'buy' ? 'شراء' : 'بيع'} ${o.volume} ${inst.display} @ ${price} (1:${m.effectiveLeverage})`),
      { positionId: pos.id, accountId: acct.id });
    this.app.notifier.pushAccount(acct.userId, { accountId: acct.id });
    return { order: this.db.get('SELECT * FROM orders WHERE id=@id', { id: result.orderId }), position: this.publicPosition(pos), margin: m };
  }

  publicPosition(p) {
    return { id: p.id, accountId: p.account_id, symbol: p.symbol, side: p.side, volume: p.volume, openPrice: p.open_price, openAt: p.open_at,
      sl: p.sl, tp: p.tp, trailing: p.trailing, margin: rnd(p.margin, 2), leverage: p.leverage_eff, tier: p.tier_desc, commission: rnd(p.commission, 2),
      swap: rnd(p.swap, 2), pnl: rnd(p.pnl, 2), current: p.current };
  }

  // Client-initiated close (full or partial, PLT-05). Idempotent via client key.
  closePosition({ accountId, positionId, volume, clientKey }, ctx) {
    if (!clientKey) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const acct = this.accounts.get(+accountId); if (!acct) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
    if (ctx.role !== 'system' && ctx.userId !== acct.userId) throw new HttpError(403, 'FORBIDDEN');
    const prior = this.db.get('SELECT * FROM orders WHERE account_id=@a AND client_key=@k', { a: acct.id, k: String(clientKey) });
    if (prior) return { order: prior, duplicate: true };
    if (!acct.isDemo && ctx.role !== 'system' && !ctx.twofa) throw new HttpError(422, 'DEVICE_NOT_VERIFIED');
    const pos = this.positions.get(+positionId);
    if (!pos || pos.account_id !== acct.id) throw new HttpError(404, 'POSITION_NOT_FOUND');
    const inst = this.inst(pos.symbol);
    const vol = volume ? +volume : pos.volume;
    if (vol > pos.volume + EPS || !this._validateVolume({ ...inst, min_lot: inst.lot_step }, vol)) throw new HttpError(422, 'INVALID_VOLUME');
    if (!this.app.schedule.isOpen(inst)) throw new HttpError(422, 'MARKET_CLOSED');
    const q = this.quote(pos.symbol, acct.group);
    if (!q || this.clock.now() - q.ts > this.app.config.stalePriceMs) throw new HttpError(422, 'STALE_PRICE');
    const orderId = this.db.run(`INSERT INTO orders(account_id, client_key, symbol, side, type, volume, status, created_at, source, close_position_id)
      VALUES(@a,@k,@s,@side,'close',@v,'filled',@now,'client',@pid)`, { a: acct.id, k: String(clientKey), s: pos.symbol, side: pos.side === 'buy' ? 'sell' : 'buy', v: vol, now: this.clock.now(), pid: pos.id }).lastInsertRowid;
    const deal = this._close(pos, vol, 'client', q, Number(orderId));
    return { deal, order: this.db.get('SELECT * FROM orders WHERE id=@id', { id: Number(orderId) }) };
  }

  _close(pos, vol, reason, q, orderId = null) {
    const acct = this.accounts.get(pos.account_id);
    const inst = this.instruments.get(pos.symbol);
    const now = this.clock.now();
    const dir = pos.side === 'buy' ? 1 : -1;
    const price = pos.side === 'buy' ? q.bid : q.ask;
    const profit = this.conv((price - pos.open_price) * dir * vol * inst.contract_size, inst.quote_ccy, acct.currency);
    const profitC = toCents(profit);
    const commission = this.commissionFor(acct, vol);
    const full = vol >= pos.volume - EPS;
    const frac = full ? 1 : vol / pos.volume;
    const hold = Math.round((now - pos.open_at) / 1000);
    const deal = this.db.tx(() => {
      const dr = this.db.run(`INSERT INTO deals(account_id, client_id, position_id, order_id, symbol, side, entry, volume, price, bid, ask, venue, profit, commission, reason, at, hold_seconds, is_demo, account_type)
        VALUES(@a,@c,@pid,@o,@s,@side,'out',@v,@p,@bid,@ask,'ZSM-AGENCY',@profit,@com,@reason,@now,@hold,@demo,@type)`,
      { a: acct.id, c: acct.clientId, pid: pos.id, o: orderId, s: pos.symbol, side: pos.side === 'buy' ? 'sell' : 'buy', v: vol, p: price, bid: q.bid, ask: q.ask,
        profit: profitC / 100, com: commission, reason, now, hold, demo: acct.isDemo, type: acct.type });
      const dealId = Number(dr.lastInsertRowid);
      const house = acct.isDemo ? 'demo:funding' : 'income:dealing';
      this.app.ledger.post({ kind: 'trade_pnl', refType: 'deal', refId: dealId, lines: [
        { account: 'client:' + acct.id, currency: acct.currency, amount: profitC },
        { account: house, currency: acct.currency, amount: -profitC }] });
      if (commission > 0) this.app.ledger.post({ kind: 'commission', refType: 'deal', refId: dealId, lines: [
        { account: 'client:' + acct.id, currency: acct.currency, amount: -toCents(commission) },
        { account: acct.isDemo ? 'demo:funding' : 'income:commission', currency: acct.currency, amount: toCents(commission) }] });
      if (full) {
        this.db.run(`UPDATE positions SET status='closed', close_price=@p, close_at=@now, close_reason=@r, profit=profit+@pr, commission=commission+@com, volume=@v WHERE id=@id`,
          { p: price, now, r: reason, pr: profitC / 100, com: commission, v: pos.volume, id: pos.id });
      } else {
        this.db.run('UPDATE positions SET volume=@v, margin=@m, profit=profit+@pr, commission=commission+@com WHERE id=@id',
          { v: rnd(pos.volume - vol, 8), m: pos.margin * (1 - frac), pr: profitC / 100, com: commission, id: pos.id });
      }
      if (orderId) this.db.run('UPDATE orders SET filled_at=@now, fill_price=@p WHERE id=@id', { now, p: price, id: orderId });
      this.db.run('UPDATE trading_accounts SET last_activity_at=@now WHERE id=@id', { now, id: acct.id });
      const deal = this.db.get('SELECT * FROM deals WHERE id=@id', { id: dealId });
      if (!acct.isDemo && this.app.ib) this.app.ib.onDealClosed(deal, pos, acct);
      return deal;
    });
    if (full) this._uncachePosition(pos);
    else { pos.volume = rnd(pos.volume - vol, 8); pos.margin *= (1 - frac); pos.commission += commission; this._revalue(pos); }
    const label = { client: T('Position closed', 'تم إغلاق المركز'), sl: T('Stop loss hit', 'تم تفعيل وقف الخسارة'), tp: T('Take profit hit', 'تم تحقيق جني الأرباح'),
      stop_out: T('Stop-out: position closed', 'إغلاق قسري: تم إغلاق المركز'), system: T('Position closed by system', 'أغلق النظام المركز') }[reason] || T('Position closed', 'تم إغلاق المركز');
    this.app.notifier.notify(acct.userId, reason === 'stop_out' ? 'stop_out' : 'close', label,
      T(`${inst.display} ${vol} lots @ ${price}, P/L ${(profitC / 100).toFixed(2)} ${acct.currency}`, `${inst.display} ${vol} لوت @ ${price}، الربح/الخسارة ${(profitC / 100).toFixed(2)} ${acct.currency}`),
      { accountId: acct.id, dealId: deal.id });
    this.app.notifier.pushAccount(acct.userId, { accountId: acct.id });
    if (acct.positions.size === 0) this._nbp(acct);
    return deal;
  }

  // Negative balance protection (REG-13, critical rule 1): a retail account is never left below zero.
  _nbp(acct) {
    const bal = this.app.ledger.balance('client:' + acct.id, acct.currency);
    if (bal >= 0 || acct.positions.size > 0) return false;
    this.app.ledger.post({ kind: 'nbp', refType: 'account', refId: acct.id, memo: 'Negative balance protection reset', lines: [
      { account: 'client:' + acct.id, currency: acct.currency, amount: -bal },
      { account: acct.isDemo ? 'demo:funding' : 'expense:nbp', currency: acct.currency, amount: bal }] });
    this.app.audit.record({ action: 'nbp.reset', targetType: 'account', targetId: acct.id, after: { cents: -bal } });
    this.app.notifier.notify(acct.userId, 'nbp', T('Negative balance reset to zero', 'تمت إعادة الرصيد السالب إلى الصفر'),
      T(`Your account ${acct.login} went below zero after a market gap. Under negative balance protection we reset it to 0.00 ${acct.currency}. You owe nothing.`,
        `انخفض رصيد حسابك ${acct.login} إلى ما دون الصفر بعد فجوة سعرية. بموجب الحماية من الرصيد السالب أعدناه إلى 0.00 ${acct.currency}. لا يترتب عليك أي مبلغ.`), { accountId: acct.id });
    return true;
  }

  modifyPosition({ accountId, positionId, sl, tp, trailing }, ctx) {
    const acct = this.accounts.get(+accountId); if (!acct || acct.userId !== ctx.userId) throw new HttpError(403, 'FORBIDDEN');
    const pos = this.positions.get(+positionId); if (!pos || pos.account_id !== acct.id) throw new HttpError(404, 'POSITION_NOT_FOUND');
    const inst = this.inst(pos.symbol);
    const cur = pos.current ?? pos.open_price;
    const nsl = sl ? +sl : null, ntp = tp ? +tp : null;
    if (nsl != null && (pos.side === 'buy' ? nsl >= cur : nsl <= cur)) throw new HttpError(422, 'INVALID_SL');
    if (ntp != null && (pos.side === 'buy' ? ntp <= cur : ntp >= cur)) throw new HttpError(422, 'INVALID_TP');
    pos.sl = nsl; pos.tp = ntp; pos.trailing = trailing ? +trailing * inst.pip_size : null;
    this.db.run('UPDATE positions SET sl=@sl, tp=@tp, trailing=@tr WHERE id=@id', { sl: pos.sl, tp: pos.tp, tr: pos.trailing, id: pos.id });
    return this.publicPosition(pos);
  }
  cancelOrder({ accountId, orderId }, ctx) {
    const acct = this.accounts.get(+accountId); if (!acct || (ctx.role !== 'system' && acct.userId !== ctx.userId)) throw new HttpError(403, 'FORBIDDEN');
    const o = this.pending.get(+orderId); if (!o || o.account_id !== acct.id) throw new HttpError(404, 'ORDER_NOT_FOUND');
    this.db.tx(() => {
      this.db.run("UPDATE orders SET status='cancelled' WHERE id=@id AND status='pending'", { id: o.id });
      this.db.run('INSERT INTO order_events(order_id, at, event) VALUES(@o,@at,@e)', { o: o.id, at: this.clock.now(), e: 'cancelled' });
    });
    this._uncachePending(o);
    return { ok: true };
  }
  modifyOrder({ accountId, orderId, price, sl, tp }, ctx) {
    const acct = this.accounts.get(+accountId); if (!acct || acct.userId !== ctx.userId) throw new HttpError(403, 'FORBIDDEN');
    const o = this.pending.get(+orderId); if (!o || o.account_id !== acct.id) throw new HttpError(404, 'ORDER_NOT_FOUND');
    const q = this.quote(o.symbol, acct.group);
    const p = price ? +price : o.price;
    const okPx = o.side === 'buy' ? (o.type === 'limit' ? p < q.ask : p > q.ask) : (o.type === 'limit' ? p > q.bid : p < q.bid);
    if (!okPx) throw new HttpError(422, 'INVALID_PENDING_PRICE');
    o.price = p; o.sl = sl ? +sl : null; o.tp = tp ? +tp : null;
    this.db.run('UPDATE orders SET price=@p, sl=@sl, tp=@tp WHERE id=@id', { p, sl: o.sl, tp: o.tp, id: o.id });
    this.db.run('INSERT INTO order_events(order_id, at, event, data) VALUES(@o,@at,@e,@d)', { o: o.id, at: this.clock.now(), e: 'modified', d: { price: p, sl: o.sl, tp: o.tp } });
    return o;
  }

  // ---------- tick processing ----------
  onTick(symbol) {
    const inst = this.instruments.get(symbol); if (!inst) return;
    const touched = new Set();
    // pending orders (PLT-15): fill at the first available price
    const pend = this.pendingBySymbol.get(symbol);
    if (pend && pend.size) {
      for (const o of [...pend]) {
        const acct = this.accounts.get(o.account_id); if (!acct) continue;
        const q = this.quote(symbol, acct.group);
        const trig = o.side === 'buy' ? (o.type === 'limit' ? q.ask <= o.price : q.ask >= o.price) : (o.type === 'limit' ? q.bid >= o.price : q.bid <= o.price);
        if (!trig) continue;
        if (inst.status !== 'active') continue;
        const res = this._execute(acct, inst, { side: o.side, volume: o.volume, sl: o.sl, tp: o.tp, trailing: o.trailing, requested: o.price, source: 'pending' }, q, o);
        if (res.rejected) {
          this.db.run("UPDATE orders SET status='rejected', reject_code=@c WHERE id=@id", { c: res.rejected, id: o.id });
          this.db.run('INSERT INTO order_events(order_id, at, event, data) VALUES(@o,@at,@e,@d)', { o: o.id, at: this.clock.now(), e: 'rejected', d: { code: res.rejected } });
          this._uncachePending(o);
          this.app.notifier.notify(acct.userId, 'reject', T('Pending order rejected', 'تم رفض الأمر المعلّق'), T('Not enough free margin when the order triggered.', 'لا يوجد هامش حر كافٍ عند تفعيل الأمر.'), { orderId: o.id });
        }
        touched.add(acct);
      }
    }
    // open positions: revalue, SL/TP, trailing stops
    const set = this.bySymbol.get(symbol);
    if (set && set.size) {
      for (const pos of [...set]) {
        this._revalue(pos);
        const acct = this.accounts.get(pos.account_id); touched.add(acct);
        const cp = pos.current;
        if (pos.trailing) {
          const cand = pos.side === 'buy' ? cp - pos.trailing : cp + pos.trailing;
          if (pos.sl == null || (pos.side === 'buy' ? cand > pos.sl + inst.pip_size : cand < pos.sl - inst.pip_size)) {
            pos.sl = rnd(cand, inst.digits);
            this.db.run('UPDATE positions SET sl=@sl WHERE id=@id', { sl: pos.sl, id: pos.id });
          }
        }
        let reason = null;
        if (pos.sl != null && (pos.side === 'buy' ? cp <= pos.sl : cp >= pos.sl)) reason = 'sl';
        else if (pos.tp != null && (pos.side === 'buy' ? cp >= pos.tp : cp <= pos.tp)) reason = 'tp';
        if (reason) this._close(pos, pos.volume, reason, this.quote(symbol, acct.group));
      }
    }
    for (const acct of touched) this.checkMargin(acct);
    // price alerts (PLT-10)
    const al = this.alerts.get(symbol);
    if (al && al.size) {
      const q = this.app.prices.get(symbol);
      for (const a of [...al]) {
        if ((a.cond === 'above' && q.bid >= a.price) || (a.cond === 'below' && q.bid <= a.price)) {
          al.delete(a);
          this.db.run('UPDATE price_alerts SET active=0, triggered_at=@t WHERE id=@id', { t: this.clock.now(), id: a.id });
          this.app.notifier.notify(a.user_id, 'alert', T('Price alert', 'تنبيه سعري'), T(`${inst.display} is ${a.cond} ${a.price} (now ${q.bid})`, `${inst.display} ${a.cond === 'above' ? 'أعلى من' : 'أدنى من'} ${a.price} (الآن ${q.bid})`), { symbol });
        }
      }
    }
  }

  // Margin call at 100%, stop-out at 50%: close the largest loss first until the level recovers (REG-12).
  checkMargin(acct) {
    if (!acct.positions.size) { this._nbp(acct); return; }
    const cfg = this.app.config;
    let st = this.state(acct);
    if (st.marginLevel == null) return;
    if (st.marginLevel <= cfg.marginCallLevel && !acct.mcActive) {
      acct.mcActive = true;
      this.app.notifier.notify(acct.userId, 'margin_call', T('Margin call', 'نداء الهامش'),
        T(`Account ${acct.login} margin level is ${st.marginLevel.toFixed(1)}%. Positions will be closed automatically at ${cfg.stopOutLevel}%. Add funds or reduce exposure.`,
          `مستوى الهامش في الحساب ${acct.login} هو ${st.marginLevel.toFixed(1)}%. سيتم إغلاق المراكز تلقائياً عند ${cfg.stopOutLevel}%. أضف أموالاً أو خفّض التعرض.`), { accountId: acct.id, level: st.marginLevel });
    } else if (st.marginLevel > cfg.marginCallLevel * 1.05) acct.mcActive = false;
    if (st.marginLevel > cfg.stopOutLevel) return;
    const t0 = performance.now(); const before = st.marginLevel; let closed = 0;
    while (acct.positions.size && st.marginLevel != null && st.marginLevel <= cfg.stopOutLevel) {
      let worst = null;
      for (const p of acct.positions) if (!worst || p.pnl < worst.pnl) worst = p;
      const q = this.quote(worst.symbol, acct.group);
      this._close(worst, worst.volume, 'stop_out', q);
      closed++;
      st = this.state(acct);
    }
    const latency = performance.now() - t0;
    this.metrics.stopouts.push({ accountId: acct.id, latency, at: this.clock.now() });
    if (this.metrics.stopouts.length > 5000) this.metrics.stopouts.shift();
    this.db.run('INSERT INTO stopouts(account_id, at, level_before, level_after, positions_closed, latency_ms) VALUES(@a,@at,@b,@af,@n,@l)',
      { a: acct.id, at: this.clock.now(), b: before, af: st.marginLevel, n: closed, l: latency });
    this._nbp(acct);
  }

  // Full revaluation (conversion rates move too); run every second by the job runner.
  revalueAll() {
    for (const p of this.positions.values()) this._revalue(p);
    for (const a of this.accounts.values()) if (a.positions.size) this.checkMargin(a);
  }

  // ---------- swaps (PLT-16) ----------
  chargeSwaps(now = this.clock.now()) {
    const ny = nyParts(now);
    let n = 0;
    for (const pos of [...this.positions.values()]) {
      if (pos.open_at >= now) continue;
      const acct = this.accounts.get(pos.account_id); const inst = this.instruments.get(pos.symbol);
      const g = this.groups.get(acct.group);
      const mult = ny.dow === inst.triple_day ? 3 : 1;
      const pts = pos.side === 'buy' ? inst.swap_long : inst.swap_short;
      const amount = this.conv(pts * inst.tick_size * inst.contract_size * pos.volume * mult, inst.quote_ccy, acct.currency);
      const cents = toCents(amount);
      const exists = this.db.get('SELECT 1 FROM swap_charges WHERE position_id=@p AND roll_date=@d', { p: pos.id, d: ny.date });
      if (exists) continue;
      this.db.tx(() => {
        this.db.run('INSERT INTO swap_charges(position_id, roll_date, amount, waived) VALUES(@p,@d,@a,@w)', { p: pos.id, d: ny.date, a: cents / 100, w: g.swap_free });
        if (g.swap_free) {
          this.db.run('UPDATE positions SET swap_waived=swap_waived+@a WHERE id=@id', { a: cents / 100, id: pos.id });
        } else if (cents) {
          this.app.ledger.post({ kind: 'swap', refType: 'position', refId: pos.id, idemKey: `swap:${pos.id}:${ny.date}`, lines: [
            { account: 'client:' + acct.id, currency: acct.currency, amount: cents },
            { account: acct.isDemo ? 'demo:funding' : 'income:swap', currency: acct.currency, amount: -cents }] });
          this.db.run('UPDATE positions SET swap=swap+@a WHERE id=@id', { a: cents / 100, id: pos.id });
        }
      });
      if (g.swap_free) pos.swap_waived = (pos.swap_waived || 0) + cents / 100; else pos.swap += cents / 100;
      n++;
    }
    for (const a of this.accounts.values()) if (a.positions.size) this.checkMargin(a);
    return n;
  }

  // ---------- equity tiers (LEV-04) ----------
  equityTierCheck(now = this.clock.now()) {
    const notice = this.app.config.leverage.equityTierNoticeHours * 3600000;
    for (const acct of this.accounts.values()) {
      if (acct.isDemo) continue;
      const lev = equityCap(this.equityTiers, this.equityUSD(acct));
      if (acct.pendingTier && now >= acct.pendingTier.effectiveAt) this._applyTier(acct, acct.pendingTier.lev, now);
      else if (lev < acct.equityTierLev && (!acct.pendingTier || acct.pendingTier.lev !== lev)) {
        acct.pendingTier = { lev, effectiveAt: now + notice };
        this.db.run('UPDATE trading_accounts SET pending_tier=@p WHERE id=@id', { p: acct.pendingTier, id: acct.id });
        this.db.run('INSERT INTO leverage_changes(account_id, kind, from_lev, to_lev, at, note) VALUES(@a,@k,@f,@t,@at,@n)', { a: acct.id, k: 'equity_tier_notice', f: acct.equityTierLev, t: lev, at: now, n: 'new positions immediately; existing after notice' });
        this.app.notifier.notify(acct.userId, 'leverage', T('Maximum leverage change', 'تغيير الحد الأقصى للرافعة'),
          T(`Your equity moved to a new tier. Maximum leverage 1:${lev} applies to new positions now and to existing positions in 24 hours.`,
            `انتقلت حقوق ملكيتك إلى شريحة جديدة. يطبق الحد الأقصى للرافعة 1:${lev} على المراكز الجديدة الآن وعلى المراكز القائمة خلال 24 ساعة.`), { accountId: acct.id });
      } else if (lev > acct.equityTierLev) {
        this._applyTier(acct, lev, now);
      }
    }
  }
  _applyTier(acct, lev, now) {
    const from = acct.equityTierLev;
    this.db.tx(() => {
      if (lev < from) {
        for (const p of acct.positions) {
          if (p.leverage_eff > lev) {
            p.margin = p.margin * p.leverage_eff / lev; p.leverage_eff = lev;
            this.db.run('UPDATE positions SET margin=@m, leverage_eff=@l WHERE id=@id', { m: p.margin, l: lev, id: p.id });
          }
        }
      }
      this.db.run('UPDATE trading_accounts SET equity_tier_lev=@l, pending_tier=NULL WHERE id=@id', { l: lev, id: acct.id });
      this.db.run('INSERT INTO leverage_changes(account_id, kind, from_lev, to_lev, at, note) VALUES(@a,@k,@f,@t,@at,@n)', { a: acct.id, k: 'equity_tier_applied', f: from, t: lev, at: now, n: lev < from ? 'existing positions recalculated' : 'raised' });
    });
    acct.equityTierLev = lev; acct.pendingTier = null;
    this.checkMargin(acct);
  }

  // ---------- futures rollover (PRD-02) and index dividends (PRD-05) ----------
  rolloverAdjust(symbol, priceDiff, by = null) {
    const inst = this.inst(symbol);
    const n = [];
    this.db.tx(() => {
      for (const pos of [...(this.bySymbol.get(symbol) || [])]) {
        const acct = this.accounts.get(pos.account_id);
        const dir = pos.side === 'buy' ? 1 : -1;
        const cents = toCents(this.conv(-priceDiff * dir * pos.volume * inst.contract_size, inst.quote_ccy, acct.currency));
        this.app.ledger.post({ kind: 'rollover', refType: 'position', refId: pos.id, memo: `${symbol} rollover adjustment ${priceDiff}`, lines: [
          { account: 'client:' + acct.id, currency: acct.currency, amount: cents },
          { account: acct.isDemo ? 'demo:funding' : 'income:dealing', currency: acct.currency, amount: -cents }] });
        n.push(pos.id);
        this.app.notifier.notify(acct.userId, 'rollover', T('Contract rollover applied', 'تم تطبيق ترحيل العقد'),
          T(`${inst.display} rolled to the next contract. Price adjustment ${(cents / 100).toFixed(2)} ${acct.currency} posted; your P/L is unchanged.`,
            `تم ترحيل ${inst.display} إلى العقد التالي. تم قيد تسوية سعرية بقيمة ${(cents / 100).toFixed(2)} ${acct.currency}؛ ربحك/خسارتك دون تغيير.`), { positionId: pos.id });
      }
    });
    this.app.audit.record({ actor: by, action: 'instrument.rollover', targetType: 'instrument', targetId: symbol, after: { priceDiff, positions: n.length } });
    return n;
  }
  dividendAdjust(symbol, points, by) {
    const inst = this.inst(symbol);
    let n = 0;
    this.db.tx(() => {
      for (const pos of [...(this.bySymbol.get(symbol) || [])]) {
        const acct = this.accounts.get(pos.account_id);
        const dir = pos.side === 'buy' ? 1 : -1;
        const cents = toCents(this.conv(points * dir * pos.volume * inst.contract_size, inst.quote_ccy, acct.currency));
        this.app.ledger.post({ kind: 'dividend', refType: 'position', refId: pos.id, memo: `${symbol} dividend adjustment ${points} pts`, lines: [
          { account: 'client:' + acct.id, currency: acct.currency, amount: cents },
          { account: acct.isDemo ? 'demo:funding' : 'income:dealing', currency: acct.currency, amount: -cents }] });
        n++;
      }
    });
    this.app.audit.record({ actor: by, role: 'dealer', action: 'instrument.dividend', targetType: 'instrument', targetId: symbol, after: { points, positions: n } });
    return n;
  }

  // ---------- dealing desk (BO-02) ----------
  exposure() {
    const map = {};
    for (const p of this.positions.values()) {
      if (p.is_demo) continue;
      const inst = this.instruments.get(p.symbol);
      const e = map[p.symbol] || (map[p.symbol] = { symbol: p.symbol, display: inst.display, buyLots: 0, sellLots: 0, positions: 0, clientPnlUSD: 0, netUSD: 0, clients: new Set() });
      if (p.side === 'buy') e.buyLots += p.volume; else e.sellLots += p.volume;
      e.positions++; e.clients.add(p.client_id);
      const acct = this.accounts.get(p.account_id);
      e.clientPnlUSD += this.conv(p.pnl, acct.currency, 'USD');
    }
    return Object.values(map).map((e) => {
      const q = this.app.prices.get(e.symbol); const inst = this.instruments.get(e.symbol);
      const net = e.buyLots - e.sellLots;
      return { ...e, clients: e.clients.size, buyLots: rnd(e.buyLots, 2), sellLots: rnd(e.sellLots, 2), net: rnd(net, 2),
        netUSD: q ? Math.round(this.conv(net * inst.contract_size * q.mid, inst.quote_ccy, 'USD')) : 0, clientPnlUSD: rnd(e.clientPnlUSD, 2) };
    }).sort((a, b) => Math.abs(b.netUSD) - Math.abs(a.netUSD));
  }
  accountsAtRisk() {
    const out = [];
    for (const a of this.accounts.values()) {
      if (a.isDemo || !a.positions.size) continue;
      const s = this.state(a);
      out.push({ accountId: a.id, login: a.login, currency: a.currency, ...Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v == null ? null : rnd(v, 2)])), positions: a.positions.size });
    }
    return out.sort((x, y) => (x.marginLevel ?? 1e9) - (y.marginLevel ?? 1e9));
  }
}

module.exports = { Engine };
