// Canvas chart for ZeroSeven Trader (PLT-02): candles/bars/line, 9 timeframes, 30+ indicators,
// drawing tools, position/order lines, pan and zoom. Charts always run left-to-right (also in Arabic).

// ---------- indicator maths ----------
const N = (x) => (x == null || Number.isNaN(x) ? null : x);
function sma(a, p) { const o = Array(a.length).fill(null); let s = 0, n = 0; for (let i = 0; i < a.length; i++) { if (a[i] == null) continue; s += a[i]; n++; if (n > p) { s -= a[i - p]; n = p; } if (n === p) o[i] = s / p; } return o; }
function ema(a, p) { const o = Array(a.length).fill(null); const k = 2 / (p + 1); let e = null, cnt = 0, s = 0; for (let i = 0; i < a.length; i++) { const v = a[i]; if (v == null) continue; if (e == null) { s += v; cnt++; if (cnt === p) { e = s / p; o[i] = e; } } else { e = v * k + e * (1 - k); o[i] = e; } } return o; }
function rma(a, p) { const o = Array(a.length).fill(null); let e = null, cnt = 0, s = 0; for (let i = 0; i < a.length; i++) { const v = a[i]; if (v == null) continue; if (e == null) { s += v; cnt++; if (cnt === p) { e = s / p; o[i] = e; } } else { e = (e * (p - 1) + v) / p; o[i] = e; } } return o; }
function wma(a, p) { const o = Array(a.length).fill(null); const d = (p * (p + 1)) / 2; for (let i = p - 1; i < a.length; i++) { let s = 0, ok = true; for (let j = 0; j < p; j++) { const v = a[i - j]; if (v == null) { ok = false; break; } s += v * (p - j); } if (ok) o[i] = s / d; } return o; }
function stdev(a, p) { const m = sma(a, p); return a.map((_, i) => { if (m[i] == null) return null; let s = 0; for (let j = 0; j < p; j++) s += (a[i - j] - m[i]) ** 2; return Math.sqrt(s / p); }); }
const sub = (a, b) => a.map((x, i) => (x == null || b[i] == null ? null : x - b[i]));
const highest = (a, p) => a.map((_, i) => (i < p - 1 ? null : Math.max(...a.slice(i - p + 1, i + 1))));
const lowest = (a, p) => a.map((_, i) => (i < p - 1 ? null : Math.min(...a.slice(i - p + 1, i + 1))));
function tr(b) { return b.map((x, i) => (i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - b[i - 1].c), Math.abs(x.l - b[i - 1].c)))); }
function rsi(c, p) { const g = [null], l = [null]; for (let i = 1; i < c.length; i++) { const d = c[i] - c[i - 1]; g.push(Math.max(d, 0)); l.push(Math.max(-d, 0)); } const ag = rma(g, p), al = rma(l, p); return c.map((_, i) => (ag[i] == null ? null : al[i] === 0 ? 100 : 100 - 100 / (1 + ag[i] / al[i]))); }
function stoch(b, k, d, sm) { const hh = highest(b.map((x) => x.h), k), ll = lowest(b.map((x) => x.l), k); const raw = b.map((x, i) => (hh[i] == null ? null : hh[i] === ll[i] ? 50 : ((x.c - ll[i]) / (hh[i] - ll[i])) * 100)); const K = sma(raw, sm); return { K, D: sma(K, d) }; }
function dmi(b, p) { const up = [null], dn = [null]; for (let i = 1; i < b.length; i++) { const u = b[i].h - b[i - 1].h, d = b[i - 1].l - b[i].l; up.push(u > d && u > 0 ? u : 0); dn.push(d > u && d > 0 ? d : 0); } const atr = rma(tr(b), p); const pu = rma(up, p), pd = rma(dn, p); const pdi = pu.map((x, i) => (x == null || !atr[i] ? null : (100 * x) / atr[i])); const mdi = pd.map((x, i) => (x == null || !atr[i] ? null : (100 * x) / atr[i])); const dx = pdi.map((x, i) => (x == null || mdi[i] == null || x + mdi[i] === 0 ? null : (100 * Math.abs(x - mdi[i])) / (x + mdi[i]))); return { pdi, mdi, adx: rma(dx, p) }; }
function psar(b, step = 0.02, max = 0.2) { const o = Array(b.length).fill(null); if (b.length < 2) return o; let up = b[1].c >= b[0].c, sar = up ? b[0].l : b[0].h, ep = up ? b[0].h : b[0].l, af = step; for (let i = 1; i < b.length; i++) { sar = sar + af * (ep - sar); if (up) { sar = Math.min(sar, b[i - 1].l, b[Math.max(0, i - 2)].l); if (b[i].l < sar) { up = false; sar = ep; ep = b[i].l; af = step; } else if (b[i].h > ep) { ep = b[i].h; af = Math.min(af + step, max); } } else { sar = Math.max(sar, b[i - 1].h, b[Math.max(0, i - 2)].h); if (b[i].h > sar) { up = true; sar = ep; ep = b[i].h; af = step; } else if (b[i].l < ep) { ep = b[i].l; af = Math.min(af + step, max); } } o[i] = sar; } return o; }
function linreg(a, p) { return a.map((_, i) => { if (i < p - 1) return null; let sx = 0, sy = 0, sxy = 0, sxx = 0; for (let j = 0; j < p; j++) { const y = a[i - p + 1 + j]; sx += j; sy += y; sxy += j * y; sxx += j * j; } const m = (p * sxy - sx * sy) / (p * sxx - sx * sx); const c0 = (sy - m * sx) / p; return c0 + m * (p - 1); }); }
const shift = (a, n) => (n >= 0 ? Array(n).fill(null).concat(a.slice(0, a.length - n)) : a.slice(-n).concat(Array(-n).fill(null)));
const C = ['#f59e0b', '#38bdf8', '#a78bfa', '#f472b6', '#34d399', '#fb7185', '#facc15', '#60a5fa'];

