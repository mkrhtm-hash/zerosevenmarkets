// Public website (section 5): Regulation, Services, Account Types, Platform, Products, Dynamic Leverage,
// Partnership, About, Contact, Legal, calendar, analysis, education, calculators.
import { S, t, L, ln, html, raw, esc, api, fmt, toast, act, formData, route, onLeave, $, $$, table, badge, go, query, errMsg, reasonText } from './core.js';

let instCache = null;
export async function instruments(force) { if (!instCache || force) instCache = await api('/api/public/instruments'); return instCache; }
const CLASS = { fx: 'Forex', index: 'Indices', bullion: 'Bullion', energy: 'Energies' };
const CAT = { major: 'Majors', minor: 'Minors', exotic: 'Exotics', index: 'Indices', bullion: 'Bullion', energy: 'Energies' };
const pageH = (title, sub) => html`<div class="page-h"><div class="wrap"><h1>${title}</h1>${sub ? html`<p>${sub}</p>` : ''}</div></div>`;
const levTxt = (n) => `1:${n}`;

// ---------- home ----------
route('/', async () => {
  const list = await instruments().catch(() => []);
  const show = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'US500', 'USTEC', 'UKOIL', 'GER40'].map((s) => list.find((i) => i.symbol === s)).filter(Boolean);
  const v = html`
  <section class="hero"><div class="wrap">
    <h1>${t('Trade forex, gold, indices and energies with a regulated broker')}</h1>
    <p class="lead">${t('Tight pricing, fast execution, swap-free Islamic accounts and support in Arabic and English. Authorised and regulated by the Financial Services Commission, Mauritius.')}</p>
    <div class="row"><a class="btn gold" href="#/open-account">${t('Open an Account')}</a><a class="btn ghost" href="#/open-account?demo=1">${t('Try a free demo')}</a></div>
    <div class="ticker" aria-label="${t('Live prices')}">${show.map((i) => html`<div class="tick" data-sym="${i.symbol}"><b>${i.display}</b><span class="px">${i.bid != null ? fmt.px(i.bid, i.digits) : '–'}</span> <span class="ch small"></span></div>`)}</div>
  </div></section>
  <section class="sec"><div class="wrap grid4">
    ${[['🛡️', 'Regulated and segregated', 'Client money is held in segregated accounts and reconciled every day. Negative balance protection on every retail account.'],
      ['⚡', 'Fast, fair execution', 'Market execution with no dealer intervention, published best-execution reports and slippage both ways.'],
      ['🌙', 'Islamic accounts', 'Swap-free accounts with no hidden fees in place of swaps, on Standard or Raw pricing.'],
      ['🌐', 'Arabic and English', 'Website, platform, documents and support in both languages, with local GCC and MENA funding options.']]
      .map(([ic, h, p]) => html`<div class="feature"><div class="ic" aria-hidden="true">${ic}</div><h3>${t(h)}</h3><p class="muted">${t(p)}</p></div>`)}
  </div></section>
  <section class="sec alt"><div class="wrap"><h2>${t('Choose your account')}</h2>${accountCards()}</div></section>
  <section class="sec"><div class="wrap grid2">
    <div class="card"><h3>${t('Dynamic leverage up to 1:500')}</h3><p>${t('Leverage adjusts to your position size, account equity and market conditions, so the risk on large positions and during major news stays controlled.')}</p><a href="#/leverage">${t('How dynamic leverage works')} →</a></div>
    <div class="card"><h3>${t('Become a partner')}</h3><p>${t('Earn up to USD 10 per lot on the trading of the clients you introduce, with daily commission posting and a transparent partner portal.')}</p><a href="#/partnership">${t('Partnership programme')} →</a></div>
  </div></section>`;
  return v;
});
// live ticker on the home page
function liveTicker(root) {
  const fn = () => { for (const el of $$('.tick', root)) { const p = S.prices.get(el.dataset.sym); if (!p) continue; const inst = (instCache || []).find((i) => i.symbol === el.dataset.sym); const d = inst ? inst.digits : 5;
    el.querySelector('.px').textContent = fmt.px(p.bid, d); if (inst && inst.dayOpen) { const ch = ((p.bid - inst.dayOpen) / inst.dayOpen) * 100; const c = el.querySelector('.ch'); c.textContent = (ch >= 0 ? '+' : '') + ch.toFixed(2) + '%'; c.className = 'ch small ' + (ch >= 0 ? 'up' : 'dn'); } } };
  S.priceSubs.add(fn); onLeave(() => S.priceSubs.delete(fn)); fn();
}
export function accountCards() {
  const c = S.cfg;
  const rows = [
    { k: 'standard', name: 'Standard', min: c?.accountTypes.standard.minDeposit, spread: t('from 1.2 pips'), comm: t('None'), who: t('Beginners and most traders') },
    { k: 'raw', name: 'Raw', min: c?.accountTypes.raw.minDeposit, spread: t('from 0.0 pips'), comm: t('USD 3.50 per lot per side'), who: t('Active traders and scalpers') },
    { k: 'islamic', name: 'Islamic', min: c?.accountTypes.islamic.minDeposit, spread: t('Standard or Raw pricing'), comm: t('As Standard or Raw'), who: t('Clients who need swap-free trading') },
    { k: 'demo', name: 'Demo', min: null, spread: t('Same as live'), comm: t('Same as live'), who: t('Practice without risk') }
  ];
  return html`<div class="grid4">${rows.map((r) => html`<div class="card acct-card"><h3>${t(r.name)}</h3>
    <div class="big">${r.min == null ? t('USD 10,000 virtual') : 'USD ' + r.min}</div><div class="small muted">${r.min == null ? t('virtual funds') : t('minimum first deposit')}</div>
    <ul class="small"><li>${t('Spread')}: ${r.spread}</li><li>${t('Commission')}: ${r.comm}</li><li>${t('Leverage')}: ${t('dynamic, up to 1:500')}</li><li>${t('Base currencies')}: ${r.k === 'demo' ? 'USD' : 'USD, EUR, AED'}</li><li>${r.who}</li></ul>
    <a class="btn ${r.k === 'demo' ? 'ghost' : 'gold'} sm block" href="${r.k === 'demo' ? '#/open-account?demo=1' : '#/open-account'}">${r.k === 'demo' ? t('Open a demo') : t('Open an Account')}</a></div>`)}</div>`;
}

