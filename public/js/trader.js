// ZeroSeven Trader (section 9, PLT-01..17).
import { S, t, L, ln, html, raw, api, fmt, toast, act, route, go, query, $, $$, refreshMe, table, badge, errMsg, modal, uid, afterRender, onLeave, logo, signCls, confirmBox, reasonText, regFooterLine } from './core.js';
import { with2fa } from './account.js';
import { Chart, INDICATORS } from './chart.js';

const TFS = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1', 'MN1'];
const TF_SEC = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400, W1: 604800, MN1: 2592000 };
const GROUPS = [['fav', 'Favourites'], ['major', 'Forex majors'], ['minor', 'Forex minors'], ['exotic', 'Forex exotics'], ['index', 'Indices'], ['bullion', 'Bullion'], ['energy', 'Energies']];
let T = null; // trader state

route('/trader', async () => {
  if (!S.me) { go('#/login?next=' + encodeURIComponent('#/trader')); return; }
  if (!S.me.client) { go(S.me.user.staff ? '#/bo' : '#/partner'); return; }
  const boot = await api('/api/trader/bootstrap');
  if (!boot.accounts.length) return html`<div class="wrap" style="padding:40px"><div class="card"><h2>${t('No trading accounts yet')}</h2><p><a href="#/onboarding">${t('Continue your application')}</a> · <a href="#/portal">${t('Client portal')}</a></p></div></div>`;
  const q = query();
  const acct = boot.accounts.find((a) => a.id === +q.account) || boot.accounts.find((a) => a.id === boot.prefs.lastAccount) || boot.accounts.find((a) => !a.isDemo && a.status === 'active') || boot.accounts[0];
  const chartPref = boot.prefs.chart || {};
  T = { boot, acct, inst: new Map(boot.instruments.map((i) => [i.symbol, i])), favs: new Set(boot.prefs.favourites || []), symbol: q.symbol || chartPref.symbol || 'EURUSD', tf: chartPref.tf || 'M15',
    chartType: chartPref.type || 'candles', inds: chartPref.inds || [{ id: 'ema', params: { period: 50 } }, { id: 'rsi' }], drawings: chartPref.drawings || {}, side: 'buy', oneClick: !!boot.prefs.oneClick, state: null, tab: 'positions', collapsed: new Set(), search: '' };
  if (!T.inst.has(T.symbol)) T.symbol = 'EURUSD';
  return html`<div class="trader" id="trader">
    <div class="tbar">${logo()}
      <select id="t-acct" aria-label="${t('Account')}">${boot.accounts.map((a) => html`<option value="${a.id}" ${a.id === acct.id ? 'selected' : ''}>${a.isDemo ? t('DEMO') : t('LIVE')} ${a.login} · ${t(a.type)} · ${a.currency}</option>`)}</select>
      ${acct.isDemo ? html`<span class="badge warn">${t('Demo account: virtual money')}</span>` : html`<span class="badge ok">${t('Live account')}</span>`}
      <span class="sp"></span>
      <label class="row hide-m" style="gap:4px;font-weight:400;margin:0"><input type="checkbox" id="t-1c" ${T.oneClick ? 'checked' : ''}> ${t('One-click trading')}</label>
      <button class="tbtn hide-m" id="t-alerts">${t('Alerts')}</button>
      <a class="tbtn hide-m" href="#/portal/cashier?account=${acct.id}">${t('Deposit')}</a>
      <a class="tbtn" href="#/portal">${t('Portal')}</a>
      <button class="tbtn" data-lang="${S.lang === 'ar' ? 'en' : 'ar'}">${S.lang === 'ar' ? 'EN' : 'ع'}</button>
    </div>
    <div class="tmain" data-m="chart">
      <section class="panel mw" aria-label="${t('Market watch')}"><div class="panel-h"><input id="t-search" type="search" placeholder="${t('Search instruments')}" style="flex:1"></div><div class="panel-b" id="t-mw"></div></section>
      <section class="panel chartp" aria-label="${t('Chart')}"><div class="panel-h" id="t-ch-h"></div><div class="chart-wrap" id="t-chart"></div></section>
      <section class="panel ticket" aria-label="${t('Order ticket')}"><div class="panel-b" id="t-ticket"></div></section>
      <section class="panel bottom"><div class="panel-h"><div class="ttabs" id="t-tabs">${[['positions', 'Positions'], ['orders', 'Orders'], ['history', 'History'], ['alerts', 'Alerts']].map(([k, l]) => html`<button data-tab="${k}" class="${k === 'positions' ? 'on' : ''}">${t(l)} <span data-cnt="${k}"></span></button>`)}</div></div><div class="panel-b" id="t-bottom"></div></section>
    </div>
    <nav class="mtabs">${[['watch', 'Markets'], ['chart', 'Chart'], ['trade', 'Trade'], ['positions', 'Positions']].map(([k, l]) => html`<button data-m="${k}" class="${k === 'chart' ? 'on' : ''}">${t(l)}</button>`)}</nav>
    <div class="tfoot" id="t-foot"></div>
  </div>`;
}, { layout: 'app' });