// Registry: id -> { name, pane: 'main'|'sub', params, calc(bars, p) -> { lines:[{data,color,name,style}], hist?, levels?, dots? } }
export const INDICATORS = {
  sma: { name: 'Simple moving average (SMA)', pane: 'main', params: { period: 20 }, calc: (b, p) => ({ lines: [{ data: sma(cl(b), p.period), name: `SMA ${p.period}` }] }) },
  ema: { name: 'Exponential moving average (EMA)', pane: 'main', params: { period: 50 }, calc: (b, p) => ({ lines: [{ data: ema(cl(b), p.period), name: `EMA ${p.period}` }] }) },
  wma: { name: 'Weighted moving average (WMA)', pane: 'main', params: { period: 20 }, calc: (b, p) => ({ lines: [{ data: wma(cl(b), p.period), name: `WMA ${p.period}` }] }) },
  dema: { name: 'Double EMA (DEMA)', pane: 'main', params: { period: 20 }, calc: (b, p) => { const e = ema(cl(b), p.period), ee = ema(e, p.period); return { lines: [{ data: e.map((x, i) => (x == null || ee[i] == null ? null : 2 * x - ee[i])), name: `DEMA ${p.period}` }] }; } },
  tema: { name: 'Triple EMA (TEMA)', pane: 'main', params: { period: 20 }, calc: (b, p) => { const e1 = ema(cl(b), p.period), e2 = ema(e1, p.period), e3 = ema(e2, p.period); return { lines: [{ data: e1.map((x, i) => (e3[i] == null ? null : 3 * x - 3 * e2[i] + e3[i])), name: `TEMA ${p.period}` }] }; } },
  hma: { name: 'Hull moving average (HMA)', pane: 'main', params: { period: 21 }, calc: (b, p) => { const c = cl(b); const w1 = wma(c, Math.round(p.period / 2)), w2 = wma(c, p.period); const d = w1.map((x, i) => (x == null || w2[i] == null ? null : 2 * x - w2[i])); return { lines: [{ data: wma(d, Math.round(Math.sqrt(p.period))), name: `HMA ${p.period}` }] }; } },
  smma: { name: 'Smoothed moving average (SMMA)', pane: 'main', params: { period: 14 }, calc: (b, p) => ({ lines: [{ data: rma(cl(b), p.period), name: `SMMA ${p.period}` }] }) },
  bb: { name: 'Bollinger Bands', pane: 'main', params: { period: 20, dev: 2 }, calc: (b, p) => { const m = sma(cl(b), p.period), s = stdev(cl(b), p.period); return { lines: [{ data: m, name: 'BB mid' }, { data: m.map((x, i) => N(x + p.dev * s[i])), name: 'BB up' }, { data: m.map((x, i) => N(x - p.dev * s[i])), name: 'BB low' }] }; } },
  kc: { name: 'Keltner Channels', pane: 'main', params: { period: 20, mult: 2 }, calc: (b, p) => { const m = ema(cl(b), p.period), a = rma(tr(b), p.period); return { lines: [{ data: m, name: 'KC mid' }, { data: m.map((x, i) => N(x + p.mult * a[i])), name: 'KC up' }, { data: m.map((x, i) => N(x - p.mult * a[i])), name: 'KC low' }] }; } },
  dc: { name: 'Donchian Channels', pane: 'main', params: { period: 20 }, calc: (b, p) => { const h = highest(b.map((x) => x.h), p.period), l = lowest(b.map((x) => x.l), p.period); return { lines: [{ data: h, name: 'DC up' }, { data: l, name: 'DC low' }, { data: h.map((x, i) => (x == null ? null : (x + l[i]) / 2)), name: 'DC mid' }] }; } },
  env: { name: 'Envelopes', pane: 'main', params: { period: 20, pct: 0.1 }, calc: (b, p) => { const m = sma(cl(b), p.period); return { lines: [{ data: m.map((x) => N(x * (1 + p.pct / 100))), name: 'Env up' }, { data: m.map((x) => N(x * (1 - p.pct / 100))), name: 'Env low' }] }; } },
  psar: { name: 'Parabolic SAR', pane: 'main', params: { step: 0.02, max: 0.2 }, calc: (b, p) => ({ dots: psar(b, p.step, p.max), lines: [] }) },
  ichimoku: { name: 'Ichimoku Kinko Hyo', pane: 'main', params: { tenkan: 9, kijun: 26, senkou: 52 }, calc: (b, p) => { const H = b.map((x) => x.h), Lo = b.map((x) => x.l); const mid = (n) => highest(H, n).map((x, i) => (x == null ? null : (x + lowest(Lo, n)[i]) / 2)); const tk = mid(p.tenkan), kj = mid(p.kijun); const sa = shift(tk.map((x, i) => (x == null || kj[i] == null ? null : (x + kj[i]) / 2)), p.kijun), sb = shift(mid(p.senkou), p.kijun); return { lines: [{ data: tk, name: 'Tenkan' }, { data: kj, name: 'Kijun' }, { data: sa, name: 'Senkou A' }, { data: sb, name: 'Senkou B' }, { data: shift(cl(b), -p.kijun), name: 'Chikou' }] }; } },
  alligator: { name: 'Alligator', pane: 'main', params: {}, calc: (b) => { const m = b.map((x) => (x.h + x.l) / 2); return { lines: [{ data: shift(rma(m, 13), 8), name: 'Jaw', color: '#3b82f6' }, { data: shift(rma(m, 8), 5), name: 'Teeth', color: '#ef4444' }, { data: shift(rma(m, 5), 3), name: 'Lips', color: '#22c55e' }] }; } },
  pivots: { name: 'Pivot points (previous bar range)', pane: 'main', params: { lookback: 24 }, calc: (b, p) => { const n = p.lookback; const H = highest(b.map((x) => x.h), n), Lo = lowest(b.map((x) => x.l), n); const P = b.map((x, i) => (i < n ? null : (H[i - 1] + Lo[i - 1] + b[i - 1].c) / 3)); return { lines: [{ data: P, name: 'P' }, { data: P.map((x, i) => N(2 * x - Lo[i - 1])), name: 'R1' }, { data: P.map((x, i) => N(2 * x - H[i - 1])), name: 'S1' }] }; } },
  linreg: { name: 'Linear regression', pane: 'main', params: { period: 50 }, calc: (b, p) => ({ lines: [{ data: linreg(cl(b), p.period), name: `LinReg ${p.period}` }] }) },
  fractals: { name: 'Fractals', pane: 'main', params: {}, calc: (b) => { const up = Array(b.length).fill(null), dn = Array(b.length).fill(null); for (let i = 2; i < b.length - 2; i++) { if (b[i].h > b[i - 1].h && b[i].h > b[i - 2].h && b[i].h > b[i + 1].h && b[i].h > b[i + 2].h) up[i] = b[i].h; if (b[i].l < b[i - 1].l && b[i].l < b[i - 2].l && b[i].l < b[i + 1].l && b[i].l < b[i + 2].l) dn[i] = b[i].l; } return { lines: [], marks: [{ data: up, up: true }, { data: dn, up: false }] }; } },
  zigzag: { name: 'ZigZag', pane: 'main', params: { pct: 0.3 }, calc: (b, p) => { const o = Array(b.length).fill(null); if (!b.length) return { lines: [] }; let dir = 0, pi = 0, pv = b[0].c; o[0] = pv; for (let i = 1; i < b.length; i++) { const h = b[i].h, l = b[i].l; if (dir >= 0 && h > pv) { if (dir === 1) o[pi] = null; pv = h; pi = i; o[i] = h; dir = 1; } else if (dir <= 0 && l < pv) { if (dir === -1) o[pi] = null; pv = l; pi = i; o[i] = l; dir = -1; } else if (dir === 1 && (pv - l) / pv * 100 >= p.pct) { pv = l; pi = i; o[i] = l; dir = -1; } else if (dir === -1 && (h - pv) / pv * 100 >= p.pct) { pv = h; pi = i; o[i] = h; dir = 1; } } return { lines: [{ data: o, name: 'ZigZag', gaps: true }] }; } },
  rsi: { name: 'Relative Strength Index (RSI)', pane: 'sub', params: { period: 14 }, calc: (b, p) => ({ lines: [{ data: rsi(cl(b), p.period), name: `RSI ${p.period}` }], levels: [30, 70], range: [0, 100] }) },
  macd: { name: 'MACD', pane: 'sub', params: { fast: 12, slow: 26, signal: 9 }, calc: (b, p) => { const m = sub(ema(cl(b), p.fast), ema(cl(b), p.slow)); const s = ema(m, p.signal); return { lines: [{ data: m, name: 'MACD' }, { data: s, name: 'Signal' }], hist: sub(m, s), levels: [0] }; } },
  stoch: { name: 'Stochastic oscillator', pane: 'sub', params: { k: 14, d: 3, smooth: 3 }, calc: (b, p) => { const s = stoch(b, p.k, p.d, p.smooth); return { lines: [{ data: s.K, name: '%K' }, { data: s.D, name: '%D' }], levels: [20, 80], range: [0, 100] }; } },
  stochrsi: { name: 'Stochastic RSI', pane: 'sub', params: { period: 14 }, calc: (b, p) => { const r = rsi(cl(b), p.period); const hh = r.map((_, i) => { const w = r.slice(Math.max(0, i - p.period + 1), i + 1).filter((x) => x != null); return w.length < p.period ? null : Math.max(...w); }); const ll = r.map((_, i) => { const w = r.slice(Math.max(0, i - p.period + 1), i + 1).filter((x) => x != null); return w.length < p.period ? null : Math.min(...w); }); const k = r.map((x, i) => (hh[i] == null ? null : hh[i] === ll[i] ? 50 : ((x - ll[i]) / (hh[i] - ll[i])) * 100)); const K = sma(k, 3); return { lines: [{ data: K, name: 'K' }, { data: sma(K, 3), name: 'D' }], levels: [20, 80], range: [0, 100] }; } },
  cci: { name: 'Commodity Channel Index (CCI)', pane: 'sub', params: { period: 20 }, calc: (b, p) => { const tp = b.map((x) => (x.h + x.l + x.c) / 3); const m = sma(tp, p.period); const md = tp.map((_, i) => { if (m[i] == null) return null; let s = 0; for (let j = 0; j < p.period; j++) s += Math.abs(tp[i - j] - m[i]); return s / p.period; }); return { lines: [{ data: tp.map((x, i) => (m[i] == null || !md[i] ? null : (x - m[i]) / (0.015 * md[i]))), name: 'CCI' }], levels: [-100, 100] }; } },
  willr: { name: 'Williams %R', pane: 'sub', params: { period: 14 }, calc: (b, p) => { const hh = highest(b.map((x) => x.h), p.period), ll = lowest(b.map((x) => x.l), p.period); return { lines: [{ data: b.map((x, i) => (hh[i] == null || hh[i] === ll[i] ? null : ((hh[i] - x.c) / (hh[i] - ll[i])) * -100)), name: '%R' }], levels: [-80, -20], range: [-100, 0] }; } },
  mom: { name: 'Momentum', pane: 'sub', params: { period: 10 }, calc: (b, p) => { const c = cl(b); return { lines: [{ data: c.map((x, i) => (i < p.period ? null : (x / c[i - p.period]) * 100)), name: 'Momentum' }], levels: [100] }; } },
  roc: { name: 'Rate of change (ROC)', pane: 'sub', params: { period: 12 }, calc: (b, p) => { const c = cl(b); return { lines: [{ data: c.map((x, i) => (i < p.period ? null : ((x - c[i - p.period]) / c[i - p.period]) * 100)), name: 'ROC' }], levels: [0] }; } },
  atr: { name: 'Average True Range (ATR)', pane: 'sub', params: { period: 14 }, calc: (b, p) => ({ lines: [{ data: rma(tr(b), p.period), name: `ATR ${p.period}` }] }) },
  adx: { name: 'Average Directional Index (ADX, +DI, -DI)', pane: 'sub', params: { period: 14 }, calc: (b, p) => { const d = dmi(b, p.period); return { lines: [{ data: d.adx, name: 'ADX' }, { data: d.pdi, name: '+DI', color: '#22c55e' }, { data: d.mdi, name: '-DI', color: '#ef4444' }], levels: [25] }; } },
  aroon: { name: 'Aroon', pane: 'sub', params: { period: 25 }, calc: (b, p) => { const n = p.period; const up = b.map((_, i) => { if (i < n) return null; let k = 0; for (let j = 0; j <= n; j++) if (b[i - j].h >= b[i - k].h) k = j; return ((n - k) / n) * 100; }); const dn = b.map((_, i) => { if (i < n) return null; let k = 0; for (let j = 0; j <= n; j++) if (b[i - j].l <= b[i - k].l) k = j; return ((n - k) / n) * 100; }); return { lines: [{ data: up, name: 'Aroon up', color: '#22c55e' }, { data: dn, name: 'Aroon down', color: '#ef4444' }], range: [0, 100] }; } },
  ao: { name: 'Awesome Oscillator', pane: 'sub', params: {}, calc: (b) => { const m = b.map((x) => (x.h + x.l) / 2); return { lines: [], hist: sub(sma(m, 5), sma(m, 34)), levels: [0] }; } },
  ac: { name: 'Accelerator Oscillator', pane: 'sub', params: {}, calc: (b) => { const m = b.map((x) => (x.h + x.l) / 2); const ao = sub(sma(m, 5), sma(m, 34)); return { lines: [], hist: sub(ao, sma(ao, 5)), levels: [0] }; } },
  trix: { name: 'TRIX', pane: 'sub', params: { period: 15 }, calc: (b, p) => { const e = ema(ema(ema(cl(b), p.period), p.period), p.period); return { lines: [{ data: e.map((x, i) => (x == null || e[i - 1] == null ? null : ((x - e[i - 1]) / e[i - 1]) * 10000)), name: 'TRIX' }], levels: [0] }; } },
  dpo: { name: 'Detrended Price Oscillator', pane: 'sub', params: { period: 20 }, calc: (b, p) => { const c = cl(b), m = sma(c, p.period), k = Math.floor(p.period / 2) + 1; return { lines: [{ data: c.map((x, i) => (m[i - k] == null ? null : x - m[i - k])), name: 'DPO' }], levels: [0] }; } },
  uo: { name: 'Ultimate Oscillator', pane: 'sub', params: {}, calc: (b) => { const bp = b.map((x, i) => x.c - Math.min(x.l, i ? b[i - 1].c : x.l)); const trr = tr(b); const avg = (n) => bp.map((_, i) => { if (i < n) return null; let s1 = 0, s2 = 0; for (let j = 0; j < n; j++) { s1 += bp[i - j]; s2 += trr[i - j]; } return s2 ? s1 / s2 : null; }); const a7 = avg(7), a14 = avg(14), a28 = avg(28); return { lines: [{ data: a28.map((x, i) => (x == null ? null : (100 * (4 * a7[i] + 2 * a14[i] + x)) / 7)), name: 'UO' }], levels: [30, 70], range: [0, 100] }; } },
  stddev: { name: 'Standard deviation', pane: 'sub', params: { period: 20 }, calc: (b, p) => ({ lines: [{ data: stdev(cl(b), p.period), name: 'StdDev' }] }) },
  bulls: { name: 'Bulls and Bears Power', pane: 'sub', params: { period: 13 }, calc: (b, p) => { const e = ema(cl(b), p.period); return { lines: [{ data: b.map((x, i) => N(x.h - e[i])), name: 'Bulls', color: '#22c55e' }, { data: b.map((x, i) => N(x.l - e[i])), name: 'Bears', color: '#ef4444' }], levels: [0] }; } },
  chop: { name: 'Choppiness Index', pane: 'sub', params: { period: 14 }, calc: (b, p) => { const trr = tr(b); const hh = highest(b.map((x) => x.h), p.period), ll = lowest(b.map((x) => x.l), p.period); return { lines: [{ data: b.map((_, i) => { if (hh[i] == null || hh[i] === ll[i]) return null; let s = 0; for (let j = 0; j < p.period; j++) s += trr[i - j]; return (100 * Math.log10(s / (hh[i] - ll[i]))) / Math.log10(p.period); }), name: 'CHOP' }], levels: [38.2, 61.8], range: [0, 100] }; } },
  vortex: { name: 'Vortex Indicator', pane: 'sub', params: { period: 14 }, calc: (b, p) => { const trr = tr(b); const vp = b.map((x, i) => (i ? Math.abs(x.h - b[i - 1].l) : 0)), vm = b.map((x, i) => (i ? Math.abs(x.l - b[i - 1].h) : 0)); const sum = (a, i) => { let s = 0; for (let j = 0; j < p.period; j++) s += a[i - j]; return s; }; return { lines: [{ data: b.map((_, i) => (i < p.period ? null : sum(vp, i) / sum(trr, i))), name: 'VI+', color: '#22c55e' }, { data: b.map((_, i) => (i < p.period ? null : sum(vm, i) / sum(trr, i))), name: 'VI-', color: '#ef4444' }], levels: [1] }; } },
  kst: { name: 'Know Sure Thing (KST)', pane: 'sub', params: {}, calc: (b) => { const c = cl(b); const roc = (n) => c.map((x, i) => (i < n ? null : ((x - c[i - n]) / c[i - n]) * 100)); const k = [[10, 10, 1], [15, 10, 2], [20, 10, 3], [30, 15, 4]].map(([r, s, w]) => sma(roc(r), s).map((x) => N(x * w))); const kst = c.map((_, i) => (k.some((a) => a[i] == null) ? null : k.reduce((s, a) => s + a[i], 0))); return { lines: [{ data: kst, name: 'KST' }, { data: sma(kst, 9), name: 'Signal' }], levels: [0] }; } },
  chv: { name: 'Chaikin Volatility', pane: 'sub', params: { period: 10 }, calc: (b, p) => { const e = ema(b.map((x) => x.h - x.l), p.period); return { lines: [{ data: e.map((x, i) => (x == null || e[i - p.period] == null ? null : ((x - e[i - p.period]) / e[i - p.period]) * 100)), name: 'CHV' }], levels: [0] }; } },
  bbw: { name: 'Bollinger Band Width', pane: 'sub', params: { period: 20, dev: 2 }, calc: (b, p) => { const m = sma(cl(b), p.period), s = stdev(cl(b), p.period); return { lines: [{ data: m.map((x, i) => (x == null ? null : ((2 * p.dev * s[i]) / x) * 100)), name: 'BBW %' }] }; } },
  osma: { name: 'Moving Average of Oscillator (OsMA)', pane: 'sub', params: { fast: 12, slow: 26, signal: 9 }, calc: (b, p) => { const m = sub(ema(cl(b), p.fast), ema(cl(b), p.slow)); return { lines: [], hist: sub(m, sma(m, p.signal)), levels: [0] }; } }
};
function cl(b) { return b.map((x) => x.c); }

