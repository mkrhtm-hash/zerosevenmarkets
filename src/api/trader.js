'use strict';
// ZeroSeven Trader API (section 9).
const { HttpError } = require('../lib/http');

module.exports = function (r, app) {
  const eng = app.engine;
  const ctxOf = (ctx) => ({ userId: ctx.user.id, role: 'client', twofa: !!ctx.sess.twofa, ip: ctx.ip });
  const myAccounts = (ctx) => {
    const c = app.clients.byUser(ctx.user.id); if (!c) return [];
    return [...(eng.clientAccounts.get(c.id) || [])].map((id) => eng.accounts.get(id)).filter(Boolean);
  };
  const acctOf = (ctx, id) => { const a = eng.accounts.get(+id); if (!a || a.userId !== ctx.user.id) throw new HttpError(404, 'ACCOUNT_NOT_FOUND'); return a; };
  const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

  r.get('/api/trader/bootstrap', { auth: true }, (ctx) => {
    const c = app.clients.byUser(ctx.user.id);
    const pref = (k) => { const p = app.db.get('SELECT value FROM prefs WHERE user_id=@u AND key=@k', { u: ctx.user.id, k }); return p ? JSON.parse(p.value) : null; };
    const accts = myAccounts(ctx);
    return {
      accounts: accts.map((a) => ({ id: a.id, login: a.login, type: a.type, group: a.group, currency: a.currency, isDemo: a.isDemo, maxLeverage: a.maxLeverage, status: a.status })),
      groups: Object.fromEntries([...new Set(accts.map((a) => a.group))].map((g) => { const x = eng.groups.get(g); return [g, { markup: x.markup, commission: x.commission_per_lot_side, swapFree: !!x.swap_free, hedgedPct: x.hedged_margin_pct }]; })),
      instruments: [...eng.instruments.values()].filter((i) => i.status !== 'delisted').map((i) => ({ symbol: i.symbol, display: i.display, name_en: i.name_en, name_ar: i.name_ar,
        assetClass: i.asset_class, category: i.category, tierGroup: i.tier_group, quote: i.quote_ccy, base: i.base_ccy, contractSize: i.contract_size, digits: i.digits,
        tickSize: i.tick_size, pipSize: i.pip_size, minLot: i.min_lot, maxLot: i.max_lot, lotStep: i.lot_step, maxLeverage: i.max_leverage, status: i.status,
        open: app.schedule.isOpen(i), swapLong: i.swap_long, swapShort: i.swap_short, isFutures: !!i.is_futures, expiry: i.expiry })),
      canTradeLive: c ? c.kyc_status === 'approved' && c.approp_status === 'passed' && c.status === 'active' : false,
      riskAck: !!(c && c.risk_ack_at), twofa: !!ctx.sess.twofa, totpEnabled: !!ctx.user.totp_enabled,
      prefs: { favourites: pref('favourites') || ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'US500', 'UKOIL'], chart: pref('chart'), oneClick: !!pref('oneClick'), lastAccount: pref('lastAccount') },
      marginCall: app.config.marginCallLevel, stopOut: app.config.stopOutLevel
    };
  });

  r.get('/api/trader/state', { auth: true }, (ctx) => {
    const a = acctOf(ctx, ctx.query.accountId);
    const s = eng.state(a);
    return {
      account: { id: a.id, login: a.login, currency: a.currency, maxLeverage: a.maxLeverage, equityTierLev: a.equityTierLev, pendingTier: a.pendingTier, isDemo: a.isDemo, group: a.group },
      summary: { balance: r2(s.balance), equity: r2(s.equity), usedMargin: r2(s.usedMargin), freeMargin: r2(s.freeMargin), marginLevel: r2(s.marginLevel), floating: r2(s.floating) },
      positions: [...a.positions].map((p) => eng.publicPosition(p)).sort((x, y) => y.id - x.id),
      orders: [...eng.pending.values()].filter((o) => o.account_id === a.id).map((o) => ({ id: o.id, symbol: o.symbol, side: o.side, type: o.type, volume: o.volume, price: o.price, sl: o.sl, tp: o.tp, createdAt: o.created_at })),
      conversions: Object.fromEntries(['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'CAD', 'NZD', 'HKD', 'NOK', 'SEK', 'TRY', 'ZAR', 'MXN', 'SGD', 'PLN', 'HUF', 'CZK', 'CNH', 'THB', 'DKK', 'AED']
        .map((c) => { try { return [c, app.prices.usdValue(c)]; } catch { return [c, null]; } }))
    };
  });
  r.get('/api/trader/history', { auth: true }, (ctx) => {
    const a = acctOf(ctx, ctx.query.accountId);
    return {
      deals: app.db.all('SELECT * FROM deals WHERE account_id=@a ORDER BY id DESC LIMIT 300', { a: a.id }),
      orders: app.db.all("SELECT * FROM orders WHERE account_id=@a AND status IN ('cancelled','rejected') ORDER BY id DESC LIMIT 100", { a: a.id })
    };
  });
  r.post('/api/trader/preview', { auth: true }, (ctx) => {
    const a = acctOf(ctx, ctx.body.accountId);
    const v = +ctx.body.volume; if (!(v > 0)) throw new HttpError(422, 'INVALID_VOLUME');
    return eng.preview(a, ctx.body.symbol, ctx.body.side === 'sell' ? 'sell' : 'buy', v);
  });
  r.post('/api/trader/orders', { auth: true }, (ctx) => {
    const res = eng.placeOrder({ ...ctx.body }, ctxOf(ctx));
    app.db.run('INSERT INTO prefs(user_id, key, value) VALUES(@u,\'lastAccount\',@v) ON CONFLICT(user_id, key) DO UPDATE SET value=@v', { u: ctx.user.id, v: JSON.stringify(+ctx.body.accountId) });
    return res;
  });
  r.put('/api/trader/orders/:id', { auth: true }, (ctx) => eng.modifyOrder({ ...ctx.body, orderId: ctx.params.id }, ctxOf(ctx)));
  r.del('/api/trader/orders/:id', { auth: true }, (ctx) => eng.cancelOrder({ accountId: ctx.query.accountId || ctx.body.accountId, orderId: ctx.params.id }, ctxOf(ctx)));
  r.post('/api/trader/positions/:id/close', { auth: true }, (ctx) => eng.closePosition({ ...ctx.body, positionId: ctx.params.id }, ctxOf(ctx)));
  r.put('/api/trader/positions/:id', { auth: true }, (ctx) => eng.modifyPosition({ ...ctx.body, positionId: ctx.params.id }, ctxOf(ctx)));

  // price alerts (PLT-10)
  r.get('/api/trader/alerts', { auth: true }, (ctx) => app.db.all('SELECT * FROM price_alerts WHERE user_id=@u ORDER BY id DESC LIMIT 50', { u: ctx.user.id }));
  r.post('/api/trader/alerts', { auth: true }, (ctx) => {
    const b = ctx.body; eng.inst(b.symbol);
    if (!['above', 'below'].includes(b.cond) || !(+b.price > 0)) throw new HttpError(422, 'INVALID_ALERT');
    if (app.db.get('SELECT COUNT(*) n FROM price_alerts WHERE user_id=@u AND active=1', { u: ctx.user.id }).n >= 50) throw new HttpError(422, 'TOO_MANY_ALERTS');
    const res = app.db.run('INSERT INTO price_alerts(user_id, symbol, cond, price, created_at) VALUES(@u,@s,@c,@p,@at)', { u: ctx.user.id, s: b.symbol, c: b.cond, p: +b.price, at: app.clock.now() });
    const al = app.db.get('SELECT * FROM price_alerts WHERE id=@id', { id: Number(res.lastInsertRowid) });
    eng._cacheAlert(al);
    return al;
  });
  r.del('/api/trader/alerts/:id', { auth: true }, (ctx) => {
    app.db.run('UPDATE price_alerts SET active=0 WHERE id=@id AND user_id=@u', { id: +ctx.params.id, u: ctx.user.id });
    for (const set of eng.alerts.values()) for (const a of set) if (a.id === +ctx.params.id && a.user_id === ctx.user.id) set.delete(a);
    return { ok: true };
  });
};
