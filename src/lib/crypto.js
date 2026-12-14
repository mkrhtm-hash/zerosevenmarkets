'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

let MASTER = null; // 32-byte key for AES-256-GCM (documents, ID numbers, TOTP secrets)

function initKeys(dataDir) {
  if (process.env.ZS_MASTER_KEY) { MASTER = Buffer.from(process.env.ZS_MASTER_KEY, 'hex'); }
  else if (dataDir === ':memory:') { MASTER = crypto.randomBytes(32); }
  else {
    const f = path.join(dataDir, '.master.key');
    if (fs.existsSync(f)) MASTER = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
    else { MASTER = crypto.randomBytes(32); fs.writeFileSync(f, MASTER.toString('hex'), { mode: 0o600 }); }
  }
  if (MASTER.length !== 32) throw new Error('ZS_MASTER_KEY must be 32 bytes hex');
}

function encrypt(data) {
  if (data == null) return null;
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', MASTER, iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return 'v1:' + iv.toString('base64') + ':' + c.getAuthTag().toString('base64') + ':' + ct.toString('base64');
}
function decryptBuf(s) {
  if (!s) return null;
  const [v, iv, tag, ct] = s.split(':');
  if (v !== 'v1') throw new Error('bad ciphertext');
  const d = crypto.createDecipheriv('aes-256-gcm', MASTER, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]);
}
const decrypt = (s) => { const b = decryptBuf(s); return b ? b.toString('utf8') : null; };

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 32, { N: 16384 });
  return 'scrypt$' + salt.toString('base64') + '$' + h.toString('base64');
}
function verifyPassword(pw, stored) {
  if (!stored) return false;
  const [, salt, h] = stored.split('$');
  const calc = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), 32, { N: 16384 });
  const exp = Buffer.from(h, 'base64');
  return exp.length === calc.length && crypto.timingSafeEqual(exp, calc);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hmac = (key, s) => crypto.createHmac('sha256', key).update(s).digest('hex');
const token = (n = 32) => crypto.randomBytes(n).toString('base64url');
const randInt = (min, max) => crypto.randomInt(min, max);
function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---- TOTP (RFC 6238, SHA-1, 30 s, 6 digits) for authenticator apps ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(s) {
  s = s.replace(/=+$/, '').replace(/\s/g, '').toUpperCase();
  let bits = 0, value = 0; const out = [];
  for (const ch of s) { const i = B32.indexOf(ch); if (i < 0) continue; value = (value << 5) | i; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
const newTotpSecret = () => base32Encode(crypto.randomBytes(20));
function hotp(secret, counter) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  const code = ((h[o] & 127) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1e6;
  return String(code).padStart(6, '0');
}
const totp = (secret, ms) => hotp(secret, Math.floor(ms / 30000));
// Returns accepted time step or -1. Rejects replay of an already-used step.
function verifyTotp(secret, code, ms, lastStep = 0) {
  const step = Math.floor(ms / 30000);
  for (const w of [0, -1, 1]) {
    const s = step + w;
    if (s <= lastStep) continue;
    if (safeEqual(hotp(secret, s), String(code || '').trim())) return s;
  }
  return -1;
}

module.exports = {
  initKeys, encrypt, decrypt, decryptBuf, hashPassword, verifyPassword, sha256, hmac, token, randInt, safeEqual,
  newTotpSecret, totp, verifyTotp, base32Encode
};
