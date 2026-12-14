'use strict';
// Runtime settings and four-eyes change control (BO-03, BO-04, LEV-07, PRD-03).
const { HttpError } = require('../lib/http');
const { toCents } = require('./ledger');

class Settings {
  constructor({ db }) { this.db = db; this.cache = new Map(); }
  get(key) {
    if (this.cache.has(key)) return this.cache.get(key);
    const r = this.db.get('SELECT value FROM settings WHERE key=@k', { k: key });
    const v = r ? r.value : null; this.cache.set(key, v); return v;
  }
  json(key, def = null) { const v = this.get(key); return v == null ? def : JSON.parse(v); }
  set(key, value) {
    const v = typeof value === 'string' ? value : JSON.stringify(value);
    this.db.run('INSERT INTO settings(key, value) VALUES(@k,@v) ON CONFLICT(key) DO UPDATE SET value=@v', { k: key, v });
    this.cache.set(key, v);
  }
}

const KIND_ROLES = {
  instrument: ['dealer', 'admin'], instrument_add: ['dealer', 'admin'], pricing_group: ['dealer', 'admin'],
  leverage_tiers: ['dealer', 'admin'], equity_tiers: ['dealer', 'admin'], leverage_windows: ['dealer', 'admin'],
  volatility_window: ['dealer', 'admin'], volatility_cancel: ['dealer', 'admin'], adjustment: ['finance', 'admin'],
  appropriateness: ['compliance', 'mlro', 'admin'], legal_doc: ['compliance', 'mlro', 'admin']
};
const INSTRUMENT_FIELDS = ['raw_spread', 'max_leverage', 'swap_long', 'swap_short', 'triple_day', 'hours', 'holidays', 'status', 'min_lot', 'max_lot', 'lot_step', 'expiry'];

