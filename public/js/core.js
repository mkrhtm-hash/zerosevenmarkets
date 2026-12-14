// Shared front-end core: state, i18n (English/Arabic RTL), API client, router, layout, live stream.
import { AR, ERR } from './i18n.js';

export const S = { lang: localStorage.getItem('zs_lang') || 'en', me: null, cfg: null, prices: new Map(), priceSubs: new Set(), eventSubs: new Set(), unread: 0, es: null };

// ---- i18n: English text is the key; Arabic dictionary maps it. ----
export function t(k, p) {
  let s = S.lang === 'ar' ? (AR[k] ?? k) : k;
  if (p) s = s.replace(/\{(\w+)\}/g, (_, x) => (p[x] ?? ''));
  return s;
}
export const L = (o) => (o == null ? '' : typeof o === 'string' ? o : (o[S.lang] ?? o.en ?? ''));
export const ln = (row, base) => (S.lang === 'ar' ? row[base + '_ar'] : row[base + '_en']) || row[base + '_en'] || '';
export function errMsg(e) {
  const m = ERR[e.code];
  let s = m ? (S.lang === 'ar' ? m.ar : m.en) : (e.data && e.data.message) || e.code || e.message || 'Error';
  const d = e.data || {};
  if (d.min != null && !s.includes('{')) s += ` (${t('minimum')}: ${d.min}${d.currency ? ' ' + d.currency : ''})`;
  if (d.available != null) s += ` (${t('available')}: ${d.available})`;
  if (d.required != null) s += ` (${t('required')}: ${fmt.num(d.required, 2)}, ${t('free')}: ${fmt.num(d.free, 2)})`;
  if (d.missing) s += `: ${d.missing.join(', ')}`;
  if (d.problems) s += `: ${d.problems.map((p) => (ERR[p] ? L(ERR[p]) : p)).join('; ')}`;
  if (d.attemptsLeft != null) s += ` (${t('attempts left')}: ${d.attemptsLeft})`;
  if (d.retryAt) s += ` (${t('retry after')} ${fmt.dt(d.retryAt)})`;
  return s;
}

