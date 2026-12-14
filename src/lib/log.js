'use strict';
// Structured logger that never writes personal, ID or card data (NFR-04, critical rule 5).
const fs = require('node:fs');
const path = require('node:path');

const SENSITIVE_KEYS = /pass(word)?|pan|card(number)?|cvv|cvc|secret|token|otp|totp|verification_?code|id_?number|tax_?id|document|file|data_b64|email|phone|dob|address|iban|account_?number|wallet/i;

function redactString(s) {
  return String(s)
    // card-like digit runs (13-19 digits, optional spaces/dashes)
    .replace(/\b(?:\d[ -]?){12,18}\d\b/g, '[REDACTED-PAN]')
    // e-mail addresses
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED-EMAIL]')
    // passport / national-ID-like tokens (letter(s) followed by 6+ digits)
    .replace(/\b[A-Z]{1,2}\d{6,9}[A-Z]?\b/g, '[REDACTED-ID]');
}
function redact(v, depth = 0) {
  if (v == null || depth > 5) return v;
  if (typeof v === 'string') return redactString(v);
  if (typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => redact(x, depth + 1));
  const o = {};
  for (const [k, val] of Object.entries(v)) o[k] = SENSITIVE_KEYS.test(k) ? '[REDACTED]' : redact(val, depth + 1);
  return o;
}

class Logger {
  constructor(dir, { quiet = false } = {}) {
    this.quiet = quiet;
    this.stream = null;
    if (dir && dir !== ':memory:') {
      fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
      this.file = path.join(dir, 'logs', 'app.log');
      this.stream = fs.createWriteStream(this.file, { flags: 'a' });
    }
  }
  write(level, msg, meta) {
    const line = JSON.stringify({ t: new Date().toISOString(), level, msg: redactString(msg), ...(meta ? { meta: redact(meta) } : {}) });
    if (this.stream) this.stream.write(line + '\n');
    if (!this.quiet && (level !== 'debug')) console.log(`[${level}] ${redactString(msg)}`);
  }
  info(m, meta) { this.write('info', m, meta); }
  warn(m, meta) { this.write('warn', m, meta); }
  error(m, meta) { this.write('error', m, meta); }
  debug(m, meta) { this.write('debug', m, meta); }
  close() { return new Promise((r) => { if (!this.stream) return r(); this.stream.end(r); this.stream = null; }); }
}

module.exports = { Logger, redact, redactString };