// ---------- regulation ----------
route('/regulation', () => {
  const e = S.cfg.entity;
  return html`${pageH(t('Regulation'), t('How ZeroSevenMarkets is licensed and how your money is protected.'))}
  <section class="sec"><div class="wrap grid2">
    <div class="card"><h3>${t('Our licence')}</h3><table class="tbl">
      <tr><th>${t('Legal entity')}</th><td>${e.legalName}</td></tr><tr><th>${t('Regulator')}</th><td>${L(e.regulator)}</td></tr>
      <tr><th>${t('Licence type')}</th><td>${L(e.licenceType)}</td></tr><tr><th>${t('Licence number')}</th><td>${e.licenceNo}</td></tr>
      <tr><th>${t('Law')}</th><td>${L(e.law)}</td></tr><tr><th>${t('Registered address')}</th><td>${L(e.address)}</td></tr></table>
      <p class="small muted" style="margin-top:12px">${t('You can check our licence on the public register of the Financial Services Commission, Mauritius.')}</p></div>
    <div class="stack">
      <div class="card"><h3>${t('Segregated client money')}</h3><p>${t('Client money is kept in segregated bank accounts, separate from company money, and reconciled every business day. Any difference is investigated and reported the same day.')}</p></div>
      <div class="card"><h3>${t('Negative balance protection')}</h3><p>${t('As a retail client you cannot lose more than the money in your account. If a fast market takes your balance below zero, we reset it to zero.')}</p></div>
      <div class="card"><h3>${t('Margin call and stop-out')}</h3><p>${t('We warn you when your margin level falls to {mc}%. At {so}% we close positions, starting with the largest loss, to protect your account.', { mc: S.cfg.marginCall, so: S.cfg.stopOut })}</p></div>
    </div>
  </div>
  <div class="wrap"><div class="card"><h3>${t('Who we do not serve')}</h3><p>${t('We do not open accounts for residents of the USA, Iran, North Korea, Myanmar, Syria or Cuba, or for anyone under 18. We serve retail clients only.')}</p>
    <p>${t('Complaints that we cannot resolve may be referred to the {o}.', { o: L(e.ombudsperson) })} <a href="#/legal/complaints">${t('Complaints Policy')}</a></p></div></div></section>`;
});

