import type { Locale } from './i18n';

export type ElementKey = 'Wood' | 'Fire' | 'Earth' | 'Metal' | 'Water';

export interface UiDictionary {
  metaTitle: string;
  metaDescription: string;
  nav: {
    brand: string;
    bazi: string;
    iching: string;
    guides: string;
    recover: string;
    account: string;
    accountLink: string;
    profilesLink: string;
    privacy: string;
  };
  footer: {
    tagline: string;
    termsLink: string;
    privacyPolicyLink: string;
    refundLink: string;
    privacyLink: string;
    recoverLink: string;
    disclaimer: string;
  };
  elements: Record<ElementKey, string>;
  pillars: {
    year: string;
    month: string;
    day: string;
    hour: string;
    omitted: string;
  };
  home: {
    badge: string;
    headline: string;
    subtitle: string;
    highlights: Array<{ title: string; desc: string }>;
    formTitle: string;
    formSubtitle: string;
  };
  form: {
    presetLabel: string;
    presets: {
      nycKnown: string;
      nycCrossDay: string;
      shanghaiUnknown: string;
      tokyoMorning: string;
    };
    birthDate: string;
    timePrecision: string;
    precisionOptions: {
      exact: string;
      range: string;
      unknown: string;
    };
    birthTime: string;
    birthPeriod: string;
    rangeOptions: {
      early_morning: string;
      morning: string;
      afternoon: string;
      evening: string;
      late_night: string;
    };
    birthCity: string;
    cityPlaceholder: string;
    citySelectedPrefix: string;
    cityNotFoundHint: string;
    cityNoResult: string;
    gender: string;
    genderOptions: {
      unspecified: string;
      female: string;
      male: string;
    };
    submitIdle: string;
    submitLoading: string;
    errSelectCity: string;
    errGenerateFailed: string;
    errNetwork: string;
  };
  chart: {
    backHome: string;
    titlePrefix: string;
    dayMasterLabel: string;
    zodiacBadge: string;
    zodiacDiff: string;
    zodiacSame: string;
    boundaryWarnTitle: string;
    boundaryCandidatePrefix: string;
    boundaryCandidateHours: string;
    crossDayAlert: string;
    sellableReady: string;
    sellableThreePillar: string;
    sellableBlocked: string;
    calcMetaTitle: string;
    civilTimeLabel: string;
    solarTimeLabel: string;
    eqTimeLabel: string;
    lonOffsetLabel: string;
    unknownRangeTitle: string;
    unknownRangeSubtitle: string;
    candidateDayMasters: string;
    stabilityStable: string;
    stabilityVaries: string;
    yearStemBranch: string;
    monthStemBranch: string;
    dayMaster: string;
    hourColumn: string;
    fiveElementsTitle: string;
    fiveElementsNote: string;
    freeProfileTitle: string;
    snapshotBadge: string;
    personalityFocus: string;
    hypotheticalBadge: string;
    shareCardPreviewTitle: string;
    downloadSvg: string;
    paidCardTitle: string;
    paidCardPrice: string;
    paidCardDesc: string;
    paidCardChaptersTitle: string;
    chapterTitles: string[];
    chapterDescriptions: string[];
    dossierFeatures: string[];
    almanacCardTitle: string;
    almanacCardPrice: string;
    almanacCardDesc: string;
    almanacCheckoutBtn: string;
    almanacChapterTitles: string[];
    almanacChapterDescriptions: string[];
    almanacFeatures: string[];
    hiddenStemsLabel: string;
    naYinLabel: string;
    blockedPurchaseTitle: string;
    blockedPurchaseDesc: string;
    blockedRefineBtn: string;
    threePillarNoticeTitle: string;
    threePillarNoticeDesc: string;
    threePillarAckLabel: string;
    emailLabel: string;
    emailPlaceholder: string;
    checkoutBtn: string;
    checkoutLoading: string;
    checkoutErrEmail: string;
    checkoutErrAck: string;
    checkoutErrFailed: string;
    checkoutErrNetwork: string;
    privacyDeleteLink: string;
  };
  orderStatus: {
    title: string;
    subtitlePrefix: string;
    missingOrder: string;
    paymentLabel: string;
    jobLabel: string;
    entitlementLabel: string;
    progressLabel: string;
    chaptersUnit: string;
    readyNotice: string;
    openReportBtn: string;
    generatingNotice: string;
    terminalFailedTitle: string;
    terminalFailedDesc: string;
    refundRequestedNotice: string;
    requestRefundBtn: string;
    refundSuccess: string;
    refundError: string;
    disputeNotice: string;
    refundedNotice: string;
    deletedNotice: string;
    refreshBtn: string;
    recoverLink: string;
    emailSentNote: string;
  };
  report: {
    title: string;
    editionBadge: string;
    almanacTitle: string;
    almanacEditionBadge: string;
    annualOverviewTitle: string;
    monthlyFocusLabel: string;
    monthlyPrecautionLabel: string;
    rhythmTags: {
      active_shift: string;
      harmony_support: string;
      steady_pace: string;
    };
    orderPrefix: string;
    entitlementBadge: string;
    printPdfBtn: string;
    tocTitle: string;
    overviewNavLabel: string;
    summaryNavLabel: string;
    summaryTitle: string;
    summarySubtitle: string;
    summaryKeywordsLabel: string;
    summaryOutlineLabel: string;
    summaryTopActionsLabel: string;
    modeFullLabel: string;
    modeSkimLabel: string;
    modeSkimHint: string;
    strengthLabel: string;
    riskLabel: string;
    scenarioTitle: string;
    scenarioSituationLabel: string;
    scenarioInstinctLabel: string;
    scenarioBetterMoveLabel: string;
    appendixNavLabel: string;
    chartMatrixTitle: string;
    chartMatrixSubtitle: string;
    lockedSampleTitle: string;
    lockedSampleNote: string;
    chapterPrefix: string;
    coreTakeawayLabel: string;
    evidenceAnchorsLabel: string;
    actionableAdviceLabel: string;
    reflectionQuestionsLabel: string;
    evidenceNotePrefix: string;
    appendixTitle: string;
    appendixIntro: string;
    noChaptersYet: string;
    checkStatusLink: string;
    askIChingBtn: string;
    privacyDeleteLink: string;
    blockedTitle: string;
    blockedDesc: string;
    blockedRecoverLink: string;
  };
  recover: {
    badge: string;
    title: string;
    subtitle: string;
    emailLabel: string;
    emailPlaceholder: string;
    submitIdle: string;
    submitLoading: string;
    errFailed: string;
    sentTitle: string;
    mockModeHint: string;
    mockLinkText: string;
  };
  privacy: {
    badge: string;
    title: string;
    subtitle: string;
    lifecycleTitle: string;
    lifecycleItems: string[];
    emailLabel: string;
    emailPlaceholder: string;
    targetIdLabel: string;
    targetIdPlaceholder: string;
    confirmText: string;
    submitIdle: string;
    submitLoading: string;
    errEmail: string;
    errFailed: string;
    successTitle: string;
    deletedSummaryPrefix: string;
  };
  iching: {
    badge: string;
    title: string;
    subtitle: string;
    questionLabel: string;
    questionPlaceholder: string;
    privacyTip: string;
    startIdle: string;
    startLoading: string;
    castTitle: string;
    progressPrefix: string;
    progressSuffix: string;
    tossBtnIdle: string;
    tossBtnLoading: string;
    linePrefix: string;
    movingBadge: string;
    completeNotice: string;
    interpretBtnIdle: string;
    interpretBtnLoading: string;
    primaryHexLabel: string;
    relatingHexLabel: string;
    noChangeBadge: string;
    movingLinesLabel: string;
    ruleSourceLabel: string;
    classicTextTitle: string;
    interpretationTitle: string;
    situationLabel: string;
    changingGuidanceLabel: string;
    actionableStepsLabel: string;
    cautionLabel: string;
    askAgainBtn: string;
    errEmptyQuestion: string;
    errCreateFailed: string;
    errRevealFailed: string;
    errInterpretFailed: string;
  };
}

