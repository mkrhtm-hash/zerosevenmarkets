'use strict';
// Application composition root: wires the domain services around one database, clock and price feed.
const fs = require('node:fs');
const path = require('node:path');
const baseConfig = require('./config');
const { openDb } = require('./lib/db');
const { Clock } = require('./lib/clock');
const { Logger } = require('./lib/log');
const { RateLimiter } = require('./lib/ratelimit');
const C = require('./lib/crypto');
const { Schedule, Prices, Candles, SimFeed, ReplayFeed, TickLog } = require('./domain/market');
const { MarketConditions } = require('./domain/leverage');
const { Ledger } = require('./domain/ledger');
const { Audit } = require('./domain/audit');
const { Hub, Notifier } = require('./domain/notify');
const { Engine } = require('./domain/engine');
const { Settings, ChangeControl } = require('./domain/settings');
const { Auth } = require('./domain/auth');
const { Clients } = require('./domain/clients');
const { Payments } = require('./domain/payments');
const { PspSim } = require('./domain/psp-sim');
const { IB } = require('./domain/ib');
const { Compliance } = require('./domain/compliance');
const { Reports } = require('./domain/reports');
const { Jobs } = require('./domain/jobs');
const { seedInstruments } = require('./domain/instruments');
const { LEGAL, EDUCATION, calendarEvents, analysisPosts } = require('./domain/content');

function createApp(opts = {}) {
  const dataDir = opts.dataDir ?? process.env.ZS_DATA_DIR ?? path.join(__dirname, '..', 'data');
  const mem = dataDir === ':memory:';
  if (!mem) for (const d of ['', 'docs', 'reports', 'ticks', 'logs']) fs.mkdirSync(path.join(dataDir, d), { recursive: true });
  C.initKeys(dataDir);
  const app = { config: structuredClone(baseConfig), clock: opts.clock || new Clock(), dataDir, opts };
  app.config.restrictedCountries = baseConfig.restrictedCountries.slice();
  app.db = openDb(mem ? ':memory:' : path.join(dataDir, 'zeroseven.db'));
  app.log = new Logger(mem ? null : dataDir, { quiet: !!opts.quiet });
  app.docsDir = mem ? null : path.join(dataDir, 'docs');
  app.reportsDir = mem ? null : path.join(dataDir, 'reports');
  app.secretSalt = mem ? C.token(8) : (() => { const f = path.join(dataDir, '.psp.salt'); if (!fs.existsSync(f)) fs.writeFileSync(f, C.token(16)); return fs.readFileSync(f, 'utf8'); })();
  app.settings = new Settings(app);
  seedBase(app);
  Object.assign(app.config.leverage.windows, app.settings.json('leverage.windows'));

  app.prices = new Prices();
  app.schedule = new Schedule(app.config, app.clock, { alwaysOpen: !!opts.alwaysOpen });
  app.hub = new Hub({ flushMs: 200 });
  app.notifier = new Notifier(app);
  app.audit = new Audit(app);
  app.ledger = new Ledger(app);
  app.rate = new RateLimiter(app.clock);
  app.conditions = new MarketConditions(app);
  app.engine = new Engine(app);
  app.changes = new ChangeControl(app);
  app.auth = new Auth(app);
  app.clients = new Clients(app);
  app.payments = new Payments(app);
  app.psp = new PspSim(app);
  app.ib = new IB(app);
  app.compliance = new Compliance(app);
  app.reports = new Reports(app);
  app.jobs = new Jobs(app);
  app.tickLog = new TickLog(mem ? null : path.join(dataDir, 'ticks'));
  app.engine.load();
  app.candles = new Candles(app.prices, (s) => app.engine.instruments.get(s));

  // ---- shared helpers ----
  app.funnel = (clientId, step) => {
    const c = app.db.get('SELECT country, channel, ib_partner_id FROM clients WHERE id=@id', { id: clientId });
    if (c) app.db.run('INSERT OR IGNORE INTO funnel_events(client_id, step, at, country, channel, partner_id) VALUES(@c,@s,@at,@co,@ch,@p)',
      { c: clientId, s: step, at: app.clock.now(), co: c.country, ch: (c.channel || 'direct').split(':')[0], p: c.ib_partner_id });
  };
  app.currentVersion = (code) => { const d = app.db.get('SELECT version FROM legal_docs WHERE code=@c AND current=1', { c: code }); return d ? d.version : null; };
  app.acceptDocs = (userId, codes, ip) => {
    for (const code of codes) {
      const v = app.currentVersion(code); if (!v) continue;
      if (!app.db.get('SELECT 1 FROM acceptances WHERE user_id=@u AND doc_code=@c AND version=@v', { u: userId, c: code, v }))
        app.db.run('INSERT INTO acceptances(user_id, doc_code, version, accepted_at, ip) VALUES(@u,@c,@v,@at,@ip)', { u: userId, c: code, v, at: app.clock.now(), ip });
    }
  };
  app.acceptedCodes = (userId) => app.db.all(`SELECT DISTINCT a.doc_code FROM acceptances a JOIN legal_docs d ON d.code=a.doc_code AND d.version=a.version AND d.current=1 WHERE a.user_id=@u`, { u: userId }).map((r) => r.doc_code);
  app.broadcastClients = (kind, title, body) => {
    for (const u of app.db.all("SELECT id FROM users WHERE role IN ('client','ib') AND status='active'")) app.notifier.notify(u.id, kind, title, body);
  };

  // ---- price pipeline: feed -> cache -> candles -> engine (stop-outs, SL/TP) -> SSE ----
  app.onTick = (symbol, bid, ask, ts) => {
    const q = app.prices.set(symbol, bid, ask, ts);
    app.candles.onTick(symbol, bid, ts);
    app.tickLog.push(ts, symbol, bid, ask);
    app.engine.onTick(symbol);
    app.hub.queuePrice(q);
  };
  const last = app.settings.json('feed.lastMids', {});
  if (opts.feed === 'replay' && opts.replayFile) app.feed = new ReplayFeed(opts.replayFile, app.clock);
  else app.feed = new SimFeed({ instruments: () => [...app.engine.instruments.values()], schedule: app.schedule, clock: app.clock, intervalMs: opts.tickMs || 200 });
  if (app.feed.mid) { for (const [s, m] of Object.entries(last)) app.feed.mid.set(s, m); app.feed.init(); }
  // Prime the cache so conversions and quotes exist before the first live tick.
  for (const inst of app.engine.instruments.values()) {
    const mid = last[inst.symbol] || inst.base_price;
    const sp = inst.raw_spread * inst.pip_size;
    app.prices.set(inst.symbol, +(mid - sp / 2).toFixed(inst.digits + 1), +(mid + sp / 2).toFixed(inst.digits + 1), app.clock.now());
  }

  app.ensureCalendar = () => {
    const now = app.clock.now();
    const have = app.db.get('SELECT COUNT(*) n FROM economic_events WHERE at > @n', { n: now + 3 * 86400000 }).n;
    if (have > 0) return;
    const maxAt = app.db.get('SELECT MAX(at) m FROM economic_events').m || 0;
    for (const e of calendarEvents(now, 10)) if (e.at > maxAt) app.db.run('INSERT INTO economic_events(at, ccy, title_en, title_ar, impact, consensus, previous) VALUES(@at,@ccy,@title_en,@title_ar,@impact,@consensus,@previous)', e);
  };
  app.ensureCalendar();

  app.start = () => {
    app.feed.start(app.onTick);
    app.hub.start();
    if (!opts.noJobs) app.jobs.start();
    app.midTimer = setInterval(() => app.saveMids(), 10000);
  };
  app.saveMids = () => { if (app.feed.mid) app.settings.set('feed.lastMids', Object.fromEntries(app.feed.mid)); };
  app.stop = () => { try { app.saveMids(); } catch {} app.feed.stop(); app.hub.stop(); app.jobs.stop(); clearInterval(app.midTimer); app.tickLog.flush(); };
  return app;
}