// ---------- chart ----------
export class Chart {
  constructor(host, { digits = 5, onSaveDrawings } = {}) {
    this.host = host; this.digits = digits; this.bars = []; this.type = 'candles'; this.inds = []; this.drawings = []; this.lines = [];
    this.barW = 8; this.offset = 0; this.tool = null; this.mouse = null; this.onSaveDrawings = onSaveDrawings;
    host.setAttribute('dir', 'ltr');
    this.cv = document.createElement('canvas'); host.append(this.cv);
    this.legend = document.createElement('div'); this.legend.className = 'chart-legend'; host.append(this.legend);
    this.ctx = this.cv.getContext('2d');
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(host);
    this.bind(); this.resize();
  }
  destroy() { this.ro.disconnect(); this.cv.remove(); this.legend.remove(); }
  resize() { const r = this.host.getBoundingClientRect(); const d = window.devicePixelRatio || 1; this.w = Math.max(50, r.width); this.h = Math.max(50, r.height); this.cv.width = this.w * d; this.cv.height = this.h * d; this.ctx.setTransform(d, 0, 0, d, 0, 0); this.draw(); }
  setData(bars, digits) { this.bars = bars.map((b) => ({ ...b, t: b.t < 1e11 ? b.t * 1000 : b.t })); if (digits != null) this.digits = digits; this.offset = 0; this.compute(); this.draw(); }
  setTf(sec) { this.tfMs = sec * 1000; }
  tick(bid) {
    const b = this.bars; if (!b.length || !this.tfMs) return;
    const now = Date.now(); const start = Math.floor(now / this.tfMs) * this.tfMs; const last = b[b.length - 1];
    if (start > last.t) { b.push({ t: start, o: last.c, h: Math.max(last.c, bid), l: Math.min(last.c, bid), c: bid }); if (b.length > 1500) b.shift(); this.compute(); }
    else { last.c = bid; if (bid > last.h) last.h = bid; if (bid < last.l) last.l = bid; this.computeLast(); }
    this.draw();
  }
  setIndicators(list) { this.inds = list.filter((x) => INDICATORS[x.id]); this.compute(); this.draw(); }
  compute() { this.results = this.inds.map((x) => ({ ...x, def: INDICATORS[x.id], r: INDICATORS[x.id].calc(this.bars, { ...INDICATORS[x.id].params, ...(x.params || {}) }) })); }
  computeLast() { this._dirty = (this._dirty || 0) + 1; if (this._dirty % 5 === 0) this.compute(); }
  setLines(lines) { this.lines = lines; this.draw(); }

