'use strict';
const { DatabaseSync } = require('node:sqlite');

function cv(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v !== null && typeof v === 'object' && !(v instanceof Uint8Array)) return JSON.stringify(v);
  return v;
}
function clean(p) {
  const o = {};
  for (const k of Object.keys(p)) o[k] = cv(p[k]);
  return o;
}

class DB {
  constructor(path) {
    this.d = new DatabaseSync(path);
    this.d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    this.cache = new Map();
    this.depth = 0;
  }
  st(sql) {
    let s = this.cache.get(sql);
    if (!s) { s = this.d.prepare(sql); s.setAllowUnknownNamedParameters(true); this.cache.set(sql, s); }
    return s;
  }
  _args(p) { return Array.isArray(p) ? p.map(cv) : [clean(p || {})]; }
  run(sql, p) { return this.st(sql).run(...this._args(p)); }
  get(sql, p) { return this.st(sql).get(...this._args(p)); }
  all(sql, p) { return this.st(sql).all(...this._args(p)); }
  exec(sql) { this.d.exec(sql); }
  // Atomic unit of work. Nested calls join the outer transaction.
  tx(fn) {
    if (this.depth > 0) { this.depth++; try { return fn(); } finally { this.depth--; } }
    this.d.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    try { const r = fn(); this.d.exec('COMMIT'); return r; }
    catch (e) { try { this.d.exec('ROLLBACK'); } catch {} throw e; }
    finally { this.depth = 0; }
  }
  close() { this.d.close(); }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, role TEXT NOT NULL, email TEXT NOT NULL UNIQUE, phone TEXT, name TEXT,
  password_hash TEXT, totp_secret_enc TEXT, totp_enabled INTEGER DEFAULT 0, totp_last_step INTEGER DEFAULT 0,
  lang TEXT DEFAULT 'en', status TEXT DEFAULT 'active', created_at INTEGER, last_login_at INTEGER,
  failed_logins INTEGER DEFAULT 0, locked_until INTEGER DEFAULT 0, is_demo_user INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, device_id INTEGER, twofa INTEGER DEFAULT 0,
  created_at INTEGER, last_seen INTEGER, ip TEXT, ua TEXT
);
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY, user_id INTEGER, key_hash TEXT, label TEXT, verified INTEGER DEFAULT 0,
  created_at INTEGER, last_seen INTEGER, revoked INTEGER DEFAULT 0, UNIQUE(user_id, key_hash)
);
CREATE TABLE IF NOT EXISTS otp_codes (
  id INTEGER PRIMARY KEY, user_id INTEGER, channel TEXT, code_hash TEXT, expires_at INTEGER,
  attempts INTEGER DEFAULT 0, used INTEGER DEFAULT 0, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY, user_id INTEGER, channel TEXT, recipient TEXT, subject TEXT, body TEXT, created_at INTEGER
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY, user_id INTEGER UNIQUE, account_kind TEXT DEFAULT 'individual',
  first_name TEXT, last_name TEXT, dob TEXT, country TEXT, nationality TEXT, address TEXT, city TEXT, postcode TEXT,
  tax_residency TEXT, tax_id_enc TEXT, id_number_enc TEXT, employment TEXT, income_band TEXT, net_worth_band TEXT,
  source_of_funds TEXT, expected_activity TEXT, extra TEXT,
  onboarding_step INTEGER DEFAULT 1, onboarding_data TEXT, onboarding_saved_at INTEGER,
  email_verified INTEGER DEFAULT 0, phone_verified INTEGER DEFAULT 0,
  approp_status TEXT DEFAULT 'not_taken', approp_score INTEGER, approp_failed_at INTEGER,
  kyc_status TEXT DEFAULT 'not_started', screening_status TEXT DEFAULT 'pending', risk_rating TEXT,
  edd_status TEXT, edd_checklist TEXT, status TEXT DEFAULT 'registered',
  ib_partner_id INTEGER, ib_link_id INTEGER, channel TEXT, linked_group TEXT,
  risk_ack_at INTEGER, islamic_declared_at INTEGER, frozen_cents INTEGER DEFAULT 0,
  submitted_at INTEGER, approved_at INTEGER, approved_by INTEGER, created_at INTEGER, demo_only INTEGER DEFAULT 0,
  reminders_sent INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_clients_partner ON clients(ib_partner_id);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY, client_id INTEGER, partner_id INTEGER, kind TEXT, filename TEXT, mime TEXT, size INTEGER,
  storage TEXT, sha256 TEXT, issued_on TEXT, vendor_result TEXT, vendor_reason TEXT, status TEXT, uploaded_at INTEGER,
  reviewed_by INTEGER, reviewed_at INTEGER
);
CREATE TABLE IF NOT EXISTS legal_docs (
  id INTEGER PRIMARY KEY, code TEXT, version TEXT, title_en TEXT, title_ar TEXT, body_en TEXT, body_ar TEXT,
  published_at INTEGER, requires_reacceptance INTEGER DEFAULT 0, current INTEGER DEFAULT 1, UNIQUE(code, version)
);
CREATE TABLE IF NOT EXISTS acceptances (
  id INTEGER PRIMARY KEY, user_id INTEGER, doc_code TEXT, version TEXT, accepted_at INTEGER, ip TEXT
);
CREATE TABLE IF NOT EXISTS approp_attempts (
  id INTEGER PRIMARY KEY, client_id INTEGER, answers TEXT, score INTEGER, passed INTEGER, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS screenings (
  id INTEGER PRIMARY KEY, client_id INTEGER, partner_id INTEGER, kind TEXT, list_name TEXT, matched_name TEXT, score REAL,
  status TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY, kind TEXT, client_id INTEGER, partner_id INTEGER, ref TEXT, status TEXT DEFAULT 'open',
  priority TEXT DEFAULT 'normal', queue TEXT, details TEXT, created_at INTEGER, due_at INTEGER,
  resolved_at INTEGER, resolved_by INTEGER, resolution TEXT, notes TEXT
);
CREATE INDEX IF NOT EXISTS ix_cases_status ON cases(status, kind);

CREATE TABLE IF NOT EXISTS trading_accounts (
  id INTEGER PRIMARY KEY, login INTEGER UNIQUE, client_id INTEGER, type TEXT, pricing_group TEXT, currency TEXT,
  is_demo INTEGER DEFAULT 0, max_leverage INTEGER DEFAULT 500, status TEXT DEFAULT 'active', created_at INTEGER,
  last_activity_at INTEGER, dormant INTEGER DEFAULT 0, equity_tier_lev INTEGER DEFAULT 500, pending_tier TEXT,
  one_click INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_ta_client ON trading_accounts(client_id);

CREATE TABLE IF NOT EXISTS instruments (
  symbol TEXT PRIMARY KEY, display TEXT, name_en TEXT, name_ar TEXT, asset_class TEXT, category TEXT, tier_group TEXT,
  rebate_class TEXT, base_ccy TEXT, quote_ccy TEXT, contract_size REAL, digits INTEGER, tick_size REAL, pip_size REAL,
  min_lot REAL, max_lot REAL, lot_step REAL, max_leverage INTEGER, swap_long REAL, swap_short REAL, triple_day INTEGER,
  hours TEXT, holidays TEXT, status TEXT DEFAULT 'active', is_futures INTEGER DEFAULT 0, expiry TEXT,
  rollover_notified INTEGER DEFAULT 0, news_ccys TEXT, base_price REAL, volatility REAL, raw_spread REAL, sort INTEGER
);
CREATE TABLE IF NOT EXISTS pricing_groups (
  id TEXT PRIMARY KEY, name TEXT, markup TEXT, commission_per_lot_side REAL, swap_free INTEGER, hedged_margin_pct REAL, max_leverage INTEGER
);
CREATE TABLE IF NOT EXISTS change_requests (
  id INTEGER PRIMARY KEY, kind TEXT, target TEXT, payload TEXT, before TEXT, reason TEXT,
  requested_by INTEGER, requested_at INTEGER, status TEXT DEFAULT 'pending', decided_by INTEGER, decided_at INTEGER, decision_note TEXT
);
CREATE TABLE IF NOT EXISTS economic_events (
  id INTEGER PRIMARY KEY, at INTEGER, ccy TEXT, title_en TEXT, title_ar TEXT, impact TEXT, consensus TEXT, previous TEXT, actual TEXT
);
CREATE TABLE IF NOT EXISTS market_windows (
  id INTEGER PRIMARY KEY, kind TEXT, title TEXT, symbols TEXT, start_at INTEGER, end_at INTEGER, max_leverage INTEGER,
  active INTEGER DEFAULT 1, created_by INTEGER, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS window_warnings (key TEXT, user_id INTEGER, at INTEGER, PRIMARY KEY(key, user_id));

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, account_id INTEGER, client_key TEXT, symbol TEXT, side TEXT, type TEXT, volume REAL,
  price REAL, sl REAL, tp REAL, trailing REAL, status TEXT, reject_code TEXT, created_at INTEGER, filled_at INTEGER,
  fill_price REAL, position_id INTEGER, source TEXT, close_position_id INTEGER, UNIQUE(account_id, client_key)
);
CREATE INDEX IF NOT EXISTS ix_orders_status ON orders(status);
CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY, order_id INTEGER, at INTEGER, event TEXT, data TEXT
);
CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY, account_id INTEGER, client_id INTEGER, symbol TEXT, side TEXT, volume REAL, initial_volume REAL,
  open_price REAL, open_at INTEGER, sl REAL, tp REAL, trailing REAL, margin REAL, leverage_eff REAL, tier_desc TEXT,
  window_reason TEXT, commission REAL DEFAULT 0, swap REAL DEFAULT 0, swap_waived REAL DEFAULT 0, status TEXT DEFAULT 'open',
  close_price REAL, close_at INTEGER, close_reason TEXT, profit REAL DEFAULT 0, open_order_id INTEGER, is_demo INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_pos_acct ON positions(account_id, status);
CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY, account_id INTEGER, client_id INTEGER, position_id INTEGER, order_id INTEGER, symbol TEXT, side TEXT,
  entry TEXT, volume REAL, price REAL, requested_price REAL, slippage_pips REAL, bid REAL, ask REAL, venue TEXT,
  profit REAL DEFAULT 0, commission REAL DEFAULT 0, reason TEXT, at INTEGER, hold_seconds INTEGER, is_demo INTEGER DEFAULT 0,
  account_type TEXT
);
CREATE INDEX IF NOT EXISTS ix_deals_acct ON deals(account_id, at);
CREATE INDEX IF NOT EXISTS ix_deals_at ON deals(at);
CREATE TABLE IF NOT EXISTS swap_charges (
  position_id INTEGER, roll_date TEXT, amount REAL, waived INTEGER, PRIMARY KEY(position_id, roll_date)
);
CREATE TABLE IF NOT EXISTS stopouts (
  id INTEGER PRIMARY KEY, account_id INTEGER, at INTEGER, level_before REAL, level_after REAL, positions_closed INTEGER, latency_ms REAL
);
CREATE TABLE IF NOT EXISTS leverage_changes (
  id INTEGER PRIMARY KEY, account_id INTEGER, kind TEXT, from_lev INTEGER, to_lev INTEGER, at INTEGER, note TEXT
);
CREATE TABLE IF NOT EXISTS price_alerts (
  id INTEGER PRIMARY KEY, user_id INTEGER, symbol TEXT, cond TEXT, price REAL, active INTEGER DEFAULT 1, created_at INTEGER, triggered_at INTEGER
);