afterRender.push(async (path, root) => {
  if (path !== '/trader' || !$('#trader', root)) return;
  const el = (id) => $('#' + id, root);
  el('t-acct').onchange = (e) => { api('/api/prefs/lastAccount', { method: 'PUT', body: { value: +e.target.value } }).catch(() => {}); go(`#/trader?account=${e.target.value}&symbol=${T.symbol}`); };
  el('t-1c').onchange = (e) => { T.oneClick = e.target.checked; api('/api/prefs/oneClick', { method: 'PUT', body: { value: T.oneClick } }).catch(() => {}); renderTicket(); };
  el('t-alerts').onclick = () => alertModal();
  el('t-search').oninput = (e) => { T.search = e.target.value.trim().toLowerCase(); renderWatch(); };
  for (const b of $$('[data-tab]', root)) b.onclick = () => { T.tab = b.dataset.tab; $$('[data-tab]', root).forEach((x) => x.classList.toggle('on', x === b)); renderBottom(); };
  for (const b of $$('.mtabs [data-m]', root)) b.onclick = () => { $('.tmain', root).dataset.m = b.dataset.m; $$('.mtabs button', root).forEach((x) => x.classList.toggle('on', x === b)); if (T.chart) T.chart.resize(); };
  // chart
  T.chart = new Chart(el('t-chart'), { onSaveDrawings: (d) => { T.drawings[T.symbol] = d; saveLayout(); } });
  el('t-chart').addEventListener('tool', () => renderChartHeader());
  await loadChart();
  renderWatch(); renderTicket(); renderChartHeader();
  await refreshState();
  // live updates
  let n = 0;
  const onPrices = (arr) => {
    for (const [s, b] of arr) if (s === T.symbol && T.chart) T.chart.tick(b);
    updateWatchPrices(arr); updateTicketPrices();
  };
  S.priceSubs.add(onPrices);
  const onEvent = (kind, d) => { if (kind === 'account' && (!d.accountId || d.accountId === T.acct.id)) refreshState(); if (kind === 'notify' && ['order', 'trade', 'stop_out', 'margin_call', 'alert'].includes(d.kind)) refreshState(); if (kind === 'instrument') toast(L(d.message || { en: t('Instrument settings changed') }), 'warn'); };
  S.eventSubs.add(onEvent);
  const iv = setInterval(() => { n++; refreshState(); if (n % 30 === 0) refreshQuotesOpen(); }, 1000);
  onLeave(() => { S.priceSubs.delete(onPrices); S.eventSubs.delete(onEvent); clearInterval(iv); if (T.chart) T.chart.destroy(); T.chart = null; });
  // risk warning before the first trade (REG-02) for live accounts
  if (!T.acct.isDemo && !T.boot.riskAck) riskModal();
});

function riskModal(then) {
  modal(html`<div class="note warn"><p><b>${t('Before you trade')}</b></p><p>${t('CFDs are complex instruments and come with a high risk of losing money rapidly due to leverage. You should consider whether you understand how CFDs work and whether you can afford to take the high risk of losing your money.')}</p>
    <p>${t('Your losses are limited to the money in your account (negative balance protection). We close positions if your margin level falls to {s}%.', { s: T.boot.stopOut })}</p></div>
    <label class="check"><input type="checkbox" id="rw-c"> ${t('I understand the risks of trading CFDs')}</label><button class="btn gold" id="rw-b" disabled>${t('Continue')}</button>`, { title: t('Risk warning'),
    onMount: (b, close) => { const c = b.querySelector('#rw-c'), btn = b.querySelector('#rw-b'); c.onchange = () => { btn.disabled = !c.checked; }; btn.onclick = () => act(btn, async () => { await api('/api/portal/risk-ack', { method: 'POST', body: {} }); T.boot.riskAck = true; close(); if (then) then(); }); } });
}

