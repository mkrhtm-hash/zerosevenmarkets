'use strict';
// Background job runner with automatic retries. Each scheduled run has a run key so it executes
// exactly once per period even across restarts (job_runs has UNIQUE(name, run_key)).
const { serverParts, nyParts } = require('../lib/clock');

const T = (en, ar) => ({ en, ar });

class Jobs {
  constructor(app) { this.app = app; this.timers = []; this.running = new Set(); }
  get db() { return this.app.db; }

  defs() {
    const app = this.app; const off = app.config.serverUtcOffsetHours;
    const sp = (now) => serverParts(now, off);
    return [
      { name: 'swaps', key: (now) => { const ny = nyParts(now); return ny.dow >= 1 && ny.dow <= 5 && ny.hour >= app.config.swaps.rolloverHourNY ? ny.date : null; }, run: (now) => app.engine.chargeSwaps(now) },
      { name: 'ib_posting', key: (now) => { const p = sp(now); return p.minutes >= app.config.ib.postingHourServer * 60 + app.config.ib.postingMinuteServer ? p.date : null; },
        run: (now) => { const p = sp(now); return app.ib.postDaily(Date.parse(p.date + 'T00:00:00Z') - off * 3600000); } },
      { name: 'reconciliation', key: (now) => { const p = sp(now); return p.minutes >= 10 ? p.date : null; }, run: () => { app.payments.settle(); return app.payments.reconcile(); } },
      { name: 'regulatory_archive', key: (now) => { const p = sp(now); return p.minutes >= 20 ? p.date : null; }, run: (now) => app.reports.archiveDaily(now) },
      { name: 'rescreen', key: (now) => { const p = sp(now); return p.hour >= 2 ? p.date : null; }, run: () => app.compliance.rescreenAll() },
      { name: 'reminders', key: (now) => new Date(now).toISOString().slice(0, 13), run: () => app.clients.sendReminders() },
      { name: 'rollover', key: (now) => new Date(now).toISOString().slice(0, 13), run: (now) => this.rollovers(now) },
      { name: 'dormant', key: (now) => sp(now).date, run: (now) => this.dormant(now) },
      { name: 'onboarding_purge', key: (now) => sp(now).date, run: (now) => this.purgeOnboarding(now) },
      { name: 'equity_tiers', key: (now) => new Date(now).toISOString().slice(0, 16), run: (now) => app.engine.equityTierCheck(now), noLog: true },
      { name: 'window_warnings', key: (now) => new Date(now).toISOString().slice(0, 16), run: (now) => this.windowWarnings(now), noLog: true }
    ];
  }

  tick(now = this.app.clock.now()) {
    for (const d of this.defs()) {
      const key = d.key(now);
      if (!key || this.running.has(d.name + key)) continue;
      if (d.noLog) { if (d.last === key) continue; d.last = key; this.exec(d, key, now); continue; }
      const ex = this.db.get('SELECT status, attempts FROM job_runs WHERE name=@n AND run_key=@k', { n: d.name, k: key });
      if (ex && (ex.status === 'ok' || ex.attempts >= 3)) continue;
      this.exec(d, key, now, ex);
    }
  }
  exec(d, key, now, prev) {
    this.running.add(d.name + key);
    const started = Date.now();
    try {
      const result = d.run(now);
      if (!d.noLog) this.db.run(`INSERT INTO job_runs(name, run_key, started_at, finished_at, status, attempts) VALUES(@n,@k,@s,@f,'ok',@a)
        ON CONFLICT(name, run_key) DO UPDATE SET finished_at=@f, status='ok', attempts=attempts+1, error=NULL`, { n: d.name, k: key, s: started, f: Date.now(), a: (prev?.attempts || 0) + 1 });
      return result;
    } catch (e) {
      this.app.log.error(`job ${d.name} failed`, { err: e.message });
      if (!d.noLog) this.db.run(`INSERT INTO job_runs(name, run_key, started_at, finished_at, status, attempts, error) VALUES(@n,@k,@s,@f,'error',1,@e)
        ON CONFLICT(name, run_key) DO UPDATE SET finished_at=@f, status='error', attempts=attempts+1, error=@e`, { n: d.name, k: key, s: started, f: Date.now(), e: e.message });
    } finally { this.running.delete(d.name + key); }
  }
  runNow(name) {
    const d = this.defs().find((x) => x.name === name); if (!d) throw new Error('unknown job');
    return d.run(this.app.clock.now());
  }