CREATE TABLE IF NOT EXISTS journals (
  id INTEGER PRIMARY KEY, kind TEXT, ref_type TEXT, ref_id TEXT, memo TEXT, idem_key TEXT UNIQUE, created_at INTEGER, created_by INTEGER
);
CREATE TABLE IF NOT EXISTS ledger_entries (
  id INTEGER PRIMARY KEY, journal_id INTEGER, account TEXT, currency TEXT, amount INTEGER, created_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_le_account ON ledger_entries(account, currency);
CREATE INDEX IF NOT EXISTS ix_le_journal ON ledger_entries(journal_id);

CREATE TABLE IF NOT EXISTS payment_instruments (
  id INTEGER PRIMARY KEY, client_id INTEGER, partner_id INTEGER, kind TEXT, psp TEXT, token TEXT, label TEXT, holder_name TEXT,
  details_enc TEXT, verified INTEGER DEFAULT 0, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY, uid TEXT UNIQUE, client_id INTEGER, partner_id INTEGER, account_id INTEGER, direction TEXT, method TEXT, psp TEXT,
  instrument_id INTEGER, amount_cents INTEGER, currency TEXT, pay_amount REAL, pay_currency TEXT, status TEXT,
  psp_ref TEXT, three_ds TEXT, payer_name TEXT, hold_reason TEXT, risk_score REAL, receipt_no TEXT,
  created_at INTEGER, updated_at INTEGER, completed_at INTEGER, approved_by INTEGER, sla_due INTEGER, idem_key TEXT UNIQUE,
  journal_id INTEGER, settled INTEGER DEFAULT 0, note TEXT, to_account_id INTEGER
);
CREATE INDEX IF NOT EXISTS ix_tx_client ON transactions(client_id, created_at);
CREATE TABLE IF NOT EXISTS payout_legs (
  id INTEGER PRIMARY KEY, tx_id INTEGER, instrument_id INTEGER, method TEXT, psp TEXT, amount_cents INTEGER, status TEXT, psp_ref TEXT
);
CREATE TABLE IF NOT EXISTS psp_callbacks (
  id INTEGER PRIMARY KEY, psp TEXT, event_id TEXT, event TEXT, psp_ref TEXT, signature_ok INTEGER, received_at INTEGER,
  processed INTEGER, result TEXT, UNIQUE(psp, event_id)
);
CREATE TABLE IF NOT EXISTS psp_settlements (
  id INTEGER PRIMARY KEY, psp TEXT, settle_date TEXT, psp_ref TEXT, kind TEXT, amount_cents INTEGER, currency TEXT, fee_cents INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bank_statement (
  id INTEGER PRIMARY KEY, bank_account TEXT, at INTEGER, amount_cents INTEGER, currency TEXT, ref TEXT, kind TEXT
);
CREATE TABLE IF NOT EXISTS reconciliations (
  id INTEGER PRIMARY KEY, kind TEXT, run_date TEXT, status TEXT, details TEXT, created_at INTEGER, signed_off_by INTEGER, signed_off_at INTEGER
);

CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY, user_id INTEGER UNIQUE, kind TEXT, plan TEXT DEFAULT 'ib', parent_id INTEGER, status TEXT DEFAULT 'pending',
  code TEXT UNIQUE, name TEXT, company_name TEXT, website TEXT, country TEXT, kyc_status TEXT DEFAULT 'pending',
  agreement_version TEXT, overrides TEXT, created_at INTEGER, approved_at INTEGER, approved_by INTEGER, flags TEXT
);
CREATE TABLE IF NOT EXISTS referral_links (
  id INTEGER PRIMARY KEY, partner_id INTEGER, code TEXT UNIQUE, campaign TEXT, clicks INTEGER DEFAULT 0, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS ib_commissions (
  id INTEGER PRIMARY KEY, partner_id INTEGER, tier INTEGER, kind TEXT, client_id INTEGER, account_id INTEGER, deal_id INTEGER,
  symbol TEXT, rebate_class TEXT, lots REAL, rate REAL, amount_cents INTEGER, status TEXT, exclude_reason TEXT,
  created_at INTEGER, posted_at INTEGER, journal_id INTEGER, UNIQUE(deal_id, partner_id, kind)
);
CREATE TABLE IF NOT EXISTS cpa_payouts (client_id INTEGER PRIMARY KEY, partner_id INTEGER, amount_cents INTEGER, created_at INTEGER, journal_id INTEGER);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, user_id INTEGER, kind TEXT, title TEXT, body TEXT, data TEXT, read INTEGER DEFAULT 0, created_at INTEGER
);
CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(user_id, id);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY, user_id INTEGER, subject TEXT, status TEXT DEFAULT 'open', channel TEXT DEFAULT 'portal', lang TEXT,
  created_at INTEGER, first_response_at INTEGER, resolved_at INTEGER
);
CREATE TABLE IF NOT EXISTS ticket_messages (id INTEGER PRIMARY KEY, ticket_id INTEGER, author_id INTEGER, staff INTEGER, body TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS complaints (
  id INTEGER PRIMARY KEY, client_id INTEGER, user_id INTEGER, subject TEXT, details TEXT, status TEXT DEFAULT 'received',
  created_at INTEGER, ack_due INTEGER, acknowledged_at INTEGER, resolve_due INTEGER, resolved_at INTEGER, outcome TEXT, handled_by INTEGER
);
CREATE TABLE IF NOT EXISTS prefs (user_id INTEGER, key TEXT, value TEXT, PRIMARY KEY(user_id, key));
CREATE TABLE IF NOT EXISTS funnel_events (
  id INTEGER PRIMARY KEY, client_id INTEGER, step TEXT, at INTEGER, country TEXT, channel TEXT, partner_id INTEGER, UNIQUE(client_id, step)
);
CREATE TABLE IF NOT EXISTS content (
  id INTEGER PRIMARY KEY, kind TEXT, level TEXT, at INTEGER, title_en TEXT, title_ar TEXT, body_en TEXT, body_ar TEXT, tags TEXT
);
CREATE TABLE IF NOT EXISTS job_runs (
  id INTEGER PRIMARY KEY, name TEXT, run_key TEXT, started_at INTEGER, finished_at INTEGER, status TEXT, attempts INTEGER, error TEXT,
  UNIQUE(name, run_key)
);
CREATE TABLE IF NOT EXISTS data_access_log (id INTEGER PRIMARY KEY, staff_id INTEGER, client_id INTEGER, what TEXT, at INTEGER);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, at INTEGER, actor_id INTEGER, actor_role TEXT, action TEXT, target_type TEXT, target_id TEXT,
  before TEXT, after TEXT, ip TEXT, prev_hash TEXT, hash TEXT
);