  // geometry
  layout() {
    const subs = this.results ? this.results.filter((x) => x.def.pane === 'sub') : [];
    const axisW = 64, timeH = 20; const subH = subs.length ? Math.min(110, (this.h - timeH) * 0.22) : 0;
    const mainH = this.h - timeH - subH * subs.length;
    return { axisW, timeH, mainH, subH, subs, plotW: this.w - axisW };
  }
  visible() { const L = this.layout(); const n = Math.max(5, Math.floor(L.plotW / this.barW)); const end = Math.max(0, this.bars.length - this.offset); const start = Math.max(0, end - n); return { start, end, n, L }; }
  xOf(i, start, L) { return (i - start) * this.barW + this.barW / 2 + Math.max(0, L.plotW - (this.visibleCount || 0) * this.barW); }

  draw() {
    const ctx = this.ctx; if (!ctx) return;
    ctx.fillStyle = '#0b1222'; ctx.fillRect(0, 0, this.w, this.h);
    if (!this.bars.length) { ctx.fillStyle = '#8796b3'; ctx.fillText('…', 20, 20); return; }
    const { start, end, L } = this.visible(); this.visibleCount = end - start; this.view = { start, end, L };
    const vis = this.bars.slice(start, end);
    let hi = -Infinity, lo = Infinity;
    for (const b of vis) { if (b.h > hi) hi = b.h; if (b.l < lo) lo = b.l; }
    for (const r of (this.results || []).filter((x) => x.def.pane === 'main')) for (const ln of r.r.lines) for (let i = start; i < end; i++) { const v = ln.data[i]; if (v != null) { if (v > hi) hi = v; if (v < lo) lo = v; } }
    const pad = (hi - lo) * 0.08 || hi * 0.001; hi += pad; lo -= pad; this.scale = { hi, lo };
    const y = (p) => ((hi - p) / (hi - lo)) * L.mainH; this.y = y; this.p = (py) => hi - (py / L.mainH) * (hi - lo);
    const x = (i) => this.xOf(i, start, L);
    // grid & price axis
    ctx.font = '11px system-ui, sans-serif'; ctx.textBaseline = 'middle';
    const step = niceStep((hi - lo) / 8);
    ctx.strokeStyle = '#18233b'; ctx.fillStyle = '#8796b3'; ctx.lineWidth = 1;
    for (let p = Math.ceil(lo / step) * step; p < hi; p += step) { const yy = Math.round(y(p)) + 0.5; ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(L.plotW, yy); ctx.stroke(); ctx.fillText(p.toFixed(this.digits), L.plotW + 4, yy); }
    // time axis
    ctx.textBaseline = 'top'; const every = Math.max(1, Math.round(90 / this.barW));
    for (let i = start; i < end; i += every) { const xx = Math.round(x(i)) + 0.5; ctx.strokeStyle = '#141e34'; ctx.beginPath(); ctx.moveTo(xx, 0); ctx.lineTo(xx, L.mainH); ctx.stroke(); ctx.fillStyle = '#8796b3'; ctx.fillText(fmtT(this.bars[i].t, this.tfMs), xx - 20, this.h - L.timeH + 4); }
    // series
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, L.plotW, L.mainH); ctx.clip();
    const bw = Math.max(1, this.barW * 0.7);
    if (this.type === 'line') { ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 1.5; ctx.beginPath(); vis.forEach((b, k) => { const xx = x(start + k); k ? ctx.lineTo(xx, y(b.c)) : ctx.moveTo(xx, y(b.c)); }); ctx.stroke(); }
    else for (let k = 0; k < vis.length; k++) {
      const b = vis[k]; const xx = x(start + k); const up = b.c >= b.o; ctx.strokeStyle = ctx.fillStyle = up ? '#22c55e' : '#ef4444';
      ctx.beginPath(); ctx.moveTo(Math.round(xx) + 0.5, y(b.h)); ctx.lineTo(Math.round(xx) + 0.5, y(b.l)); ctx.stroke();
      if (this.type === 'bars') { ctx.beginPath(); ctx.moveTo(xx - bw / 2, y(b.o)); ctx.lineTo(xx, y(b.o)); ctx.moveTo(xx, y(b.c)); ctx.lineTo(xx + bw / 2, y(b.c)); ctx.stroke(); }
      else { const t0 = y(Math.max(b.o, b.c)), h0 = Math.max(1, Math.abs(y(b.o) - y(b.c))); ctx.fillRect(xx - bw / 2, t0, bw, h0); }
    }
    // main-pane indicators
    let ci = 0; const legendParts = [];
    for (const r of (this.results || []).filter((q) => q.def.pane === 'main')) {
      for (const ln of r.r.lines) { const col = ln.color || C[ci++ % C.length]; this.path(ln.data, start, end, x, y, col, ln.gaps); legendParts.push(`<span style="color:${col}">${ln.name}</span>`); }
      if (r.r.dots) { ctx.fillStyle = '#facc15'; for (let i = start; i < end; i++) if (r.r.dots[i] != null) { ctx.beginPath(); ctx.arc(x(i), y(r.r.dots[i]), 1.8, 0, 6.3); ctx.fill(); } legendParts.push('<span style="color:#facc15">SAR</span>'); }
      if (r.r.marks) for (const m of r.r.marks) { ctx.fillStyle = m.up ? '#22c55e' : '#ef4444'; for (let i = start; i < end; i++) if (m.data[i] != null) { const yy = y(m.data[i]) + (m.up ? -8 : 8); ctx.beginPath(); ctx.moveTo(x(i), yy); ctx.lineTo(x(i) - 4, yy + (m.up ? -5 : 5)); ctx.lineTo(x(i) + 4, yy + (m.up ? -5 : 5)); ctx.fill(); } }
    }
    // drawings
    for (const d of this.drawings) this.drawShape(d, start, L, x, y);
    if (this.pending && this.mouse) this.drawShape({ ...this.pending, b: this.toPoint(this.mouse) }, start, L, x, y, true);
    ctx.restore();
    // position/order lines & last price
    const last = this.bars[this.bars.length - 1];
    const all = [...this.lines, { price: last.c, color: last.c >= last.o ? '#22c55e' : '#ef4444', label: '', last: true }];
    for (const l of all) { const yy = Math.round(y(l.price)) + 0.5; if (yy < 0 || yy > L.mainH) continue; ctx.strokeStyle = l.color; ctx.setLineDash(l.last ? [2, 3] : [6, 4]); ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(L.plotW, yy); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = l.color; ctx.fillRect(L.plotW, yy - 8, L.axisW, 16); ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(l.price.toFixed(this.digits), L.plotW + 4, yy); if (l.label) { ctx.fillStyle = l.color; ctx.fillText(l.label, 6, yy - 9); } }
    // sub panes
    let top = L.mainH;
    for (const r of L.subs) {
      ctx.strokeStyle = '#22304d'; ctx.beginPath(); ctx.moveTo(0, top + 0.5); ctx.lineTo(this.w, top + 0.5); ctx.stroke();
      let shi = -Infinity, slo = Infinity;
      const series = [...r.r.lines.map((l) => l.data), ...(r.r.hist ? [r.r.hist] : [])];
      for (const s of series) for (let i = start; i < end; i++) { const v = s[i]; if (v != null) { shi = Math.max(shi, v); slo = Math.min(slo, v); } }
      if (r.r.range) { slo = r.r.range[0]; shi = r.r.range[1]; }
      if (!Number.isFinite(shi)) { top += L.subH; continue; }
      if (shi === slo) { shi += 1; slo -= 1; }
      const sy = (v) => top + 4 + ((shi - v) / (shi - slo)) * (L.subH - 8);
      ctx.fillStyle = '#8796b3'; ctx.textBaseline = 'middle'; ctx.fillText(fmtN(shi), L.plotW + 4, top + 8); ctx.fillText(fmtN(slo), L.plotW + 4, top + L.subH - 8);
      for (const lv of r.r.levels || []) { ctx.strokeStyle = '#2b3a5c'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(0, sy(lv)); ctx.lineTo(L.plotW, sy(lv)); ctx.stroke(); ctx.setLineDash([]); }
      if (r.r.hist) for (let i = start; i < end; i++) { const v = r.r.hist[i]; if (v == null) continue; ctx.fillStyle = v >= 0 ? '#22c55e88' : '#ef444488'; const z = sy(Math.max(slo, Math.min(shi, 0))); ctx.fillRect(x(i) - bw / 2, Math.min(z, sy(v)), bw, Math.abs(z - sy(v))); }
      let k = 0; for (const ln of r.r.lines) this.path(ln.data, start, end, x, sy, ln.color || C[k++ % C.length]);
      ctx.fillStyle = '#8796b3'; ctx.fillText(r.def.name.replace(/\s*\(.*\)/, '') + ' ' + Object.values({ ...r.def.params, ...(r.params || {}) }).join(','), 6, top + 10);
      top += L.subH;
    }
    // crosshair
    if (this.mouse && this.mouse.x < L.plotW) {
      const { x: mx, y: my } = this.mouse; ctx.strokeStyle = '#4b5d85'; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(mx + 0.5, 0); ctx.lineTo(mx + 0.5, this.h - L.timeH); if (my < L.mainH) { ctx.moveTo(0, my + 0.5); ctx.lineTo(L.plotW, my + 0.5); } ctx.stroke(); ctx.setLineDash([]);
      if (my < L.mainH) { ctx.fillStyle = '#334155'; ctx.fillRect(L.plotW, my - 8, L.axisW, 16); ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(this.p(my).toFixed(this.digits), L.plotW + 4, my); }
      const i = this.indexAt(mx); const b = this.bars[i];
      if (b) this.legend.innerHTML = `${fmtT(b.t, this.tfMs, true)} O <b>${b.o.toFixed(this.digits)}</b> H <b>${b.h.toFixed(this.digits)}</b> L <b>${b.l.toFixed(this.digits)}</b> C <b>${b.c.toFixed(this.digits)}</b><br>${legendParts.join(' · ')}`;
    } else this.legend.innerHTML = `O ${last.o.toFixed(this.digits)} H ${last.h.toFixed(this.digits)} L ${last.l.toFixed(this.digits)} C ${last.c.toFixed(this.digits)}<br>${legendParts.join(' · ')}`;
  }
  path(data, start, end, x, y, col, gaps) {
    const ctx = this.ctx; ctx.strokeStyle = col; ctx.lineWidth = 1.3; ctx.beginPath(); let pen = false;
    for (let i = start; i < end; i++) { const v = data[i]; if (v == null) { if (!gaps) pen = false; continue; } const xx = x(i), yy = y(v); if (pen) ctx.lineTo(xx, yy); else { ctx.moveTo(xx, yy); pen = true; } }
    ctx.stroke(); ctx.lineWidth = 1;
  }
  indexAt(px) { const { start, L } = this.view; return Math.max(0, Math.min(this.bars.length - 1, Math.floor((px - Math.max(0, L.plotW - this.visibleCount * this.barW)) / this.barW) + start)); }
  toPoint(m) { const i = this.indexAt(m.x); return { t: this.bars[i].t, p: this.p(m.y) }; }
  xOfT(t) { const i = this.bars.findIndex((b) => b.t >= t); const idx = i < 0 ? this.bars.length - 1 : i; return this.xOf(idx, this.view.start, this.view.L); }
  drawShape(d, start, L, x, y, ghost) {
    const ctx = this.ctx; if (!d.a) return; ctx.strokeStyle = ghost ? '#94a3b8' : d.color || '#e2bd45'; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = 1.3;
    const ax = this.xOfT(d.a.t), ay = y(d.a.p); const bx = d.b ? this.xOfT(d.b.t) : ax, by = d.b ? y(d.b.p) : ay;
    ctx.beginPath();
    if (d.kind === 'hline') { ctx.moveTo(0, ay); ctx.lineTo(L.plotW, ay); ctx.stroke(); ctx.fillText(d.a.p.toFixed(this.digits), 4, ay - 8); }
    else if (d.kind === 'vline') { ctx.moveTo(ax, 0); ctx.lineTo(ax, L.mainH); ctx.stroke(); }
    else if (d.kind === 'trend') { ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke(); }
    else if (d.kind === 'ray') { const k = bx === ax ? 0 : (by - ay) / (bx - ax); ctx.moveTo(ax, ay); ctx.lineTo(L.plotW, ay + k * (L.plotW - ax)); ctx.stroke(); }
    else if (d.kind === 'rect') { ctx.globalAlpha = 0.15; ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)); ctx.globalAlpha = 1; ctx.strokeRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)); }
    else if (d.kind === 'fib' && d.b) { for (const lv of [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]) { const p = d.b.p + (d.a.p - d.b.p) * lv; const yy = y(p); ctx.globalAlpha = 0.85; ctx.beginPath(); ctx.moveTo(Math.min(ax, bx), yy); ctx.lineTo(L.plotW, yy); ctx.stroke(); ctx.fillText(`${(lv * 100).toFixed(1)}%  ${p.toFixed(this.digits)}`, Math.min(ax, bx) + 2, yy - 7); } ctx.globalAlpha = 1; }
    else if (d.kind === 'text') { ctx.font = '12px system-ui'; ctx.fillText(d.text || '', ax, ay); }
  }
  bind() {
    const cv = this.cv; let drag = null;
    const pos = (e) => { const r = cv.getBoundingClientRect(); const pt = e.touches ? e.touches[0] : e; return { x: pt.clientX - r.left, y: pt.clientY - r.top }; };
    cv.addEventListener('mousemove', (e) => { this.mouse = pos(e); if (drag) { const dx = this.mouse.x - drag.x; const n = Math.round(dx / this.barW); if (n) { this.offset = Math.max(0, Math.min(this.bars.length - 10, this.offset + n)); drag.x = this.mouse.x; } } this.draw(); });
    cv.addEventListener('mouseleave', () => { this.mouse = null; drag = null; this.draw(); });
    cv.addEventListener('mousedown', (e) => {
      const m = pos(e);
      if (this.tool) {
        if (m.y > this.view.L.mainH) return;
        const pt = this.toPoint(m);
        if (['hline', 'vline', 'text'].includes(this.tool)) { const text = this.tool === 'text' ? prompt('Text') : null; if (this.tool !== 'text' || text) this.addDrawing({ kind: this.tool, a: pt, text }); this.tool = null; this.host.dispatchEvent(new CustomEvent('tool', { detail: null })); }
        else if (!this.pending) this.pending = { kind: this.tool, a: pt };
        else { this.addDrawing({ ...this.pending, b: pt }); this.pending = null; this.tool = null; this.host.dispatchEvent(new CustomEvent('tool', { detail: null })); }
        this.draw(); return;
      }
      drag = m;
    });
    window.addEventListener('mouseup', () => { drag = null; });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); this.barW = Math.max(2, Math.min(40, this.barW * (e.deltaY < 0 ? 1.15 : 0.87))); this.draw(); }, { passive: false });
    let tx = null;
    cv.addEventListener('touchstart', (e) => { tx = pos(e).x; }, { passive: true });
    cv.addEventListener('touchmove', (e) => { const x = pos(e).x; const n = Math.round((x - tx) / this.barW); if (n) { this.offset = Math.max(0, Math.min(this.bars.length - 10, this.offset + n)); tx = x; this.draw(); } }, { passive: true });
  }
  addDrawing(d) { this.drawings.push(d); if (this.onSaveDrawings) this.onSaveDrawings(this.drawings); }
  clearDrawings() { this.drawings = []; this.pending = null; if (this.onSaveDrawings) this.onSaveDrawings(this.drawings); this.draw(); }
  undoDrawing() { this.drawings.pop(); if (this.onSaveDrawings) this.onSaveDrawings(this.drawings); this.draw(); }
}
function niceStep(x) { const p = Math.pow(10, Math.floor(Math.log10(x))); const n = x / p; return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p; }
function fmtN(v) { const a = Math.abs(v); return a >= 1000 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(4); }
function fmtT(ms, tf, full) { const d = new Date(ms); const p = (n) => String(n).padStart(2, '0'); const date = `${p(d.getDate())}/${p(d.getMonth() + 1)}`; const time = `${p(d.getHours())}:${p(d.getMinutes())}`; if (full) return `${date} ${time}`; return tf >= 86400000 ? date : time; }