  // PRD-02: futures-based CFDs notified 3 days before expiry and rolled automatically.
  rollovers(now) {
    const app = this.app; const out = [];
    for (const inst of app.engine.instruments.values()) {
      if (!inst.is_futures || !inst.expiry) continue;
      const exp = Date.parse(inst.expiry + 'T00:00:00Z') - app.config.serverUtcOffsetHours * 3600000;
      const days = (exp - now) / 86400000;
      if (days <= 3 && days > 0 && !inst.rollover_notified) {
        const users = new Set([...(app.engine.bySymbol.get(inst.symbol) || [])].map((p) => app.engine.accounts.get(p.account_id).userId));
        for (const u of users) app.notifier.notify(u, 'rollover', T(`${inst.display} rollover on ${inst.expiry}`, `ترحيل ${inst.display} في ${inst.expiry}`),
          T(`Your open ${inst.display} positions will roll to the next contract on ${inst.expiry}. A price adjustment will be posted so your P/L is unchanged.`, `سيتم ترحيل مراكز ${inst.display} المفتوحة إلى العقد التالي في ${inst.expiry}. سيتم قيد تسوية سعرية بحيث لا يتغير ربحك/خسارتك.`));
        this.db.run('UPDATE instruments SET rollover_notified=1 WHERE symbol=@s', { s: inst.symbol }); inst.rollover_notified = 1;
        out.push({ symbol: inst.symbol, notified: users.size });
      }
      if (now >= exp) {
        const q = app.prices.get(inst.symbol);
        const mid = q ? q.mid : inst.base_price;
        const diff = +(mid * (0.002 + Math.random() * 0.008)).toFixed(inst.digits); // contango to the next contract
        app.engine.rolloverAdjust(inst.symbol, diff);
        if (app.feed && app.feed.rebase) app.feed.rebase(inst.symbol, diff);
        const next = new Date(exp); next.setUTCMonth(next.getUTCMonth() + 1);
        const nextStr = new Date(next.getTime() + app.config.serverUtcOffsetHours * 3600000).toISOString().slice(0, 10);
        this.db.run('UPDATE instruments SET expiry=@e, rollover_notified=0 WHERE symbol=@s', { e: nextStr, s: inst.symbol });
        inst.expiry = nextStr; inst.rollover_notified = 0;
        out.push({ symbol: inst.symbol, rolled: diff, nextExpiry: nextStr });
      }
    }
    return out;
  }
  // ACC-06: dormant accounts flagged after 12 months; any fee needs 30 days notice (no fee configured).
  dormant(now) {
    const cutoff = now - 365 * 86400000; let n = 0;
    for (const a of this.db.all('SELECT a.id, a.login, c.user_id FROM trading_accounts a JOIN clients c ON c.id=a.client_id WHERE a.is_demo=0 AND a.dormant=0 AND a.last_activity_at < @c', { c: cutoff })) {
      this.db.run('UPDATE trading_accounts SET dormant=1 WHERE id=@id', { id: a.id });
      this.app.notifier.notify(a.user_id, 'dormant', T('Account marked dormant', 'تم تصنيف الحساب كخامل'), T(`Account ${a.login} has had no activity for 12 months. No dormancy fee applies; we will tell you 30 days before any fee.`, `لم يشهد الحساب ${a.login} أي نشاط منذ 12 شهراً. لا تُطبق رسوم خمول؛ سنبلغك قبل 30 يوماً من أي رسوم.`));
      n++;
    }
    return n;
  }
  purgeOnboarding(now) {
    const cutoff = now - this.app.config.onboarding.progressDays * 86400000;
    return this.db.run("UPDATE clients SET onboarding_data=NULL WHERE kyc_status='not_started' AND onboarding_saved_at < @c AND onboarding_data IS NOT NULL", { c: cutoff }).changes;
  }
  // LEV-06: warn clients 1 hour before a news or weekend window affecting their instruments.
  windowWarnings(now) {
    const app = this.app; const w = app.config.leverage.windows; const lead = w.warnBeforeMin * 60000;
    const send = (key, userIds, title, body) => {
      for (const u of userIds) {
        const r = this.db.run('INSERT OR IGNORE INTO window_warnings(key, user_id, at) VALUES(@k,@u,@at)', { k: key, u, at: now });
        if (r.changes) app.notifier.notify(u, 'leverage', title, body);
      }
    };
    const holders = (pred) => {
      const s = new Set();
      for (const p of app.engine.positions.values()) { const inst = app.engine.instruments.get(p.symbol); if (pred(inst)) s.add(app.engine.accounts.get(p.account_id).userId); }
      return s;
    };
    for (const e of this.db.all("SELECT * FROM economic_events WHERE impact='high' AND at BETWEEN @a AND @b", { a: now + w.newsBeforeMin * 60000, b: now + lead + w.newsBeforeMin * 60000 })) {
      send('news:' + e.id, holders((i) => i.news_ccys.includes(e.ccy)),
        T(`Leverage reduced soon: ${e.title_en}`, `ستنخفض الرافعة قريباً: ${e.title_ar}`),
        T(`From ${w.newsBeforeMin} minutes before to ${w.newsAfterMin} minutes after ${e.title_en} (${e.ccy}), new positions on affected instruments are limited to 1:${w.newsMaxLeverage}.`,
          `من ${w.newsBeforeMin} دقيقة قبل إلى ${w.newsAfterMin} دقيقة بعد ${e.title_ar} (${e.ccy})، تقتصر المراكز الجديدة على الأدوات المتأثرة على رافعة 1:${w.newsMaxLeverage}.`));
    }
    const fx = app.engine.instruments.get('EURUSD');
    if (fx) {
      const start = app.schedule.weekendWindowStart(fx, now);
      if (start - now > 0 && start - now <= lead) {
        send('weekend:' + new Date(start).toISOString().slice(0, 10), holders(() => true),
          T('Weekend leverage window starts in 1 hour', 'تبدأ نافذة رافعة عطلة نهاية الأسبوع خلال ساعة'),
          T(`From 3 hours before Friday close until 1 hour after Monday open, new positions are limited to 1:${w.weekendMaxLeverage}. Existing positions keep their margin.`,
            `من 3 ساعات قبل إغلاق الجمعة حتى ساعة بعد افتتاح الاثنين، تقتصر المراكز الجديدة على رافعة 1:${w.weekendMaxLeverage}. تحتفظ المراكز القائمة بهامشها.`));
      }
    }
  }

  start() {
    this.timers.push(setInterval(() => this.tick(), 15000));
    this.timers.push(setInterval(() => { try { this.app.engine.revalueAll(); } catch (e) { this.app.log.error('revalue failed', { err: e.message }); } }, 1000));
    this.timers.push(setInterval(() => this.app.tickLog.flush(), 2000));
    setTimeout(() => this.tick(), 2000);
  }
  stop() { for (const t of this.timers) clearInterval(t); }
}

module.exports = { Jobs };