CREATE TRIGGER IF NOT EXISTS t_audit_nu BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is immutable'); END;
CREATE TRIGGER IF NOT EXISTS t_audit_nd BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is immutable'); END;
CREATE TRIGGER IF NOT EXISTS t_le_nu BEFORE UPDATE ON ledger_entries BEGIN SELECT RAISE(ABORT, 'ledger is immutable'); END;
CREATE TRIGGER IF NOT EXISTS t_le_nd BEFORE DELETE ON ledger_entries BEGIN SELECT RAISE(ABORT, 'ledger is immutable'); END;
CREATE TRIGGER IF NOT EXISTS t_j_nu BEFORE UPDATE ON journals BEGIN SELECT RAISE(ABORT, 'journals are immutable'); END;
CREATE TRIGGER IF NOT EXISTS t_j_nd BEFORE DELETE ON journals BEGIN SELECT RAISE(ABORT, 'journals are immutable'); END;
CREATE TRIGGER IF NOT EXISTS t_deal_nu BEFORE UPDATE ON deals BEGIN SELECT RAISE(ABORT, 'deals are immutable'); END;
CREATE TRIGGER IF NOT EXISTS t_deal_nd BEFORE DELETE ON deals BEGIN SELECT RAISE(ABORT, 'deals are immutable'); END;
CREATE TRIGGER IF NOT EXISTS t_oe_nu BEFORE UPDATE ON order_events BEGIN SELECT RAISE(ABORT, 'order events are immutable'); END;
CREATE TRIGGER IF NOT EXISTS t_oe_nd BEFORE DELETE ON order_events BEGIN SELECT RAISE(ABORT, 'order events are immutable'); END;
CREATE TRIGGER IF NOT EXISTS t_acc_nu BEFORE UPDATE ON acceptances BEGIN SELECT RAISE(ABORT, 'acceptances are immutable'); END;
`;

function openDb(path) {
  const db = new DB(path);
  db.exec(SCHEMA);
  return db;
}

module.exports = { openDb, DB };
