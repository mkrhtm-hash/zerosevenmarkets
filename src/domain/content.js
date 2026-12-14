'use strict';
// Seed content: legal documents (REG-03), education (SRV-07), market analysis (SRV-05), economic calendar (SRV-04).
// Legal texts are placeholders for Legal to replace; they carry the structure and key client protections.

const LEGAL = [
  { code: 'client_agreement', title_en: 'Client Agreement', title_ar: 'اتفاقية العميل',
    body_en: `1. Parties. This agreement is between you and ZeroSevenMarkets Ltd, licensed by the Financial Services Commission (FSC), Mauritius, as an Investment Dealer (Full Service Dealer, excluding Underwriting), licence [FSC Licence No.].
2. Services. We provide execution-only dealing in contracts for difference (CFDs) on foreign exchange, indices, bullion and energies through ZeroSeven Trader. We do not give investment advice.
3. Client category. You are treated as a retail client. You benefit from negative balance protection: you can never lose more than the money in your account.
4. Margin and leverage. Leverage is dynamic and depends on the instrument, your exposure, your account equity and market conditions. We send a margin call at 100% margin level and close positions automatically at 50%, largest loss first.
5. Client money. Your money is held in segregated client accounts at approved banks, separate from company money, and reconciled daily.
6. Charges. Spreads, commissions and overnight swaps are published per account type. Islamic accounts carry no swap.
7. Complaints. See our Complaints Policy. You may refer unresolved complaints to the FSC or the Ombudsperson for Financial Services.
8. Governing law. The laws of the Republic of Mauritius.`,
    body_ar: `1. الأطراف. هذه الاتفاقية بينك وبين ZeroSevenMarkets Ltd المرخصة من لجنة الخدمات المالية (FSC) في موريشيوس كوسيط استثمار (وسيط خدمات كاملة، باستثناء الاكتتاب)، رقم الترخيص [FSC Licence No.].
2. الخدمات. نقدم تنفيذ صفقات عقود الفروقات على العملات والمؤشرات والمعادن الثمينة والطاقة عبر منصة ZeroSeven Trader دون تقديم أي مشورة استثمارية.
3. فئة العميل. تُعامل كعميل تجزئة وتستفيد من الحماية من الرصيد السالب: لا يمكنك أبداً خسارة أكثر من الأموال الموجودة في حسابك.
4. الهامش والرافعة. الرافعة ديناميكية وتعتمد على الأداة وحجم تعرضك وحقوق ملكية حسابك وظروف السوق. نرسل نداء الهامش عند مستوى 100% ونغلق المراكز تلقائياً عند 50% بدءاً بأكبر خسارة.
5. أموال العملاء. تُحفظ أموالك في حسابات منفصلة لدى بنوك معتمدة بعيداً عن أموال الشركة وتتم تسويتها يومياً.
6. الرسوم. فروق الأسعار والعمولات والمبادلات الليلية منشورة لكل نوع حساب. الحسابات الإسلامية بدون مبادلات.
7. الشكاوى. راجع سياسة الشكاوى. يمكنك إحالة الشكاوى غير المحلولة إلى لجنة الخدمات المالية أو أمين المظالم للخدمات المالية.
8. القانون الحاكم. قوانين جمهورية موريشيوس.` },
  { code: 'risk_disclosure', title_en: 'Risk Disclosure', title_ar: 'الإفصاح عن المخاطر',
    body_en: `CFDs are complex instruments and come with a high risk of losing money rapidly due to leverage. Leverage magnifies both gains and losses. Prices can gap, so stop-loss orders may be filled at a worse price. Overnight swaps can add cost over time. Market news, weekends and holidays can cause sharp moves; for this reason ZeroSevenMarkets reduces leverage on new positions around high-impact news and over weekends and holidays. Only trade with money you can afford to lose. Negative balance protection means you cannot lose more than your deposit.`,
    body_ar: `عقود الفروقات أدوات معقدة وتنطوي على مخاطر عالية لخسارة الأموال بسرعة بسبب الرافعة المالية. تضاعف الرافعة الأرباح والخسائر معاً. قد تحدث فجوات سعرية فيتم تنفيذ أوامر وقف الخسارة بسعر أسوأ. قد تضيف المبادلات الليلية تكلفة بمرور الوقت. يمكن أن تسبب الأخبار وعطلات نهاية الأسبوع والعطلات تحركات حادة؛ لذلك تخفض ZeroSevenMarkets الرافعة على المراكز الجديدة حول الأخبار المهمة وفي عطلات نهاية الأسبوع والعطلات. تداول فقط بأموال يمكنك تحمل خسارتها. تعني الحماية من الرصيد السالب أنه لا يمكنك خسارة أكثر من إيداعك.` },
  { code: 'execution_policy', title_en: 'Order Execution Policy', title_ar: 'سياسة تنفيذ الأوامر',
    body_en: `We act as agent/hybrid principal and take all sufficient steps to obtain the best possible result for you, considering price, costs, speed, likelihood of execution and settlement. Market orders are filled at the first available price. Pending orders and stops are filled at the first available price after the trigger; in a price gap this can be better or worse than requested (slippage is applied both ways and recorded). Every order carries a unique key so it can never be filled twice. Orders are rejected when the market is closed, outside trading hours, or when the price is stale. We monitor execution quality monthly.`,
    body_ar: `نعمل كوكيل/أصيل مختلط ونتخذ جميع الخطوات الكافية للحصول على أفضل نتيجة ممكنة لك مع مراعاة السعر والتكاليف والسرعة واحتمال التنفيذ والتسوية. تُنفذ أوامر السوق بأول سعر متاح. تُنفذ الأوامر المعلقة وأوامر الإيقاف بأول سعر متاح بعد التفعيل؛ وفي الفجوات السعرية قد يكون ذلك أفضل أو أسوأ من المطلوب (يُطبق الانزلاق في الاتجاهين ويُسجل). يحمل كل أمر مفتاحاً فريداً فلا يمكن تنفيذه مرتين. تُرفض الأوامر عند إغلاق السوق أو خارج ساعات التداول أو عند تقادم السعر. نراقب جودة التنفيذ شهرياً.` },
  { code: 'privacy', title_en: 'Privacy Policy', title_ar: 'سياسة الخصوصية',
    body_en: `We collect the personal data needed to open and run your account, meet our legal duties (KYC/AML, tax reporting under CRS/FATCA) and keep you informed. Identity documents are encrypted at rest and visible only to staff who need them; every access is logged. We keep records for at least 7 years as required by regulation. You can ask for a copy of your data or to correct it at any time.`,
    body_ar: `نجمع البيانات الشخصية اللازمة لفتح حسابك وإدارته والوفاء بالتزاماتنا القانونية (اعرف عميلك/مكافحة غسل الأموال، الإبلاغ الضريبي وفق CRS/FATCA) وإبقائك على اطلاع. تُشفّر وثائق الهوية عند التخزين ولا يطلع عليها إلا الموظفون الذين يحتاجونها؛ ويُسجل كل اطلاع. نحتفظ بالسجلات 7 سنوات على الأقل وفق المتطلبات التنظيمية. يمكنك طلب نسخة من بياناتك أو تصحيحها في أي وقت.` },
  { code: 'complaints', title_en: 'Complaints Policy', title_ar: 'سياسة الشكاوى',
    body_en: `You can complain through the client portal, by e-mail or by phone. We acknowledge every complaint within 5 business days and send a final response within the deadline set by the FSC. If you are not satisfied with our final response, you may refer the complaint to the Financial Services Commission, Mauritius, or to the Ombudsperson for Financial Services.`,
    body_ar: `يمكنك تقديم شكوى عبر بوابة العميل أو البريد الإلكتروني أو الهاتف. نؤكد استلام كل شكوى خلال 5 أيام عمل ونرسل رداً نهائياً ضمن المهلة التي تحددها لجنة الخدمات المالية. إذا لم تكن راضياً عن ردنا النهائي، يمكنك إحالة الشكوى إلى لجنة الخدمات المالية في موريشيوس أو إلى أمين المظالم للخدمات المالية.` },
  { code: 'conflicts', title_en: 'Conflicts of Interest Policy', title_ar: 'سياسة تضارب المصالح',
    body_en: `As a hybrid broker we may be the counterparty to some client trades. We manage this conflict through independent pricing from liquidity providers, best-execution monitoring, separation of dealing from sales, and staff trading rules. Introducing Brokers are paid rebates per lot; we disclose this and prohibit IBs from giving advice or handling client money.`,
    body_ar: `بصفتنا وسيطاً مختلطاً قد نكون الطرف المقابل في بعض صفقات العملاء. ندير هذا التضارب من خلال تسعير مستقل من مزودي السيولة ومراقبة أفضل تنفيذ وفصل التداول عن المبيعات وقواعد تداول الموظفين. يحصل الوسطاء المعرّفون على عمولات لكل لوت؛ ونفصح عن ذلك ونمنعهم من تقديم المشورة أو التعامل مع أموال العملاء.` },
  { code: 'ib_agreement', title_en: 'Introducing Broker Agreement', title_ar: 'اتفاقية الوسيط المعرّف',
    body_en: `You introduce clients to ZeroSevenMarkets and earn a rebate per round-turn lot on their closed trades, or a CPA amount per qualified client, as set in your plan. No rebate is paid on trades held less than 2 minutes or on wash trades between linked accounts. You must not give investment advice, handle client funds, or use marketing that has not been approved by our Compliance team; all materials must carry the risk warning. Breaches may lead to termination and forfeiture of unpaid commission.`,
    body_ar: `تقوم بتعريف العملاء على ZeroSevenMarkets وتحصل على عمولة لكل لوت كامل على صفقاتهم المغلقة، أو مبلغ CPA لكل عميل مؤهل، وفق خطتك. لا تُدفع عمولة على الصفقات المحتفظ بها أقل من دقيقتين أو على الصفقات الصورية بين الحسابات المرتبطة. يجب ألا تقدم مشورة استثمارية أو تتعامل مع أموال العملاء أو تستخدم مواد تسويقية غير معتمدة من فريق الامتثال؛ ويجب أن تحمل جميع المواد تحذير المخاطر. قد تؤدي المخالفات إلى إنهاء الاتفاقية ومصادرة العمولات غير المدفوعة.` }
];