// ---------- market watch (PLT-01) ----------
function quoteFor(sym) {
  const p = S.prices.get(sym); const i = T.inst.get(sym); if (!p || !i) return null;
  const g = T.boot.groups[T.acct.group]; const half = ((g && g.markup[i.tierGroup]) || 0) * i.pipSize / 2;
  return { bid: p.bid - half, ask: p.ask + half, dir: p.dir, ts: p.ts };
}
function renderWatch() {
  const box = $('#t-mw'); if (!box) return;
  const all = [...T.inst.values()];
  const rows = [];
  for (const [g, label] of GROUPS) {
    let list = g === 'fav' ? all.filter((i) => T.favs.has(i.symbol)) : all.filter((i) => i.category === g);
    if (T.search) list = all.filter((i) => (g === 'fav' ? T.favs.has(i.symbol) : i.category === g) && (i.symbol.toLowerCase().includes(T.search) || i.display.toLowerCase().includes(T.search) || ln(i, 'name').toLowerCase().includes(T.search)));
    if (!list.length) continue;
    const col = T.collapsed.has(g) && !T.search;
    rows.push(html`<tr class="grp" data-grp="${g}"><td colspan="4">${col ? '▸' : '▾'} ${t(label)} (${list.length})</td></tr>`);
    if (!col) for (const i of list) { const q = quoteFor(i.symbol);
      rows.push(html`<tr class="sym ${i.symbol === T.symbol ? 'sel' : ''} ${i.open ? '' : 'closed'}" data-sym="${i.symbol}" title="${ln(i, 'name')}${i.open ? '' : ' · ' + t('Market closed')}"><td><span class="star ${T.favs.has(i.symbol) ? 'on' : ''}" data-star="${i.symbol}" role="button" aria-label="${t('Favourite')}">★</span> ${i.display}${i.status !== 'active' ? html` <span class="badge warn">${t(i.status)}</span>` : ''}</td>
        <td class="num" data-b="${i.symbol}">${q ? q.bid.toFixed(i.digits) : '–'}</td><td class="num" data-a="${i.symbol}">${q ? q.ask.toFixed(i.digits) : '–'}</td><td class="num small" data-s="${i.symbol}" style="color:var(--t-muted)">${q ? ((q.ask - q.bid) / i.pipSize).toFixed(1) : ''}</td></tr>`); }
  }
  box.innerHTML = html`<table><thead><tr><th>${t('Symbol')}</th><th class="num">${t('Bid')}</th><th class="num">${t('Ask')}</th><th class="num">${t('Spread')}</th></tr></thead><tbody>${rows}</tbody></table>`.s;
  for (const r of $$('tr.sym', box)) r.onclick = (e) => { if (e.target.dataset.star) return; selectSymbol(r.dataset.sym); };
  for (const s of $$('[data-star]', box)) s.onclick = () => { const k = s.dataset.star; T.favs.has(k) ? T.favs.delete(k) : T.favs.add(k); api('/api/prefs/favourites', { method: 'PUT', body: { value: [...T.favs] } }).catch(() => {}); renderWatch(); };
  for (const g of $$('[data-grp]', box)) g.onclick = () => { const k = g.dataset.grp; T.collapsed.has(k) ? T.collapsed.delete(k) : T.collapsed.add(k); renderWatch(); };
}
function updateWatchPrices(arr) {
  for (const [s] of arr) {
    const i = T.inst.get(s); const q = quoteFor(s); if (!i || !q) continue;
    const b = document.querySelector(`[data-b="${s}"]`); if (!b) continue;
    b.textContent = q.bid.toFixed(i.digits); b.className = 'num ' + (q.dir > 0 ? 'up' : q.dir < 0 ? 'dn' : '');
    const a = document.querySelector(`[data-a="${s}"]`); a.textContent = q.ask.toFixed(i.digits); a.className = b.className;
    document.querySelector(`[data-s="${s}"]`).textContent = ((q.ask - q.bid) / i.pipSize).toFixed(1);
  }
}
async function refreshQuotesOpen() { try { const list = await api('/api/public/instruments'); let ch = false; for (const x of list) { const i = T.inst.get(x.symbol); if (i && (i.open !== x.open || i.status !== x.status)) { i.open = x.open; i.status = x.status; ch = true; } } if (ch) { renderWatch(); renderTicket(); } } catch {} }
function selectSymbol(sym) { T.symbol = sym; renderWatch(); renderTicket(); loadChart(); renderChartHeader(); saveLayout(); const m = $('.tmain'); if (m && innerWidth < 860) { m.dataset.m = 'chart'; $$('.mtabs button').forEach((x) => x.classList.toggle('on', x.dataset.m === 'chart')); } }