const EN_DICT: UiDictionary = {
  metaTitle: 'IChingNames | Eastern Wisdom Studio — True Solar Five Elements & I Ching Self-Reflection',
  metaDescription:
    'Deterministic overseas True Solar Time calendar calculation, automated Five Elements self-reflection dossier, and classical 3-coin I Ching philosophy tool.',
  nav: {
    brand: 'IChingNames · Eastern Wisdom',
    bazi: 'BaZi Chart',
    iching: 'I Ching',
    guides: 'Discover',
    recover: 'Recover Report',
    account: 'Account',
    accountLink: 'Account',
    profilesLink: 'Profiles',
    privacy: 'Privacy',
  },
  footer: {
    tagline:
      'IChingNames · Eastern Wisdom Studio — Deterministic True Solar Time & LiChun astronomy paired with transparent cultural self-reflection software.',
    termsLink: 'Terms of Service',
    privacyPolicyLink: 'Privacy Policy',
    refundLink: 'Refund Policy',
    privacyLink: 'Delete Data',
    recoverLink: 'Lost Your Report?',
    disclaimer:
      'Automated digital self-reflection software for personal insight, cultural education, and entertainment only. Not fortune-telling, human consultation, or medical, legal, or financial advice.',
  },
  elements: {
    Wood: 'Wood',
    Fire: 'Fire',
    Earth: 'Earth',
    Metal: 'Metal',
    Water: 'Water',
  },
  pillars: {
    year: 'Year',
    month: 'Month',
    day: 'Day',
    hour: 'Hour',
    omitted: 'Omitted',
  },
  home: {
    badge: 'True Solar Time · Historical Timezones · Deterministic Engine',
    headline: 'Understand Your Five Elements & Natural Rhythm',
    subtitle:
      'Most online BaZi calculators break outside China because they ignore True Solar longitude, DST transitions, and exact LiChun solar terms. Enter your birth details for an instant free Five Elements profile.',
    highlights: [
      {
        title: 'Dual-Track Overseas Accuracy',
        desc: 'Year & Month pillars use exact UTC solar terms; Day & Hour pillars use JPL DE405 True Solar Time.',
      },
      {
        title: 'Honest Ambiguity Detection',
        desc: 'Unknown birth times or ±2m city boundary zones surface candidate charts instead of guessing.',
      },
      {
        title: 'Classical 3-Coin I Ching Tool',
        desc: 'Authentic 1/8, 3/8, 3/8, 1/8 probability simulation with complete 4,096-combination classical philosophy texts.',
      },
    ],
    formTitle: 'Generate Your Free Five Elements Profile',
    formSubtitle: 'No account required. Takes ~15 seconds.',
  },
  form: {
    presetLabel: 'Quick test presets:',
    presets: {
      nycKnown: 'New York 2025-02-03 09:11',
      nycCrossDay: 'New York Cross-Day 2025-02-04 00:05',
      shanghaiUnknown: 'Shanghai LiChun Unknown Time',
      tokyoMorning: 'Tokyo Morning Range',
    },
    birthDate: 'Birth Date',
    timePrecision: 'Time Precision',
    precisionOptions: {
      exact: 'Exact Time',
      range: 'Time Window',
      unknown: 'Unknown',
    },
    birthTime: 'Local Clock Time (24h)',
    birthPeriod: 'Approximate Window',
    rangeOptions: {
      early_morning: 'Early Morning (04:00–08:00)',
      morning: 'Morning (08:00–12:00)',
      afternoon: 'Afternoon (12:00–18:00)',
      evening: 'Evening (18:00–22:00)',
      late_night: 'Late Night (22:00–02:00)',
    },
    birthCity: 'Birth City (34,000+ Global Cities)',
    cityPlaceholder: 'Type city name, e.g. New York, London, Tokyo...',
    citySelectedPrefix: 'Selected:',
    cityNotFoundHint: 'Please select a matching city from the dropdown list.',
    cityNoResult: 'No matching cities found. Try English name or larger nearby city.',
    gender: 'Gender (Optional, for context)',
    genderOptions: {
      unspecified: 'Prefer not to say',
      female: 'Female',
      male: 'Male',
    },
    submitIdle: 'Calculate Free Five Elements Profile',
    submitLoading: 'Calculating Astronomical Chart...',
    errSelectCity: 'Please select your birth city from the dropdown suggestions.',
    errGenerateFailed: 'Could not calculate chart. Please check your inputs.',
    errNetwork: 'Network error while calculating chart.',
  },
  chart: {
    backHome: '← Calculate Another Chart',
    titlePrefix: 'Your BaZi & Five Elements Blueprint',
    dayMasterLabel: 'Day Master',
    zodiacBadge: 'Zodiac',
    zodiacDiff: 'Lunar New Year vs. LiChun solar year differ near early February',
    zodiacSame: 'Lunar New Year & LiChun agree',
    boundaryWarnTitle: 'Near Calculation Boundary',
    boundaryCandidatePrefix: 'City coordinate or solar-time uncertainty spans:',
    boundaryCandidateHours: 'candidate Hour Pillars',
    crossDayAlert:
      'True Solar correction shifted your local clock date across the 23:00 day boundary—Day Pillar follows True Solar Time.',
    sellableReady: 'Full 4-Pillar Analysis Available',
    sellableThreePillar: '3-Pillar Analysis (Hour Omitted)',
    sellableBlocked: 'Ambiguous Day Master — Purchase Paused',
    calcMetaTitle: 'Astronomical Verification',
    civilTimeLabel: 'Local Civil Time',
    solarTimeLabel: 'True Solar Time',
    eqTimeLabel: 'Equation of Time',
    lonOffsetLabel: 'Longitude Offset',
    unknownRangeTitle: 'Birth Time Window Scan',
    unknownRangeSubtitle: 'Across every minute in your birth window, here is what stays invariant:',
    candidateDayMasters: 'Candidate Day Masters',
    stabilityStable: 'Invariant',
    stabilityVaries: 'Varies',
    yearStemBranch: 'Year Pillar',
    monthStemBranch: 'Month Pillar',
    dayMaster: 'Day Master',
    hourColumn: 'Hour Pillar',
    fiveElementsTitle: 'Visible Five Elements Distribution (8 Characters)',
    fiveElementsNote:
      'Visible counts show structural prominence only—not traditional seasonal strength (Shen Wang / Shen Ruo).',
    freeProfileTitle: 'Free Five Elements Profile',
    snapshotBadge: 'Snapshot Locked',
    personalityFocus: 'Core Temperament & Growth Focus',
    hypotheticalBadge: 'Illustrative Scenario (No Birth Context)',
    shareCardPreviewTitle: 'PII-Free Shareable Card (Zero Birth Data)',
    downloadSvg: 'Download Share Card (SVG)',
    paidCardTitle: 'The Natal Blueprint — 7-Chapter BaZi Dossier',
    paidCardPrice: '1,900 Credits ($19.00)',
    paidCardDesc:
      'Your complete lifelong blueprint grounded strictly in your verified pillars, visible Five Elements, and evidence snapshot. Instant browser access plus email recovery.',
    paidCardChaptersTitle: 'What Is Inside All 7 Chapters:',
    chapterTitles: [
      '1. Core Nature & Five Elements',
      '2. Strengths & Blind Spots',
      '3. Career & Work Style',
      '4. Money & Resource Habits',
      '5. Relationships & Communication',
      '6. Life Rhythm & Seasonal Themes',
      '7. Grounded Reflection & Method Appendix',
    ],
    chapterDescriptions: [
      'Surface elements vs. hidden branch drivers & seasonal recharge habits',
      'Ten-God strengths and their flip-side blind spots under stress',
      'Collaboration fit, ownership clarity & hypothetical role transition check',
      'Stewardship vs. opportunity pacing and low-regret money guardrails',
      'Day-branch partnership tone, boundaries & conflict communication switch',
      'Non-fatalistic nature metaphor across consolidation & expansion phases',
      '30-day observation experiment, 3+ reflection prompts & calculation audit',
    ],
    dossierFeatures: [
      'Executive Dossier Masthead & Complete Pillar Matrix (with Hidden Stems & NaYin)',
      'Chapter Takeaways, Evidence Chips & Practical Action Steps in Every Chapter',
      'Print / Save as Clean A4 PDF Booklet + Instant Web & Email Recovery',
    ],
    almanacCardTitle: 'The Timing Almanac — Annual & 12-Month Solar-Term Guide',
    almanacCardPrice: '1,200 Credits ($12.00)',
    almanacCardDesc:
      'Combines the distilled essence of your natal chart with deterministic current/next solar-year themes and 12 rolling solar-term month cards (exact Jie dates, focus & precautions).',
    almanacCheckoutBtn: 'Unlock The Timing Almanac — $12.00',
    almanacChapterTitles: [
      '1. Natal Core Essence & Leverage Baseline',
      '2. Annual Cycle Theme & Year-Shift Dynamics',
      '3. Upcoming 6 Solar-Term Months (Months 1–6)',
      '4. Looking Ahead: Solar-Term Months 7–12',
      '5. Key Precautions, Priority Map & Solar-Term Appendix',
    ],
    almanacChapterDescriptions: [
      'Distilled Day Master temperament, top strength leverage & primary stress blind spot',
      'Current solar year & upcoming LiChun shift Ten-God themes and natal branch interactions',
      '6 solar-term month cards with exact Jie dates, action focus & practical precautions',
      '6 more rolling solar-term month cards seamlessly bridging across the year boundary',
      'Consolidated precaution checklist, inflection windows & full astronomical transparency',
    ],
    almanacFeatures: [
      'Distilled Natal Essence + Current & Next Solar-Year Theme (LiChun-Anchored)',
      '12 Rolling Solar-Term Month Cards with Exact Dates, Focus & Precaution Guardrails',
      'Print / Save as A4 PDF Calendar Booklet + Instant Web & Email Recovery',
    ],
    hiddenStemsLabel: 'Hidden Stems',
    naYinLabel: 'NaYin',
    blockedPurchaseTitle: 'Full Paid Report Temporarily Paused',
    blockedPurchaseDesc:
      'Because your birth window spans multiple candidate Day Masters, selling a single Day Master report would compromise accuracy. Narrow your birth window to morning/afternoon/etc. if you know roughly when you were born.',
    blockedRefineBtn: 'Narrow Birth Window',
    threePillarNoticeTitle: 'Important: 3-Pillar Edition Notice',
    threePillarNoticeDesc:
      'Because your exact birth hour is omitted or spans multiple Hour Pillars while your Year, Month, and Day pillars remain invariant, this edition omits Hour-Pillar topics (late-life specifics and child palace).',
    threePillarAckLabel: 'I understand the Hour Pillar is omitted in this 3-Pillar edition.',
    emailLabel: 'Delivery Email (for report recovery)',
    emailPlaceholder: 'you@example.com',
    checkoutBtn: 'Unlock 7-Chapter Report — $19.00',
    checkoutLoading: 'Preparing Secure Checkout...',
    checkoutErrEmail: 'Please enter a valid email address.',
    checkoutErrAck: 'Please acknowledge the 3-Pillar edition scope before checkout.',
    checkoutErrFailed: 'Could not start checkout session.',
    checkoutErrNetwork: 'Network error starting checkout.',
    privacyDeleteLink: 'Delete my birth data & history',
  },
  orderStatus: {
    title: 'Report Fulfillment Status',
    subtitlePrefix: 'Order ID:',
    missingOrder: 'Missing orderId query parameter.',
    paymentLabel: 'Payment',
    jobLabel: 'Report Job',
    entitlementLabel: 'Access',
    progressLabel: 'Progress',
    chaptersUnit: 'chapters',
    readyNotice: 'Your report is complete and ready to read.',
    openReportBtn: 'Read Full Report Now',
    generatingNotice: 'Your report is generating chapter by chapter. This page updates automatically.',
    terminalFailedTitle: 'Report Generation Interrupted',
    terminalFailedDesc:
      'Automatic retries could not finish every chapter cleanly. You may request an immediate automatic refund below.',
    refundRequestedNotice: 'Refund request submitted and awaiting payment provider approval.',
    requestRefundBtn: 'Request Instant Refund',
    refundSuccess: 'Refund issued successfully.',
    refundError: 'Could not process refund automatically.',
    disputeNotice: 'Access is paused while a payment dispute is under review.',
    refundedNotice: 'This order has been refunded and report access is revoked.',
    deletedNotice: 'Associated personal data has been deleted.',
    refreshBtn: 'Refresh Status',
    recoverLink: 'Recover via Email',
    emailSentNote: 'A permanent recovery link has also been queued for your checkout email.',
  },
  report: {
    title: 'The Natal Blueprint · 7-Chapter BaZi Dossier',
    editionBadge: 'The Natal Blueprint · Personal Five Elements Dossier',
    almanacTitle: 'The Timing Almanac · Annual & 12-Month Solar-Term Guide',
    almanacEditionBadge: 'The Timing Almanac · Rolling 12-Month Solar-Term Edition',
    annualOverviewTitle: 'Annual Solar-Year Cycle Overview',
    monthlyFocusLabel: 'Focus',
    monthlyPrecautionLabel: 'Precaution',
    rhythmTags: {
      active_shift: 'Active Shift · Mind Pace',
      harmony_support: 'Harmony Support',
      steady_pace: 'Steady Cadence',
    },
    orderPrefix: 'Order',
    entitlementBadge: 'Verified Access',
    printPdfBtn: 'Print / Save PDF',
    tocTitle: 'Dossier Contents',
    overviewNavLabel: '00 · Chart & Snapshot',
    summaryNavLabel: '00.5 · 1-Min Summary',
    summaryTitle: '1-Minute Executive Summary',
    summarySubtitle: 'Your key chart themes, 7-chapter conclusions, and highest-leverage next steps at a glance.',
    summaryKeywordsLabel: 'Core Themes',
    summaryOutlineLabel: '7-Chapter Conclusions',
    summaryTopActionsLabel: 'Top 3 Immediate Actions',
    modeFullLabel: 'Full Deep Read',
    modeSkimLabel: '3-Min Skim',
    modeSkimHint: 'Showing takeaways, strengths vs. risks, and action steps across all chapters.',
    strengthLabel: 'At Your Best',
    riskLabel: 'Under Pressure',
    scenarioTitle: 'Real-World Scenario',
    scenarioSituationLabel: 'Situation',
    scenarioInstinctLabel: 'Default Instinct',
    scenarioBetterMoveLabel: 'Better Move',
    appendixNavLabel: 'Appendix · Calculation Basis',
    chartMatrixTitle: 'Verified Chart Matrix & Five Elements Blueprint',
    chartMatrixSubtitle: 'Deterministic astronomical structure grounding all seven chapters below.',
    lockedSampleTitle: 'Pre-Purchase Snapshot Locked at Checkout',
    lockedSampleNote: 'Preserved verbatim from your pre-purchase profile for 100% continuity.',
    chapterPrefix: 'Chapter',
    coreTakeawayLabel: 'Core Takeaway',
    evidenceAnchorsLabel: 'Verified Chart Anchors',
    actionableAdviceLabel: 'Practical Next Steps',
    reflectionQuestionsLabel: 'Reflection Prompts',
    evidenceNotePrefix: 'Verified Basis:',
    appendixTitle: 'Calculation Transparency & Methodology Appendix',
    appendixIntro: 'Full provenance of the astronomical ruleset, time conversions, and scope limits used in this report.',
    noChaptersYet: 'Chapters are still finishing generation.',
    checkStatusLink: 'View Generation Progress',
    askIChingBtn: 'Ask a Question with I Ching',
    privacyDeleteLink: 'Delete My Data',
    blockedTitle: 'Report Access Unavailable',
    blockedDesc:
      'Your browser session lacks a valid access token for this order, or the order was refunded/deleted.',
    blockedRecoverLink: 'Recover Access via Email',
  },
  recover: {
    badge: 'Passwordless Recovery',
    title: 'Recover Your Paid Reports',
    subtitle:
      'Enter the email address used at checkout. If you have active paid orders, we will send a private access link.',
    emailLabel: 'Checkout Email Address',
    emailPlaceholder: 'you@example.com',
    submitIdle: 'Send Recovery Link',
    submitLoading: 'Sending...',
    errFailed: 'Could not process recovery request.',
    sentTitle: 'Check Your Inbox',
    mockModeHint: 'Local Dev Preview (Resend skipped):',
    mockLinkText: 'Open Latest Order Status',
  },
  privacy: {
    badge: 'Privacy & Data Lifecycle',
    title: 'Delete Your Personal Data',
    subtitle:
      'Request removal of your birth details, paid report prose, I Ching questions, and active access tokens.',
    lifecycleTitle: 'Retention Policy Summary',
    lifecycleItems: [
      'Unpurchased charts auto-expire after 30 days.',
      'I Ching question text expires after 90 days while anonymized structural telemetry remains PII-free.',
      'Upon deletion, report generation is halted permanently, tokens are revoked, and only anonymized financial ledger IDs remain.',
    ],
    emailLabel: 'Email Address (required)',
    emailPlaceholder: 'you@example.com',
    targetIdLabel: 'Optional Order ID or Chart ID',
    targetIdPlaceholder: 'ord_... or cht_...',
    confirmText: 'This action immediately revokes report access links and permanently erases stored birth profiles.',
    submitIdle: 'Permanently Delete My Data',
    submitLoading: 'Deleting Records...',
    errEmail: 'Please enter the email associated with your records.',
    errFailed: 'Deletion request failed.',
    successTitle: 'Deletion Completed',
    deletedSummaryPrefix: 'Records cleared and blocked permanently for',
  },
  iching: {
    badge: 'Traditional 3-Coin Method · 4,096 Combinations',
    title: 'I Ching: Ask One Clear Question',
    subtitle:
      'Focus on one concrete decision or dilemma. Cast six lines with authentic 1/8 · 3/8 · 3/8 · 1/8 probability simulation, then explore classical philosophy texts and structured self-reflection.',
    questionLabel: 'Your Question (One Focus at a Time)',
    questionPlaceholder: 'e.g. Should I transition to an independent consulting role this quarter?',
    privacyTip: 'Your question is stored privately for your reflection session only and never shared in analytics.',
    startIdle: 'Begin 6-Line Simulation',
    startLoading: 'Preparing Coins...',
    castTitle: 'Toss the Three Coins Six Times (Bottom → Top)',
    progressPrefix: 'Lines cast:',
    progressSuffix: 'of 6',
    tossBtnIdle: 'Toss Coins for Next Line',
    tossBtnLoading: 'Casting...',
    linePrefix: 'Line',
    movingBadge: 'Moving',
    completeNotice: 'All 6 lines cast! Ready to inspect classical commentary and structured reflection.',
    interpretBtnIdle: 'Reveal Hexagram & Reflection',
    interpretBtnLoading: 'Synthesizing Classical Texts...',
    primaryHexLabel: 'Primary Hexagram',
    relatingHexLabel: 'Relating Hexagram',
    noChangeBadge: 'Static (0 Moving Lines)',
    movingLinesLabel: 'Moving Lines',
    ruleSourceLabel: 'Rule Basis',
    classicTextTitle: 'Classical Text Reference',
    interpretationTitle: 'Structured Cultural Reflection',
    situationLabel: 'Current Situation',
    changingGuidanceLabel: 'Transformation & Moving Lines',
    actionableStepsLabel: 'Practical Next Steps',
    cautionLabel: 'What to Watch Out For',
    askAgainBtn: 'Ask Another Question',
    errEmptyQuestion: 'Please enter a specific question first.',
    errCreateFailed: 'Could not start I Ching session.',
    errRevealFailed: 'Could not reveal coin line.',
    errInterpretFailed: 'Could not generate I Ching interpretation.',
  },
};