const EDUCATION = [
  ['beginner', 'course', 'What is a CFD?', 'ما هو عقد الفروقات؟', 'A CFD lets you trade the price movement of an asset without owning it. You can go long (buy) or short (sell).', 'يتيح لك عقد الفروقات تداول حركة سعر أصل دون امتلاكه. يمكنك الشراء أو البيع على المكشوف.'],
  ['beginner', 'course', 'Pips, lots and spreads', 'النقاط واللوتات والفروقات السعرية', 'One standard lot in FX is 100,000 units of the base currency. A pip is usually 0.0001. The spread is the difference between bid and ask.', 'اللوت القياسي في الفوركس يساوي 100,000 وحدة من العملة الأساسية. النقطة عادة 0.0001. الفرق السعري هو الفرق بين سعر العرض والطلب.'],
  ['beginner', 'tutorial', 'Placing your first order on ZeroSeven Trader', 'وضع أول أمر على ZeroSeven Trader', 'Pick an instrument in Market Watch, choose volume, check the margin and effective leverage on the ticket, add a stop loss, then press Buy or Sell.', 'اختر أداة من مراقبة السوق وحدد الحجم وتحقق من الهامش والرافعة الفعلية في التذكرة وأضف وقف الخسارة ثم اضغط شراء أو بيع.'],
  ['intermediate', 'course', 'How dynamic leverage works', 'كيف تعمل الرافعة الديناميكية', 'Margin is charged slice by slice: the first lots use the highest leverage, larger exposure uses lower leverage. Equity tiers and news/weekend windows can lower it further.', 'يُحتسب الهامش شريحة تلو الأخرى: تستخدم اللوتات الأولى أعلى رافعة، ويستخدم التعرض الأكبر رافعة أقل. يمكن أن تخفضها شرائح حقوق الملكية ونوافذ الأخبار وعطلة نهاية الأسبوع أكثر.'],
  ['intermediate', 'course', 'Managing margin and stop-out', 'إدارة الهامش والإغلاق القسري', 'Margin level = equity / used margin. At 100% you get a margin call; at 50% positions close automatically, largest loss first.', 'مستوى الهامش = حقوق الملكية / الهامش المستخدم. عند 100% تتلقى نداء الهامش؛ وعند 50% تُغلق المراكز تلقائياً بدءاً بأكبر خسارة.'],
  ['intermediate', 'webinar', 'Trading around central bank decisions', 'التداول حول قرارات البنوك المركزية', 'Live webinar every Wednesday 15:00 GST. Learn why leverage is reduced 15 minutes either side of high-impact news.', 'ندوة مباشرة كل أربعاء الساعة 15:00 بتوقيت الخليج. تعرّف على سبب خفض الرافعة قبل وبعد الأخبار المهمة بـ15 دقيقة.'],
  ['advanced', 'course', 'Hedging and correlation', 'التحوط والارتباط', 'Hedging mode lets you hold buy and sell positions in the same symbol. Hedged margin follows the pricing group rule.', 'يتيح وضع التحوط الاحتفاظ بمراكز شراء وبيع على نفس الرمز. يتبع هامش التحوط قاعدة مجموعة التسعير.'],
  ['advanced', 'course', 'Futures-based CFDs and rollovers', 'عقود الفروقات المبنية على العقود الآجلة والترحيل', 'Brent and natural gas track futures. Before expiry, positions roll to the next contract with a price adjustment so your P/L is unchanged.', 'يتتبع خام برنت والغاز الطبيعي العقود الآجلة. قبل الانتهاء تُرحّل المراكز إلى العقد التالي مع تسوية سعرية فلا يتغير ربحك/خسارتك.'],
  ['beginner', 'glossary', 'Glossary: swap, margin level, stop-out', 'مسرد: المبادلة ومستوى الهامش والإغلاق القسري', 'Swap: overnight financing. Margin level: equity divided by used margin. Stop-out: automatic closing at 50% margin level.', 'المبادلة: تمويل ليلي. مستوى الهامش: حقوق الملكية مقسومة على الهامش المستخدم. الإغلاق القسري: الإغلاق التلقائي عند مستوى هامش 50%.']
];

