'use strict';
// Immutable, hash-chained audit trail of staff and system actions (REG-20, NFR-08).
// Rows cannot be updated or deleted (SQLite triggers); tampering breaks the hash chain.
const { sha256 } = require('../lib/crypto');
const { redact } = require('../lib/log');

class Audit {
  constructor({ db, clock }) { this.db = db; this.clock = clock; const r = db.get('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1'); this.last = r ? r.hash : 'GENESIS'; }
  record({ actor = null, role = 'system', action, targetType = null, targetId = null, before = null, after = null, ip = null }) {
    const at = this.clock.now();
    const b = before == null ? null : JSON.stringify(redact(before));
    const a = after == null ? null : JSON.stringify(redact(after));
    const hash = sha256([this.last, at, actor, role, action, targetType, targetId, b, a].join('|'));
    this.db.run(`INSERT INTO audit_log(at, actor_id, actor_role, action, target_type, target_id, before, after, ip, prev_hash, hash)
      VALUES(@at,@actor,@role,@action,@tt,@ti,@b,@a,@ip,@prev,@hash)`,
    { at, actor, role, action, tt: targetType, ti: targetId == null ? null : String(targetId), b, a, ip, prev: this.last, hash });
    this.last = hash;
  }
  verifyChain() {
    let prev = 'GENESIS'; let n = 0;
    for (const r of this.db.all('SELECT * FROM audit_log ORDER BY id')) {
      const h = sha256([prev, r.at, r.actor_id, r.actor_role, r.action, r.target_type, r.target_id, r.before, r.after].join('|'));
      if (r.prev_hash !== prev || r.hash !== h) return { ok: false, brokenAt: r.id, checked: n };
      prev = r.hash; n++;
    }
    return { ok: true, checked: n };
  }
}

module.exports = { Audit };