// ---------- services ----------
route('/services', () => html`${pageH(t('Services'), t('Everything you need to trade, in one regulated place.'))}
  <section class="sec"><div class="wrap grid3">
  ${[['Client portal', 'Open accounts, deposit and withdraw, transfer between accounts, download statements and manage security.', '#/portal'],
    ['ZeroSeven Trader', 'Our web trading platform with live prices, advanced charts, one-click trading and full risk details before every order.', '#/platform'],
    ['Economic calendar', 'Upcoming market-moving events, with the dates when leverage is reduced around high-impact news.', '#/calendar'],
    ['Market analysis', 'Daily technical and fundamental commentary in English and Arabic.', '#/analysis'],
    ['Trading calculators', 'Margin, pip value, swap and profit calculators that use the same formulas as the platform.', '#/tools'],
    ['Education', 'Courses and articles for beginners and experienced traders, including a guide to Islamic accounts.', '#/education'],
    ['Support', 'Live chat, e-mail and phone support in Arabic and English during trading hours.', '#/contact'],
    ['Partnership', 'Introducing broker programme with multi-level rebates and a partner portal.', '#/partnership'],
    ['Demo account', 'Practise with USD 10,000 of virtual money. Opens in under a minute.', '#/open-account?demo=1']]
    .map(([h, p, href]) => html`<a class="feature" href="${href}" style="color:inherit"><h3>${t(h)}</h3><p class="muted">${t(p)}</p></a>`)}
  </div></section>`);

// ---------- account types ----------
route('/account-types', () => {
  const g = S.cfg.groups;
  return html`${pageH(t('Account Types'), t('Standard, Raw and Islamic live accounts, plus a free demo. All live accounts get negative balance protection.'))}
  <section class="sec"><div class="wrap">${accountCards()}</div></section>
  <section class="sec alt"><div class="wrap"><h2>${t('Compare accounts')}</h2>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>${t('Standard')}</th><th>${t('Raw')}</th><th>${t('Islamic')}</th><th>${t('Demo')}</th></tr></thead><tbody>
      <tr><td>${t('Minimum first deposit')}</td><td>USD 100</td><td>USD 500</td><td>USD 100</td><td>${t('None')}</td></tr>
      <tr><td>${t('Typical EUR/USD spread')}</td><td>1.2 ${t('pips')}</td><td>0.0–0.2 ${t('pips')}</td><td>${t('As Standard or Raw')}</td><td>${t('Same as live')}</td></tr>
      <tr><td>${t('Commission')}</td><td>${t('None')}</td><td>USD ${g.raw.commission} ${t('per lot per side')}</td><td>${t('As Standard or Raw')}</td><td>${t('Same as live')}</td></tr>
      <tr><td>${t('Overnight swaps')}</td><td>${t('Yes')}</td><td>${t('Yes')}</td><td>${t('No (swap-free)')}</td><td>${t('Yes')}</td></tr>
      <tr><td>${t('Maximum leverage')}</td><td>1:500 ${t('dynamic')}</td><td>1:500 ${t('dynamic')}</td><td>1:500 ${t('dynamic')}</td><td>1:500 ${t('dynamic')}</td></tr>
      <tr><td>${t('Base currency')}</td><td>USD, EUR, AED</td><td>USD, EUR, AED</td><td>USD, EUR, AED</td><td>USD</td></tr>
      <tr><td>${t('Margin call / stop-out')}</td><td colspan="4">${S.cfg.marginCall}% / ${S.cfg.stopOut}%</td></tr>
      <tr><td>${t('Minimum trade size')}</td><td colspan="4">0.01 ${t('lot')}</td></tr>
    </tbody></table></div>
    <div class="note" style="margin-top:16px"><b>${t('Islamic accounts')}:</b> ${t('No swap is charged or paid on positions held overnight, and no fee is charged in place of a swap. You confirm that you need a swap-free account for religious reasons. We monitor for misuse, for example holding large carry trades for long periods.')}</div>
    <p class="small muted" style="margin-top:12px">${t('You can hold up to 5 live accounts under one profile, choose a lower maximum leverage for any account, and move money between your accounts with the same currency.')}</p>
  </div></section>`;
});

