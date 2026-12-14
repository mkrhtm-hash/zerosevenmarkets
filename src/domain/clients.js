'use strict';
// Open an Account (section 7), KYC/AML onboarding (5.2), appropriateness, account types (section 8).
const fs = require('node:fs');
const path = require('node:path');
const C = require('../lib/crypto');
const { HttpError } = require('../lib/http');
const { toCents } = require('./ledger');
const { addBusinessHours } = require('../lib/clock');

const T = (en, ar) => ({ en, ar });

// Appropriateness questionnaire (REG-08). Scored questions carry the index of the correct answer.
const QUESTIONS = [
  { id: 'q1', q: T('What does leverage do to your trading results?', 'ما تأثير الرافعة المالية على نتائج تداولك؟'),
    a: [T('It increases both potential profits and potential losses', 'تزيد الأرباح والخسائر المحتملة معاً'), T('It only increases profits', 'تزيد الأرباح فقط'), T('It removes the risk of loss', 'تلغي مخاطر الخسارة')], c: 0 },
  { id: 'q2', q: T('With leverage of 1:100, what margin is needed for a USD 100,000 position?', 'برافعة 1:100، ما الهامش المطلوب لمركز بقيمة 100,000 دولار؟'),
    a: [T('USD 100', '100 دولار'), T('USD 1,000', '1,000 دولار'), T('USD 10,000', '10,000 دولار')], c: 1 },
  { id: 'q3', q: T('What happens when your margin level falls to the stop-out level (50%)?', 'ماذا يحدث عندما ينخفض مستوى الهامش إلى مستوى الإغلاق القسري (50%)؟'),
    a: [T('Nothing, positions stay open', 'لا شيء، تبقى المراكز مفتوحة'), T('Positions are closed automatically, largest loss first', 'تُغلق المراكز تلقائياً بدءاً بأكبر خسارة'), T('The broker adds funds for you', 'يضيف الوسيط أموالاً لك')], c: 1 },
  { id: 'q4', q: T('What does a CFD give you?', 'ماذا يمنحك عقد الفروقات؟'),
    a: [T('Ownership of the underlying asset', 'ملكية الأصل الأساسي'), T('Exposure to price changes without owning the asset', 'التعرض لتغيرات السعر دون امتلاك الأصل'), T('A guaranteed return', 'عائداً مضموناً')], c: 1 },
  { id: 'q5', q: T('What is a stop loss order for?', 'ما الغرض من أمر وقف الخسارة؟'),
    a: [T('To limit a loss by closing the position at a set price', 'للحد من الخسارة بإغلاق المركز عند سعر محدد'), T('To increase leverage', 'لزيادة الرافعة'), T('To guarantee profit', 'لضمان الربح')], c: 0 },
  { id: 'q6', q: T('When the market gaps (for example over a weekend), a stop loss may be filled:', 'عند حدوث فجوة سعرية (مثلاً في عطلة نهاية الأسبوع)، قد يُنفّذ وقف الخسارة:'),
    a: [T('Always at exactly the stop price', 'دائماً عند سعر الإيقاف تماماً'), T('At a worse price than the stop price', 'بسعر أسوأ من سعر الإيقاف'), T('Never', 'أبداً')], c: 1 },
  { id: 'q7', q: T('What is an overnight swap?', 'ما هي المبادلة الليلية (السواب)؟'),
    a: [T('A financing charge or credit on positions held past the daily rollover', 'رسوم أو عائد تمويل على المراكز المحتفظ بها بعد التبييت اليومي'), T('A trading platform fee', 'رسوم منصة التداول'), T('A type of order', 'نوع من الأوامر')], c: 0 },
  { id: 'q8', q: T('What is the spread?', 'ما هو فرق السعر (السبريد)؟'),
    a: [T('The difference between the buy and sell price', 'الفرق بين سعر الشراء وسعر البيع'), T('The daily price range', 'نطاق السعر اليومي'), T('The commission on withdrawals', 'عمولة السحب')], c: 0 },
  { id: 'q9', q: T('You buy 1 lot of EUR/USD at 1.1000 and close at 1.1050. What is your gross profit?', 'اشتريت 1 لوت من EUR/USD عند 1.1000 وأغلقت عند 1.1050. ما ربحك الإجمالي؟'),
    a: [T('USD 50', '50 دولار'), T('USD 500', '500 دولار'), T('USD 5,000', '5,000 دولار')], c: 1 },
  { id: 'q10', q: T('Can a retail client of ZeroSevenMarkets lose more than the money in their account?', 'هل يمكن لعميل التجزئة لدى ZeroSevenMarkets أن يخسر أكثر من الأموال في حسابه؟'),
    a: [T('Yes, and the client must pay any debit', 'نعم، ويجب على العميل سداد أي رصيد مدين'), T('No, negative balance protection resets the balance to zero', 'لا، الحماية من الرصيد السالب تعيد الرصيد إلى الصفر')], c: 1 }
];
const EXPERIENCE = [
  { id: 'e1', q: T('How often have you traded leveraged products (CFDs, FX, futures) in the last 2 years?', 'كم مرة تداولت منتجات بالرافعة (عقود الفروقات، الفوركس، العقود الآجلة) خلال العامين الماضيين؟'),
    a: [T('Never', 'أبداً'), T('Occasionally (fewer than 10 trades)', 'أحياناً (أقل من 10 صفقات)'), T('Frequently (10 or more trades)', 'كثيراً (10 صفقات أو أكثر)')] },
  { id: 'e2', q: T('Do you have a relevant qualification or work experience in finance?', 'هل لديك مؤهل أو خبرة عمل ذات صلة في المجال المالي؟'),
    a: [T('No', 'لا'), T('Yes, qualification', 'نعم، مؤهل'), T('Yes, work experience', 'نعم، خبرة عمل')] }
];

