'use strict';
// Users, sessions, two-step login with an authenticator app (PLT-11, NFR-05), devices, OTP codes.
const C = require('../lib/crypto');
const { HttpError } = require('../lib/http');

class Auth {
  constructor(app) { this.app = app; }
  get db() { return this.app.db; }
  now() { return this.app.clock.now(); }

  createUser({ role, email, phone, name, password, lang = 'en', isDemo = false }) {
    email = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(422, 'INVALID_EMAIL');
    if (this.db.get('SELECT 1 FROM users WHERE email=@e', { e: email })) throw new HttpError(409, 'EMAIL_EXISTS');
    if (password != null) checkPassword(password);
    const r = this.db.run(`INSERT INTO users(role, email, phone, name, password_hash, lang, created_at, is_demo_user) VALUES(@r,@e,@p,@n,@h,@l,@at,@d)`,
      { r: role, e: email, p: phone, n: name, h: password ? C.hashPassword(password) : null, l: lang, at: this.now(), d: isDemo });
    return Number(r.lastInsertRowid);
  }
  user(id) { return this.db.get('SELECT * FROM users WHERE id=@id', { id }); }

  // ---- sessions ----
  deviceFor(userId, deviceKey, ua) {
    const kh = C.sha256('dev:' + deviceKey);
    let d = this.db.get('SELECT * FROM devices WHERE user_id=@u AND key_hash=@k', { u: userId, k: kh });
    if (!d) {
      const r = this.db.run('INSERT INTO devices(user_id, key_hash, label, created_at, last_seen) VALUES(@u,@k,@l,@at,@at)', { u: userId, k: kh, l: deviceLabel(ua), at: this.now() });
      d = this.db.get('SELECT * FROM devices WHERE id=@id', { id: Number(r.lastInsertRowid) });
    }
    return d;
  }
  startSession(userId, { deviceKey, ip, ua, twofa = 0 }) {
    const dev = this.deviceFor(userId, deviceKey || 'none', ua);
    if (dev.revoked) throw new HttpError(403, 'DEVICE_REVOKED');
    const tok = C.token(32);
    this.db.run('INSERT INTO sessions(token_hash, user_id, device_id, twofa, created_at, last_seen, ip, ua) VALUES(@t,@u,@d,@f,@at,@at,@ip,@ua)',
      { t: C.sha256(tok), u: userId, d: dev.id, f: twofa, at: this.now(), ip, ua: (ua || '').slice(0, 200) });
    this.db.run('UPDATE users SET last_login_at=@at WHERE id=@id', { at: this.now(), id: userId });
    return tok;
  }
  session(tok) {
    if (!tok) return null;
    const s = this.db.get('SELECT * FROM sessions WHERE token_hash=@t', { t: C.sha256(tok) });
    if (!s) return null;
    const cfg = this.app.config.session; const now = this.now();
    if (now - s.last_seen > cfg.idleMinutes * 60000 || now - s.created_at > cfg.absoluteHours * 3600000) { this.endSession(tok); return null; }
    const dev = this.db.get('SELECT * FROM devices WHERE id=@id', { id: s.device_id });
    if (dev && dev.revoked) { this.endSession(tok); return null; }
    if (now - s.last_seen > 30000) this.db.run('UPDATE sessions SET last_seen=@n WHERE token_hash=@t', { n: now, t: s.token_hash });
    const u = this.user(s.user_id);
    if (!u || u.status !== 'active') return null;
    return { ...s, user: u, device: dev };
  }
  endSession(tok) { this.db.run('DELETE FROM sessions WHERE token_hash=@t', { t: C.sha256(tok) }); }