// ---------- trading platform ----------
route('/platform', () => html`${pageH(t('ZeroSeven Trader'), t('A fast web platform that works on desktop, tablet and phone, in Arabic and English. Nothing to install.'))}
  <section class="sec"><div class="wrap grid3">
  ${[['Live prices', 'Streaming quotes with market watch, favourites, search and grouping by asset class.'],
    ['Advanced charts', '9 timeframes from 1 minute to 1 month, over 30 indicators, drawing tools and saved layouts.'],
    ['Order types', 'Market, limit and stop orders, stop loss, take profit, trailing stop, partial close and one-click trading.'],
    ['See the cost first', 'Before each order you see the margin, the effective leverage for that order, the spread, commission and overnight swap.'],
    ['Risk tools', 'A live margin level bar, margin call warnings and price alerts that reach you in under 2 seconds.'],
    ['Secure', 'Two-factor authentication on every new device, automatic logout after 30 minutes idle, and device management.']]
    .map(([h, p]) => html`<div class="feature"><h3>${t(h)}</h3><p class="muted">${t(p)}</p></div>`)}
  </div><div class="wrap row" style="margin-top:20px"><a class="btn gold" href="#/trader">${t('Launch ZeroSeven Trader')}</a><a class="btn ghost" href="#/open-account?demo=1">${t('Try it on a demo')}</a></div></section>`);

// ---------- products & contract specifications (PRD-01..06) ----------
route('/products', async () => {
  const list = await instruments();
  const cls = query().c || 'fx';
  const rows = list.filter((i) => i.assetClass === cls);
  return html`${pageH(t('Products'), t('Forex majors, minors and exotics, global stock indices, gold and silver, and oil and natural gas. Full contract specifications below.'))}
  <section class="sec"><div class="wrap">
    <div class="tabs">${Object.entries(CLASS).map(([k, v]) => html`<a href="#/products?c=${k}" class="${k === cls ? 'on' : ''}">${t(v)} (${list.filter((i) => i.assetClass === k).length})</a>`)}</div>
    ${table([
      { label: t('Symbol'), render: (i) => html`<b>${i.display}</b>${i.isFutures ? html` <span class="badge warn">${t('futures')}</span>` : ''}` },
      { label: t('Instrument'), render: (i) => ln(i, 'name') },
      { label: t('Contract size'), num: 1, render: (i) => fmt.num(i.contractSize, 0) },
      { label: t('Digits'), num: 1, key: 'digits' },
      { label: t('Min / step lot'), num: 1, render: (i) => `${i.minLot} / ${i.lotStep}` },
      { label: t('Max leverage'), num: 1, render: (i) => levTxt(i.maxLeverage) },
      { label: t('Swap long / short (points)'), num: 1, render: (i) => `${i.swapLong} / ${i.swapShort}` },
      { label: t('Triple swap'), render: (i) => t(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i.tripleDay] || '') },
      { label: t('Trading hours (server time)'), render: (i) => hoursText(i) },
      { label: t('Expiry'), render: (i) => i.expiry || '–' }
    ], rows)}
    <p class="small muted" style="margin-top:12px">${t('Server time is UTC+2. Swap points are charged or paid at 17:00 New York time; the triple swap covers the weekend. Futures-based CFDs roll to the next contract before expiry, with a cash adjustment so your profit or loss is not affected.')}</p>
    <h3 style="margin-top:24px">${t('Holiday trading schedule')}</h3><div id="hol"></div>
  </div></section>`;
});
function hoursText(i) {
  const h = i.hours || {};
  if (h.type === 'fx' || i.assetClass === 'fx') return t('Mon 00:05 – Fri 23:55');
  if (h.sessions) return h.sessions.map((s) => s.join('–')).join(', ') + (h.days ? ` (${t('Mon–Fri')})` : '');
  return h.open && h.close ? `${h.open} – ${h.close}${h.break ? ` (${t('break')} ${h.break.join('–')})` : ''}` : '–';
}
async function mountHolidays() {
  const el = $('#hol'); if (!el) return;
  const h = await api('/api/public/holidays');
  const by = {}; for (const x of h) (by[x.date] = by[x.date] || []).push(x.display);
  el.innerHTML = table([{ label: t('Date'), key: 'date' }, { label: t('Closed instruments'), render: (r) => r.list.join(', ') }], Object.entries(by).map(([date, list]) => ({ date, list }))).s;
}