function seedBase(app) {
  const db = app.db; const cfg = baseConfig;
  if (app.settings.get('seeded')) return;
  db.tx(() => {
    for (const i of seedInstruments()) {
      db.run(`INSERT INTO instruments(symbol, display, name_en, name_ar, asset_class, category, tier_group, rebate_class, base_ccy, quote_ccy, contract_size, digits, tick_size, pip_size,
        min_lot, max_lot, lot_step, max_leverage, swap_long, swap_short, triple_day, hours, holidays, status, is_futures, expiry, news_ccys, base_price, volatility, raw_spread, sort)
        VALUES(@symbol,@display,@name_en,@name_ar,@asset_class,@category,@tier_group,@rebate_class,@base_ccy,@quote_ccy,@contract_size,@digits,@tick_size,@pip_size,
        @min_lot,@max_lot,@lot_step,@max_leverage,@swap_long,@swap_short,@triple_day,@hours,@holidays,'active',@is_futures,@expiry,@news_ccys,@base_price,@volatility,@raw_spread,@sort)`,
      { is_futures: 0, expiry: null, ...i });
    }
    for (const [id, g] of Object.entries(cfg.pricingGroups)) {
      db.run('INSERT INTO pricing_groups(id, name, markup, commission_per_lot_side, swap_free, hedged_margin_pct, max_leverage) VALUES(@id,@n,@m,@c,@s,@h,@l)',
        { id, n: g.name, m: g.markup, c: g.commissionPerLotSide, s: g.swapFree, h: g.hedgedMarginPct, l: g.maxLeverage });
    }
    app.settings.set('leverage.exposureTiers', cfg.leverage.exposureTiers);
    app.settings.set('leverage.equityTiers', cfg.leverage.equityTiers);
    app.settings.set('leverage.windows', cfg.leverage.windows);
    app.settings.set('appropriateness', cfg.appropriateness);
    app.settings.set('ib.plans', { rates: cfg.ib.rates, cpa: cfg.ib.cpa });
    app.settings.set('payments.preVerificationLimitUSD', 0);
    const now = Date.now();
    for (const d of LEGAL) db.run('INSERT INTO legal_docs(code, version, title_en, title_ar, body_en, body_ar, published_at, current) VALUES(@code,\'1.0\',@title_en,@title_ar,@body_en,@body_ar,@at,1)', { ...d, at: now });
    for (const [level, kind, te, ta, be, ba] of EDUCATION) db.run('INSERT INTO content(kind, level, at, title_en, title_ar, body_en, body_ar) VALUES(@k,@l,@at,@te,@ta,@be,@ba)', { k: 'education:' + kind, l: level, at: now, te, ta, be, ba });
    for (const p of analysisPosts(now)) db.run("INSERT INTO content(kind, at, title_en, title_ar, body_en, body_ar) VALUES('analysis',@at,@title_en,@title_ar,@body_en,@body_ar)", p);
    app.settings.set('seeded', String(now));
  });
}

module.exports = { createApp };