// ---- HTML helpers ----
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const RAW = Symbol('raw');
export const raw = (s) => ({ [RAW]: true, s: String(s) });
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((str, i) => {
    out += str;
    if (i < vals.length) {
      const v = vals[i];
      if (v == null || v === false) return;
      if (Array.isArray(v)) out += v.map((x) => (x && x[RAW] ? x.s : esc(x))).join('');
      else out += v && v[RAW] ? v.s : esc(v);
    }
  });
  return raw(out);
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// ---- formatting (NFR-09) ----
const loc = () => (S.lang === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB');
export const fmt = {
  num: (x, d = 2) => (x == null || isNaN(x) ? '–' : Number(x).toLocaleString(loc(), { minimumFractionDigits: d, maximumFractionDigits: d })),
  money: (x, c = 'USD') => (x == null || isNaN(x) ? '–' : `${Number(x).toLocaleString(loc(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`),
  px: (x, d) => (x == null ? '–' : Number(x).toFixed(d)),
  pct: (x) => (x == null ? '–' : `${Number(x).toLocaleString(loc(), { maximumFractionDigits: 1 })}%`),
  date: (ms) => (ms ? new Date(ms).toLocaleDateString(loc(), { year: 'numeric', month: 'short', day: 'numeric' }) : '–'),
  dt: (ms) => (ms ? new Date(ms).toLocaleString(loc(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–'),
  time: (ms) => (ms ? new Date(ms).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '–')
};
export const signCls = (x) => (x > 0 ? 'pos' : x < 0 ? 'neg' : '');

// ---- API client (CSRF header on every call) ----
export async function api(path, { method = 'GET', body, rawRes } = {}) {
  const r = await fetch(path, { method, credentials: 'same-origin', headers: { 'x-zs': '1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (rawRes) return r;
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(j.error || 'ERROR'); e.code = j.error; e.data = j; e.status = r.status;
    if (r.status === 401 && j.error === 'AUTH_REQUIRED' && !path.startsWith('/api/auth/me')) { S.me = null; }
    throw e;
  }
  return j;
}
export async function refreshMe() { const m = await api('/api/auth/me'); S.me = m.user ? m : null; S.unread = m.unread || 0; return S.me; }

// ---- toasts and modals ----
export function toast(msg, kind = 'info', ms = 4500) {
  let box = $('#toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  const el = document.createElement('div'); el.className = 'toast ' + kind; el.textContent = msg; box.append(el);
  setTimeout(() => el.remove(), ms);
}
export function modal(content, { title = '', wide = false, onMount } = {}) {
  const back = document.createElement('div'); back.className = 'modal-back';
  back.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="modal-h"><h3>${esc(title)}</h3><button class="x" aria-label="${esc(t('Close'))}">×</button></div><div class="modal-b">${content.s ?? content}</div></div>`;
  document.body.append(back);
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.querySelector('.x').onclick = close;
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  const first = back.querySelector('input,select,button:not(.x),textarea'); if (first) first.focus();
  if (onMount) onMount(back.querySelector('.modal-b'), close);
  return close;
}
export const confirmBox = (msg) => new Promise((res) => {
  modal(html`<p>${msg}</p><div class="row end"><button class="btn ghost" data-no>${t('Cancel')}</button><button class="btn gold" data-yes>${t('Confirm')}</button></div>`, { title: t('Please confirm'),
    onMount: (b, close) => { b.querySelector('[data-yes]').onclick = () => { close(); res(true); }; b.querySelector('[data-no]').onclick = () => { close(); res(false); }; } });
});
// Runs an async action from a button with busy state and error toast.
export async function act(btn, fn, okMsg) {
  if (btn) { if (btn.disabled) return; btn.disabled = true; btn.classList.add('busy'); }
  try { const r = await fn(); if (okMsg) toast(okMsg, 'ok'); return r; }
  catch (e) { toast(errMsg(e), 'err', 7000); throw e; }
  finally { if (btn) { btn.disabled = false; btn.classList.remove('busy'); } }
}
export const formData = (form) => Object.fromEntries(new FormData(form).entries());
export const fileToB64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });

// ---- live stream (SSE) ----
export function connectStream() {
  if (S.es) S.es.close();
  const es = new EventSource('/api/stream');
  S.es = es;
  es.addEventListener('prices', (ev) => {
    const arr = JSON.parse(ev.data);
    for (const [s, b, a, ts] of arr) { const prev = S.prices.get(s); S.prices.set(s, { bid: b, ask: a, ts, dir: prev ? Math.sign(b - prev.bid) : 0 }); }
    for (const fn of S.priceSubs) fn(arr);
  });
  es.addEventListener('notify', (ev) => {
    const n = JSON.parse(ev.data);
    S.unread++; updateBell();
    const crit = ['margin_call', 'stop_out', 'nbp'].includes(n.kind);
    toast(`${L(n.title)}: ${L(n.body)}`, crit ? 'warn' : 'info', crit ? 10000 : 6000);
    for (const fn of S.eventSubs) fn('notify', n);
  });
  es.addEventListener('account', (ev) => { const d = JSON.parse(ev.data); for (const fn of S.eventSubs) fn('account', d); });
  es.addEventListener('instrument', (ev) => { const d = JSON.parse(ev.data); for (const fn of S.eventSubs) fn('instrument', d); });
}
export function updateBell() { $$('.bell-count').forEach((b) => { b.textContent = S.unread > 99 ? '99+' : S.unread; b.hidden = !S.unread; }); }

// ---- language ----
export function applyLang() {
  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
  document.title = S.lang === 'ar' ? 'ZeroSevenMarkets | وسيط مرخّص' : 'ZeroSevenMarkets | Regulated FX and CFD broker';
}
export async function setLang(l) {
  S.lang = l; localStorage.setItem('zs_lang', l); applyLang();
  if (S.me) api('/api/auth/lang', { method: 'POST', body: { lang: l } }).catch(() => {});
  render();
}

// ---- router ----
const routes = [];
export const afterRender = [];
let cleanup = [];
export function route(pattern, view, opts = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/?]+)'; }) + '$');
  routes.push({ re, keys, view, opts });
}
export const onLeave = (fn) => cleanup.push(fn);
export const go = (h) => { if (location.hash === h) render(); else location.hash = h; };
export function query() { const i = location.hash.indexOf('?'); return Object.fromEntries(new URLSearchParams(i >= 0 ? location.hash.slice(i + 1) : '')); }
export async function render() {
  for (const fn of cleanup) { try { fn(); } catch {} }
  cleanup = [];
  const path = (location.hash.slice(1) || '/').split('?')[0];
  for (const r of routes) {
    const m = r.re.exec(path);
    if (!m) continue;
    const params = {}; r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    if (r.opts.auth && !S.me) { go('#/login?next=' + encodeURIComponent(location.hash)); return; }
    const app = $('#app');
    try {
      const content = await r.view(params);
      if (content === undefined) return;
      app.innerHTML = layout(r.opts.layout || 'site', content);
      bindLayout();
      for (const fn of afterRender) await fn(path, app, params);
      const h1 = app.querySelector('main h1, main h2'); if (h1 && !r.opts.noFocus) { h1.setAttribute('tabindex', '-1'); }
      window.scrollTo(0, 0);
    } catch (e) {
      if (e.status === 401) { go('#/login?next=' + encodeURIComponent(location.hash)); return; }
      app.innerHTML = layout('site', html`<section class="wrap"><div class="card"><h2>${t('Something went wrong')}</h2><p>${errMsg(e)}</p></div></section>`);
      bindLayout();
    }
    return;
  }
  go('#/');
}

// ---- layout: header with Open an Account (OAA-01), risk warning (REG-02), regulated footer (REG-01) ----
export function riskBar() {
  return html`<div class="risk-bar" role="note" aria-label="${t('Risk warning')}"><strong>${t('Risk warning')}:</strong> ${t('CFDs are complex instruments and come with a high risk of losing money rapidly due to leverage. You should consider whether you understand how CFDs work and whether you can afford to take the high risk of losing your money.')}</div>`;
}
export function logo() { return raw(`<a class="logo" href="#/" aria-label="ZeroSevenMarkets"><img src="/img/logo.svg" alt="" width="34" height="34"><span>ZeroSeven<b>Markets</b></span></a>`); }
function nav() {
  const items = [['#/regulation', 'Regulation'], ['#/services', 'Services'], ['#/account-types', 'Account Types'], ['#/platform', 'Trading Platform'], ['#/products', 'Products'], ['#/leverage', 'Dynamic Leverage'], ['#/partnership', 'Partnership'], ['#/about', 'About']];
  const cur = location.hash.split('?')[0];
  return items.map(([h, l]) => html`<a href="${h}" class="${cur === h ? 'on' : ''}">${t(l)}</a>`);
}
export function userMenu() {
  const me = S.me;
  if (!me) return html`<a class="btn ghost sm" href="#/login">${t('Log in')}</a>`;
  const links = [];
  if (me.user.staff) links.push(html`<a href="#/bo">${t('Back office')}</a>`);
  if (me.client) links.push(html`<a href="#/portal">${t('Client portal')}</a>`, html`<a href="#/trader">${t('ZeroSeven Trader')}</a>`);
  if (me.partner) links.push(html`<a href="#/partner">${t('Partner portal')}</a>`);
  return html`<a class="bell" href="#/notifications" aria-label="${t('Notifications')}">🔔<span class="bell-count" ${S.unread ? '' : 'hidden'}>${S.unread}</span></a>
    <details class="menu"><summary>${me.user.name || me.user.email}</summary><div class="menu-p">${links}<a href="#/security">${t('Security')}</a><button data-logout class="linkish">${t('Log out')}</button></div></details>`;
}
export function langToggle() { return html`<button class="lang" data-lang="${S.lang === 'ar' ? 'en' : 'ar'}" aria-label="${t('Change language')}">${S.lang === 'ar' ? 'English' : 'عربي'}</button>`; }
export function openAccountBtn() { return html`<a class="btn gold sm" href="#/open-account">${t('Open an Account')}</a>`; }

export function footer() {
  const e = S.cfg ? S.cfg.entity : null;
  return html`<footer class="foot"><div class="wrap grid4">
    <div><div class="logo-f">ZeroSeven<b>Markets</b></div>
      <p class="small">${e ? html`${e.legalName} ${t('is authorised and regulated by the')} ${L(e.regulator)} ${t('as an')} ${L(e.licenceType)}, ${t('licence no.')} ${e.licenceNo}. ${t('Registered address')}: ${L(e.address)}.` : ''}</p></div>
    <div><h4>${t('Company')}</h4><a href="#/about">${t('About')}</a><a href="#/regulation">${t('Regulation')}</a><a href="#/contact">${t('Contact')}</a><a href="#/partnership">${t('Partnership')}</a></div>
    <div><h4>${t('Trading')}</h4><a href="#/account-types">${t('Account Types')}</a><a href="#/products">${t('Products')}</a><a href="#/leverage">${t('Dynamic Leverage')}</a><a href="#/tools">${t('Calculators')}</a><a href="#/calendar">${t('Economic calendar')}</a></div>
    <div><h4>${t('Legal')}</h4><a href="#/legal">${t('Legal documents')}</a><a href="#/legal/risk_disclosure">${t('Risk Disclosure')}</a><a href="#/legal/privacy">${t('Privacy Policy')}</a><a href="#/legal/complaints">${t('Complaints Policy')}</a></div>
  </div><div class="wrap small muted foot-risk">${t('Risk warning')}: ${t('CFDs are complex instruments and come with a high risk of losing money rapidly due to leverage. You should consider whether you understand how CFDs work and whether you can afford to take the high risk of losing your money.')} ${t('ZeroSevenMarkets does not offer services to residents of the USA and other restricted jurisdictions.')}</div></footer>`;
}
export function regFooterLine() {
  const e = S.cfg ? S.cfg.entity : null;
  return e ? html`<div class="reg-line">${e.legalName} · ${L(e.regulator)} · ${t('licence no.')} ${e.licenceNo} · ${L(e.address)}</div>` : '';
}

function layout(kind, content) {
  const c = content && content[RAW] ? content.s : content && content.html ? content.html.s : String(content ?? '');
  if (kind === 'bare') return riskBar().s + c + regFooterLine().s;
  if (kind === 'app') return riskBar().s + `<div class="app-shell">${c}</div>` + regFooterLine().s;
  return riskBar().s + html`<header class="top"><div class="wrap hrow">${logo()}<nav class="nav" aria-label="${t('Main')}">${nav()}</nav>
    <div class="hact">${langToggle()}${userMenu()}${openAccountBtn()}<button class="burger" aria-label="${t('Menu')}" data-burger>☰</button></div></div></header>`.s
    + `<main id="main">${c}</main>` + footer().s;
}
export function bindLayout() {
  $$('[data-lang]').forEach((b) => { b.onclick = () => setLang(b.dataset.lang); });
  $$('[data-logout]').forEach((b) => { b.onclick = async () => { await api('/api/auth/logout', { method: 'POST' }); S.me = null; connectStream(); go('#/'); }; });
  $$('[data-burger]').forEach((b) => { b.onclick = () => document.querySelector('.nav')?.classList.toggle('open'); });
  updateBell();
}

// Small UI helpers
export function badge(status) {
  const cls = { approved: 'ok', completed: 'ok', active: 'ok', pass: 'ok', clear: 'ok', accepted: 'ok', posted: 'ok', resolved: 'ok', filled: 'ok', passed: 'ok',
    pending: 'warn', pending_approval: 'warn', referred: 'warn', review: 'warn', processing: 'warn', held: 'warn', open: 'warn', initiated: 'warn', accrued: 'warn', acknowledged: 'warn', info_requested: 'warn', received: 'warn',
    rejected: 'bad', failed: 'bad', blocked: 'bad', match: 'bad', break: 'bad', excluded: 'bad', terminated: 'bad', returned: 'bad', cancelled: 'muted' }[status] || 'muted';
  return html`<span class="badge ${cls}">${t(String(status || '').replace(/_/g, ' '))}</span>`;
}
export function table(cols, rows, empty) {
  if (!rows || !rows.length) return html`<p class="muted">${empty || t('Nothing to show yet.')}</p>`;
  return html`<div class="tbl-wrap"><table class="tbl"><thead><tr>${cols.map((c) => html`<th class="${c.num ? 'num' : ''}">${c.label}</th>`)}</tr></thead>
    <tbody>${rows.map((r) => html`<tr>${cols.map((c) => html`<td class="${c.num ? 'num' : ''}">${c.render ? c.render(r) : r[c.key]}</td>`)}</tr>`)}</tbody></table></div>`;
}
export function countryOptions(sel, { allowRestricted = true } = {}) {
  const list = (S.cfg ? S.cfg.countries : []).slice().sort((a, b) => (S.lang === 'ar' ? a[2].localeCompare(b[2], 'ar') : a[1].localeCompare(b[1])));
  return list.filter((c) => allowRestricted || !S.cfg.restrictedCountries.includes(c[0])).map(([code, en, ar]) => html`<option value="${code}" ${code === sel ? 'selected' : ''}>${S.lang === 'ar' ? ar : en}</option>`);
}
export const countryName = (code) => { const c = (S.cfg?.countries || []).find((x) => x[0] === code); return c ? (S.lang === 'ar' ? c[2] : c[1]) : code; };

// Market-condition reasons from the leverage engine (news:CCY:title, weekend, holiday, volatility:title).
export function reasonText(r) {
  const [k, a, ...rest] = String(r).split(':');
  if (k === 'news') return t('High-impact news ({c}: {e})', { c: a, e: rest.join(':') });
  if (k === 'volatility') return t('Extreme volatility ({e})', { e: [a, ...rest].join(':') });
  if (k === 'weekend') return t('Weekend window');
  if (k === 'holiday') return t('Holiday window');
  return r;
}