// ---------- dynamic leverage with calculator (LEV-01..08) ----------
route('/leverage', async () => {
  const lv = S.cfg.leverage; const w = lv.windows;
  const groupNames = { fx_major: 'FX majors', fx_minor: 'FX minors', fx_exotic: 'FX exotics', gold: 'Gold', silver: 'Silver', index: 'Indices', energy: 'Energies' };
  const tierRows = Object.entries(lv.exposureTiers).map(([g, tiers]) => html`<tr><td>${t(groupNames[g] || g)}</td>${tiers.map((x, i) => html`<td>${i === 0 ? '0' : tiers[i - 1].upTo}–${x.upTo ?? '∞'} ${t('lots')}: <b>${levTxt(x.lev)}</b></td>`)}${Array(4 - tiers.length).fill(raw('<td></td>'))}</tr>`);
  const list = await instruments();
  return html`${pageH(t('Dynamic Leverage'), t('Your leverage depends on the size of your position, the equity in your account and market conditions. The lowest of these limits applies.'))}
  <section class="sec"><div class="wrap grid2">
    <div class="card"><h3>${t('1. Position size (slice by slice)')}</h3>
      <p>${t('Your net position in each instrument, across all your live accounts, is split into slices. Each slice gets the leverage of its tier, so only the part above a tier limit gets lower leverage.')}</p>
      <div class="tbl-wrap"><table class="tbl small"><thead><tr><th>${t('Group')}</th><th>${t('Tier 1')}</th><th>${t('Tier 2')}</th><th>${t('Tier 3')}</th><th>${t('Tier 4')}</th></tr></thead><tbody>${tierRows}</tbody></table></div>
      <p class="small muted">${t('Example: buying 30 lots EUR/USD: the first 5 lots use 1:500, the next 15 lots use 1:200 and the last 10 lots use 1:100.')}</p></div>
    <div class="stack">
      <div class="card"><h3>${t('2. Account equity')}</h3><table class="tbl small">${lv.equityTiers.map((x, i) => html`<tr><td>${i === 0 ? 'USD 0' : 'USD ' + fmt.num(lv.equityTiers[i - 1].upTo, 0)} – ${x.upTo ? 'USD ' + fmt.num(x.upTo, 0) : t('and above')}</td><td><b>${levTxt(x.lev)}</b> ${t('maximum')}</td></tr>`)}</table>
        <p class="small muted">${t('When your equity moves to a lower-leverage tier, existing positions keep their leverage for 24 hours and we notify you first. New positions use the new tier straight away.')}</p></div>
      <div class="card"><h3>${t('3. Market conditions')}</h3><ul class="small">
        <li>${t('High-impact news: maximum {l} from {b} minutes before to {a} minutes after the release, for the affected instruments.', { l: levTxt(w.newsMaxLeverage), b: w.newsBeforeMin, a: w.newsAfterMin })}</li>
        <li>${t('Weekends: maximum {l} from {b} hours before Friday close to {a} hour after Monday open.', { l: levTxt(w.weekendMaxLeverage), b: w.weekendBeforeHours, a: w.weekendAfterHours })}</li>
        <li>${t('Public holidays: the same rule as weekends for the instruments that close.')}</li>
        <li>${t('Extreme volatility: Dealing can set a maximum of 1:100 for named instruments, with notice on the platform.')}</li></ul>
        <p class="small muted">${t('The platform warns you 60 minutes before a reduced-leverage window starts. The margin on open positions is recalculated when a window starts and ends.')}</p></div>
    </div>
  </div>
  <div class="wrap"><div class="card" id="calc"><h3>${t('Margin calculator')}</h3><p class="small muted">${t('Uses the same formulas as ZeroSeven Trader, so the result matches the platform to the cent.')}</p>${calcForm(list, 'margin')}<div id="calc-out"></div></div></div></section>`;
});
function calcForm(list, mode) {
  const opts = list.map((i) => html`<option value="${i.symbol}" ${i.symbol === 'EURUSD' ? 'selected' : ''}>${i.display}</option>`);
  return html`<form class="grid4" id="calc-f" autocomplete="off">
    <div class="f"><label>${t('Instrument')}</label><select name="symbol">${opts}</select></div>
    <div class="f"><label>${t('Direction')}</label><select name="side"><option value="buy">${t('Buy')}</option><option value="sell">${t('Sell')}</option></select></div>
    <div class="f"><label>${t('Volume (lots)')}</label><input name="volume" type="number" step="0.01" min="0.01" value="1"></div>
    <div class="f"><label>${t('Account currency')}</label><select name="currency"><option>USD</option><option>EUR</option><option>AED</option></select></div>
    <div class="f"><label>${t('Account type')}</label><select name="group"><option value="standard">${t('Standard')}</option><option value="raw">${t('Raw')}</option><option value="islamic_standard">${t('Islamic')}</option></select></div>
    <div class="f"><label>${t('Account equity')}</label><input name="equity" type="number" min="0" value="5000"></div>
    <div class="f"><label>${t('Lots already open (net, same direction)')}</label><input name="existingLots" type="number" step="0.01" value="0"></div>
    <div class="f"><label>${t('Open price (blank = live)')}</label><input name="price" type="number" step="any"></div>
    ${mode !== 'margin' ? html`<div class="f"><label>${t('Close price (for profit)')}</label><input name="closePrice" type="number" step="any"></div>` : ''}
    <div class="f" style="align-self:end"><button class="btn gold block">${t('Calculate')}</button></div></form>`;
}
function bindCalc(root) {
  const f = $('#calc-f', root); if (!f) return;
  const run = async (e) => {
    if (e) e.preventDefault();
    const b = formData(f); for (const k of ['price', 'closePrice', 'equity']) if (b[k] === '') delete b[k];
    try {
      const r = await api('/api/public/calc', { method: 'POST', body: b });
      $('#calc-out', root).innerHTML = html`<div class="grid4" style="margin-top:10px">
        <div><div class="kpi-l">${t('Required margin')}</div><div class="kpi">${fmt.money(r.margin, r.currency)}</div></div>
        <div><div class="kpi-l">${t('Effective leverage')}</div><div class="kpi">1:${fmt.num(r.effectiveLeverage, 0)}</div></div>
        <div><div class="kpi-l">${t('Pip value')}</div><div class="kpi">${fmt.money(r.pipValue, r.currency)}</div></div>
        <div><div class="kpi-l">${t('Swap per night')}</div><div class="kpi">${fmt.money(r.swapPerNight, r.currency)}</div></div>
        <div><div class="kpi-l">${t('Spread cost')}</div><div class="kpi">${fmt.money(r.spreadCost, r.currency)}</div></div>
        <div><div class="kpi-l">${t('Commission (round turn)')}</div><div class="kpi">${fmt.money(r.commission, r.currency)}</div></div>
        ${r.profit != null ? html`<div><div class="kpi-l">${t('Profit / loss')}</div><div class="kpi ${r.profit >= 0 ? 'pos' : 'neg'}">${fmt.money(r.profit, r.currency)}</div></div>` : ''}
      </div>
      ${table([{ label: t('Tier'), key: 'tier' }, { label: t('Lots in slice'), num: 1, render: (s) => fmt.num(s.lots, 2) }, { label: t('Leverage applied'), render: (s) => levTxt(s.lev) }], r.tiers || [])}
      ${r.windowReasons && r.windowReasons.length ? html`<div class="note warn">${t('Reduced leverage now')}: ${r.windowReasons.map(reasonText).join('; ')}</div>` : ''}
      ${r.limiting && r.limiting.length ? html`<p class="small muted">${t('Limited by')}: ${r.limiting.map((x) => t('limit:' + x)).join(', ')}</p>` : ''}`.s;
    } catch (err) { toast(errMsg(err), 'err'); }
  };
  f.addEventListener('submit', run); run();
}

