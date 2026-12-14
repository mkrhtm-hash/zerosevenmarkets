'use strict';
// Product master seed (section 10, PRD-01). After first start the product master lives in the
// database and is changed by Dealing in the back office (PRD-03), never by code release.

const FX_WEEK = { days: [1, 2, 3, 4, 5], sessions: [[0, 1440]] };
const H23 = { days: [1, 2, 3, 4, 5], sessions: [[60, 1440]] };
const US_IDX = { days: [1, 2, 3, 4, 5], sessions: [[60, 1395], [1410, 1440]] };
const EU_IDX = { days: [1, 2, 3, 4, 5], sessions: [[180, 1380]] };
const JP_IDX = { days: [1, 2, 3, 4, 5], sessions: [[60, 1435]] };
const HK_IDX = { days: [1, 2, 3, 4, 5], sessions: [[195, 360], [420, 1260]] };
const HOLIDAYS = ['2026-12-25', '2027-01-01'];

// value of 1 unit of currency in USD (seed reference prices)
const USDV = { USD: 1, EUR: 1.165, GBP: 1.335, AUD: 0.655, NZD: 0.585, CAD: 1 / 1.385, CHF: 1 / 0.805, JPY: 1 / 152.4,
  NOK: 1 / 10.6, SEK: 1 / 9.4, TRY: 1 / 42.5, ZAR: 1 / 17.6, MXN: 1 / 18.4, SGD: 1 / 1.29, HKD: 1 / 7.78, PLN: 1 / 3.62,
  HUF: 1 / 330, CZK: 1 / 20.8, CNH: 1 / 7.1, THB: 1 / 32.4, DKK: 1 / 6.41 };

const CCY_AR = { EUR: 'اليورو', USD: 'الدولار الأمريكي', GBP: 'الجنيه الإسترليني', JPY: 'الين الياباني', CHF: 'الفرنك السويسري',
  AUD: 'الدولار الأسترالي', CAD: 'الدولار الكندي', NZD: 'الدولار النيوزيلندي', NOK: 'الكرونة النرويجية', SEK: 'الكرونة السويدية',
  TRY: 'الليرة التركية', ZAR: 'الراند الجنوب أفريقي', MXN: 'البيزو المكسيكي', SGD: 'الدولار السنغافوري', HKD: 'دولار هونغ كونغ',
  PLN: 'الزلوتي البولندي', HUF: 'الفورنت المجري', CZK: 'الكرونة التشيكية', CNH: 'اليوان الصيني', THB: 'البات التايلاندي', DKK: 'الكرونة الدنماركية' };
const CCY_EN = { EUR: 'Euro', USD: 'US Dollar', GBP: 'British Pound', JPY: 'Japanese Yen', CHF: 'Swiss Franc', AUD: 'Australian Dollar',
  CAD: 'Canadian Dollar', NZD: 'New Zealand Dollar', NOK: 'Norwegian Krone', SEK: 'Swedish Krona', TRY: 'Turkish Lira',
  ZAR: 'South African Rand', MXN: 'Mexican Peso', SGD: 'Singapore Dollar', HKD: 'Hong Kong Dollar', PLN: 'Polish Zloty',
  HUF: 'Hungarian Forint', CZK: 'Czech Koruna', CNH: 'Chinese Yuan (offshore)', THB: 'Thai Baht', DKK: 'Danish Krone' };

const MAJORS = ['EURUSD', 'GBPUSD', 'USDJPY', 'USDCHF', 'AUDUSD', 'USDCAD', 'NZDUSD'];
const MINORS = ['EURGBP', 'EURAUD', 'EURNZD', 'EURCAD', 'EURCHF', 'EURJPY', 'GBPAUD', 'GBPNZD', 'GBPCAD', 'GBPCHF', 'GBPJPY',
  'AUDNZD', 'AUDCAD', 'AUDCHF', 'AUDJPY', 'NZDCAD', 'NZDCHF', 'NZDJPY', 'CADCHF', 'CADJPY', 'CHFJPY', 'EURNOK', 'EURSEK', 'USDNOK', 'USDSEK'];