const EVENT_TEMPLATES = [
  ['USD', 'Non-Farm Payrolls', 'الوظائف غير الزراعية', 'high', 5, 810], ['USD', 'CPI (YoY)', 'مؤشر أسعار المستهلك (سنوي)', 'high', 3, 810],
  ['USD', 'FOMC Rate Decision', 'قرار الفائدة من اللجنة الفيدرالية', 'high', 3, 1140], ['USD', 'Initial Jobless Claims', 'طلبات إعانة البطالة الأولية', 'medium', 4, 810],
  ['EUR', 'ECB Rate Decision', 'قرار الفائدة من البنك المركزي الأوروبي', 'high', 4, 795], ['EUR', 'German Ifo Business Climate', 'مناخ الأعمال الألماني Ifo', 'medium', 1, 540],
  ['GBP', 'BoE Rate Decision', 'قرار الفائدة من بنك إنجلترا', 'high', 4, 720], ['GBP', 'UK GDP (MoM)', 'الناتج المحلي البريطاني (شهري)', 'medium', 5, 420],
  ['JPY', 'BoJ Policy Rate', 'سعر الفائدة من بنك اليابان', 'high', 2, 180], ['AUD', 'RBA Rate Decision', 'قرار الفائدة من بنك الاحتياطي الأسترالي', 'high', 2, 210],
  ['CAD', 'BoC Rate Decision', 'قرار الفائدة من بنك كندا', 'high', 3, 885], ['CHF', 'SNB Policy Assessment', 'تقييم السياسة من البنك الوطني السويسري', 'medium', 4, 510],
  ['USD', 'ISM Manufacturing PMI', 'مؤشر مديري المشتريات الصناعي ISM', 'medium', 1, 900], ['USD', 'Crude Oil Inventories', 'مخزونات النفط الخام', 'medium', 3, 930]
];