// ---------- partnership (IB, section 13) ----------
route('/partnership', () => {
  const ib = S.cfg.ib; const r = ib.rates || {};
  return html`${pageH(t('Partnership'), t('Introduce clients to ZeroSevenMarkets and earn rebates on their trading, every day.'))}
  <section class="sec"><div class="wrap grid2">
    <div class="card"><h3>${t('Rebates per round-turn lot')}</h3><table class="tbl">
      <tr><td>${t('Forex')}</td><td class="num"><b>USD ${r.fx}</b></td></tr><tr><td>${t('Gold and silver')}</td><td class="num"><b>USD ${r.bullion}</b></td></tr>
      <tr><td>${t('Indices')}</td><td class="num"><b>USD ${r.index}</b></td></tr><tr><td>${t('Energies')}</td><td class="num"><b>USD ${r.energy}</b></td></tr></table>
      <ul class="small" style="margin-top:12px"><li>${t('Master IBs earn {p}% of the rebate generated by their sub-IBs, on top of their own clients.', { p: ib.tierSharePct ? ib.tierSharePct[1] : 25 })}</li>
      <li>${t('CPA option: USD {a} for each new client who deposits at least USD {d} and trades {l} lot within 30 days.', { a: ib.cpa?.amount ?? 300, d: ib.cpa?.minDepositUSD ?? 200, l: ib.cpa?.minLots ?? 1 })}</li>
      <li>${t('Raw accounts: share of commission up to USD {x} per lot.', { x: ib.rawShareMax })}</li>
      <li>${t('Commission is posted daily and can be withdrawn or moved to your trading account.')}</li>
      <li>${t('Trades closed within {s} seconds and wash trades do not earn commission.', { s: ib.minHoldSeconds })}</li></ul></div>
    <div class="card"><h3>${t('Partner portal')}</h3><p>${t('Track clicks, registrations, funded clients, lots and commission in real time. Create tracking links for each campaign, download approved marketing material in Arabic and English and get annual statements.')}</p>
      <p class="small muted">${t('All partners are checked by Compliance before activation and must use only approved marketing material that carries the risk warning. Partners cannot hold client money or trade for clients.')}</p>
      <div class="row"><a class="btn gold" href="#/partner/apply">${t('Apply to become a partner')}</a>${S.me && S.me.partner ? html`<a class="btn ghost" href="#/partner">${t('Partner portal')}</a>` : ''}</div></div>
  </div></section>`;
});