const ZH_DICT: UiDictionary = {
  metaTitle: 'IChingNames 东方智慧 — 真太阳时五行历法与文化自省工具',
  metaDescription:
    '基于天文真太阳时与历史时区的海外干支历法计算引擎，提供免费五行画像、七章结构化自省档案与传统易经哲学思考工具。',
  nav: {
    brand: 'IChingNames · 东方智慧',
    bazi: '八字排盘',
    iching: '易经一问',
    guides: '资讯广场',
    recover: '找回报告',
    account: '账号设置',
    accountLink: '账号',
    profilesLink: '档案',
    privacy: '隐私政策',
  },
  footer: {
    tagline: 'IChingNames · 东方智慧工作室 — 确定性天文真太阳时与严格立春交节算法，提供自动化东方文化自省软件。',
    termsLink: '服务条款',
    privacyPolicyLink: '隐私政策',
    refundLink: '退款政策',
    privacyLink: '删除个人数据',
    recoverLink: '找回已购报告',
    disclaimer:
      '本服务为自动化软件生成的文化教育与自我反思辅助工具，仅供个人思考与娱乐参考，不构成算命、人工咨询、医疗、法律或投资建议。',
  },
  elements: {
    Wood: '木',
    Fire: '火',
    Earth: '土',
    Metal: '金',
    Water: '水',
  },
  pillars: {
    year: '年柱',
    month: '月柱',
    day: '日柱',
    hour: '时柱',
    omitted: '暂缺',
  },
  home: {
    badge: '真太阳时 · 历史夏令时 · 确定性计算引擎',
    headline: '看懂你的五行结构与自然节律',
    subtitle:
      '普通排盘工具在海外出生场景常因忽略真太阳经度、历史夏令时及绝对交节时刻而出错。输入出生资料，立即获取严谨免费的五行画像。',
    highlights: [
      {
        title: '海外双轨精准排盘',
        desc: '年月柱按全球统一 UTC 节气瞬间切换；日时柱采用 JPL DE405 真太阳时计算。',
      },
      {
        title: '边界与模糊诚实提示',
        desc: '未知时辰或城市经度处于换日/换时辰边界时，主动列出候选结果而非盲目猜测。',
      },
      {
        title: '传统三枚铜钱起卦',
        desc: '严格遵循 1/8、3/8、3/8、1/8 铜钱概率与完整 4,096 种组合古籍取辞。',
      },
    ],
    formTitle: '免费生成个人五行画像',
    formSubtitle: '无需注册账号，约 15 秒即可完成。',
  },
  form: {
    presetLabel: '快速测试样例：',
    presets: {
      nycKnown: '纽约 2025-02-03 09:11',
      nycCrossDay: '纽约跨日边界 2025-02-04 00:05',
      shanghaiUnknown: '上海立春日·未知时辰',
      tokyoMorning: '东京·上午时段',
    },
    birthDate: '出生日期（公历）',
    timePrecision: '出生时间精确度',
    precisionOptions: {
      exact: '精确时刻',
      range: '大致时段',
      unknown: '完全未知',
    },
    birthTime: '当地钟表时间（24 小时制）',
    birthPeriod: '大致出生时段',
    rangeOptions: {
      early_morning: '清晨 (04:00–08:00)',
      morning: '上午 (08:00–12:00)',
      afternoon: '下午 (12:00–18:00)',
      evening: '傍晚 (18:00–22:00)',
      late_night: '深夜 (22:00–02:00)',
    },
    birthCity: '出生城市（支持全球 34,000+ 城市）',
    cityPlaceholder: '输入城市英文名，如 New York、Shanghai、Tokyo...',
    citySelectedPrefix: '已选城市：',
    cityNotFoundHint: '请从下拉列表中点击选择一个具体城市。',
    cityNoResult: '未找到匹配城市，请尝试输入城市英文名或邻近大城市。',
    gender: '性别（可选，仅作背景参考）',
    genderOptions: {
      unspecified: '暂不提供',
      female: '女',
      male: '男',
    },
    submitIdle: '立即排盘并生成免费五行画像',
    submitLoading: '正在计算天文排盘...',
    errSelectCity: '请先从下拉列表中选择一个出生城市。',
    errGenerateFailed: '排盘失败，请检查输入的日期、时间或城市。',
    errNetwork: '网络异常，请稍后重试。',
  },
  chart: {
    backHome: '← 重新排盘',
    titlePrefix: '个人八字与五行结构图谱',
    dayMasterLabel: '日主',
    zodiacBadge: '生肖',
    zodiacDiff: '农历春节生肖与立春年支在二月初存在差异',
    zodiacSame: '农历春节生肖与立春年支一致',
    boundaryWarnTitle: '接近计算临界边界',
    boundaryCandidatePrefix: '受城市经度或真太阳时误差影响，候选结果包含：',
    boundaryCandidateHours: '个候选时柱',
    crossDayAlert:
      '经真太阳时校正后已跨越当地 23:00 换日边界，日柱按真太阳时实际日期计算。',
    sellableReady: '四柱完整 · 可解锁完整七章报告',
    sellableThreePillar: '三柱稳定（时柱暂缺）· 可解锁三柱报告',
    sellableBlocked: '日主存在多个候选 · 暂不支持购买付费报告',
    calcMetaTitle: '天文与时区核验详情',
    civilTimeLabel: '当地民用时',
    solarTimeLabel: '真太阳时',
    eqTimeLabel: '均时差',
    lonOffsetLabel: '经度时差修正',
    unknownRangeTitle: '未知/时段范围全窗口扫描',
    unknownRangeSubtitle: '系统已遍历您所选时间窗口内的每一分钟，稳定度如下：',
    candidateDayMasters: '候选日主列表',
    stabilityStable: '全天稳定',
    stabilityVaries: '存在变化',
    yearStemBranch: '年柱',
    monthStemBranch: '月柱',
    dayMaster: '日主（日干）',
    hourColumn: '时柱',
    fiveElementsTitle: '明面五行数量分布（共八字）',
    fiveElementsNote: '明面计数仅反映可见干支分布，不直接等同于传统命理中的身旺或身弱判定。',
    freeProfileTitle: '免费五行画像',
    snapshotBadge: '快照已锁定',
    personalityFocus: '核心性格与成长建议',
    hypotheticalBadge: '假设情境示例（无现实背景前提）',
    shareCardPreviewTitle: '无隐私泄露分享卡（不含出生日期与城市）',
    downloadSvg: '下载分享卡片 (SVG)',
    paidCardTitle: '本命典 · 七章八字五行深度档案',
    paidCardPrice: '1,900 Credits ($19.00)',
    paidCardDesc:
      '完整拆解你的静态结构底色、天赋盲区、事业财务与人际沟通，严格锚定确定性排盘快照，购买后立即阅读并支持邮箱找回。',
    paidCardChaptersTitle: '七大核心章节内容：',
    chapterTitles: [
      '1. 核心性格底色与五行结构',
      '2. 天赋优势与结构盲区',
      '3. 事业发展与工作环境节律',
      '4. 财务习惯与金钱决策倾向',
      '5. 人际互动与沟通方式',
      '6. 结构性人生节律（非宿命论）',
      '7. 务实反思与可落地行动建议',
    ],
    chapterDescriptions: [
      '明面五行比重与地支藏干深层动机对照，梳理日常精力回血节奏',
      '基于日主与十神拆解稳定优势及高压下的惯性盲区信号',
      '协作氛围、权责清晰度与新角色评估（延续购前锁定样章视角）',
      '稳健守成与机会敏锐度的平衡，建立低懊悔的决策护栏',
      '日支内景与沟通边界切换，减少亲密与合作中的无谓摩擦',
      '立足出生月令自然意象的沉淀与展开节奏，不作宿命化推演',
      '30 天低摩擦自我观察实验、深度自省问题与天文排盘透明度附录',
    ],
    dossierFeatures: [
      '出版级深度档案版式：完整四柱/三柱矩阵（含藏干十神与纳音）+ 五行比例图谱',
      '每章标配核心结论高亮、确定性证据锚点、分段深度解析与可落地建议',
      '支持浏览器一键打印 / 导出 A4 PDF 典藏手册 + 邮箱永久找回',
    ],
    almanacCardTitle: '岁时历 · 流年与滚动 12 月节律指南',
    almanacCardPrice: '1,200 Credits ($12.00)',
    almanacCardDesc:
      '融合本命核心精华与确定性天文流年/流月推演：覆盖当前流年总纲、立春跨年衔接及自当月起滚动 12 个节气流月的发力重点与避坑注意事项。',
    almanacCheckoutBtn: '解锁《岁时历》— $12.00',
    almanacChapterTitles: [
      '1. 本命精华底色与核心杠杆',
      '2. 本年流年总纲与跨年主题',
      '3. 近半年逐月节律与注意事项（第 1–6 流月）',
      '4. 后半年逐月节律与注意事项（第 7–12 流月）',
      '5. 全年避坑清单、优先事项与历法口径',
    ],
    almanacChapterDescriptions: [
      '提炼日主核心特质、主发力优势杠杆与高压月份高频盲区预警',
      '按立春精算本年及跨年流年十神主调、原局地支合冲互动与衔接策略',
      '按天文十二节气呈现近 6 个流月精确起止日、发力重点与避坑注意事项',
      '无缝衔接后 6 个流月卡片（跨年自动衔接次年立春），全年 12 月无盲区',
      '汇总全年重点变动月/顺行月日程提醒、行动清单与天文节气透明度附录',
    ],
    almanacFeatures: [
      '本命精华锚点 + 确定性立春流年总纲（跨年自动衔接次年流年）',
      '12 张天文节气流月卡片：精确起止日期 + 当月发力重点 + 注意事项/避坑提示',
      '支持一键打印 / 导出 A4 PDF 年度节律手册 + 邮箱永久找回',
    ],
    hiddenStemsLabel: '地支藏干',
    naYinLabel: '纳音',
    blockedPurchaseTitle: '当前资料暂不支持直接购买报告',
    blockedPurchaseDesc:
      '您输入的出生时间窗口内跨越了不同的日主，为避免用不确定的日主生成整本报告，系统已暂停购买。如果您记得大致时段（如上午、下午），请先缩小时间范围后重新排盘。',
    blockedRefineBtn: '返回缩小出生时段',
    threePillarNoticeTitle: '三柱报告范围说明',
    threePillarNoticeDesc:
      '由于具体出生时辰未知或存在候选时柱变化，但您的年、月、日三柱全段稳定，本报告将专注解析三柱特征，不会推断时柱、晚年细节或子女宫内容。',
    threePillarAckLabel: '我已理解本三柱版本不包含时柱相关的推断。',
    emailLabel: '接收报告找回链接的邮箱',
    emailPlaceholder: 'you@example.com',
    checkoutBtn: '解锁七章完整报告 — $19.00',
    checkoutLoading: '正在创建安全结账通道...',
    checkoutErrEmail: '请输入有效的邮箱地址。',
    checkoutErrAck: '请先勾选确认三柱报告解析范围说明。',
    checkoutErrFailed: '无法创建支付会话，请稍后重试。',
    checkoutErrNetwork: '网络请求异常，无法发起结账。',
    privacyDeleteLink: '删除我的出生资料与历史记录',
  },
  orderStatus: {
    title: '报告生成与履约状态',
    subtitlePrefix: '订单编号：',
    missingOrder: '缺少 orderId 参数。',
    paymentLabel: '支付状态',
    jobLabel: '生成任务',
    entitlementLabel: '访问权限',
    progressLabel: '章节进度',
    chaptersUnit: '章',
    readyNotice: '您的专属报告已全部生成并校验完成，可立即阅读。',
    openReportBtn: '立即阅读完整报告',
    generatingNotice: '系统正在逐章生成并校验您的专属报告，页面会自动刷新进度。',
    terminalFailedTitle: '报告生成出现异常中断',
    terminalFailedDesc:
      '系统在多次自动重试后仍未能完成全部章节质检。您可以通过下方按钮立即申请全额自动退款。',
    refundRequestedNotice: '退款申请已提交，正在等待支付渠道审核处理。',
    requestRefundBtn: '申请立即自动退款',
    refundSuccess: '退款申请已处理完成。',
    refundError: '暂无法自动处理退款，请稍后再试。',
    disputeNotice: '当前订单存在支付争议审查，报告访问权益已暂时挂起。',
    refundedNotice: '当前订单已退款，报告访问权限已失效。',
    deletedNotice: '与本订单关联的个人资料与报告内容已根据您的请求删除。',
    refreshBtn: '刷新状态',
    recoverLink: '通过邮箱找回',
    emailSentNote: '系统同时会向您的结账邮箱发送一份可永久找回的专属阅读链接。',
  },
  report: {
    title: '本命典 · 七章八字五行深度档案',
    editionBadge: '本命典 · 个人八字五行深度档案',
    almanacTitle: '岁时历 · 流年与滚动 12 月节律指南',
    almanacEditionBadge: '岁时历 · 个人流年与滚动十二节气流月指南',
    annualOverviewTitle: '确定性流年总览（按天文立春界定）',
    monthlyFocusLabel: '发力重点',
    monthlyPrecautionLabel: '注意事项',
    rhythmTags: {
      active_shift: '变动留心',
      harmony_support: '协和顺行',
      steady_pace: '稳步推进',
    },
    orderPrefix: '订单',
    entitlementBadge: '权限已验证',
    printPdfBtn: '打印 / 导出 A4 PDF',
    tocTitle: '全篇目录导航',
    overviewNavLabel: '00 · 命盘总览与锁定锚点',
    summaryNavLabel: '速览 · 1 分钟全书总览',
    summaryTitle: '1 分钟读懂你的《本命典》',
    summarySubtitle: '不用先啃完五千字——这里汇总了核心关键词、7 章一句话结论与最值得先做的 3 件事。',
    summaryKeywordsLabel: '核心关键词',
    summaryOutlineLabel: '七章结论速览',
    summaryTopActionsLabel: '最值得立刻做的 3 件事',
    modeFullLabel: '完整深读模式',
    modeSkimLabel: '3 分钟速览模式',
    modeSkimHint: '当前仅展示每章的核心结论、顺境/高压对比卡与行动建议；打印/PDF 默认导出全文。',
    strengthLabel: '顺境红利',
    riskLabel: '高压坑点',
    scenarioTitle: '现实场景拆解',
    scenarioSituationLabel: '典型场景',
    scenarioInstinctLabel: '本能反应',
    scenarioBetterMoveLabel: '更好做法',
    appendixNavLabel: '附录 · 天文口径与方法说明',
    chartMatrixTitle: '确定性排盘矩阵与五行结构总览',
    chartMatrixSubtitle: '以下七个章节的全部解读均严格锚定于此确定性命盘快照。',
    lockedSampleTitle: '购买前锁定的免费画像与样章锚点',
    lockedSampleNote: '系统已原样锁定您购买时看到的画像快照，确保付费正文与免费初印象完全一致。',
    chapterPrefix: '第',
    coreTakeawayLabel: '本章核心洞察',
    evidenceAnchorsLabel: '确定性依据锚点',
    actionableAdviceLabel: '可落地微调建议',
    reflectionQuestionsLabel: '深度自省问题',
    evidenceNotePrefix: '确定性计算依据：',
    appendixTitle: '确定性计算口径与方法论透明度附录',
    appendixIntro: '完整记录本报告采用的历法规则版本、真太阳时换算口径与解读边界说明。',
    noChaptersYet: '报告章节仍在生成中，请稍候。',
    checkStatusLink: '查看生成进度',
    askIChingBtn: '前往易经一事一问',
    privacyDeleteLink: '删除我的个人资料',
    blockedTitle: '无法访问该报告',
    blockedDesc: '当前浏览器缺少有效访问凭证，或该订单已退款、已删除资料。',
    blockedRecoverLink: '通过购单邮箱重新找回',
  },
  recover: {
    badge: '免密邮箱找回',
    title: '找回已购买的报告',
    subtitle:
      '输入您结账时填写的邮箱。如果存在有效已付款订单，我们将向您发送专属阅读链接。',
    emailLabel: '结账邮箱地址',
    emailPlaceholder: 'you@example.com',
    submitIdle: '发送找回链接',
    submitLoading: '正在处理...',
    errFailed: '找回请求处理失败。',
    sentTitle: '请查收您的邮箱',
    mockModeHint: '本地开发模式提示（未配置 Resend 密钥）：',
    mockLinkText: '直接打开最近订单状态页',
  },
  privacy: {
    badge: '隐私保护与数据生命周期',
    title: '删除我的个人资料',
    subtitle:
      '您可以随时要求彻底清除出生资料、已生成报告正文、易经提问文本及全部访问凭证。',
    lifecycleTitle: '数据保留规则摘要',
    lifecycleItems: [
      '未购买付费报告的排盘记录将在 30 天后自动过期清理。',
      '易经提问原文保留 90 天，脱敏后的结构化埋点不含任何个人隐私信息。',
      '确认删除后，未完成报告任务将被永久阻断、访问链接立即失效，仅保留必要脱敏财务流水号。',
    ],
    emailLabel: '您的邮箱地址（必填）',
    emailPlaceholder: 'you@example.com',
    targetIdLabel: '可选：指定订单号或命盘号',
    targetIdPlaceholder: 'ord_... 或 cht_...',
    confirmText: '执行删除后将立即撤销所有报告阅读权限，并不可逆地清除个人出生资料。',
    submitIdle: '确认永久删除个人资料',
    submitLoading: '正在清理数据...',
    errEmail: '请输入与您记录关联的邮箱地址。',
    errFailed: '删除请求失败。',
    successTitle: '个人资料已删除',
    deletedSummaryPrefix: '已清除个人资料并永久阻断后续发送，关联邮箱：',
  },
  iching: {
    badge: '传统三枚铜钱起卦 · 完整 4,096 组合校验',
    title: '易经：一事一问',
    subtitle:
      '默念一个具体的当下抉择或困惑，严格按 1/8 · 3/8 · 3/8 · 1/8 铜钱概率逐次投出六爻，获取原典卦辞与务实解读。',
    questionLabel: '您的具体问题（建议一次只问一件事）',
    questionPlaceholder: '例如：本季度是否适合从全职岗位转向独立顾问？',
    privacyTip: '您的提问文本仅用于本次解读，绝不会进入统计埋点或对外展示。',
    startIdle: '开始六次投币起卦',
    startLoading: '正在准备铜钱...',
    castTitle: '连续投掷三枚铜钱共六次（自下而上）',
    progressPrefix: '当前进度：第',
    progressSuffix: '爻 / 共 6 爻',
    tossBtnIdle: '投掷下一爻',
    tossBtnLoading: '起卦中...',
    linePrefix: '第',
    movingBadge: '动爻',
    completeNotice: '六爻已集齐！点击下方按钮揭晓本卦、动爻法则与深度解读。',
    interpretBtnIdle: '揭晓卦象与易经解读',
    interpretBtnLoading: '正在结合卦辞与问题解析...',
    primaryHexLabel: '本卦',
    relatingHexLabel: '之卦（变卦）',
    noChangeBadge: '静卦（无动爻）',
    movingLinesLabel: '动爻爻位',
    ruleSourceLabel: '取辞规则',
    classicTextTitle: '传统经典原典摘录',
    interpretationTitle: '结构化现实解读',
    situationLabel: '当下处境解析',
    changingGuidanceLabel: '变爻与转机提示',
    actionableStepsLabel: '具体行动建议',
    cautionLabel: '需要留意的边界',
    askAgainBtn: '重新起卦提问',
    errEmptyQuestion: '请先输入一个具体的问题。',
    errCreateFailed: '创建起卦会话失败。',
    errRevealFailed: '投币揭晓失败，请重试。',
    errInterpretFailed: '生成易经解读失败。',
  },
};

export function getDictionary(locale: Locale): UiDictionary {
  return locale === 'zh' ? ZH_DICT : EN_DICT;
}
