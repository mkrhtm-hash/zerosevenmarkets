'use strict';
// Seeds staff users, partners (master IB + sub-IB), clients in different states, funding and trade history.
// Usage: npm run seed   (idempotent: skipped if staff already exist)
const path = require('node:path');
const crypto = require('node:crypto');
const { createApp } = require('../src/app');
const { QUESTIONS } = require('../src/domain/clients');

const STAFF_PW = 'Staff#2026zs';
const CLIENT_PW = 'Trader#2026';
// Known authenticator secrets for the demo (base32). Add them to any authenticator app, or use `npm run totp -- <email>`.
const SECRETS = {
  'admin@zsm.example': 'JBSWY3DPEHPK3PXPADMIN234', 'compliance@zsm.example': 'JBSWY3DPEHPK3PXPCOMPL234', 'mlro@zsm.example': 'JBSWY3DPEHPK3PXPMLROO234',
  'dealer@zsm.example': 'JBSWY3DPEHPK3PXPDEALR234', 'dealer2@zsm.example': 'JBSWY3DPEHPK3PXPDEALS234', 'finance@zsm.example': 'JBSWY3DPEHPK3PXPFINAN234',
  'finance2@zsm.example': 'JBSWY3DPEHPK3PXPFINAO234', 'partnerships@zsm.example': 'JBSWY3DPEHPK3PXPPARTN234', 'support@zsm.example': 'JBSWY3DPEHPK3PXPSUPPO234',
  'ib.master@zsm.example': 'JBSWY3DPEHPK3PXPIBMAS234', 'ib.sub@zsm.example': 'JBSWY3DPEHPK3PXPIBSUB234',
  'layla@client.example': 'JBSWY3DPEHPK3PXPLAYLA234', 'omar@client.example': 'JBSWY3DPEHPK3PXPOMARK234', 'fatima@client.example': 'JBSWY3DPEHPK3PXPFATIM234'
};