// Simulated sanctions and PEP lists (vendor stand-in).
const SANCTIONS = ['ivan petrovich sanctionov', 'kim test sanction', 'ali embargo'];
const PEPS = ['patricia politico', 'omar minister', 'rashid governor'];
function norm(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim(); }
function lev(a, b) {
  const m = a.length, n = b.length; const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
function screenName(full) {
  const n = norm(full); const hits = [];
  for (const [list, names] of [['sanctions', SANCTIONS], ['pep', PEPS]]) {
    for (const x of names) {
      const toks = x.split(' ');
      const all = toks.every((t) => n.split(' ').includes(t));
      const d = lev(n, x);
      if (all || d <= 2) hits.push({ list, name: x, score: all ? 1 : +(1 - d / 10).toFixed(2) });
    }
  }
  return hits;
}

class Clients {
  constructor(app) { this.app = app; }
  get db() { return this.app.db; }
  now() { return this.app.clock.now(); }
  byUser(userId) { return this.db.get('SELECT * FROM clients WHERE user_id=@u', { u: userId }); }
  get(id) { return this.db.get('SELECT * FROM clients WHERE id=@id', { id }); }
  questions() { return { scored: QUESTIONS.map(({ c, ...x }) => x), experience: EXPERIENCE, passMark: this.app.settings.json('appropriateness').passMark, total: QUESTIONS.length }; }

  // ---- step 1: register ----
  register({ firstName, lastName, email, phone, country, password, acceptPrivacy, refCode, campaign, kind = 'individual', lang = 'en', channel = 'direct' }) {
    if (!acceptPrivacy) throw new HttpError(422, 'PRIVACY_REQUIRED');
    if (!firstName || !lastName) throw new HttpError(422, 'NAME_REQUIRED');
    if (!/^\+?[0-9 ]{7,16}$/.test(String(phone || ''))) throw new HttpError(422, 'INVALID_PHONE');
    country = String(country || '').toUpperCase();
    if (!this.app.config.countries.some((c) => c[0] === country)) throw new HttpError(422, 'INVALID_COUNTRY');
    if (this.app.config.restrictedCountries.includes(country)) throw new HttpError(422, 'RESTRICTED_COUNTRY');
    if (!['individual', 'joint', 'corporate'].includes(kind)) throw new HttpError(422, 'INVALID_KIND');
    let partner = null, linkId = null;
    if (refCode) {
      const r = this.app.ib.resolveCode(refCode);
      if (!r) throw new HttpError(422, 'INVALID_REFERRAL_CODE');
      partner = r.partner; linkId = r.linkId; channel = 'ib';
    }
    return this.db.tx(() => {
      const userId = this.app.auth.createUser({ role: 'client', email, phone, name: `${firstName} ${lastName}`, password, lang });
      const r = this.db.run(`INSERT INTO clients(user_id, account_kind, first_name, last_name, country, created_at, ib_partner_id, ib_link_id, channel, onboarding_step, onboarding_saved_at)
        VALUES(@u,@k,@f,@l,@c,@at,@p,@lk,@ch,2,@at)`,
      { u: userId, k: kind, f: firstName.trim(), l: lastName.trim(), c: country, at: this.now(), p: partner ? partner.id : null, lk: linkId, ch: campaign ? `${channel}:${campaign}` : channel });
      const clientId = Number(r.lastInsertRowid);
      this.app.acceptDocs(userId, ['privacy'], null);
      this.app.funnel(clientId, 'started');
      this.app.auth.sendOtp(userId, 'email'); this.app.auth.sendOtp(userId, 'sms');
      this.app.audit.record({ actor: userId, role: 'client', action: 'client.registered', targetType: 'client', targetId: clientId, after: { country, kind, partner: partner && partner.id } });
      return { userId, clientId };
    });
  }

  // ---- step 2: verify contact ----
  verifyContact(client, channel, code) {
    this.app.auth.checkOtp(client.user_id, channel, code);
    const col = channel === 'email' ? 'email_verified' : 'phone_verified';
    this.db.run(`UPDATE clients SET ${col}=1 WHERE id=@id`, { id: client.id });
    const c = this.get(client.id);
    if (c.email_verified && c.phone_verified) { this.advance(c, 3); this.app.funnel(c.id, 'verified'); }
    return this.status(c.id);
  }

  // ---- save and resume (OAA-02) ----
  saveProgress(client, step, data) {
    const cur = JSON.parse(client.onboarding_data || '{}');
    this.db.run('UPDATE clients SET onboarding_data=@d, onboarding_saved_at=@at WHERE id=@id', { d: { ...cur, ...data, lastStep: step }, at: this.now(), id: client.id });
  }
  advance(client, step) { if (step > (client.onboarding_step || 1)) this.db.run('UPDATE clients SET onboarding_step=@s, onboarding_saved_at=@at WHERE id=@id', { s: step, at: this.now(), id: client.id }); }

  // ---- step 3: personal profile (REG-05) ----
  saveProfile(client, p) {
    const req = ['dob', 'address', 'city', 'postcode', 'nationality', 'taxResidency', 'employment', 'incomeBand', 'netWorthBand', 'sourceOfFunds', 'expectedActivity'];
    const missing = req.filter((k) => !p[k] || !String(p[k]).trim());
    if (missing.length) throw new HttpError(422, 'MISSING_FIELDS', null, { missing });
    const age = (this.now() - Date.parse(p.dob)) / (365.25 * 86400000);
    if (!(age >= 18)) throw new HttpError(422, 'UNDER_18');
    if (age > 110) throw new HttpError(422, 'INVALID_DOB');
    const nat = String(p.nationality).toUpperCase();
    if (this.app.config.restrictedCountries.includes(nat) || this.app.config.restrictedCountries.includes(String(p.taxResidency).toUpperCase())) throw new HttpError(422, 'RESTRICTED_COUNTRY');
    const extra = JSON.parse(client.extra || '{}');
    if (client.account_kind === 'joint') {
      if (!p.holder2 || !p.holder2.firstName || !p.holder2.lastName || !p.holder2.dob || !p.holder2.nationality) throw new HttpError(422, 'MISSING_FIELDS', null, { missing: ['holder2'] });
      extra.holder2 = { firstName: p.holder2.firstName, lastName: p.holder2.lastName, dob: p.holder2.dob, nationality: p.holder2.nationality };
    }
    if (client.account_kind === 'corporate') {
      if (!p.company || !p.company.name || !p.company.regNo || !p.company.country || !Array.isArray(p.company.ubos) || !p.company.ubos.length) throw new HttpError(422, 'MISSING_FIELDS', null, { missing: ['company'] });
      extra.company = p.company;
    }
    this.db.run(`UPDATE clients SET dob=@dob, address=@address, city=@city, postcode=@postcode, nationality=@nat, tax_residency=@tax, tax_id_enc=@taxid,
      employment=@emp, income_band=@inc, net_worth_band=@nw, source_of_funds=@sof, expected_activity=@ea, extra=@extra WHERE id=@id`,
    { dob: p.dob, address: p.address, city: p.city, postcode: p.postcode, nat, tax: String(p.taxResidency).toUpperCase(), taxid: p.taxId ? C.encrypt(p.taxId) : client.tax_id_enc,
      emp: p.employment, inc: p.incomeBand, nw: p.netWorthBand, sof: p.sourceOfFunds, ea: p.expectedActivity, extra, id: client.id });
    this.advance(client, 4);
    return this.status(client.id);
  }

  // ---- step 4: appropriateness (REG-08) ----
  answerAppropriateness(client, answers) {
    const cfg = this.app.settings.json('appropriateness');
    if (client.approp_status === 'passed') return { passed: true, score: client.approp_score };
    if (client.approp_status === 'failed' && this.now() - client.approp_failed_at < cfg.coolingOffHours * 3600000) {
      throw new HttpError(422, 'COOLING_OFF', null, { retryAt: client.approp_failed_at + cfg.coolingOffHours * 3600000 });
    }
    let score = 0;
    for (const q of QUESTIONS) if (+answers[q.id] === q.c) score++;
    const passed = score >= cfg.passMark;
    this.db.run('INSERT INTO approp_attempts(client_id, answers, score, passed, created_at) VALUES(@c,@a,@s,@p,@at)', { c: client.id, a: answers, s: score, p: passed, at: this.now() });
    this.db.run('UPDATE clients SET approp_status=@s, approp_score=@sc, approp_failed_at=@f WHERE id=@id',
      { s: passed ? 'passed' : 'failed', sc: score, f: passed ? null : this.now(), id: client.id });
    if (passed) this.advance(client, 5);
    return { passed, score, passMark: cfg.passMark, total: QUESTIONS.length, retryAt: passed ? null : this.now() + cfg.coolingOffHours * 3600000 };
  }

  // ---- step 5: identity documents (REG-06). Files are encrypted at rest. ----
  uploadDocument(client, { kind, filename, mime, dataB64, issuedOn, idNumber, expiresOn }, partnerId = null) {
    const KINDS = ['id', 'poa', 'selfie', 'joint_id', 'joint_poa', 'company_registration', 'board_resolution', 'ubo_id', 'partner_kyc', 'bank_proof', 'source_of_wealth'];
    if (!KINDS.includes(kind)) throw new HttpError(422, 'INVALID_DOC_KIND');
    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(mime)) throw new HttpError(422, 'UNSUPPORTED_FORMAT');
    const buf = Buffer.from(String(dataB64 || ''), 'base64');
    if (buf.length < 100) throw new HttpError(422, 'EMPTY_FILE');
    if (buf.length > 8 * 1024 * 1024) throw new HttpError(413, 'TOO_LARGE');
    const vendor = this.idVendorCheck({ kind, filename, size: buf.length, issuedOn, idNumber, expiresOn });
    const name = C.token(12) + '.bin';
    const dir = this.app.docsDir;
    const storage = dir ? path.join(dir, name) : null;
    if (storage) fs.writeFileSync(storage, C.encrypt(buf));
    else (this.app.memDocs || (this.app.memDocs = new Map())).set(name, C.encrypt(buf));
    const r = this.db.run(`INSERT INTO documents(client_id, partner_id, kind, filename, mime, size, storage, sha256, issued_on, vendor_result, vendor_reason, status, uploaded_at)
      VALUES(@c,@p,@k,@f,@m,@s,@st,@h,@i,@vr,@vre,@status,@at)`,
    { c: client ? client.id : null, p: partnerId, k: kind, f: String(filename || 'upload').replace(/[^\w.\- ]/g, '_').slice(0, 80), m: mime, s: buf.length, st: name,
      h: C.sha256(buf), i: issuedOn || null, vr: vendor.result, vre: vendor.reason, status: vendor.result === 'pass' ? 'accepted' : vendor.result === 'refer' ? 'review' : 'rejected', at: this.now() });
    if (client && kind === 'id' && idNumber) this.db.run('UPDATE clients SET id_number_enc=@n WHERE id=@id', { n: C.encrypt(idNumber), id: client.id });
    if (client) { const c = this.get(client.id); if (this.docsComplete(c)) this.advance(c, 6); }
    return { id: Number(r.lastInsertRowid), ...vendor };
  }
  readDocument(doc) {
    const enc = this.app.docsDir ? fs.readFileSync(path.join(this.app.docsDir, doc.storage), 'utf8') : this.app.memDocs.get(doc.storage);
    return C.decryptBuf(enc);
  }
  // Simulated ID verification vendor with manual review fallback.
  idVendorCheck({ kind, filename = '', size, issuedOn, idNumber, expiresOn }) {
    const f = filename.toLowerCase();
    if (f.includes('fake') || f.includes('tamper')) return { result: 'reject', reason: 'DOCUMENT_TAMPERED' };
    if (kind === 'poa' || kind === 'joint_poa') {
      if (!issuedOn) return { result: 'reject', reason: 'POA_DATE_REQUIRED' };
      const age = (this.now() - Date.parse(issuedOn)) / 86400000;
      if (!(age >= 0) || age > 92) return { result: 'reject', reason: 'POA_OLDER_THAN_3_MONTHS' };
    }
    if (kind === 'id' || kind === 'joint_id') {
      if (!idNumber || String(idNumber).length < 5) return { result: 'reject', reason: 'ID_NUMBER_REQUIRED' };
      if (expiresOn && Date.parse(expiresOn) < this.now()) return { result: 'reject', reason: 'ID_EXPIRED' };
    }
    if (kind === 'selfie' && f.includes('fail')) return { result: 'reject', reason: 'LIVENESS_FAILED' };
    if (f.includes('blur') || f.includes('unclear') || size < 2048) return { result: 'refer', reason: 'IMAGE_QUALITY' };
    if (['company_registration', 'board_resolution', 'ubo_id', 'source_of_wealth', 'bank_proof', 'partner_kyc'].includes(kind)) return { result: 'refer', reason: 'MANUAL_REVIEW_REQUIRED' };
    return { result: 'pass', reason: null };
  }
  docsComplete(c) {
    const docs = this.db.all("SELECT kind, status FROM documents WHERE client_id=@c AND status IN ('accepted','review')", { c: c.id });
    const has = (k) => docs.some((d) => d.kind === k);
    const ok = has('id') && (has('poa') || has('selfie'));
    if (c.account_kind === 'joint') return ok && has('joint_id') && has('joint_poa');
    if (c.account_kind === 'corporate') return ok && has('company_registration') && has('board_resolution') && has('ubo_id');
    return ok;
  }

  // ---- step 6: choose account ----
  chooseAccount(client, { type, pricing, currency, maxLeverage, islamicDeclaration }) {
    const choice = this.validateAccountChoice(client, { type, pricing, currency, maxLeverage, islamicDeclaration });
    this.saveProgress(client, 6, { accountChoice: choice });
    if (type === 'islamic') this.db.run('UPDATE clients SET islamic_declared_at=@at WHERE id=@id', { at: this.now(), id: client.id });
    this.advance(this.get(client.id), 7);
    return choice;
  }
  validateAccountChoice(client, { type, pricing, currency, maxLeverage, islamicDeclaration }) {
    const t = this.app.config.accountTypes[type];
    if (!t || type === 'demo') throw new HttpError(422, 'INVALID_ACCOUNT_TYPE');
    if (!t.currencies.includes(currency)) throw new HttpError(422, 'INVALID_CURRENCY');
    pricing = pricing || t.pricing[0];
    if (!t.pricing.includes(pricing)) throw new HttpError(422, 'INVALID_PRICING');
    if (t.requiresDeclaration && !islamicDeclaration && !client.islamic_declared_at) throw new HttpError(422, 'ISLAMIC_DECLARATION_REQUIRED');
    const lev = +maxLeverage || 500;
    if (!this.app.config.leverage.clientChoices.includes(lev)) throw new HttpError(422, 'INVALID_LEVERAGE');
    return { type, pricing, currency, maxLeverage: lev };
  }

  // ---- step 7: agreements ----
  acceptAgreements(client, codes, ip) {
    const need = ['client_agreement', 'risk_disclosure', 'execution_policy'];
    if (!need.every((c) => codes.includes(c))) throw new HttpError(422, 'AGREEMENTS_REQUIRED', null, { need });
    this.app.acceptDocs(client.user_id, need.concat(codes.filter((c) => !need.includes(c))), ip);
    this.advance(client, 8);
    return this.status(client.id);
  }

  // ---- step 8: submit for approval ----
  submit(client) {
    const c = this.get(client.id);
    const problems = [];
    if (!c.email_verified || !c.phone_verified) problems.push('CONTACT_NOT_VERIFIED');
    if (!c.dob) problems.push('PROFILE_INCOMPLETE');
    if (c.approp_status !== 'passed') problems.push('APPROPRIATENESS_REQUIRED');
    if (!this.docsComplete(c)) problems.push('DOCUMENTS_REQUIRED');
    const data = JSON.parse(c.onboarding_data || '{}');
    if (!data.accountChoice) problems.push('ACCOUNT_CHOICE_REQUIRED');
    const accepted = this.app.acceptedCodes(c.user_id);
    if (!['client_agreement', 'risk_disclosure', 'execution_policy'].every((x) => accepted.includes(x))) problems.push('AGREEMENTS_REQUIRED');
    if (problems.length) throw new HttpError(422, 'INCOMPLETE', null, { problems });
    if (['approved', 'pending', 'referred'].includes(c.kyc_status)) return this.status(c.id);

    const screen = this.screen(c);
    const rating = this.riskRating(c, screen);
    this.db.run('UPDATE clients SET submitted_at=@at, risk_rating=@r, kyc_status=@k WHERE id=@id', { at: this.now(), r: rating, k: 'pending', id: c.id });
    const docs = this.db.all('SELECT kind, status, vendor_result FROM documents WHERE client_id=@c', { c: c.id });
    const allPass = docs.filter((d) => d.status !== 'rejected').every((d) => d.vendor_result === 'pass');
    const auto = c.account_kind === 'individual' && allPass && screen.status === 'clear' && rating !== 'high';
    if (auto) { this.approve(c.id, null, 'auto'); }
    else {
      const reasons = [];
      if (c.account_kind !== 'individual') reasons.push('ENHANCED_REVIEW_' + c.account_kind.toUpperCase());
      if (!allPass) reasons.push('DOCUMENT_REVIEW');
      if (screen.status !== 'clear') reasons.push('SCREENING_MATCH');
      if (rating === 'high') reasons.push('HIGH_RISK_EDD');
      this.db.run("UPDATE clients SET kyc_status='referred', edd_status=@e WHERE id=@id", { e: rating === 'high' ? 'required' : null, id: c.id });
      this.app.compliance.openCase({ kind: 'kyc', clientId: c.id, priority: rating === 'high' ? 'high' : 'normal', queue: rating === 'high' || screen.status !== 'clear' ? 'mlro' : 'compliance',
        details: { reasons, rating }, dueAt: addBusinessHours(this.now(), this.app.config.onboarding.approvalSlaBusinessHoursManual) });
    }
    return this.status(c.id);
  }

  // Sanctions / PEP screening (REG-07). Matches block the account and raise an MLRO case.
  screen(c, { daily = false } = {}) {
    const names = [`${c.first_name} ${c.last_name}`];
    const extra = JSON.parse(c.extra || '{}');
    if (extra.holder2) names.push(`${extra.holder2.firstName} ${extra.holder2.lastName}`);
    if (extra.company) { names.push(extra.company.name); for (const u of extra.company.ubos || []) names.push(u.name); }
    const hits = names.flatMap((n) => screenName(n).map((h) => ({ ...h, subject: n })));
    const sanctions = hits.filter((h) => h.list === 'sanctions');
    const pep = hits.filter((h) => h.list === 'pep');
    for (const h of hits) this.db.run('INSERT INTO screenings(client_id, kind, list_name, matched_name, score, status, created_at) VALUES(@c,@k,@l,@m,@s,@st,@at)',
      { c: c.id, k: daily ? 'daily' : 'onboarding', l: h.list, m: h.name, s: h.score, st: 'open', at: this.now() });
    let status = 'clear';
    if (sanctions.length) status = 'match';
    const prev = c.screening_status;
    if (status === 'match') {
      this.db.run("UPDATE clients SET screening_status='match', status=CASE WHEN status='active' THEN 'blocked' ELSE status END WHERE id=@id", { id: c.id });
      if (prev !== 'match') {
        this.app.compliance.openCase({ kind: 'sanctions', clientId: c.id, priority: 'critical', queue: 'mlro', details: { hits: sanctions } });
        for (const a of this.db.all('SELECT id FROM trading_accounts WHERE client_id=@c', { c: c.id })) {
          const acct = this.app.engine.accounts.get(a.id); if (acct) acct.status = 'blocked';
          this.db.run("UPDATE trading_accounts SET status='blocked' WHERE id=@id", { id: a.id });
        }
      }
    } else {
      this.db.run("UPDATE clients SET screening_status='clear' WHERE id=@id AND screening_status <> 'match'", { id: c.id });
    }
    if (pep.length && !this.db.get("SELECT 1 FROM cases WHERE client_id=@c AND kind='pep' AND status='open'", { c: c.id })) {
      this.app.compliance.openCase({ kind: 'pep', clientId: c.id, priority: 'high', queue: 'mlro', details: { hits: pep } });
    }
    return { status, hits };
  }

  // Risk rating (REG-09)
  riskRating(c, screen) {
    const cfg = this.app.config; let s = 0;
    if (screen.hits.some((h) => h.list === 'pep')) return 'high';
    if (cfg.higherRiskCountries.includes(c.country)) s += 2;
    if (cfg.higherRiskCountries.includes(c.nationality)) s += 1;
    if (['inheritance', 'crypto', 'other'].includes(c.source_of_funds)) s += 1;
    if (c.income_band === 'under_25k' && ['over_1m', '500k_1m'].includes(c.net_worth_band)) s += 1;
    if (c.expected_activity === 'over_100k') s += 1;
    if (c.account_kind === 'corporate') s += 1;
    return s >= 4 ? 'high' : s >= 2 ? 'medium' : 'low';
  }

  approve(clientId, staffId, mode = 'manual', role = 'compliance') {
    const c = this.get(clientId);
    if (c.screening_status === 'match') throw new HttpError(422, 'SCREENING_MATCH');
    if (c.risk_rating === 'high') {
      const edd = JSON.parse(c.edd_checklist || '{}');
      const items = ['sourceOfWealthVerified', 'seniorManagementApproval', 'adverseMediaChecked', 'purposeOfRelationship'];
      if (!items.every((k) => edd[k])) throw new HttpError(422, 'EDD_INCOMPLETE', null, { items });
      if (!['mlro', 'admin'].includes(role)) throw new HttpError(403, 'SENIOR_APPROVAL_REQUIRED');
    }
    const data = JSON.parse(c.onboarding_data || '{}');
    return this.db.tx(() => {
      this.db.run("UPDATE clients SET kyc_status='approved', status='active', approved_at=@at, approved_by=@by, edd_status=CASE WHEN edd_status='required' THEN 'complete' ELSE edd_status END WHERE id=@id",
        { at: this.now(), by: staffId, id: c.id });
      this.db.run("UPDATE documents SET status='accepted', reviewed_by=@by, reviewed_at=@at WHERE client_id=@c AND status='review'", { by: staffId, at: this.now(), c: c.id });
      let acct = null;
      const has = this.db.get('SELECT 1 FROM trading_accounts WHERE client_id=@c AND is_demo=0', { c: c.id });
      if (!has && data.accountChoice) acct = this.createAccount(this.get(c.id), data.accountChoice, { skipChecks: true });
      this.db.run("UPDATE cases SET status='resolved', resolved_at=@at, resolved_by=@by, resolution='approved' WHERE client_id=@c AND kind='kyc' AND status='open'", { at: this.now(), by: staffId, c: c.id });
      this.app.funnel(c.id, 'approved');
      this.advance(this.get(c.id), 9);
      this.app.audit.record({ actor: staffId, role: staffId ? role : 'system', action: 'client.approved', targetType: 'client', targetId: c.id, after: { mode, account: acct && acct.login } });
      this.app.notifier.notify(c.user_id, 'kyc', T('Your account is approved', 'تمت الموافقة على حسابك'),
        T(acct ? `Welcome to ZeroSevenMarkets. Your live account ${acct.login} is ready. Make your first deposit to start trading.` : 'Your profile is verified.',
          acct ? `مرحباً بك في ZeroSevenMarkets. حسابك الحقيقي ${acct.login} جاهز. قم بأول إيداع لبدء التداول.` : 'تم التحقق من ملفك.'));
      return { approved: true, account: acct };
    });
  }
  reject(clientId, staffId, reason, role) {
    const c = this.get(clientId);
    this.db.run("UPDATE clients SET kyc_status='rejected' WHERE id=@id", { id: c.id });
    this.db.run("UPDATE cases SET status='resolved', resolved_at=@at, resolved_by=@by, resolution=@r WHERE client_id=@c AND kind='kyc' AND status='open'", { at: this.now(), by: staffId, r: 'rejected: ' + reason, c: c.id });
    this.app.audit.record({ actor: staffId, role, action: 'client.rejected', targetType: 'client', targetId: c.id, after: { reason } });
    this.app.notifier.notify(c.user_id, 'kyc', T('Application not approved', 'لم تتم الموافقة على الطلب'), T('We could not approve your application. Contact support for details.', 'لم نتمكن من الموافقة على طلبك. تواصل مع الدعم لمزيد من التفاصيل.'));
  }
  requestInfo(clientId, staffId, message, role) {
    const c = this.get(clientId);
    this.db.run("UPDATE clients SET kyc_status='info_requested' WHERE id=@id", { id: c.id });
    this.app.audit.record({ actor: staffId, role, action: 'client.info_requested', targetType: 'client', targetId: c.id, after: { message } });
    this.app.notifier.notify(c.user_id, 'kyc', T('More information needed', 'نحتاج إلى معلومات إضافية'), T(message, message));
  }

  // ---- trading accounts (ACC-01, ACC-05) ----
  createAccount(client, choice, { skipChecks = false, demo = false } = {}) {
    const cfg = this.app.config;
    if (!demo) {
      if (!skipChecks && client.kyc_status !== 'approved') throw new HttpError(422, 'KYC_REQUIRED');
      const n = this.db.get('SELECT COUNT(*) n FROM trading_accounts WHERE client_id=@c AND is_demo=0', { c: client.id }).n;
      if (n >= cfg.maxLiveAccountsPerProfile) throw new HttpError(422, 'MAX_ACCOUNTS', null, { max: cfg.maxLiveAccountsPerProfile });
      choice = this.validateAccountChoice(client, choice);
      if (choice.type === 'islamic' && !client.islamic_declared_at) this.db.run('UPDATE clients SET islamic_declared_at=@at WHERE id=@id', { at: this.now(), id: client.id });
    }
    const group = demo ? 'demo' : choice.type === 'islamic' ? `islamic_${choice.pricing}` : choice.type;
    const now = this.now();
    return this.db.tx(() => {
      const r = this.db.run(`INSERT INTO trading_accounts(client_id, type, pricing_group, currency, is_demo, max_leverage, created_at, last_activity_at, equity_tier_lev)
        VALUES(@c,@t,@g,@cur,@d,@l,@now,@now,500)`, { c: client.id, t: demo ? 'demo' : choice.type, g: group, cur: demo ? 'USD' : choice.currency, d: demo, l: choice.maxLeverage || 500, now });
      const id = Number(r.lastInsertRowid);
      const login = (demo ? 9000000 : 7000000) + id;
      this.db.run('UPDATE trading_accounts SET login=@l WHERE id=@id', { l: login, id });
      const row = this.db.get('SELECT * FROM trading_accounts WHERE id=@id', { id });
      this.app.engine.addAccount(row);
      if (demo) this.app.ledger.post({ kind: 'demo_funding', refType: 'account', refId: id, lines: [
        { account: 'client:' + id, currency: 'USD', amount: toCents(cfg.demoVirtualFunds) }, { account: 'demo:funding', currency: 'USD', amount: -toCents(cfg.demoVirtualFunds) }] });
      this.app.audit.record({ actor: client.user_id, role: 'client', action: 'account.created', targetType: 'account', targetId: id, after: { login, type: row.type, currency: row.currency } });
      return row;
    });
  }
  // Instant demo (SRV-08): email only, under a minute.
  createDemo({ email, name, phone, country, lang = 'en' }) {
    country = String(country || 'AE').toUpperCase();
    if (this.app.config.restrictedCountries.includes(country)) throw new HttpError(422, 'RESTRICTED_COUNTRY');
    return this.db.tx(() => {
      const [first, ...rest] = String(name || 'Demo Trader').trim().split(' ');
      const userId = this.app.auth.createUser({ role: 'client', email, phone, name: name || 'Demo Trader', password: null, lang, isDemo: true });
      const r = this.db.run(`INSERT INTO clients(user_id, first_name, last_name, country, created_at, status, demo_only, channel) VALUES(@u,@f,@l,@c,@at,'demo',1,'demo')`,
        { u: userId, f: first, l: rest.join(' ') || '-', c: country, at: this.now() });
      const client = this.get(Number(r.lastInsertRowid));
      const acct = this.createAccount(client, { maxLeverage: 500 }, { demo: true });
      return { userId, clientId: client.id, account: acct };
    });
  }
  setLeverage(acctId, client, lev) {
    if (!this.app.config.leverage.clientChoices.includes(+lev)) throw new HttpError(422, 'INVALID_LEVERAGE');
    const a = this.app.engine.accounts.get(+acctId); if (!a || a.clientId !== client.id) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
    const from = a.maxLeverage;
    a.maxLeverage = +lev;
    this.db.run('UPDATE trading_accounts SET max_leverage=@l WHERE id=@id', { l: +lev, id: a.id });
    this.db.run('INSERT INTO leverage_changes(account_id, kind, from_lev, to_lev, at, note) VALUES(@a,@k,@f,@t,@at,@n)', { a: a.id, k: 'client_choice', f: from, t: +lev, at: this.now(), n: 'applies to new positions' });
    return { accountId: a.id, maxLeverage: a.maxLeverage };
  }
  // Internal transfer between own accounts (ACC-04)
  transfer(client, { fromId, toId, amount, idemKey }) {
    const eng = this.app.engine;
    const a = eng.accounts.get(+fromId), b = eng.accounts.get(+toId);
    if (!a || !b || a.clientId !== client.id || b.clientId !== client.id || a.isDemo || b.isDemo || a.id === b.id) throw new HttpError(422, 'INVALID_ACCOUNTS');
    if (a.currency !== b.currency) throw new HttpError(422, 'CURRENCY_MISMATCH');
    const cents = toCents(+amount);
    if (!(cents > 0)) throw new HttpError(422, 'INVALID_AMOUNT');
    if (!idemKey) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED');
    const dup = this.db.get('SELECT * FROM transactions WHERE idem_key=@k', { k: 'tr:' + idemKey });
    if (dup) return { transaction: dup, duplicate: true };
    const st = eng.state(a);
    const frozen = this.get(client.id).frozen_cents / 100;
    if (cents / 100 > st.freeMargin - frozen + 1e-9 || cents / 100 > st.balance) throw new HttpError(422, 'INSUFFICIENT_FREE_MARGIN');
    if (st.usedMargin > 0 && ((st.equity - cents / 100) / st.usedMargin) * 100 < this.app.config.internalTransferMinMarginLevel) throw new HttpError(422, 'MARGIN_LEVEL_BELOW_150');
    return this.db.tx(() => {
      const r = this.db.run(`INSERT INTO transactions(uid, client_id, account_id, to_account_id, direction, method, amount_cents, currency, status, created_at, updated_at, completed_at, idem_key, receipt_no)
        VALUES(@uid,@c,@a,@b,'transfer','internal',@m,@cur,'completed',@now,@now,@now,@k,@rc)`,
      { uid: C.token(9), c: client.id, a: a.id, b: b.id, m: cents, cur: a.currency, now: this.now(), k: 'tr:' + idemKey, rc: 'TR-' + Date.now().toString(36).toUpperCase() });
      const txId = Number(r.lastInsertRowid);
      const j = this.app.ledger.post({ kind: 'internal_transfer', refType: 'transaction', refId: txId, idemKey: 'tr:' + idemKey, lines: [
        { account: 'client:' + a.id, currency: a.currency, amount: -cents }, { account: 'client:' + b.id, currency: b.currency, amount: cents }] });
      this.db.run('UPDATE transactions SET journal_id=@j WHERE id=@id', { j: j.id, id: txId });
      return { transaction: this.db.get('SELECT * FROM transactions WHERE id=@id', { id: txId }) };
    });
  }

  status(clientId) {
    const c = this.get(clientId);
    const docs = this.db.all('SELECT id, kind, filename, status, vendor_result, vendor_reason, uploaded_at FROM documents WHERE client_id=@c ORDER BY id', { c: c.id });
    const cfg = this.app.settings.json('appropriateness');
    return {
      id: c.id, kind: c.account_kind, firstName: c.first_name, lastName: c.last_name, country: c.country, step: c.onboarding_step,
      emailVerified: !!c.email_verified, phoneVerified: !!c.phone_verified, profileDone: !!c.dob, appropStatus: c.approp_status,
      appropRetryAt: c.approp_status === 'failed' ? c.approp_failed_at + cfg.coolingOffHours * 3600000 : null,
      kycStatus: c.kyc_status, screening: c.screening_status, riskRating: c.risk_rating, status: c.status, docs,
      docsComplete: this.docsComplete(c), data: JSON.parse(c.onboarding_data || '{}'), accepted: this.app.acceptedCodes(c.user_id),
      riskAck: !!c.risk_ack_at, demoOnly: !!c.demo_only, partnerId: c.ib_partner_id, islamicDeclared: !!c.islamic_declared_at
    };
  }

  // Onboarding reminders (OAA-06): 24 h and 72 h after the client stops mid-journey.
  sendReminders() {
    const now = this.now(); let n = 0;
    const [h1, h2] = this.app.config.onboarding.reminderHours;
    const rows = this.db.all("SELECT c.*, u.email, u.phone FROM clients c JOIN users u ON u.id=c.user_id WHERE c.demo_only=0 AND c.kyc_status IN ('not_started','info_requested') AND c.reminders_sent < 2");
    for (const c of rows) {
      const idle = (now - (c.onboarding_saved_at || c.created_at)) / 3600000;
      const due = c.reminders_sent === 0 ? idle >= h1 : idle >= h2;
      if (!due) continue;
      const msg = T('Finish opening your account', 'أكمل فتح حسابك'); const body = T('You are a few steps away from trading. Your progress is saved for 30 days.', 'أنت على بُعد خطوات قليلة من التداول. تم حفظ تقدمك لمدة 30 يوماً.');
      this.app.notifier.notify(c.user_id, 'reminder', msg, body);
      this.app.notifier.outbox(c.user_id, 'email', c.email, msg.en, body.en);
      this.app.notifier.outbox(c.user_id, 'sms', c.phone, msg.en, body.en);
      this.db.run('UPDATE clients SET reminders_sent=reminders_sent+1 WHERE id=@id', { id: c.id });
      n++;
    }
    return n;
  }
}

module.exports = { Clients, screenName, QUESTIONS };