// ---------- chart (PLT-02) ----------
async function loadChart() {
  const i = T.inst.get(T.symbol);
  const r = await api(`/api/chart/${T.symbol}?tf=${T.tf}`);
  if (!T.chart) return;
  T.chart.setTf(TF_SEC[T.tf]); T.chart.type = T.chartType; T.chart.drawings = (T.drawings[T.symbol] || []).slice();
  T.chart.setIndicators(T.inds); T.chart.setData(r.bars, i.digits); chartLines();
}
let saveT = null;
function saveLayout() { clearTimeout(saveT); saveT = setTimeout(() => api('/api/prefs/chart', { method: 'PUT', body: { value: { symbol: T.symbol, tf: T.tf, type: T.chartType, inds: T.inds, drawings: T.drawings } } }).catch(() => {}), 600); }
function renderChartHeader() {
  const h = $('#t-ch-h'); if (!h) return; const i = T.inst.get(T.symbol); const tool = T.chart && T.chart.tool;
  h.innerHTML = html`<b style="color:#fff">${i.display}</b> <span class="small" style="color:var(--t-muted)">${ln(i, 'name')}</span>
    <span style="flex:1"></span>${TFS.map((x) => html`<button class="tbtn ${x === T.tf ? 'on' : ''}" data-tf="${x}">${x}</button>`)}
    <select id="t-ctype" aria-label="${t('Chart type')}">${[['candles', 'Candles'], ['bars', 'Bars'], ['line', 'Line']].map(([k, l]) => html`<option value="${k}" ${k === T.chartType ? 'selected' : ''}>${t(l)}</option>`)}</select>
    <button class="tbtn" id="t-inds">${t('Indicators')} (${T.inds.length})</button>
    <span class="draw-tools row" style="gap:2px">${[['trend', '╱', 'Trend line'], ['ray', '→', 'Ray'], ['hline', '—', 'Horizontal line'], ['vline', '│', 'Vertical line'], ['rect', '▭', 'Rectangle'], ['fib', 'Fib', 'Fibonacci retracement'], ['text', 'T', 'Text']]
      .map(([k, s, l]) => html`<button class="tbtn ${tool === k ? 'on' : ''}" data-tool="${k}" title="${t(l)}" aria-label="${t(l)}">${s}</button>`)}<button class="tbtn" data-undo title="${t('Undo drawing')}">↶</button><button class="tbtn" data-clear title="${t('Clear drawings')}">✕</button></span>`.s;
  for (const b of $$('[data-tf]', h)) b.onclick = () => { T.tf = b.dataset.tf; loadChart(); renderChartHeader(); saveLayout(); };
  $('#t-ctype', h).onchange = (e) => { T.chartType = e.target.value; T.chart.type = T.chartType; T.chart.draw(); saveLayout(); };
  $('#t-inds', h).onclick = () => indicatorModal();
  for (const b of $$('[data-tool]', h)) b.onclick = () => { T.chart.tool = T.chart.tool === b.dataset.tool ? null : b.dataset.tool; T.chart.pending = null; renderChartHeader(); };
  $('[data-undo]', h).onclick = () => T.chart.undoDrawing();
  $('[data-clear]', h).onclick = () => T.chart.clearDrawings();
}
function indicatorModal() {
  const ids = Object.keys(INDICATORS);
  modal(html`<p class="small muted">${t('{n} indicators available. Choose any combination; your layout is saved.', { n: ids.length })}</p><form class="ind-list">${ids.map((id) => { const cur = T.inds.find((x) => x.id === id); const d = INDICATORS[id];
    return html`<label><input type="checkbox" name="${id}" ${cur ? 'checked' : ''}> ${d.name} ${Object.keys(d.params).length ? html`<input name="p_${id}" value="${Object.values({ ...d.params, ...(cur && cur.params) }).join(',')}" style="width:70px;padding:1px 4px;font-size:11px" aria-label="${t('Parameters')}">` : ''}</label>`; })}</form>
    <div class="row end" style="margin-top:12px"><button class="btn gold" id="ind-ok">${t('Apply')}</button></div>`, { title: t('Indicators'), wide: true,
    onMount: (b, close) => { b.querySelector('#ind-ok').onclick = () => { const f = b.querySelector('form'); T.inds = ids.filter((id) => f[id].checked).map((id) => { const d = INDICATORS[id]; const keys = Object.keys(d.params); const vals = f['p_' + id] ? f['p_' + id].value.split(',').map(Number) : []; const params = {}; keys.forEach((k, i) => { if (Number.isFinite(vals[i]) && vals[i] > 0) params[k] = vals[i]; }); return { id, params }; });
      T.chart.setIndicators(T.inds); renderChartHeader(); saveLayout(); close(); }; } });
}
function chartLines() {
  if (!T.chart || !T.state) return;
  const lines = [];
  for (const p of T.state.positions.filter((x) => x.symbol === T.symbol)) { lines.push({ price: p.openPrice, color: '#60a5fa', label: `#${p.id} ${t(p.side)} ${p.volume}` }); if (p.sl) lines.push({ price: p.sl, color: '#ef4444', label: 'SL' }); if (p.tp) lines.push({ price: p.tp, color: '#22c55e', label: 'TP' }); }
  for (const o of T.state.orders.filter((x) => x.symbol === T.symbol)) lines.push({ price: o.price, color: '#a78bfa', label: `${t(o.type)} ${t(o.side)} ${o.volume}` });
  T.chart.setLines(lines);
}