function seed(app, { log = console.log } = {}) {
  if (app.db.get("SELECT 1 FROM users WHERE email='admin@zsm.example'")) { log('Already seeded.'); return false; }
  const realNow = Date.now();
  const clock = app.clock;
  const H = 3600000, D = 86400000;
  clock.set(realNow - 8 * D);
  app.psp.delayMs = 0;

  // ---- staff ----
  const staff = [['admin', 'admin@zsm.example', 'Aisha Admin'], ['compliance', 'compliance@zsm.example', 'Karim Compliance'], ['mlro', 'mlro@zsm.example', 'Mona MLRO'],
    ['dealer', 'dealer@zsm.example', 'Daniel Dealer'], ['dealer', 'dealer2@zsm.example', 'Dina Dealer'], ['finance', 'finance@zsm.example', 'Faris Finance'],
    ['finance', 'finance2@zsm.example', 'Farah Finance'], ['partnerships', 'partnerships@zsm.example', 'Paul Partnerships'], ['support', 'support@zsm.example', 'Sara Support']];
  for (const [role, email, name] of staff) { const id = app.auth.createUser({ role, email, name, password: STAFF_PW }); app.auth.forceTotp(id, SECRETS[email]); }
  const staffOf = (email) => { const u = app.db.get('SELECT id, role FROM users WHERE email=@e', { e: email }); return { id: u.id, role: u.role }; };
  const compliance = staffOf('compliance@zsm.example'), finance = staffOf('finance@zsm.example');

  const fakeFile = (n = 4096) => crypto.randomBytes(n).toString('base64');

  // ---- partners ----
  const mkPartner = (email, name, company, parentCode) => {
    const uid = app.auth.createUser({ role: 'ib', email, name, password: CLIENT_PW, phone: '+97150000' + Math.floor(1000 + Math.random() * 8999) });
    app.auth.forceTotp(uid, SECRETS[email]);
    const p = app.ib.apply(uid, { kind: company ? 'corporate' : 'individual', companyName: company, country: 'AE', parentCode, acceptAgreement: true, website: 'https://partner.example' });
    app.clients.uploadDocument(null, { kind: 'partner_kyc', filename: 'trade-licence.pdf', mime: 'application/pdf', dataB64: fakeFile() }, p.id);
    return app.ib.approve(p.id, compliance);
  };
  const master = mkPartner('ib.master@zsm.example', 'Hassan Master', 'Gulf Traders Network LLC', null);
  const masterLink = app.db.get('SELECT code FROM referral_links WHERE partner_id=@p', { p: master.id }).code;
  const sub = mkPartner('ib.sub@zsm.example', 'Nadia Sub', null, masterLink);
  const subLink = app.ib.createLink(sub, 'instagram-dec');
  app.db.run('UPDATE partners SET overrides=@o WHERE id=@id', { o: JSON.stringify({ rawShare: 1 }), id: sub.id });

  // ---- clients ----
  const answers = Object.fromEntries(QUESTIONS.map((q) => [q.id, q.c]));
  const mkClient = ({ first, last, email, country, ref, type = 'standard', pricing, currency = 'USD', deposit, docFile = 'passport.jpg', submit = true, sof = 'employment', nationality }) => {
    const { clientId, userId } = app.clients.register({ firstName: first, lastName: last, email, phone: '+9715' + Math.floor(10000000 + Math.random() * 89999999), country, password: CLIENT_PW, acceptPrivacy: true, refCode: ref });
    app.db.run('UPDATE clients SET email_verified=1, phone_verified=1 WHERE id=@id', { id: clientId });
    app.funnel(clientId, 'verified');
    let c = app.clients.get(clientId);
    app.clients.saveProfile(c, { dob: '1988-04-12', address: '12 Marina Walk', city: 'Dubai', postcode: '00000', nationality: nationality || country, taxResidency: country, taxId: 'TIN-' + clientId + '-778899',
      employment: 'employed', incomeBand: '100k_250k', netWorthBand: '250k_500k', sourceOfFunds: sof, expectedActivity: '10k_50k' });
    app.clients.answerAppropriateness(app.clients.get(clientId), answers);
    c = app.clients.get(clientId);
    app.clients.uploadDocument(c, { kind: 'id', filename: docFile, mime: 'image/jpeg', dataB64: fakeFile(), idNumber: 'P' + (1234500 + clientId), expiresOn: '2031-01-01' });
    app.clients.uploadDocument(c, { kind: 'poa', filename: 'utility-bill.pdf', mime: 'application/pdf', dataB64: fakeFile(), issuedOn: new Date(clock.now() - 20 * D).toISOString().slice(0, 10) });
    app.clients.chooseAccount(app.clients.get(clientId), { type, pricing, currency, maxLeverage: 500, islamicDeclaration: type === 'islamic' });
    app.clients.acceptAgreements(app.clients.get(clientId), ['client_agreement', 'risk_disclosure', 'execution_policy'], '127.0.0.1');
    if (submit) app.clients.submit(app.clients.get(clientId));
    if (SECRETS[email]) app.auth.forceTotp(userId, SECRETS[email]);
    app.db.run('UPDATE clients SET risk_ack_at=@t WHERE id=@id', { t: clock.now(), id: clientId });
    c = app.clients.get(clientId);
    const acct = app.db.get('SELECT * FROM trading_accounts WHERE client_id=@c AND is_demo=0', { c: clientId });
    if (acct && deposit) {
      const dep = app.payments.initiateDeposit(c, { accountId: acct.id, method: 'card', amount: deposit, idemKey: 'seed-dep-' + clientId });
      app.psp.processCard(dep.transaction.uid, { pan: '4242424242424242', exp: '12/29', cvv: '123', holder: `${first} ${last}` }, 0);
    }
    return { clientId, userId, acct };
  };
  const layla = mkClient({ first: 'Layla', last: 'Haddad', email: 'layla@client.example', country: 'AE', ref: subLink.code, deposit: 5000 });
  const omar = mkClient({ first: 'Omar', last: 'Khalid', email: 'omar@client.example', country: 'SA', ref: masterLink, type: 'raw', deposit: 20000 });
  const fatima = mkClient({ first: 'Fatima', last: 'Al-Sayed', email: 'fatima@client.example', country: 'KW', ref: subLink.code, type: 'islamic', pricing: 'standard', currency: 'AED', deposit: 15000 });
  mkClient({ first: 'Youssef', last: 'Nasser', email: 'youssef@client.example', country: 'JO', ref: subLink.code, docFile: 'passport-blurry.jpg' }); // referred: image quality
  mkClient({ first: 'Omar', last: 'Minister', email: 'pep@client.example', country: 'QA', sof: 'inheritance' }); // PEP match -> high risk, EDD
  // an incomplete applicant (for funnel and reminders)
  app.clients.register({ firstName: 'Rania', lastName: 'Saleh', email: 'rania@client.example', phone: '+201000000000', country: 'EG', password: CLIENT_PW, acceptPrivacy: true, refCode: subLink.code });

  // ---- trade history over the last week (hold > 2 minutes so rebates apply; one short trade excluded) ----
  const trader = (c) => ({ userId: c.userId, role: 'client', twofa: true });
  const fresh = (sym) => { const q = app.prices.get(sym); app.onTick(sym, q.bid, q.ask, clock.now()); };
  const order = (c, o) => { fresh(o.symbol); return app.engine.placeOrder({ accountId: c.acct.id, ...o }, trader(c)); };
  const close = (c, pos, key) => { fresh(pos.symbol); return app.engine.closePosition({ accountId: c.acct.id, positionId: pos.id, clientKey: key }, trader(c)); };
  const move = (sym, pct) => { const q = app.prices.get(sym); app.onTick(sym, q.bid * (1 + pct), q.ask * (1 + pct), clock.now()); };
  let k = 0;
  const plan = [[layla, 'EURUSD', 'buy', 1], [layla, 'XAUUSD', 'sell', 0.2], [omar, 'US500', 'buy', 2], [omar, 'GBPUSD', 'sell', 3], [fatima, 'EURUSD', 'buy', 0.5], [omar, 'UKOIL', 'buy', 1]];
  for (let day = 6; day >= 1; day--) {
    clock.set(realNow - day * D + 9 * H);
    for (const [c, sym, side, vol] of plan) {
      const o = order(c, { symbol: sym, side, volume: vol, clientKey: `seed-${++k}-${sym}` });
      clock.advance(5 * 60000 + k * 1000);
      move(sym, (Math.random() - 0.45) * 0.004);
      close(c, o.position, `seed-close-${k}`);
    }
    app.ib.postDaily(clock.now() + 1);
  }
  // one scalp under 2 minutes (rebate excluded, IB-07)
  const sc = order(layla, { symbol: 'EURUSD', side: 'buy', volume: 1, clientKey: 'seed-scalp' });
  clock.advance(40000);
  close(layla, sc.position, 'seed-scalp-close');

  // open positions for the dealing desk (and an Islamic position held overnight: swap waived)
  clock.set(realNow - 2 * D);
  order(fatima, { symbol: 'USDJPY', side: 'sell', volume: 1, clientKey: 'seed-open-f1' });
  clock.set(realNow - 1 * D);
  app.engine.chargeSwaps(clock.now());
  clock.set(realNow - 2 * H);
  order(layla, { symbol: 'XAUUSD', side: 'buy', volume: 0.5, sl: +(app.prices.get('XAUUSD').bid * 0.97).toFixed(2), clientKey: 'seed-open-l1' });
  order(omar, { symbol: 'EURUSD', side: 'buy', volume: 8, clientKey: 'seed-open-o1' });
  order(omar, { symbol: 'US500', side: 'sell', volume: 3, clientKey: 'seed-open-o2' });
  order(omar, { symbol: 'EURUSD', side: 'buy', type: 'limit', price: +(app.prices.get('EURUSD').ask - 0.003).toFixed(5), volume: 2, clientKey: 'seed-pend-o1' });

  // ---- a withdrawal awaiting Finance approval, and an e-wallet deposit from a third party (held) ----
  clock.set(realNow - 3 * H);
  const lc = app.clients.get(layla.clientId);
  app.payments.requestWithdrawal(lc, { accountId: layla.acct.id, amount: 250, idemKey: 'seed-wd-1' });
  const ew = app.payments.initiateDeposit(app.clients.get(omar.clientId), { accountId: omar.acct.id, method: 'skrill', amount: 1500, idemKey: 'seed-ew-1' });
  app.psp.ewallet(ew.transaction.uid, 'skrill', { email: 'brother@wallet.example', payerName: 'Ahmed Khalid' }, 0);

  // ---- a complaint and a support ticket ----
  const lu = app.auth.user(layla.userId);
  app.compliance.fileComplaint(lu, lc, { subject: 'Slippage on gold stop loss', details: 'My stop loss on XAU/USD filled 30 cents worse than my level during the news.' });
  const t = app.db.run("INSERT INTO tickets(user_id, subject, channel, lang, created_at) VALUES(@u,'How do I change leverage?','portal','en',@at)", { u: layla.userId, at: clock.now() });
  app.db.run('INSERT INTO ticket_messages(ticket_id, author_id, staff, body, at) VALUES(@t,@u,0,@b,@at)', { t: Number(t.lastInsertRowid), u: layla.userId, b: 'Can I lower my maximum leverage to 1:100?', at: clock.now() });

  // ---- daily processes ----
  clock.release();
  app.ib.postDaily(Date.now() - 60000);
  app.payments.settle();
  app.payments.reconcile();
  app.saveMids();
  log('Seed complete.');
  return true;
}

function printCredentials(log = console.log) {
  log('\nDemo credentials (password for staff: ' + STAFF_PW + ', clients/IBs: ' + CLIENT_PW + ')');
  log('Two-step login codes: npm run totp -- <email>   (or the dev helper on the login page)\n');
  for (const e of Object.keys(SECRETS)) log('  ' + e.padEnd(28) + ' authenticator secret ' + SECRETS[e]);
  log('');
}

if (require.main === module) {
  const app = createApp({ alwaysOpen: true, noJobs: true, quiet: true });
  seed(app);
  printCredentials();
  app.stop();
  setTimeout(() => process.exit(0), 300);
}

module.exports = { seed, printCredentials, SECRETS, STAFF_PW, CLIENT_PW };
