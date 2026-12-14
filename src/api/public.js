'use strict';
// Public website API: entity/regulation, products, calendar, content, calculators, charts, live stream.
const { HttpError, cookie } = require('../lib/http');
const { METHODS } = require('../domain/payments');
const { orderMargin, equityCap } = require('../domain/leverage');

module.exports = function (r, app, { dev }) {
  const eng = app.engine;

  r.get('/api/public/config', () => {
    const c = app.config;
    return {
      entity: c.entity, riskWarning: c.riskWarning, countries: c.countries, restrictedCountries: c.restrictedCountries,
      baseCurrencies: c.baseCurrencies, accountTypes: c.accountTypes, marginCall: c.marginCallLevel, stopOut: c.stopOutLevel,
      leverage: { exposureTiers: app.settings.json('leverage.exposureTiers'), equityTiers: app.settings.json('leverage.equityTiers'), windows: app.config.leverage.windows, choices: c.leverage.clientChoices },
      groups: Object.fromEntries([...eng.groups.values()].map((g) => [g.id, { name: g.name, markup: g.markup, commission: g.commission_per_lot_side, swapFree: !!g.swap_free }])),
      payments: Object.entries(METHODS).map(([id, m]) => ({ id, label: m.label, currencies: m.currencies, depositTime: m.depositTime, withdrawalTime: m.withdrawalTime, fee: m.fee, countries: m.countries })),
      ib: { ...app.settings.json('ib.plans'), tierSharePct: c.ib.tierSharePct, minHoldSeconds: c.ib.minHoldSeconds, rawShareMax: c.ib.rawCommissionShareMaxPerLot },
      maxLiveAccounts: c.maxLiveAccountsPerProfile, demoFunds: c.demoVirtualFunds, dev, serverUtcOffsetHours: c.serverUtcOffsetHours,
      alwaysOpen: app.schedule.alwaysOpen
    };
  });

  const pubInst = (i) => {
    const q = app.prices.get(i.symbol);
    return { symbol: i.symbol, display: i.display, name_en: i.name_en, name_ar: i.name_ar, assetClass: i.asset_class, category: i.category, tierGroup: i.tier_group,
      base: i.base_ccy, quote: i.quote_ccy, contractSize: i.contract_size, digits: i.digits, tickSize: i.tick_size, pipSize: i.pip_size,
      minLot: i.min_lot, maxLot: i.max_lot, lotStep: i.lot_step, maxLeverage: i.max_leverage, swapLong: i.swap_long, swapShort: i.swap_short, tripleDay: i.triple_day,
      hours: i.hours, holidays: i.holidays, status: i.status, isFutures: !!i.is_futures, expiry: i.expiry, rawSpread: i.raw_spread, newsCcys: i.news_ccys,
      open: app.schedule.isOpen(i), bid: q ? q.bid : null, ask: q ? q.ask : null, dayOpen: q ? q.open : null };
  };
  r.get('/api/public/instruments', () => [...eng.instruments.values()].filter((i) => i.status !== 'delisted').map(pubInst));
  r.get('/api/public/quotes', () => [...app.prices.q.values()].map((q) => [q.symbol, q.bid, q.ask, q.ts]));

  r.get('/api/public/calendar', (ctx) => {
    const now = app.clock.now();
    const from = +ctx.query.from || now - 2 * 86400000, to = +ctx.query.to || now + 7 * 86400000;
    return { events: app.db.all('SELECT * FROM economic_events WHERE at BETWEEN @f AND @t ORDER BY at', { f: from, t: to }), now };
  });
  r.get('/api/public/holidays', () => {
    const out = [];
    for (const i of eng.instruments.values()) for (const d of i.holidays || []) out.push({ date: d, symbol: i.symbol, display: i.display, assetClass: i.asset_class });
    return out.sort((a, b) => a.date.localeCompare(b.date));
  });
  r.get('/api/public/content', (ctx) => {
    const kind = String(ctx.query.kind || 'analysis');
    return app.db.all("SELECT * FROM content WHERE kind=@k OR kind LIKE @k2 ORDER BY at DESC LIMIT 50", { k: kind, k2: kind + ':%' });
  });
  r.get('/api/public/legal', () => app.db.all('SELECT code, version, title_en, title_ar, published_at FROM legal_docs WHERE current=1 ORDER BY id'));
  r.get('/api/public/legal/:code', (ctx) => {
    const d = app.db.get('SELECT * FROM legal_docs WHERE code=@c AND current=1', { c: ctx.params.code });
    if (!d) throw new HttpError(404, 'NOT_FOUND');
    return { ...d, versions: app.db.all('SELECT version, published_at FROM legal_docs WHERE code=@c ORDER BY id DESC', { c: ctx.params.code }) };
  });

  // Calculators (SRV-06, LEV-08) use the same functions as the platform, so results match to the cent.
  r.post('/api/public/calc', (ctx) => {
    const b = ctx.body || {};
    const inst = eng.inst(b.symbol);
    const ccy = app.config.baseCurrencies.includes(b.currency) ? b.currency : 'USD';
    const group = eng.groups.get(b.group) || eng.groups.get('standard');
    const vol = +b.volume; if (!(vol > 0)) throw new HttpError(422, 'INVALID_VOLUME');
    const q = eng.quote(inst.symbol, group.id);
    const side = b.side === 'sell' ? 'sell' : 'buy';
    const price = +b.price || (side === 'buy' ? q.ask : q.bid);
    const conv = app.prices.convert(1, inst.quote_ccy, ccy);
    const r2 = (x) => Math.round(x * 100) / 100;
    const out = { symbol: inst.symbol, currency: ccy, price };
    out.pipValue = r2(inst.pip_size * inst.contract_size * vol * conv);
    const pts = side === 'buy' ? inst.swap_long : inst.swap_short;
    out.swapPerNight = group.swap_free ? 0 : r2(pts * inst.tick_size * inst.contract_size * vol * conv);
    out.swapTripleDay = inst.triple_day;
    if (b.closePrice) out.profit = r2((+b.closePrice - price) * (side === 'buy' ? 1 : -1) * vol * inst.contract_size * conv);
    const cond = app.conditions.capFor(inst);
    const equityUSD = b.equity ? app.prices.convert(+b.equity, ccy, 'USD') : 0;
    const m = orderMargin({ inst, tiers: eng.tiers[inst.tier_group], netBefore: +b.existingLots || 0, side, volume: vol, price,
      caps: { equity: b.equity ? equityCap(eng.equityTiers, equityUSD) : Infinity, window: cond.cap, client: +b.maxLeverage || Infinity, type: group.max_leverage }, hedgedPct: group.hedged_margin_pct, quoteToAcct: conv });
    out.margin = r2(m.margin); out.effectiveLeverage = m.effectiveLeverage; out.tiers = m.slices; out.cap = m.cap; out.windowReasons = cond.reasons; out.limiting = m.limiting;
    out.commission = r2(app.prices.convert(group.commission_per_lot_side * vol * 2, 'USD', ccy));
    out.spreadCost = r2((q.ask - q.bid) * inst.contract_size * vol * conv);
    return out;
  });

  r.get('/api/chart/:symbol', (ctx) => {
    const inst = eng.inst(ctx.params.symbol);
    const tf = String(ctx.query.tf || 'M5');
    const { TF } = require('../domain/market');
    if (!TF[tf]) throw new HttpError(422, 'INVALID_TIMEFRAME');
    return { symbol: inst.symbol, tf, digits: inst.digits, bars: app.candles.history(inst.symbol, tf, app.clock.now()).slice(-400) };
  });

  // Live stream (SSE): prices for everyone; notifications and account events for the signed-in user.
  r.get('/api/stream', (ctx) => {
    const res = ctx.res;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const snap = [...app.prices.q.values()].map((q) => [q.symbol, q.bid, q.ask, q.ts]);
    res.write(`event: prices\ndata: ${JSON.stringify(snap)}\n\n`);
    const conn = { userId: ctx.user ? ctx.user.id : null, write: (s) => { try { res.write(s); } catch {} } };
    app.hub.add(conn);
    ctx.req.on('close', () => app.hub.remove(conn));
    return undefined;
  });

  // Referral link (IB-02): count the click, remember the code, send to Open an Account.
  r.get('/r/:code', (ctx) => {
    const code = String(ctx.params.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (app.ib.click(code)) ctx.setCookies.push(cookie('zs_ref', code, { maxAge: 90 * 86400, httpOnly: false }));
    return { __redirect: `/#/open-account?ref=${code}` };
  });

  r.post('/api/public/contact', (ctx) => {
    const b = ctx.body || {};
    if (!b.email || !b.message) throw new HttpError(422, 'MISSING_FIELDS');
    if (!app.rate.take('contact:' + ctx.ip, 0.05, 3)) throw new HttpError(429, 'RATE_LIMIT');
    const t = app.db.run('INSERT INTO tickets(user_id, subject, channel, lang, created_at) VALUES(NULL,@s,\'web\',@l,@at)', { s: String(b.subject || 'Website enquiry').slice(0, 120), l: b.lang || 'en', at: app.clock.now() });
    app.db.run('INSERT INTO ticket_messages(ticket_id, author_id, staff, body, at) VALUES(@t,NULL,0,@b,@at)', { t: Number(t.lastInsertRowid), b: `From: ${String(b.name || '').slice(0, 80)} <${String(b.email).slice(0, 120)}>\n\n${String(b.message).slice(0, 4000)}`, at: app.clock.now() });
    return { ok: true, ticket: Number(t.lastInsertRowid) };
  });
};