// Rolling calendar: for each of the next `days` days place templated events on their weekday (UTC minutes).
function calendarEvents(fromMs, days = 10) {
  const out = []; const DAY = 86400000;
  const start = Date.parse(new Date(fromMs).toISOString().slice(0, 10) + 'T00:00:00Z');
  for (let d = -2; d < days; d++) {
    const day = start + d * DAY; const dow = new Date(day).getUTCDay();
    for (const [ccy, en, ar, impact, wd, min] of EVENT_TEMPLATES) {
      if (wd !== dow) continue;
      const cons = (Math.random() * 3).toFixed(1) + '%';
      out.push({ at: day + min * 60000, ccy, title_en: en, title_ar: ar, impact, consensus: cons, previous: (Math.random() * 3).toFixed(1) + '%' });
    }
  }
  return out;
}

function analysisPosts(nowMs) {
  const DAY = 86400000; const out = [];
  const topics = [
    ['EUR/USD holds range ahead of ECB', 'اليورو/دولار يحافظ على نطاقه قبل قرار المركزي الأوروبي', 'EUR/USD is consolidating between support and resistance as traders wait for the ECB. A break of the range could set the next direction; leverage on EUR pairs is reduced 15 minutes either side of the decision.', 'يتماسك زوج اليورو/دولار بين الدعم والمقاومة بانتظار قرار المركزي الأوروبي. قد يحدد كسر النطاق الاتجاه التالي؛ وتُخفض الرافعة على أزواج اليورو قبل القرار وبعده بـ15 دقيقة.'],
    ['Gold steady as yields ease', 'الذهب مستقر مع تراجع العوائد', 'Gold trades firm as US yields ease. Watch the US CPI release: high-impact USD news can move bullion sharply.', 'يتداول الذهب بثبات مع تراجع عوائد السندات الأمريكية. راقب صدور مؤشر أسعار المستهلك الأمريكي: يمكن للأخبار الأمريكية المهمة أن تحرك المعادن بقوة.'],
    ['Oil: inventories in focus', 'النفط: التركيز على المخزونات', 'Brent and WTI are sensitive to weekly inventory data. Brent is futures-based: check the rollover date on the contract specification page.', 'يتأثر خام برنت وغرب تكساس ببيانات المخزونات الأسبوعية. برنت مبني على العقود الآجلة: تحقق من تاريخ الترحيل في صفحة مواصفات العقد.'],
    ['US indices near record highs', 'المؤشرات الأمريكية قرب مستويات قياسية', 'US 500 and US Tech 100 extend gains on strong earnings. Index CFDs follow the underlying exchange hours with a daily break.', 'يواصل مؤشرا الولايات المتحدة 500 والتكنولوجيا 100 مكاسبهما بفضل أرباح قوية. تتبع عقود فروقات المؤشرات ساعات البورصة الأساسية مع استراحة يومية.'],
    ['GBP/USD after UK GDP', 'الجنيه/دولار بعد بيانات الناتج البريطاني', 'Sterling reacts to the latest UK GDP print. Key levels and scenarios inside.', 'يتفاعل الجنيه الإسترليني مع أحدث بيانات الناتج المحلي البريطاني. المستويات والسيناريوهات الرئيسية في الداخل.']
  ];
  for (let i = 0; i < 7; i++) { const t = topics[i % topics.length]; out.push({ at: nowMs - i * DAY, title_en: t[0], title_ar: t[1], body_en: t[2], body_ar: t[3] }); }
  return out;
}

module.exports = { LEGAL, EDUCATION, calendarEvents, analysisPosts };