class ChangeControl {
  constructor(app) { this.app = app; }
  get db() { return this.app.db; }
  request({ kind, target = null, payload, reason, by, role }) {
    if (!KIND_ROLES[kind]) throw new HttpError(400, 'UNKNOWN_CHANGE_KIND');
    if (!KIND_ROLES[kind].includes(role)) throw new HttpError(403, 'FORBIDDEN');
    if (!reason || String(reason).trim().length < 3) throw new HttpError(422, 'REASON_REQUIRED');
    const before = this.snapshot(kind, target);
    const r = this.db.run(`INSERT INTO change_requests(kind, target, payload, before, reason, requested_by, requested_at) VALUES(@k,@t,@p,@b,@r,@by,@at)`,
      { k: kind, t: target, p: payload, b: before, r: reason, by, at: this.app.clock.now() });
    const id = Number(r.lastInsertRowid);
    this.app.audit.record({ actor: by, role, action: 'change.requested', targetType: kind, targetId: target, after: { id, payload, reason } });
    return this.db.get('SELECT * FROM change_requests WHERE id=@id', { id });
  }
  snapshot(kind, target) {
    if (kind === 'instrument') return this.db.get('SELECT * FROM instruments WHERE symbol=@s', { s: target });
    if (kind === 'pricing_group') return this.db.get('SELECT * FROM pricing_groups WHERE id=@s', { s: target });
    if (kind === 'leverage_tiers') return this.app.settings.json('leverage.exposureTiers')[target];
    if (kind === 'equity_tiers') return this.app.settings.json('leverage.equityTiers');
    if (kind === 'leverage_windows') return this.app.settings.json('leverage.windows');
    return null;
  }
  decide(id, { approve, by, role, note }) {
    const cr = this.db.get('SELECT * FROM change_requests WHERE id=@id', { id });
    if (!cr) throw new HttpError(404, 'NOT_FOUND');
    if (cr.status !== 'pending') throw new HttpError(422, 'ALREADY_DECIDED');
    if (cr.requested_by === by) throw new HttpError(422, 'FOUR_EYES_SAME_USER', 'A different person must approve this change');
    if (!KIND_ROLES[cr.kind].includes(role)) throw new HttpError(403, 'FORBIDDEN');
    const now = this.app.clock.now();
    this.db.tx(() => {
      if (approve) this.apply(cr, by);
      this.db.run('UPDATE change_requests SET status=@s, decided_by=@by, decided_at=@at, decision_note=@n WHERE id=@id',
        { s: approve ? 'approved' : 'rejected', by, at: now, n: note, id });
      this.app.audit.record({ actor: by, role, action: approve ? 'change.approved' : 'change.rejected', targetType: cr.kind, targetId: cr.target, before: JSON.parse(cr.before || 'null'), after: JSON.parse(cr.payload) });
    });
    return this.db.get('SELECT * FROM change_requests WHERE id=@id', { id });
  }
  apply(cr, by) {
    const p = JSON.parse(cr.payload); const app = this.app; const eng = app.engine;
    const T = (en, ar) => ({ en, ar });
    switch (cr.kind) {
      case 'instrument': {
        const sets = []; const vals = { s: cr.target };
        for (const f of INSTRUMENT_FIELDS) if (p[f] !== undefined) { sets.push(`${f}=@${f}`); vals[f] = (f === 'hours' || f === 'holidays') ? JSON.stringify(p[f]) : p[f]; }
        if (!sets.length) throw new HttpError(422, 'NOTHING_TO_CHANGE');
        this.db.run(`UPDATE instruments SET ${sets.join(', ')} WHERE symbol=@s`, vals);
        eng.reloadInstruments();
        if (p.status) app.hub.broadcast('instrument', { symbol: cr.target, status: p.status });
        if (p.holidays) app.broadcastClients('holiday', T('Holiday calendar updated', 'تم تحديث جدول العطلات'), T(`Trading hours for ${cr.target} have changed. See the holiday calendar.`, `تغيّرت ساعات تداول ${cr.target}. راجع جدول العطلات.`));
        break;
      }
      case 'instrument_add': {
        const i = p;
        this.db.run(`INSERT INTO instruments(symbol, display, name_en, name_ar, asset_class, category, tier_group, rebate_class, base_ccy, quote_ccy, contract_size, digits, tick_size, pip_size, min_lot, max_lot, lot_step, max_leverage, swap_long, swap_short, triple_day, hours, holidays, status, news_ccys, base_price, volatility, raw_spread, sort)
          VALUES(@symbol,@display,@name_en,@name_ar,@asset_class,@category,@tier_group,@rebate_class,@base_ccy,@quote_ccy,@contract_size,@digits,@tick_size,@pip_size,@min_lot,@max_lot,@lot_step,@max_leverage,@swap_long,@swap_short,@triple_day,@hours,@holidays,'active',@news_ccys,@base_price,@volatility,@raw_spread,999)`, i);
        eng.reloadInstruments(); if (app.feed && app.feed.init) app.feed.init();
        break;
      }
      case 'pricing_group': {
        const g = this.db.get('SELECT * FROM pricing_groups WHERE id=@id', { id: cr.target });
        this.db.run('UPDATE pricing_groups SET markup=@m, commission_per_lot_side=@c, hedged_margin_pct=@h, max_leverage=@l WHERE id=@id',
          { m: p.markup ? JSON.stringify(p.markup) : g.markup, c: p.commission_per_lot_side ?? g.commission_per_lot_side, h: p.hedged_margin_pct ?? g.hedged_margin_pct, l: p.max_leverage ?? g.max_leverage, id: cr.target });
        eng.reloadGroups();
        break;
      }
      case 'leverage_tiers': {
        const all = app.settings.json('leverage.exposureTiers'); validateTiers(p.tiers); all[cr.target] = p.tiers;
        app.settings.set('leverage.exposureTiers', all); eng.reloadLeverage();
        app.broadcastClients('leverage', T('Dynamic leverage tiers updated', 'تم تحديث شرائح الرافعة الديناميكية'), T(`Exposure tiers for ${cr.target} changed. New values apply to new positions.`, `تغيّرت شرائح التعرض لـ ${cr.target}. تطبق القيم الجديدة على المراكز الجديدة.`));
        break;
      }
      case 'equity_tiers': {
        validateTiers(p.tiers); app.settings.set('leverage.equityTiers', p.tiers); eng.reloadLeverage();
        app.broadcastClients('leverage', T('Equity leverage tiers updated', 'تم تحديث شرائح الرافعة حسب حقوق الملكية'), T('Maximum leverage by account equity has changed.', 'تغيّر الحد الأقصى للرافعة حسب حقوق ملكية الحساب.'));
        break;
      }
      case 'leverage_windows': {
        const w = { ...app.settings.json('leverage.windows'), ...p };
        app.settings.set('leverage.windows', w); Object.assign(app.config.leverage.windows, w); app.conditions.invalidate();
        app.broadcastClients('leverage', T('Leverage window rules updated', 'تم تحديث قواعد نوافذ الرافعة'), T('News, weekend or holiday leverage rules have changed.', 'تغيّرت قواعد الرافعة للأخبار أو عطلة نهاية الأسبوع أو العطلات.'));
        break;
      }
      case 'volatility_window': {
        this.db.run('INSERT INTO market_windows(kind, title, symbols, start_at, end_at, max_leverage, created_by, created_at) VALUES(\'volatility\',@t,@s,@st,@e,@l,@by,@at)',
          { t: p.title, s: p.symbols || [], st: p.start_at || app.clock.now(), e: p.end_at || null, l: p.max_leverage, by, at: app.clock.now() });
        app.conditions.invalidate();
        app.broadcastClients('leverage', T('Extreme volatility: leverage reduced', 'تقلبات حادة: تم خفض الرافعة'),
          T(`${p.title}: maximum leverage on new positions is 1:${p.max_leverage} until further notice.`, `${p.title}: الحد الأقصى للرافعة على المراكز الجديدة هو 1:${p.max_leverage} حتى إشعار آخر.`));
        break;
      }
      case 'volatility_cancel': {
        this.db.run('UPDATE market_windows SET active=0, end_at=@now WHERE id=@id', { now: app.clock.now(), id: +cr.target }); app.conditions.invalidate();
        app.broadcastClients('leverage', T('Volatility window ended', 'انتهت نافذة التقلبات'), T('Normal dynamic leverage has been restored.', 'تمت استعادة الرافعة الديناميكية العادية.'));
        break;
      }
      case 'adjustment': {
        const acct = eng.accounts.get(+p.accountId); if (!acct) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
        const cents = toCents(+p.amount);
        app.ledger.post({ kind: 'adjustment', refType: 'change_request', refId: cr.id, memo: `${p.reasonCode}: ${p.memo || ''}`, by, idemKey: 'adj:' + cr.id, lines: [
          { account: 'client:' + acct.id, currency: acct.currency, amount: cents }, { account: 'adjust:manual', currency: acct.currency, amount: -cents }] });
        app.notifier.notify(acct.userId, 'adjustment', T('Account adjustment', 'تسوية على الحساب'), T(`${(cents / 100).toFixed(2)} ${acct.currency} (${p.reasonCode})`, `${(cents / 100).toFixed(2)} ${acct.currency} (${p.reasonCode})`));
        eng.checkMargin(acct);
        break;
      }
      case 'appropriateness': app.settings.set('appropriateness', { ...app.settings.json('appropriateness'), ...p }); break;
      case 'legal_doc': app.compliance.publishLegalDoc(p, by); break;
    }
  }
}

function validateTiers(t) {
  if (!Array.isArray(t) || !t.length) throw new HttpError(422, 'INVALID_TIERS');
  let prev = 0;
  t.forEach((x, i) => {
    if (!(x.lev >= 1)) throw new HttpError(422, 'INVALID_TIERS');
    if (i < t.length - 1) { if (!(x.upTo > prev)) throw new HttpError(422, 'INVALID_TIERS'); prev = x.upTo; } else if (x.upTo != null) throw new HttpError(422, 'INVALID_TIERS', 'Last tier must be open-ended');
  });
}

module.exports = { Settings, ChangeControl };
