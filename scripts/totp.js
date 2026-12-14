'use strict';
// Prints the current authenticator code for a seeded user (development only).
// Usage: npm run totp -- admin@zsm.example
const path = require('node:path');
const C = require('../src/lib/crypto');
const { SECRETS } = require('./seed');
const email = (process.argv[2] || '').toLowerCase();
let secret = SECRETS[email];
if (!secret) {
  const { openDb } = require('../src/lib/db');
  const dir = process.env.ZS_DATA_DIR || path.join(__dirname, '..', 'data');
  C.initKeys(dir);
  const db = openDb(path.join(dir, 'zeroseven.db'));
  const u = db.get('SELECT totp_secret_enc FROM users WHERE email=@e', { e: email });
  if (!u || !u.totp_secret_enc) { console.error('No authenticator set up for ' + email); process.exit(1); }
  secret = C.decrypt(u.totp_secret_enc);
}
const now = Date.now();
console.log(`${email}: ${C.totp(secret, now)}  (valid ${30 - Math.floor(now / 1000) % 30}s)`);