// ---------- about / contact ----------
route('/about', () => html`${pageH(t('About ZeroSevenMarkets'))}<section class="sec"><div class="wrap grid2">
  <div><p>${t('ZeroSevenMarkets Ltd is an online broker for forex and CFDs, licensed in Mauritius and built for traders in the Middle East and North Africa.')}</p>
    <p>${t('We focus on fair pricing, transparent costs and strong client protection: segregated client money, negative balance protection, and leverage that adjusts to risk.')}</p>
    <p>${t('Our team speaks Arabic and English, and every part of our service is available in both languages.')}</p></div>
  <div class="card"><h3>${t('Company details')}</h3><p>${S.cfg.entity.legalName}<br>${L(S.cfg.entity.address)}<br>${L(S.cfg.entity.regulator)}<br>${t('licence no.')} ${S.cfg.entity.licenceNo}</p></div></div></section>`);
route('/contact', () => html`${pageH(t('Contact us'), t('Support in Arabic and English, Monday to Friday, 24 hours.'))}<section class="sec"><div class="wrap grid2">
  <div class="card"><h3>${t('Send us a message')}</h3><form id="contact-f">
    <div class="f"><label for="cn">${t('Name')}</label><input id="cn" name="name" required></div>
    <div class="f"><label for="ce">${t('E-mail')}</label><input id="ce" name="email" type="email" required></div>
    <div class="f"><label for="cs">${t('Subject')}</label><input id="cs" name="subject"></div>
    <div class="f"><label for="cm">${t('Message')}</label><textarea id="cm" name="message" required></textarea></div>
    <button class="btn gold">${t('Send')}</button></form></div>
  <div class="card"><h3>${t('Other ways to reach us')}</h3><p>${t('E-mail')}: ${S.cfg.entity.supportEmail}<br>${t('Phone')}: <span dir="ltr">${S.cfg.entity.phone}</span><br>${t('Live chat: from the client portal')}</p>
    <p>${t('To make a complaint, see our')} <a href="#/legal/complaints">${t('Complaints Policy')}</a>.</p></div></div></section>`);