// ---------- order ticket (PLT-03..07, LEV-07) ----------
function renderTicket() {
  const box = $('#t-ticket'); if (!box) return; const i = T.inst.get(T.symbol); const q = quoteFor(T.symbol);
  const vol = (T.ticket && T.ticket.volume) || i.minLot * 10 > i.maxLot ? i.minLot : Math.max(i.minLot, 0.1);
  box.innerHTML = html`<div class="tk"><div class="row between"><b style="color:#fff;font-size:15px">${i.display}</b>${i.open ? '' : html`<span class="badge bad">${t('Market closed')}</span>`}</div>
    <div class="small" style="color:var(--t-muted);margin-bottom:8px">${ln(i, 'name')}${i.isFutures ? ' · ' + t('expires') + ' ' + i.expiry : ''}</div>
    <div class="tk-side"><button class="bigbtn sell ${T.side === 'sell' ? 'sel' : ''}" data-side="sell">${t('SELL')}<b data-tp="bid">${q ? q.bid.toFixed(i.digits) : '–'}</b></button><button class="bigbtn buy ${T.side === 'buy' ? 'sel' : ''}" data-side="buy">${t('BUY')}<b data-tp="ask">${q ? q.ask.toFixed(i.digits) : '–'}</b></button></div>
    <form id="tk-f" autocomplete="off">
      <label>${t('Order type')}</label><select name="type"><option value="market">${t('Market')}</option><option value="limit">${t('Limit')}</option><option value="stop">${t('Stop')}</option></select>
      <label>${t('Volume (lots)')} <span class="small">(${i.minLot}–${i.maxLot}, ${t('step')} ${i.lotStep})</span></label><input name="volume" type="number" min="${i.minLot}" max="${i.maxLot}" step="${i.lotStep}" value="${vol}">
      <div id="tk-price" hidden><label>${t('Price')}</label><input name="price" type="number" step="${i.tickSize}"></div>
      <div class="two"><div><label>${t('Stop loss')}</label><input name="sl" type="number" step="${i.tickSize}"></div><div><label>${t('Take profit')}</label><input name="tp" type="number" step="${i.tickSize}"></div></div>
      <label>${t('Trailing stop (pips, optional)')}</label><input name="trailing" type="number" min="0" step="1">
      <div class="pv" id="tk-pv">…</div>
      <button class="btn block ${T.side === 'buy' ? 'green' : 'red'}" style="margin-top:10px" id="tk-go" ${i.open && i.status === 'active' ? '' : 'disabled'}>${T.side === 'buy' ? t('Buy') : t('Sell')} ${i.display}</button>
      ${T.oneClick ? html`<p class="small" style="color:#fbbf24;margin-top:6px">${t('One-click trading is on: SELL and BUY buttons send market orders immediately.')}</p>` : ''}
    </form>
    <details style="margin-top:10px"><summary class="small" style="color:var(--t-muted)">${t('Contract specification')}</summary><table class="ttbl small">
      <tr><td>${t('Contract size')}</td><td>${fmt.num(i.contractSize, 0)}</td></tr><tr><td>${t('Max leverage')}</td><td>1:${i.maxLeverage}</td></tr><tr><td>${t('Swap long / short (points)')}</td><td>${i.swapLong} / ${i.swapShort}${T.boot.groups[T.acct.group] && T.boot.groups[T.acct.group].swapFree ? ' · ' + t('waived (swap-free)') : ''}</td></tr>
      <tr><td>${t('Commission')}</td><td>${T.boot.groups[T.acct.group] ? 'USD ' + T.boot.groups[T.acct.group].commission + ' ' + t('per lot per side') : ''}</td></tr></table></details></div>`.s;
  const f = $('#tk-f', box);
  const upd = () => { $('#tk-price', box).hidden = f.type.value === 'market'; preview(); };
  f.addEventListener('input', debounce(preview, 250)); f.type.onchange = upd;
  for (const b of $$('[data-side]', box)) b.onclick = () => { if (T.oneClick && f.type.value === 'market') { T.side = b.dataset.side; submitOrder(f, true); return; } T.side = b.dataset.side; T.ticket = { volume: f.volume.value }; renderTicket(); };
  f.onsubmit = (e) => { e.preventDefault(); submitOrder(f); };
  T.ticketKey = uid(); preview();
}
function updateTicketPrices() { const i = T.inst.get(T.symbol); const q = quoteFor(T.symbol); if (!q) return; const b = $('[data-tp=bid]'), a = $('[data-tp=ask]'); if (b) b.textContent = q.bid.toFixed(i.digits); if (a) a.textContent = q.ask.toFixed(i.digits); }
function debounce(fn, ms) { let tm; return (...a) => { clearTimeout(tm); tm = setTimeout(() => fn(...a), ms); }; }
async function preview() {
  const f = $('#tk-f'); const box = $('#tk-pv'); if (!f || !box) return;
  const v = +f.volume.value; if (!(v > 0)) { box.textContent = ''; return; }
  try {
    const p = await api('/api/trader/preview', { method: 'POST', body: { accountId: T.acct.id, symbol: T.symbol, side: T.side, volume: v } });
    const c = p.currency; const enough = p.margin <= p.freeMargin;
    box.innerHTML = html`<div><span>${t('Required margin')}</span><b class="${enough ? '' : 'dn'}">${fmt.money(p.margin, c)}</b></div>
      <div><span>${t('Effective leverage')}</span><b>1:${fmt.num(p.effectiveLeverage, 0)}</b></div>
      ${p.slices && p.slices.length > 1 ? html`<div style="display:block;color:var(--t-muted)">${p.slices.map((s) => `${t('Tier')} ${s.tier}: ${fmt.num(s.lots, 2)} ${t('lots')} @ 1:${s.lev}`).join(' · ')}</div>` : ''}
      ${p.hedged ? html`<div><span>${t('Hedged lots (reduced margin)')}</span><b>${p.hedged.lots} @ ${p.hedged.pct}%</b></div>` : ''}
      <div><span>${t('Free margin')}</span><b>${fmt.money(p.freeMargin, c)}</b></div>
      <div><span>${t('Spread cost')}</span><b>${fmt.money(p.spreadCost, c)}</b></div>
      <div><span>${t('Commission (round turn)')}</span><b>${fmt.money(p.commission, c)}</b></div>
      <div><span>${t('Swap per night')}</span><b>${p.swapFree ? t('none (swap-free)') : fmt.money(p.swapPerNight, c)}</b></div>
      <div><span>${t('Pip value')}</span><b>${fmt.money(p.pipValue, c)}</b></div>
      ${p.windowReasons && p.windowReasons.length ? html`<span class="warnl">⚠ ${t('Reduced leverage now')}: ${p.windowReasons.map(reasonText).join('; ')}</span>` : ''}
      ${p.limiting && p.limiting.length && !p.limiting.includes('instrument') ? html`<span class="warnl" style="color:var(--t-muted)">${t('Limited by')}: ${p.limiting.map((x) => t('limit:' + x)).join(', ')}</span>` : ''}
      ${!enough ? html`<span class="warnl dn">${t('Not enough free margin for this order.')}</span>` : ''}`.s;
  } catch (e) { box.textContent = errMsg(e); }
}
async function submitOrder(f, oneClick) {
  if (!T.acct.isDemo && !T.boot.riskAck) { riskModal(); return; }
  const b = { accountId: T.acct.id, clientKey: T.ticketKey, symbol: T.symbol, side: T.side, type: f.type.value, volume: f.volume.value };
  for (const k of ['price', 'sl', 'tp', 'trailing']) if (f[k].value) b[k] = f[k].value;
  if (b.type === 'market') { const q = quoteFor(T.symbol); if (q) b.price = T.side === 'buy' ? q.ask : q.bid; }
  const btn = $('#tk-go');
  try {
    const r = await act(btn, () => with2fa(() => api('/api/trader/orders', { method: 'POST', body: b })));
    T.ticketKey = uid();
    if (r.position) toast(t('Filled: {s} {v} {sym} at {p}', { s: t(r.position.side), v: r.position.volume, sym: T.inst.get(T.symbol).display, p: r.position.openPrice }), 'ok');
    else if (r.order) toast(t('Pending order placed') + ` #${r.order.id}`, 'ok');
    refreshState();
  } catch (e) { if (e.code === 'RISK_WARNING_REQUIRED') riskModal(); T.ticketKey = uid(); }
}

