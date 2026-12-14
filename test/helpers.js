'use strict';
// Shared test fixtures: an in-memory application with a controllable clock and fast client factories.
const { createApp } = require('../src/app');
const { Clock } = require('../src/lib/clock');
const { toCents } = require('../src/domain/ledger');

// Wednesday 9 Dec 2026, 10:00 UTC: markets open, away from weekend and holiday windows.
const WEDNESDAY = Date.parse('2026-12-09T10:00:00Z');

function makeApp({ at = WEDNESDAY, alwaysOpen = true } = {}) {
  const clock = new Clock(); clock.set(at);
  const app = createApp({ dataDir: ':memory:', clock, quiet: true, noJobs: true, alwaysOpen });
  app.psp.delayMs = 0;
  // Keep tests deterministic: no economic events (news windows) unless a test adds them.
  app.db.run('DELETE FROM economic_events');
  app.conditions.invalidate();
  return app;
}

let seq = 0;
/**
 * Creates an approved, screened, appropriateness-passed client with one live account, bypassing the
 * onboarding UI (onboarding itself is covered by the end-to-end tests). Password hashing is skipped
 * for speed, so these users cannot log in over HTTP.
 */
function fastClient(app, { country = 'AE', currency = 'USD', type = 'standard', pricing, maxLeverage = 500, deposit = 0, status = {} } = {}) {
  const n = ++seq;
  const userId = app.auth.createUser({ role: 'client', email: `t${n}.${Date.now()}@test.example`, name: `Test ${n}`, password: null });
  const r = app.db.run(`INSERT INTO clients(user_id, first_name, last_name, country, created_at, status, kyc_status, screening_status, approp_status, risk_ack_at, email_verified, phone_verified)
    VALUES(@u,'Test',@l,@c,@at,'active','approved','clear','passed',@at,1,1)`, { u: userId, l: 'Client' + n, c: country, at: app.clock.now() });
  const clientId = Number(r.lastInsertRowid);
  const client = app.clients.get(clientId);
  const account = app.clients.createAccount(client, { type, pricing, currency, maxLeverage, islamicDeclaration: type === 'islamic' }, { skipChecks: true });
  if (deposit) fund(app, account.id, deposit, currency);
  if (Object.keys(status).length) {
    const sets = Object.keys(status).map((k) => `${k}=@${k}`).join(', ');
    app.db.run(`UPDATE clients SET ${sets} WHERE id=@id`, { ...status, id: clientId });
  }
  return { userId, clientId, account, acct: app.engine.accounts.get(account.id), ctx: { userId, role: 'client', twofa: true } };
}

// Credits an account through a balanced journal (PSP receivable -> client).
function fund(app, accountId, amount, currency = 'USD') {
  app.ledger.post({ kind: 'deposit', refType: 'test', refId: accountId, lines: [
    { account: 'client:' + accountId, currency, amount: toCents(amount) }, { account: `psp:test:${currency}`, currency, amount: -toCents(amount) }] });
}

// Re-quotes a symbol at the current clock so orders do not see a stale price.
function fresh(app, symbol, factor = 1) {
  const q = app.prices.get(symbol);
  app.onTick(symbol, q.bid * factor, q.ask * factor, app.clock.now());
  return app.prices.get(symbol);
}
function setMid(app, symbol, mid) {
  const inst = app.engine.instruments.get(symbol);
  const sp = inst.raw_spread * inst.pip_size;
  app.onTick(symbol, mid - sp / 2, mid + sp / 2, app.clock.now());
  return app.prices.get(symbol);
}

let key = 0;
const k = (p = 'k') => `${p}-${++key}-${Math.random().toString(36).slice(2, 8)}`;

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

module.exports = { makeApp, fastClient, fund, fresh, setMid, k, percentile, WEDNESDAY };