const EXOTICS = ['USDTRY', 'USDZAR', 'USDMXN', 'EURTRY', 'USDSGD', 'USDHKD', 'USDPLN', 'USDHUF', 'USDCZK', 'USDCNH', 'USDTHB',
  'EURPLN', 'EURHUF', 'USDDKK', 'GBPZAR'];

// swap points (in ticks) per lot per night [long, short] - illustrative
const SWAPS = { EURUSD: [-7.5, 2.1], GBPUSD: [-4.2, -1.1], USDJPY: [6.5, -18.4], USDCHF: [4.1, -12.0], AUDUSD: [-3.4, -0.8],
  USDCAD: [-1.2, -4.9], NZDUSD: [-2.9, -1.5], USDTRY: [-1450, 820], EURTRY: [-1520, 860], USDZAR: [-210, 95], USDMXN: [-260, 120] };

function fxInstrument(sym, category, sort) {
  const base = sym.slice(0, 3), quote = sym.slice(3);
  const price = USDV[base] / USDV[quote];
  const big = price > 20;
  const digits = big ? 3 : 5;
  const tier = category === 'major' ? 'fx_major' : category === 'minor' ? 'fx_minor' : 'fx_exotic';
  const [sl, ss] = SWAPS[sym] || (category === 'exotic' ? [-120, 40] : [-5.5, -0.5]);
  return {
    symbol: sym, display: `${base}/${quote}`,
    name_en: `${CCY_EN[base]} vs ${CCY_EN[quote]}`, name_ar: `${CCY_AR[base]} مقابل ${CCY_AR[quote]}`,
    asset_class: 'forex', category: `fx_${category}`, tier_group: tier, rebate_class: 'fx',
    base_ccy: base, quote_ccy: quote, contract_size: 100000, digits, tick_size: Math.pow(10, -digits), pip_size: big ? 0.01 : 0.0001,
    min_lot: 0.01, max_lot: 100, lot_step: 0.01,
    max_leverage: category === 'major' ? 500 : category === 'minor' ? 400 : 100,
    swap_long: sl, swap_short: ss, triple_day: 3, hours: FX_WEEK, holidays: [],
    news_ccys: [base, quote], base_price: +price.toFixed(digits),
    volatility: category === 'major' ? 0.006 : category === 'minor' ? 0.007 : (base === 'USD' && quote === 'HKD' ? 0.0005 : 0.009),
    raw_spread: category === 'major' ? 0.15 : category === 'minor' ? 0.6 : (quote === 'HKD' ? 8 : 25), sort
  };
}