// ---------- account state, positions, orders, history ----------
async function refreshState() {
  if (!T || !T.acct) return;
  try { T.state = await api('/api/trader/state?accountId=' + T.acct.id); } catch { return; }
  renderFoot(); if (['positions', 'orders'].includes(T.tab)) renderBottom(); chartLines();
  const c1 = $('[data-cnt=positions]'), c2 = $('[data-cnt=orders]'); if (c1) c1.textContent = T.state.positions.length ? `(${T.state.positions.length})` : ''; if (c2) c2.textContent = T.state.orders.length ? `(${T.state.orders.length})` : '';
}
function renderFoot() {
  const box = $('#t-foot'); if (!box) return; const s = T.state.summary; const c = T.state.account.currency; const ml = s.marginLevel;
  const pct = ml == null ? 100 : Math.max(0, Math.min(100, (ml - T.boot.stopOut) / (300 - T.boot.stopOut) * 100));
  const col = ml == null || ml > 200 ? '#22c55e' : ml > T.boot.marginCall ? '#f59e0b' : '#ef4444';
  const a = T.state.account;
  box.innerHTML = html`<span>${t('Balance')}: <b>${fmt.money(s.balance, c)}</b></span><span>${t('Equity')}: <b>${fmt.money(s.equity, c)}</b></span><span>${t('Floating P/L')}: <b class="${s.floating >= 0 ? 'up' : 'dn'}">${fmt.num(s.floating, 2)}</b></span>
    <span>${t('Margin')}: <b>${fmt.money(s.usedMargin, c)}</b></span><span>${t('Free margin')}: <b>${fmt.money(s.freeMargin, c)}</b></span>
    <span>${t('Margin level')}: <b style="color:${col}">${ml == null ? '–' : fmt.pct(ml)}</b> <span class="mlbar" title="${t('Margin call {m}% · Stop-out {s}%', { m: T.boot.marginCall, s: T.boot.stopOut })}"><i style="width:${pct}%;background:${col}"></i></span></span>
    <span>${t('Max leverage')}: <b>1:${Math.min(a.maxLeverage, a.equityTierLev || 9999)}</b>${a.pendingTier ? html` <span class="badge warn">${t('tier change pending')}</span>` : ''}</span>
    ${ml != null && ml <= T.boot.marginCall ? html`<span class="badge bad">${t('Margin call: add funds or reduce positions')}</span>` : ''}`.s;
}
function renderBottom() {
  const box = $('#t-bottom'); if (!box || !T.state) return; const c = T.state.account.currency;
  const disp = (s) => (T.inst.get(s) || { display: s }).display; const dg = (s) => (T.inst.get(s) || { digits: 5 }).digits;
  if (T.tab === 'positions') {
    box.innerHTML = T.state.positions.length ? html`<table class="ttbl"><thead><tr><th>#</th><th>${t('Symbol')}</th><th>${t('Side')}</th><th class="num">${t('Lots')}</th><th class="num">${t('Open price')}</th><th class="num">${t('Current')}</th><th class="num">SL</th><th class="num">TP</th><th class="num">${t('Margin')}</th><th class="num">${t('Leverage')}</th><th class="num">${t('Swap')}</th><th class="num">${t('Commission')}</th><th class="num">${t('Profit')}</th><th></th></tr></thead><tbody>
      ${T.state.positions.map((p) => html`<tr><td>${p.id}</td><td><button class="linkish" style="color:#7dd3c8;padding:0" data-go="${p.symbol}">${disp(p.symbol)}</button></td><td class="${p.side === 'buy' ? 'up' : 'dn'}">${t(p.side)}</td><td class="num">${p.volume}</td><td class="num">${fmt.px(p.openPrice, dg(p.symbol))}</td><td class="num">${fmt.px(p.current, dg(p.symbol))}</td>
        <td class="num">${p.sl ?? '–'}</td><td class="num">${p.tp ?? '–'}</td><td class="num">${fmt.num(p.margin, 2)}</td><td class="num" title="${p.tier || ''}">1:${fmt.num(p.leverage, 0)}</td><td class="num">${fmt.num(p.swap, 2)}</td><td class="num">${fmt.num(p.commission, 2)}</td>
        <td class="num ${p.pnl >= 0 ? 'up' : 'dn'}"><b>${fmt.num(p.pnl, 2)}</b></td><td><button class="tbtn" data-mod="${p.id}">${t('Modify')}</button> <button class="tbtn" data-close="${p.id}">${t('Close')}</button></td></tr>`)}</tbody></table>`.s
      : html`<p style="padding:12px;color:var(--t-muted)">${t('No open positions.')}</p>`.s;
    for (const b of $$('[data-close]', box)) b.onclick = () => closeDialog(T.state.positions.find((p) => p.id === +b.dataset.close));
    for (const b of $$('[data-mod]', box)) b.onclick = () => modifyDialog(T.state.positions.find((p) => p.id === +b.dataset.mod));
    for (const a of $$('[data-go]', box)) a.onclick = () => selectSymbol(a.dataset.go);
  } else if (T.tab === 'orders') {
    box.innerHTML = T.state.orders.length ? html`<table class="ttbl"><thead><tr><th>#</th><th>${t('Symbol')}</th><th>${t('Type')}</th><th>${t('Side')}</th><th class="num">${t('Lots')}</th><th class="num">${t('Price')}</th><th class="num">SL</th><th class="num">TP</th><th>${t('Placed')}</th><th></th></tr></thead><tbody>
      ${T.state.orders.map((o) => html`<tr><td>${o.id}</td><td>${disp(o.symbol)}</td><td>${t(o.type)}</td><td class="${o.side === 'buy' ? 'up' : 'dn'}">${t(o.side)}</td><td class="num">${o.volume}</td><td class="num">${o.price}</td><td class="num">${o.sl ?? '–'}</td><td class="num">${o.tp ?? '–'}</td><td>${fmt.dt(o.createdAt)}</td>
        <td><button class="tbtn" data-omod="${o.id}">${t('Modify')}</button> <button class="tbtn" data-cancel="${o.id}">${t('Cancel')}</button></td></tr>`)}</tbody></table>`.s
      : html`<p style="padding:12px;color:var(--t-muted)">${t('No pending orders.')}</p>`.s;
    for (const b of $$('[data-cancel]', box)) b.onclick = () => act(b, () => with2fa(() => api(`/api/trader/orders/${b.dataset.cancel}?accountId=${T.acct.id}`, { method: 'DELETE', body: { accountId: T.acct.id } })), t('Order cancelled.')).then(refreshState);
    for (const b of $$('[data-omod]', box)) b.onclick = () => modifyOrderDialog(T.state.orders.find((o) => o.id === +b.dataset.omod));
  } else if (T.tab === 'history') {
    box.innerHTML = '<p style="padding:12px">…</p>';
    api('/api/trader/history?accountId=' + T.acct.id).then((h) => {
      box.innerHTML = html`<table class="ttbl"><thead><tr><th>${t('Time')}</th><th>${t('Deal')}</th><th>${t('Symbol')}</th><th>${t('Side')}</th><th>${t('Entry')}</th><th class="num">${t('Lots')}</th><th class="num">${t('Price')}</th><th class="num">${t('Slippage (pips)')}</th><th class="num">${t('Commission')}</th><th class="num">${t('Profit')}</th><th>${t('Reason')}</th></tr></thead><tbody>
        ${h.deals.map((d) => html`<tr><td>${fmt.dt(d.at)}</td><td>${d.id}</td><td>${disp(d.symbol)}</td><td class="${d.side === 'buy' ? 'up' : 'dn'}">${t(d.side)}</td><td>${t(d.entry === 'in' ? 'open' : 'close')}</td><td class="num">${d.volume}</td><td class="num">${d.price}</td><td class="num">${d.slippage_pips ?? 0}</td><td class="num">${fmt.num(d.commission, 2)}</td><td class="num ${d.profit >= 0 ? 'up' : 'dn'}">${d.entry === 'out' ? fmt.num(d.profit, 2) : ''}</td><td>${t(d.reason || '')}</td></tr>`)}
        ${h.orders.map((o) => html`<tr style="color:var(--t-muted)"><td>${fmt.dt(o.created_at)}</td><td>${t('order')} ${o.id}</td><td>${disp(o.symbol)}</td><td>${t(o.side)}</td><td>${t(o.type)}</td><td class="num">${o.volume}</td><td class="num">${o.price ?? ''}</td><td></td><td></td><td></td><td>${t(o.status)} ${o.reject_code ? t(o.reject_code) : ''}</td></tr>`)}</tbody></table>`.s;
    }).catch((e) => { box.textContent = errMsg(e); });
  } else {
    api('/api/trader/alerts').then((list) => {
      box.innerHTML = html`<div style="padding:8px"><button class="tbtn" id="al-new">${t('New price alert')}</button></div><table class="ttbl"><thead><tr><th>${t('Symbol')}</th><th>${t('Condition')}</th><th class="num">${t('Price')}</th><th>${t('Status')}</th><th></th></tr></thead><tbody>
        ${list.map((a) => html`<tr><td>${disp(a.symbol)}</td><td>${t(a.cond)}</td><td class="num">${a.price}</td><td>${a.active ? t('active') : a.triggered_at ? t('triggered') + ' ' + fmt.dt(a.triggered_at) : t('removed')}</td><td>${a.active ? html`<button class="tbtn" data-adel="${a.id}">${t('Remove')}</button>` : ''}</td></tr>`)}</tbody></table>`.s;
      $('#al-new', box).onclick = () => alertModal();
      for (const b of $$('[data-adel]', box)) b.onclick = () => act(b, () => api('/api/trader/alerts/' + b.dataset.adel, { method: 'DELETE', body: {} })).then(renderBottom);
    });
  }
}
function closeDialog(p) {
  const i = T.inst.get(p.symbol);
  modal(html`<p>${t('Close position')} #${p.id}: ${t(p.side)} ${p.volume} ${i.display}. ${t('Current profit')}: <b class="${signCls(p.pnl)}">${fmt.num(p.pnl, 2)}</b></p>
    <form><label>${t('Volume to close (lots)')}</label><input name="volume" type="number" min="${i.lotStep}" max="${p.volume}" step="${i.lotStep}" value="${p.volume}"><div class="row end" style="margin-top:12px"><button class="btn red">${t('Close')}</button></div></form>`, { title: t('Close position'),
    onMount: (b, close) => { const key = uid(); const f = b.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => {
      const r = await with2fa(() => api(`/api/trader/positions/${p.id}/close`, { method: 'POST', body: { accountId: T.acct.id, volume: f.volume.value, clientKey: key } }));
      close(); toast(t('Closed. Profit: {p}', { p: r.deal ? fmt.num(r.deal.profit, 2) : '' }), 'ok'); refreshState(); }); }; } });
}
function modifyDialog(p) {
  modal(html`<form><div class="grid2"><div class="f"><label>${t('Stop loss')}</label><input name="sl" type="number" step="any" value="${p.sl ?? ''}"></div><div class="f"><label>${t('Take profit')}</label><input name="tp" type="number" step="any" value="${p.tp ?? ''}"></div></div>
    <div class="f"><label>${t('Trailing stop (pips, optional)')}</label><input name="trailing" type="number" min="0" step="1"></div><button class="btn gold">${t('Save')}</button></form>`, { title: t('Modify position') + ' #' + p.id,
    onMount: (b, close) => { const f = b.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await with2fa(() => api(`/api/trader/positions/${p.id}`, { method: 'PUT', body: { accountId: T.acct.id, sl: f.sl.value || null, tp: f.tp.value || null, trailing: f.trailing.value || null } })); close(); refreshState(); }, t('Saved.')); }; } });
}
function modifyOrderDialog(o) {
  modal(html`<form><div class="f"><label>${t('Price')}</label><input name="price" type="number" step="any" value="${o.price}"></div><div class="grid2"><div class="f"><label>${t('Stop loss')}</label><input name="sl" type="number" step="any" value="${o.sl ?? ''}"></div><div class="f"><label>${t('Take profit')}</label><input name="tp" type="number" step="any" value="${o.tp ?? ''}"></div></div><button class="btn gold">${t('Save')}</button></form>`, { title: t('Modify order') + ' #' + o.id,
    onMount: (b, close) => { const f = b.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await with2fa(() => api(`/api/trader/orders/${o.id}`, { method: 'PUT', body: { accountId: T.acct.id, price: f.price.value, sl: f.sl.value || null, tp: f.tp.value || null } })); close(); refreshState(); }, t('Saved.')); }; } });
}
function alertModal() {
  const i = T.inst.get(T.symbol); const q = quoteFor(T.symbol);
  modal(html`<form><p>${i.display} · ${t('Bid')} ${q ? q.bid.toFixed(i.digits) : ''}</p><div class="grid2"><div class="f"><label>${t('Condition')}</label><select name="cond"><option value="above">${t('above')}</option><option value="below">${t('below')}</option></select></div>
    <div class="f"><label>${t('Price')}</label><input name="price" type="number" step="any" required value="${q ? q.bid.toFixed(i.digits) : ''}"></div></div><p class="small muted">${t('You get an in-app notification within 2 seconds when the bid price crosses this level.')}</p><button class="btn gold">${t('Create alert')}</button></form>`, { title: t('New price alert'),
    onMount: (b, close) => { const f = b.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); act(f.querySelector('button'), async () => { await api('/api/trader/alerts', { method: 'POST', body: { symbol: T.symbol, cond: f.cond.value, price: f.price.value } }); close(); if (T.tab === 'alerts') renderBottom(); }, t('Alert created.')); }; } });
}