// ---------- legal (REG-03) ----------
route('/legal', async () => {
  const docs = await api('/api/public/legal');
  return html`${pageH(t('Legal documents'), t('The current version of each document. Previous versions are kept and available on request.'))}<section class="sec"><div class="wrap"><div class="card">
    ${table([{ label: t('Document'), render: (d) => html`<a href="#/legal/${d.code}">${ln(d, 'title')}</a>` }, { label: t('Version'), key: 'version' }, { label: t('Published'), render: (d) => fmt.date(d.published_at) }], docs)}</div></div></section>`;
});
route('/legal/:code', async ({ code }) => {
  const d = await api('/api/public/legal/' + encodeURIComponent(code));
  return html`${pageH(ln(d, 'title'), `${t('Version')} ${d.version} · ${t('Published')} ${fmt.date(d.published_at)}`)}<section class="sec"><div class="wrap"><div class="legal-doc">${ln(d, 'body')}</div>
  <p class="small muted" style="margin-top:12px">${t('Versions')}: ${d.versions.map((v) => `${v.version} (${fmt.date(v.published_at)})`).join(', ')}</p></div></section>`;
});

// ---------- economic calendar (SRV-04) ----------
route('/calendar', async () => {
  const { events, now } = await api('/api/public/calendar');
  const w = S.cfg.leverage.windows;
  return html`${pageH(t('Economic calendar'), t('High-impact events reduce maximum leverage to {l} from {b} minutes before to {a} minutes after the release on affected instruments.', { l: '1:' + w.newsMaxLeverage, b: w.newsBeforeMin, a: w.newsAfterMin }))}
  <section class="sec"><div class="wrap"><div class="card">${table([
    { label: t('Time'), render: (e) => html`<span class="${e.at < now ? 'muted' : ''}">${fmt.dt(e.at)}</span>` },
    { label: t('Currency'), key: 'ccy' }, { label: t('Event'), render: (e) => ln(e, 'title') },
    { label: t('Impact'), render: (e) => html`<span class="badge ${e.impact === 'high' ? 'bad' : e.impact === 'medium' ? 'warn' : ''}">${t(e.impact)}</span>` },
    { label: t('Forecast'), key: 'consensus' }, { label: t('Previous'), key: 'previous' },
    { label: t('Leverage'), render: (e) => (e.impact === 'high' ? html`<span class="small">${t('max')} 1:${w.newsMaxLeverage} ${e.ccy}</span>` : '–') }
  ], events)}</div></div></section>`;
});

// ---------- analysis and education (SRV-05, SRV-07) ----------
route('/analysis', async () => {
  const posts = await api('/api/public/content?kind=analysis');
  return html`${pageH(t('Market analysis'), t('For information only. This is not investment advice.'))}<section class="sec"><div class="wrap stack">
    ${posts.map((p) => html`<article class="card"><div class="small muted">${fmt.dt(p.at)}</div><h3>${ln(p, 'title')}</h3><p style="white-space:pre-wrap">${ln(p, 'body')}</p></article>`)}</div></section>`;
});
route('/education', async () => {
  const items = await api('/api/public/content?kind=education');
  const lvl = ['beginner', 'intermediate', 'advanced'];
  return html`${pageH(t('Education'), t('Learn at your own pace, from the basics of forex to risk management.'))}<section class="sec"><div class="wrap">
    ${lvl.map((l) => { const xs = items.filter((i) => i.level === l); return xs.length ? html`<h2>${t(l[0].toUpperCase() + l.slice(1))}</h2><div class="grid3" style="margin-bottom:24px">${xs.map((i) => html`<details class="card"><summary><b>${ln(i, 'title')}</b> <span class="badge">${t(i.kind.split(':')[1] || '')}</span></summary><p style="white-space:pre-wrap;margin-top:10px">${ln(i, 'body')}</p></details>`)}</div>` : ''; })}
  </div></section>`;
});

// ---------- calculators (SRV-06) ----------
route('/tools', async () => {
  const list = await instruments();
  return html`${pageH(t('Trading calculators'), t('Margin, pip value, swap and profit, calculated with the same formulas as the platform.'))}<section class="sec"><div class="wrap"><div class="card" id="calc">${calcForm(list, 'all')}<div id="calc-out"></div></div></div></section>`;
});

// mount hooks
export function mountSite(path, root) {
  if (path === '/') liveTicker(root);
  if (path === '/leverage' || path === '/tools') bindCalc(root);
  if (path === '/products') mountHolidays();
  if (path === '/contact') {
    const f = $('#contact-f', root);
    f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { const r = await api('/api/public/contact', { method: 'POST', body: { ...formData(f), lang: S.lang } }); f.reset(); toast(t('Thank you. Your reference is #{n}. We reply within one business day.', { n: r.ticket }), 'ok', 8000); }); };
  }
}
