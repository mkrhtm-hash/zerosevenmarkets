'use strict';
// In-app notifications (SRV-09) pushed over Server-Sent Events, plus a simulated e-mail/SMS outbox
// (no mail server in this environment: messages are stored and visible in the dev outbox).

class Hub {
  // SSE connections. Prices are conflated per symbol and flushed in batches; user events are immediate.
  constructor({ flushMs = 200 } = {}) {
    this.clients = new Set(); this.byUser = new Map(); this.dirty = new Map(); this.flushMs = flushMs; this.timer = null; this.lastFlushMs = 0;
  }
  add(conn) {
    this.clients.add(conn);
    if (conn.userId) { if (!this.byUser.has(conn.userId)) this.byUser.set(conn.userId, new Set()); this.byUser.get(conn.userId).add(conn); }
  }
  remove(conn) {
    this.clients.delete(conn);
    const s = this.byUser.get(conn.userId); if (s) { s.delete(conn); if (!s.size) this.byUser.delete(conn.userId); }
  }
  queuePrice(q) { this.dirty.set(q.symbol, q); }
  flush() {
    if (!this.dirty.size) return 0;
    const t0 = performance.now();
    const arr = []; for (const q of this.dirty.values()) arr.push([q.symbol, q.bid, q.ask, q.ts]);
    this.dirty.clear();
    const msg = `event: prices\ndata: ${JSON.stringify(arr)}\n\n`;
    for (const c of this.clients) c.write(msg);
    this.lastFlushMs = performance.now() - t0;
    return arr.length;
  }
  toUser(userId, event, data) {
    const s = this.byUser.get(userId); if (!s) return;
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of s) c.write(msg);
  }
  broadcast(event, data) { const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of this.clients) c.write(msg); }
  start() { this.timer = setInterval(() => this.flush(), this.flushMs); this.ping = setInterval(() => { for (const c of this.clients) c.write(': ping\n\n'); }, 25000); }
  stop() { clearInterval(this.timer); clearInterval(this.ping); }
}

class Notifier {
  constructor({ db, clock, hub }) { this.db = db; this.clock = clock; this.hub = hub; }
  // title/body: {en, ar}
  notify(userId, kind, title, body, data = null) {
    if (!userId) return;
    const at = this.clock.now();
    const r = this.db.run('INSERT INTO notifications(user_id, kind, title, body, data, created_at) VALUES(@u,@k,@t,@b,@d,@at)',
      { u: userId, k: kind, t: title, b: body, d: data, at });
    this.hub.toUser(userId, 'notify', { id: Number(r.lastInsertRowid), kind, title, body, data, created_at: at });
  }
  // Simulated e-mail / SMS gateway.
  outbox(userId, channel, recipient, subject, body) {
    this.db.run('INSERT INTO outbox(user_id, channel, recipient, subject, body, created_at) VALUES(@u,@c,@r,@s,@b,@at)',
      { u: userId, c: channel, r: recipient, s: subject, b: body, at: this.clock.now() });
  }
  pushAccount(userId, data) { this.hub.toUser(userId, 'account', data); }
}

module.exports = { Hub, Notifier };