function seedInstruments() {
  const list = [];
  let n = 0;
  MAJORS.forEach((s) => list.push(fxInstrument(s, 'major', n++)));
  MINORS.forEach((s) => list.push(fxInstrument(s, 'minor', n++)));
  EXOTICS.forEach((s) => list.push(fxInstrument(s, 'exotic', n++)));

  const idx = (symbol, display, en, ar, ccy, price, major, hours, spread, triple) => ({
    symbol, display, name_en: en, name_ar: ar, asset_class: 'indices', category: major ? 'index_major' : 'index_other',
    tier_group: 'index', rebate_class: 'index', base_ccy: ccy, quote_ccy: ccy, contract_size: 1, digits: 1, tick_size: 0.1, pip_size: 1,
    min_lot: 0.1, max_lot: 500, lot_step: 0.1, max_leverage: major ? 200 : 100, swap_long: -45, swap_short: 8, triple_day: triple,
    hours, holidays: HOLIDAYS, news_ccys: [ccy], base_price: price, volatility: 0.012, raw_spread: spread, sort: n++
  });
  list.push(idx('US30', 'US 30', 'US Wall Street 30 Index', 'مؤشر وول ستريت 30 الأمريكي', 'USD', 44250, true, US_IDX, 1.2, 5));
  list.push(idx('US500', 'US 500', 'US 500 Index', 'مؤشر الولايات المتحدة 500', 'USD', 6215, true, US_IDX, 0.4, 5));
  list.push(idx('USTEC', 'US Tech 100', 'US Tech 100 Index', 'مؤشر التكنولوجيا الأمريكي 100', 'USD', 22140, true, US_IDX, 0.9, 5));
  list.push(idx('GER40', 'Germany 40', 'Germany 40 Index', 'مؤشر ألمانيا 40', 'EUR', 23480, true, EU_IDX, 0.9, 5));
  list.push(idx('UK100', 'UK 100', 'UK 100 Index', 'مؤشر المملكة المتحدة 100', 'GBP', 9120, true, EU_IDX, 0.8, 5));
  list.push(idx('JPN225', 'Japan 225', 'Japan 225 Index', 'مؤشر اليابان 225', 'JPY', 40980, false, JP_IDX, 7, 5));
  list.push(idx('HK50', 'Hong Kong 50', 'Hong Kong 50 Index', 'مؤشر هونغ كونغ 50', 'HKD', 25120, false, HK_IDX, 6, 5));

  const bull = (symbol, display, en, ar, base, quote, size, price, tier, maxLev, digits, pip, spread, vol, news, sw) => ({
    symbol, display, name_en: en, name_ar: ar, asset_class: 'bullion', category: 'bullion', tier_group: tier, rebate_class: 'bullion',
    base_ccy: base, quote_ccy: quote, contract_size: size, digits, tick_size: Math.pow(10, -digits), pip_size: pip,
    min_lot: 0.01, max_lot: 50, lot_step: 0.01, max_leverage: maxLev, swap_long: sw[0], swap_short: sw[1], triple_day: 3,
    hours: H23, holidays: HOLIDAYS, news_ccys: news, base_price: price, volatility: vol, raw_spread: spread, sort: n++
  });
  list.push(bull('XAUUSD', 'XAU/USD', 'Gold vs US Dollar', 'الذهب مقابل الدولار الأمريكي', 'XAU', 'USD', 100, 4152.4, 'gold', 200, 2, 0.1, 1.2, 0.013, ['USD'], [-4550, 1980]));
  list.push(bull('XAGUSD', 'XAG/USD', 'Silver vs US Dollar', 'الفضة مقابل الدولار الأمريكي', 'XAG', 'USD', 5000, 48.52, 'silver', 100, 3, 0.01, 2, 0.02, ['USD'], [-520, 210]));
  list.push(bull('XAUEUR', 'XAU/EUR', 'Gold vs Euro', 'الذهب مقابل اليورو', 'XAU', 'EUR', 100, 3564.3, 'gold', 200, 2, 0.1, 2, 0.013, ['USD', 'EUR'], [-3900, 1500]));

  const en = (symbol, display, enn, ar, size, price, digits, pip, spread, vol, fut, sw) => ({
    symbol, display, name_en: enn, name_ar: ar, asset_class: 'energies', category: 'energy', tier_group: 'energy', rebate_class: 'energy',
    base_ccy: symbol, quote_ccy: 'USD', contract_size: size, digits, tick_size: Math.pow(10, -digits), pip_size: pip,
    min_lot: 0.01, max_lot: 50, lot_step: 0.01, max_leverage: 100, swap_long: sw[0], swap_short: sw[1], triple_day: 5,
    hours: H23, holidays: HOLIDAYS, news_ccys: ['USD'], base_price: price, volatility: vol, raw_spread: spread, sort: n++,
    is_futures: fut ? 1 : 0, expiry: fut || null
  });
  list.push(en('USOIL', 'WTI Spot', 'WTI Crude Oil (spot)', 'خام غرب تكساس الوسيط (فوري)', 1000, 68.45, 2, 0.01, 3, 0.02, null, [-850, 120]));
  list.push(en('WTIF', 'WTI Futures', 'WTI Crude Oil (futures-based)', 'خام غرب تكساس الوسيط (عقود آجلة)', 1000, 68.92, 2, 0.01, 3, 0.02, '2026-12-18', [0, 0]));
  list.push(en('UKOIL', 'Brent', 'Brent Crude Oil (futures-based)', 'خام برنت (عقود آجلة)', 1000, 72.31, 2, 0.01, 3, 0.019, '2026-12-29', [0, 0]));
  list.push(en('NGAS', 'Natural Gas', 'Natural Gas (futures-based)', 'الغاز الطبيعي (عقود آجلة)', 10000, 3.852, 3, 0.001, 4, 0.035, '2026-12-24', [0, 0]));
  return list;
}

module.exports = { seedInstruments };