  login({ email, password, deviceKey, ip, ua }) {
    const rl = this.app.rate;
    if (!rl.take('login-ip:' + ip, 0.2, 10)) throw new HttpError(429, 'RATE_LIMIT');
    const u = this.db.get('SELECT * FROM users WHERE email=@e', { e: String(email || '').trim().toLowerCase() });
    const now = this.now();
    if (u && u.locked_until > now) throw new HttpError(423, 'ACCOUNT_LOCKED');
    if (!u || !C.verifyPassword(String(password || ''), u.password_hash)) {
      if (u) {
        const f = u.failed_logins + 1;
        this.db.run('UPDATE users SET failed_logins=@f, locked_until=@l WHERE id=@id', { f, l: f >= 5 ? now + 15 * 60000 : 0, id: u.id });
      }
      throw new HttpError(401, 'INVALID_CREDENTIALS');
    }
    if (u.status !== 'active') throw new HttpError(403, 'USER_DISABLED');
    this.db.run('UPDATE users SET failed_logins=0 WHERE id=@id', { id: u.id });
    const tok = this.startSession(u.id, { deviceKey, ip, ua, twofa: 0 });
    return { token: tok, needTotp: !!u.totp_enabled, mustSetup2fa: !u.totp_enabled, user: u };
  }
  verifyTotp(sess, code) {
    const u = this.user(sess.user_id);
    if (!u.totp_enabled) throw new HttpError(422, 'TOTP_NOT_ENABLED');
    if (!this.app.rate.take('totp:' + u.id, 0.2, 6)) throw new HttpError(429, 'RATE_LIMIT');
    const step = C.verifyTotp(C.decrypt(u.totp_secret_enc), code, this.now(), u.totp_last_step);
    if (step < 0) throw new HttpError(401, 'INVALID_TOTP');
    this.db.run('UPDATE users SET totp_last_step=@s WHERE id=@id', { s: step, id: u.id });
    this.db.run('UPDATE sessions SET twofa=1 WHERE token_hash=@t', { t: sess.token_hash });
    this.db.run('UPDATE devices SET verified=1, last_seen=@n WHERE id=@id', { n: this.now(), id: sess.device_id });
    return true;
  }
  setupTotp(userId) {
    const u = this.user(userId);
    if (u.totp_enabled) throw new HttpError(422, 'TOTP_ALREADY_ENABLED');
    const secret = C.newTotpSecret();
    this.db.run('UPDATE users SET totp_secret_enc=@s WHERE id=@id', { s: C.encrypt(secret), id: userId });
    return { secret, uri: `otpauth://totp/ZeroSevenMarkets:${encodeURIComponent(u.email)}?secret=${secret}&issuer=ZeroSevenMarkets&digits=6&period=30` };
  }
  enableTotp(sess, code) {
    const u = this.user(sess.user_id);
    if (!u.totp_secret_enc) throw new HttpError(422, 'TOTP_SETUP_REQUIRED');
    const step = C.verifyTotp(C.decrypt(u.totp_secret_enc), code, this.now(), 0);
    if (step < 0) throw new HttpError(401, 'INVALID_TOTP');
    this.db.run('UPDATE users SET totp_enabled=1, totp_last_step=@s WHERE id=@id', { s: step, id: u.id });
    this.db.run('UPDATE sessions SET twofa=1 WHERE token_hash=@t', { t: sess.token_hash });
    this.db.run('UPDATE devices SET verified=1 WHERE id=@id', { id: sess.device_id });
    this.app.audit.record({ actor: u.id, role: u.role, action: 'user.2fa_enabled', targetType: 'user', targetId: u.id });
    return true;
  }
  // Seed/dev helper: set a known secret and enable 2FA.
  forceTotp(userId, secret) {
    this.db.run('UPDATE users SET totp_secret_enc=@s, totp_enabled=1 WHERE id=@id', { s: C.encrypt(secret), id: userId });
  }
  devices(userId) { return this.db.all('SELECT id, label, verified, created_at, last_seen, revoked FROM devices WHERE user_id=@u ORDER BY last_seen DESC', { u: userId }); }
  revokeDevice(userId, id) {
    this.db.run('UPDATE devices SET revoked=1 WHERE id=@id AND user_id=@u', { id, u: userId });
    this.db.run('DELETE FROM sessions WHERE device_id=@id AND user_id=@u', { id, u: userId });
  }
  changePassword(userId, oldPw, newPw) {
    const u = this.user(userId);
    if (u.password_hash && !C.verifyPassword(oldPw || '', u.password_hash)) throw new HttpError(401, 'INVALID_CREDENTIALS');
    checkPassword(newPw);
    this.db.run('UPDATE users SET password_hash=@h WHERE id=@id', { h: C.hashPassword(newPw), id: userId });
  }

  // ---- one-time codes for e-mail and mobile verification (7.2 step 2) ----
  sendOtp(userId, channel) {
    const u = this.user(userId);
    if (!this.app.rate.take(`otp:${userId}:${channel}`, 1 / 30, 3)) throw new HttpError(429, 'RATE_LIMIT');
    const code = String(C.randInt(100000, 1000000));
    const cfg = this.app.config.otp;
    this.db.run('UPDATE otp_codes SET used=1 WHERE user_id=@u AND channel=@c AND used=0', { u: userId, c: channel });
    this.db.run('INSERT INTO otp_codes(user_id, channel, code_hash, expires_at, created_at) VALUES(@u,@c,@h,@e,@at)',
      { u: userId, c: channel, h: C.sha256(userId + ':' + code), e: this.now() + cfg.ttlMinutes * 60000, at: this.now() });
    const msg = `ZeroSevenMarkets verification code: ${code}. It expires in ${cfg.ttlMinutes} minutes.`;
    this.app.notifier.outbox(userId, channel, channel === 'email' ? u.email : u.phone, 'Your verification code', msg);
    return true;
  }
  checkOtp(userId, channel, code) {
    const r = this.db.get('SELECT * FROM otp_codes WHERE user_id=@u AND channel=@c AND used=0 ORDER BY id DESC LIMIT 1', { u: userId, c: channel });
    const cfg = this.app.config.otp;
    if (!r) throw new HttpError(422, 'OTP_NOT_FOUND');
    if (r.expires_at < this.now()) throw new HttpError(422, 'OTP_EXPIRED');
    if (r.attempts >= cfg.maxAttempts) throw new HttpError(422, 'OTP_TOO_MANY_ATTEMPTS');
    if (!C.safeEqual(r.code_hash, C.sha256(userId + ':' + String(code || '').trim()))) {
      this.db.run('UPDATE otp_codes SET attempts=attempts+1 WHERE id=@id', { id: r.id });
      throw new HttpError(422, 'OTP_INVALID', null, { attemptsLeft: cfg.maxAttempts - r.attempts - 1 });
    }
    this.db.run('UPDATE otp_codes SET used=1 WHERE id=@id', { id: r.id });
    return true;
  }
}

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) throw new HttpError(422, 'WEAK_PASSWORD', 'Password must be at least 10 characters with letters and numbers');
}
function deviceLabel(ua = '') {
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${br} on ${os}`;
}

module.exports = { Auth };
