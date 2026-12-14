'use strict';
// Central business configuration for the regulated entity.
// All values are BRD v0.2 working assumptions for sign-off by Sales, Dealing and Compliance.
// Values marked "seed" are copied into the database at first start and are then
// changed only through the back office (four-eyes), never by code release.

const config = {
  entity: {
    id: 'ZSM-MU',
    legalName: 'ZeroSevenMarkets Ltd',
    brand: 'ZeroSevenMarkets',
    regulator: { en: 'Financial Services Commission (FSC), Mauritius', ar: 'لجنة الخدمات المالية (FSC)، موريشيوس' },
    licenceType: {
      en: 'Investment Dealer (Full Service Dealer, excluding Underwriting)',
      ar: 'وسيط استثمار (وسيط خدمات كاملة، باستثناء الاكتتاب)'
    },
    licenceNo: '[FSC Licence No.]',
    law: { en: 'Securities Act 2005 and Securities (Licensing) Rules 2007', ar: 'قانون الأوراق المالية لعام 2005 وقواعد الأوراق المالية (الترخيص) لعام 2007' },
    address: { en: '[Registered address], Ebène, Republic of Mauritius', ar: '[العنوان المسجل]، إيبين، جمهورية موريشيوس' },
    supportEmail: 'support@zerosevenmarkets.example',
    phone: '+230 000 0000',
    ombudsperson: { en: 'Ombudsperson for Financial Services, Mauritius', ar: 'أمين المظالم للخدمات المالية، موريشيوس' }
  },

  riskWarning: {
    en: 'Risk warning: CFDs are complex instruments and come with a high risk of losing money rapidly due to leverage. You should consider whether you understand how CFDs work and whether you can afford to take the high risk of losing your money.',
    ar: 'تحذير من المخاطر: عقود الفروقات أدوات معقدة وتنطوي على مخاطر عالية لخسارة الأموال بسرعة بسبب الرافعة المالية. يجب أن تفكر فيما إذا كنت تفهم كيفية عمل عقود الفروقات وما إذا كان بإمكانك تحمّل المخاطر العالية لخسارة أموالك.'
  },

  // Server time = UTC+2 (industry convention so that the FX week is Mon 00:00 to Fri 24:00).
  serverUtcOffsetHours: 2,

  baseCurrencies: ['USD', 'EUR', 'AED'],

  // ISO-3166 alpha-2. USA, FATF "call for action" jurisdictions, and others not permitted.
  restrictedCountries: ['US', 'KP', 'IR', 'MM', 'SY', 'CU'],
  // Higher-risk (FATF increased monitoring, illustrative) for risk rating.
  higherRiskCountries: ['YE', 'LB', 'SS', 'VE', 'HT', 'NG'],

  marginCallLevel: 100,
  stopOutLevel: 50,
  maxLiveAccountsPerProfile: 5,
  internalTransferMinMarginLevel: 150,
  stalePriceMs: 15000,
  demoVirtualFunds: 10000,

  accountTypes: {
    standard: { minDeposit: 100, currencies: ['USD', 'EUR', 'AED'], ibEligible: true, pricing: ['standard'] },
    raw: { minDeposit: 500, currencies: ['USD', 'EUR', 'AED'], ibEligible: true, pricing: ['raw'] },
    islamic: { minDeposit: 100, currencies: ['USD', 'EUR', 'AED'], ibEligible: true, pricing: ['standard', 'raw'], requiresDeclaration: true },
    demo: { minDeposit: 0, currencies: ['USD'], ibEligible: false, pricing: ['standard'] }
  },

  // seed: pricing groups (ACC-03). Markups are in pips of each instrument.
  pricingGroups: {
    standard: { name: 'Standard', markup: { fx_major: 1.0, fx_minor: 1.4, fx_exotic: 3.0, gold: 1.5, silver: 1.5, index: 0.6, energy: 2.0 }, commissionPerLotSide: 0, swapFree: 0, hedgedMarginPct: 50, maxLeverage: 500 },
    raw: { name: 'Raw', markup: { fx_major: 0, fx_minor: 0, fx_exotic: 0, gold: 0, silver: 0, index: 0, energy: 0 }, commissionPerLotSide: 3.5, swapFree: 0, hedgedMarginPct: 50, maxLeverage: 500 },
    islamic_standard: { name: 'Islamic (Standard pricing)', markup: { fx_major: 1.0, fx_minor: 1.4, fx_exotic: 3.0, gold: 1.5, silver: 1.5, index: 0.6, energy: 2.0 }, commissionPerLotSide: 0, swapFree: 1, hedgedMarginPct: 50, maxLeverage: 500 },
    islamic_raw: { name: 'Islamic (Raw pricing)', markup: { fx_major: 0, fx_minor: 0, fx_exotic: 0, gold: 0, silver: 0, index: 0, energy: 0 }, commissionPerLotSide: 3.5, swapFree: 1, hedgedMarginPct: 50, maxLeverage: 500 },
    demo: { name: 'Demo', markup: { fx_major: 1.0, fx_minor: 1.4, fx_exotic: 3.0, gold: 1.5, silver: 1.5, index: 0.6, energy: 2.0 }, commissionPerLotSide: 0, swapFree: 0, hedgedMarginPct: 50, maxLeverage: 500 }
  },

  // seed: dynamic leverage (section 11). upTo = lots; null = no upper bound.
  leverage: {
    exposureTiers: {
      fx_major: [{ upTo: 5, lev: 500 }, { upTo: 20, lev: 200 }, { upTo: 50, lev: 100 }, { upTo: null, lev: 50 }],
      fx_minor: [{ upTo: 5, lev: 400 }, { upTo: 20, lev: 200 }, { upTo: 50, lev: 100 }, { upTo: null, lev: 50 }],
      fx_exotic: [{ upTo: 2, lev: 100 }, { upTo: 10, lev: 50 }, { upTo: null, lev: 20 }],
      gold: [{ upTo: 2, lev: 200 }, { upTo: 10, lev: 100 }, { upTo: 30, lev: 50 }, { upTo: null, lev: 20 }],
      silver: [{ upTo: 2, lev: 100 }, { upTo: 10, lev: 50 }, { upTo: null, lev: 20 }],
      index: [{ upTo: 10, lev: 200 }, { upTo: 50, lev: 100 }, { upTo: null, lev: 50 }],
      energy: [{ upTo: 5, lev: 100 }, { upTo: 20, lev: 50 }, { upTo: null, lev: 20 }]
    },
    // account equity in USD equivalent
    equityTiers: [{ upTo: 10000, lev: 500 }, { upTo: 50000, lev: 200 }, { upTo: 200000, lev: 100 }, { upTo: null, lev: 50 }],
    windows: {
      newsBeforeMin: 15, newsAfterMin: 15, newsMaxLeverage: 100,
      weekendBeforeHours: 3, weekendAfterHours: 1, weekendMaxLeverage: 100,
      holidayBeforeHours: 3, holidayAfterHours: 1, holidayMaxLeverage: 100,
      warnBeforeMin: 60
    },
    equityTierNoticeHours: 24,
    clientChoices: [500, 400, 300, 200, 100, 50, 30, 20, 10]
  },

  appropriateness: { passMark: 7, coolingOffHours: 24 },
  otp: { ttlMinutes: 10, maxAttempts: 5 },
  session: { idleMinutes: 30, absoluteHours: 12 },
  onboarding: { progressDays: 30, reminderHours: [24, 72], approvalSlaMinutesAuto: 15, approvalSlaBusinessHoursManual: 4 },
  complaints: { acknowledgeBusinessDays: 5, resolveBusinessDays: 15 }, // FSC deadline: working assumption for Compliance
  retentionYears: 7,

  ib: {
    // USD per round-turn lot by product class (indicative, section 13.1)
    rates: { fx: 8, bullion: 10, index: 4, energy: 6 },
    tierSharePct: [100, 25], // tier 1 = own clients, tier 2 = master IB share of sub-IB rate. Extensible.
    rawCommissionShareMaxPerLot: 2,
    minHoldSeconds: 120,
    washWindowSeconds: 60,
    cpa: { amount: 300, minDepositUSD: 200, minLots: 1 },
    postingHourServer: 0, postingMinuteServer: 30
  },

  swaps: { rolloverHourNY: 17, defaultTripleDay: 3 },

  payments: {
    minWithdrawalUSD: 10,
    withdrawalSlaBusinessDays: 1,
    // per transaction / per day limits in USD by client risk rating (PSP-05)
    limits: {
      low: { perTx: 50000, perDay: 100000 },
      medium: { perTx: 25000, perDay: 50000 },
      high: { perTx: 10000, perDay: 20000 }
    },
    aml: { largeUSD: 10000, structuringBandLowUSD: 8000, structuringCount: 3, rapidHours: 48, rapidMaxLots: 1 },
    // Fixed reference rates for local-currency payment amounts (pegged currencies). Amount per 1 USD.
    localRates: { AED: 3.6725, SAR: 3.75, KWD: 0.307, QAR: 3.64, BHD: 0.376, OMR: 0.3845, JOD: 0.709, EGP: 48.5, USD: 1, EUR: 0.858, USDT: 1 },
    localCountries: { AE: 'AED', SA: 'SAR', KW: 'KWD', QA: 'QAR', BH: 'BHD', OM: 'OMR', JO: 'JOD', EG: 'EGP' }
  },

  countries: [
    ['AE', 'United Arab Emirates', 'الإمارات العربية المتحدة'], ['SA', 'Saudi Arabia', 'المملكة العربية السعودية'],
    ['KW', 'Kuwait', 'الكويت'], ['QA', 'Qatar', 'قطر'], ['BH', 'Bahrain', 'البحرين'], ['OM', 'Oman', 'عُمان'],
    ['JO', 'Jordan', 'الأردن'], ['EG', 'Egypt', 'مصر'], ['MA', 'Morocco', 'المغرب'], ['TN', 'Tunisia', 'تونس'],
    ['DZ', 'Algeria', 'الجزائر'], ['IQ', 'Iraq', 'العراق'], ['LB', 'Lebanon', 'لبنان'], ['YE', 'Yemen', 'اليمن'],
    ['MU', 'Mauritius', 'موريشيوس'], ['ZA', 'South Africa', 'جنوب أفريقيا'], ['NG', 'Nigeria', 'نيجيريا'], ['KE', 'Kenya', 'كينيا'],
    ['IN', 'India', 'الهند'], ['PK', 'Pakistan', 'باكستان'], ['MY', 'Malaysia', 'ماليزيا'], ['ID', 'Indonesia', 'إندونيسيا'],
    ['SG', 'Singapore', 'سنغافورة'], ['TH', 'Thailand', 'تايلاند'], ['VN', 'Vietnam', 'فيتنام'], ['TR', 'Türkiye', 'تركيا'],
    ['GB', 'United Kingdom', 'المملكة المتحدة'], ['DE', 'Germany', 'ألمانيا'], ['FR', 'France', 'فرنسا'], ['BR', 'Brazil', 'البرازيل'],
    ['MX', 'Mexico', 'المكسيك'], ['CL', 'Chile', 'تشيلي'], ['VE', 'Venezuela', 'فنزويلا'],
    ['US', 'United States', 'الولايات المتحدة'], ['IR', 'Iran', 'إيران'], ['KP', 'North Korea', 'كوريا الشمالية'],
    ['MM', 'Myanmar', 'ميانمار'], ['SY', 'Syria', 'سوريا'], ['CU', 'Cuba', 'كوبا']
  ],

  roles: ['client', 'ib', 'support', 'compliance', 'mlro', 'dealer', 'finance', 'partnerships', 'admin']
};

module.exports = config;
