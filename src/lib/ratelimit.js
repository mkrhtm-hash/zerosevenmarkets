'use strict';
// Token-bucket rate limiter (NFR-05: brute-force and bot protection; order flood protection).
class RateLimiter {
  constructor(clock) { this.clock = clock; this.buckets = new Map(); }
  take(key, ratePerSec, burst) {
    const now = this.clock.now();
    let b = this.buckets.get(key);
    if (!b) { b = { tokens: burst, ts: now }; this.buckets.set(key, b); }
    b.tokens = Math.min(burst, b.tokens + (Math.max(0, now - b.ts) / 1000) * ratePerSec);
    b.ts = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    if (this.buckets.size > 50000) this.buckets.clear();
    return true;
  }
}
module.exports = { RateLimiter };
