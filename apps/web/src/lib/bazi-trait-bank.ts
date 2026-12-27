/**
 * Differentiated, culturally grounded, non-fatalistic BaZi trait library for
 * all 10 Day Masters, 10 Ten Gods, and 12 Month Branches (ZH + EN).
 * Used to make deterministic fallbacks genuinely chart-specific instead of generic prose.
 */

export interface DayMasterProfile {
  archetypeZh: string;
  archetypeEn: string;
  temperamentZh: string;
  temperamentEn: string;
  rechargeZh: string;
  rechargeEn: string;
  stressFlipZh: string;
  stressFlipEn: string;
  relationStyleZh: string;
  relationStyleEn: string;
  experimentZh: string;
  experimentEn: string;
}

export const DAY_MASTER_PROFILES: Record<string, DayMasterProfile> = {
  甲: {
    archetypeZh: '参天乔木 · 直进开局型',
    archetypeEn: 'Upright Timber · Direct Pioneer',
    temperamentZh: '习惯先立定主干方向再向上生长，看重原则、体面与长期成长空间，不喜欢在琐碎弯绕里消耗心力。',
    temperamentEn: 'Orients around clear direction and principled growth, preferring straightforward commitments over indirect politics.',
    rechargeZh: '远离高频打断、进行户外步行或专注啃下一块有结构深度的长线议题，最容易恢复主心骨。',
    rechargeEn: 'Restores clarity through uninterrupted focus blocks, outdoor movement, and visible progress on a meaningful long-term goal.',
    stressFlipZh: '压力升高时容易变得过于硬扛或一根筋，宁愿独自顶着也不愿临时改道或求助。',
    stressFlipEn: 'Under heavy load, steadiness can stiffen into stubbornness—pushing through solo instead of pivoting early.',
    relationStyleZh: '表达照顾的方式偏向“为你遮风挡雨、给明确承诺”，但有时会忽略对方其实只想先被柔和倾听。',
    relationStyleEn: 'Shows care through reliability and protective action, though directness can feel abrupt when someone wants gentle empathy first.',
    experimentZh: '在接下来四周里，遇到卡点超过 48 小时就主动找一位信任的同行讨论备选路径，练习“柔韧转向”。',
    experimentEn: 'For the next four weeks, whenever a task stalls past 48 hours, ask a trusted peer for an alternate angle to practice flexible pivoting.',
  },
  乙: {
    archetypeZh: '藤蔓花木 · 柔韧渗透型',
    archetypeEn: 'Adaptive Vine · Flexible Connector',
    temperamentZh: '擅长顺势观察环境缝隙、以柔和且持续的方式推进目标，对人际气氛和细微变化有很高敏锐度。',
    temperamentEn: 'Reads room dynamics quickly and advances through steady adaptation, diplomacy, and creative workarounds.',
    rechargeZh: '置身舒适审美空间、与同频好友轻松深聊或做低强度的创意整理，比硬性高强度冲刺更能回血。',
    rechargeEn: 'Recharges in calm, aesthetically pleasant spaces and low-pressure conversations with people who share your wavelength.',
    stressFlipZh: '高压下容易过度顾及各方情绪而摇摆不定，或把不满藏在心里暗自积攒疲劳。',
    stressFlipEn: 'Under stress, adaptability can blur into over-accommodating others or delaying a necessary clear "no".',
    relationStyleZh: '相处细腻、愿意照顾对方感受，但需要有意识地把真实底线说在前面，避免对方误以为你完全不介意。',
    relationStyleEn: 'Attentive and warm in close ties, yet benefits from voicing personal limits plainly before quiet fatigue builds.',
    experimentZh: '每周至少练习一次“温和但无歧义的拒绝”：先肯定对方，再用一句话说清自己的时间或精力边界。',
    experimentEn: 'Practice one warm, unambiguous boundary each week—affirming the person while stating your bandwidth limit in one clear sentence.',
  },
  丙: {
    archetypeZh: '日中烈阳 · 照亮带动型',
    archetypeEn: 'Midday Sun · Visible Catalyst',
    temperamentZh: '自带热忱与向外辐射的感染力，习惯用愿景、坦诚与行动热度把停滞的局面重新点亮。',
    temperamentEn: 'Brings unmistakable warmth, candor, and catalytic energy that rallies people and lifts stalled rooms.',
    rechargeZh: '阳光充足的白天活动、与有好奇心的人碰撞灵感，或阶段性彻底关掉消息独自放空降温。',
    rechargeEn: 'Recharges through daytime light, lively brainstorming with curious minds, and deliberate screen-free cool-down breaks.',
    stressFlipZh: '精力透支时容易急于求成、说话过直或情绪瞬间升温，事后又很快后悔刚才太用力。',
    stressFlipEn: 'When overextended, enthusiasm can flare into impatience or blunt delivery—burning bright before pacing the long haul.',
    relationStyleZh: '重情义、爱恨分明，喜欢敞亮沟通；最怕冷暴力与猜来猜去，也需留意给慢热型伙伴留出消化时间。',
    relationStyleEn: 'Generous and transparent in relationships; thrives on open dialogue while learning to give slower processors breathing room.',
    experimentZh: '在情绪高涨或想立刻拍板的瞬间强制留出 20 分钟缓冲，把“第一反应”沉淀成“第二版更稳妥的表达”。',
    experimentEn: 'Insert a 20-minute pause before sending high-energy decisions or critiques, turning first-draft heat into second-draft clarity.',
  },
  丁: {
    archetypeZh: '炉火孤灯 · 聚焦洞察型',
    archetypeEn: 'Focused Flame · Perceptive Specialist',
    temperamentZh: '光芒不张扬却极有穿透力，善于在安静观察中抓住关键细节、情绪暗流与真正的核心问题。',
    temperamentEn: 'Projects quiet intensity and sharp perception, spotting subtle patterns and emotional undercurrents others overlook.',
    rechargeZh: '夜晚或安静独处的深度学习、写作、茶咖慢节奏整理，让分散的注意力重新聚拢成一束光。',
    rechargeEn: 'Recharges through quiet solitary evenings, deep reading, journaling, and single-threaded craft without social noise.',
    stressFlipZh: '紧绷时容易在脑中反复推演最坏情况，陷入过度内耗或对细微语气变化过度解读。',
    stressFlipEn: 'Under strain, fine perception can turn inward into rumination—over-reading minor cues and draining quiet energy.',
    relationStyleZh: '对真正认定的少数人极其走心，习惯用细腻体贴表达在意，但也容易期待对方“不言自明”。',
    relationStyleEn: 'Deeply devoted to a trusted inner circle, showing care through thoughtful gestures while sometimes expecting unspoken understanding.',
    experimentZh: '每晚睡前用 5 分钟把脑中反复盘旋的担忧写成 3 条客观事实，区分“已发生”和“脑补推演”。',
    experimentEn: 'Spend five minutes each evening writing down three objective facts behind any nagging worry to separate reality from mental replay.',
  },
  戊: {
    archetypeZh: '高山厚土 · 承载稳健型',
    archetypeEn: 'Mountain Ridge · Grounded Anchor',
    temperamentZh: '重信诺、讲分寸，习惯成为团队与亲友眼中稳得住局面的定海神针，做事偏好厚积薄发。',
    temperamentEn: 'Values reliability, trust, and steady accumulation—often becoming the calm anchor others lean on during turbulence.',
    rechargeZh: '规律作息、整理物理环境、烹饪或亲近山林大地等具象稳定的日常仪式，最能快速稳住能量。',
    rechargeEn: 'Restores strength through predictable routines, tangible home/workspace order, good meals, and time in nature.',
    stressFlipZh: '负载过重时容易陷入惯性拖延或固守旧方法，明知需要改变却迟迟不肯迈出第一步。',
    stressFlipEn: 'When overloaded, groundedness can harden into inertia—holding onto familiar methods long after conditions have shifted.',
    relationStyleZh: '表达关心偏沉稳实在，不善花言巧语；但在对方需要新鲜感或及时情绪回应时，需主动迈出一小步。',
    relationStyleEn: 'Shows loyalty through dependable presence rather than dramatic gestures, benefiting from occasional explicit verbal warmth.',
    experimentZh: '针对一件拖延已久的调整，本周只做一个 15 分钟的最小试点动作，打破“必须全盘准备好才能动”的惯性。',
    experimentEn: 'Pick one long-delayed change and run a single 15-minute micro-pilot this week to break the wait-for-perfect-readiness loop.',
  },
  己: {
    archetypeZh: '田园沃土 · 滋养统筹型',
    archetypeEn: 'Fertile Soil · Resourceful Integrator',
    temperamentZh: '包容细致、善于吸收消化不同信息并把零散资源整合成可落地的结果，务实且有很强的生活感知力。',
    temperamentEn: 'Absorbs diverse inputs patiently and weaves scattered details, people, and resources into practical working outcomes.',
    rechargeZh: '有序梳理清单、照顾好饮食睡眠，以及在没有外界评判的私密空间里慢慢消化思绪。',
    rechargeEn: 'Recharges through tidy planning, nourishing daily habits, and unhurried private time free from external scrutiny.',
    stressFlipZh: '焦虑时容易陷入琐碎细节打转，或因过度替别人操心而挤占了自己的核心优先级。',
    stressFlipEn: 'Under pressure, attentiveness can spiral into micromanaging minor details or absorbing everyone else’s unowned worries.',
    relationStyleZh: '体贴周到、擅长照顾相处细节，但若长期付出却不提需求，容易在心里悄悄积累委屈。',
    relationStyleEn: 'Nurturing and attentive to everyday comfort, yet needs to voice personal requests openly so quiet resentment never builds.',
    experimentZh: '每天开工前先划掉 1 件“其实可以不做或交还给别人”的杂事，把沃土养分留给真正的主任务。',
    experimentEn: 'Each morning, deliberately drop or hand back one low-value chore so your care and focus stay reserved for core priorities.',
  },
  庚: {
    archetypeZh: '大刀斧钺 · 果断破局型',
    archetypeEn: 'Forged Steel · Decisive Executor',
    temperamentZh: '重效率、讲公允、敢于直面问题本质，在混乱或含糊的局面里尤其擅长快刀斩乱麻。',
    temperamentEn: 'Values directness, fairness, and crisp execution—excelling at cutting through ambiguity when others hesitate.',
    rechargeZh: '力量型运动、攻克有明确胜负或交付感的挑战，以及远离低效寒暄的纯粹安静时段。',
    rechargeEn: 'Recharges through physical training, tackling crisp high-clarity challenges, and taking breaks from performative small talk.',
    stressFlipZh: '高压下锋芒容易过露，说话过于直白硬朗，或对达不到标准的流程产生强烈不耐烦。',
    stressFlipEn: 'Under stress, decisiveness can turn overly blunt or impatient with slower teammates and messy human transitions.',
    relationStyleZh: '重义气、行动派，愿意直接帮亲近的人解决难题，但别忘了先给情绪留 30 秒缓冲再给方案。',
    relationStyleEn: 'Loyal and action-oriented in close bonds; remembering to acknowledge feelings before fixing problems deepens trust fast.',
    experimentZh: '在提出尖锐改进意见前，先加一句对对方既有努力的具体肯定，让锋利判断更容易被接住。',
    experimentEn: 'Before delivering sharp corrective feedback, open with one specific acknowledgment of what is already working.',
  },
  辛: {
    archetypeZh: '珠玉精金 · 审美品控型',
    archetypeEn: 'Refined Gem · Precision Curator',
    temperamentZh: '对质感、分寸、逻辑与体面有着天然高标准，擅长把粗糙想法打磨成经得起推敲的精品。',
    temperamentEn: 'Brings refined taste, precision, and discernment—turning rough drafts into polished, enduring work.',
    rechargeZh: '高质量审美体验、整洁克制的空间、精简社交圈与打磨一件让自己自豪的小作品。',
    rechargeEn: 'Recharges in uncluttered spaces, curated cultural experiences, and focused craft that honors quality over volume.',
    stressFlipZh: '挑剔与完美主义一旦失衡，容易对自己和他人同时苛责，或因为怕不够好而延迟出手。',
    stressFlipEn: 'When perfectionism tightens under stress, self-criticism spikes and good-enough drafts get held back too long.',
    relationStyleZh: '外表克制体面、内心其实很在意被真正欣赏与尊重；遇到分歧时容易先冷处理，需要主动打开对话窗。',
    relationStyleEn: 'Composed on the surface yet deeply values genuine appreciation; tends to cool off during conflict and benefits from initiating repair.',
    experimentZh: '为本周一项工作设定“80 分即发布验证”的硬截止时间，亲身验证早反馈带来的迭代价值。',
    experimentEn: 'Set a firm "ship at 80% quality" deadline on one deliverable this week to experience how early feedback beats silent polishing.',
  },
  壬: {
    archetypeZh: '江河大海 · 宏阔流动型',
    archetypeEn: 'Wide River · Strategic Explorer',
    temperamentZh: '思维开阔、适应力强、看重格局与流动性，擅长跨领域连接信息并在变化中找到新航道。',
    temperamentEn: 'Thinks broadly, adapts rapidly, and thrives on connecting ideas across domains to spot new momentum.',
    rechargeZh: '旅行换景、跨界阅读、游泳或临水散步，让停滞的思绪重新流动起来。',
    rechargeEn: 'Recharges through fresh scenery, cross-disciplinary reading, water/movement, and conversations that widen perspective.',
    stressFlipZh: '缺乏清晰河道约束时容易贪多求全、注意力发散，开了很多头却懒得做枯燥收尾。',
    stressFlipEn: 'Without clear banks, wide curiosity can scatter across too many starts while tedious follow-through slips.',
    relationStyleZh: '洒脱包容、不爱斤斤计较，但在亲密关系里需要有意识地给出稳定可预期的日常回应。',
    relationStyleEn: 'Open-minded and generous in relationships, yet builds deeper security when pairing spontaneity with steady daily follow-through.',
    experimentZh: '未来 30 天采用“同时推进不超过 2 个核心目标”的河道规则，每完成一项再开启下一项。',
    experimentEn: 'Use a strict "two active priorities max" channel rule for 30 days—finishing one stream before opening another.',
  },
  癸: {
    archetypeZh: '雨露清泉 · 润物深思型',
    archetypeEn: 'Morning Rain · Quiet Strategist',
    temperamentZh: '细腻聪慧、善于体察人心与环境隐性规律，习惯以润物无声的方式积累影响力和洞察深度。',
    temperamentEn: 'Thoughtful, observant, and quietly strategic—noticing subtle patterns and building influence without forcing the room.',
    rechargeZh: '安静独处、充分睡眠、听雨/冥想/写作复盘，把外界吸收来的情绪杂讯彻底过滤干净。',
    rechargeEn: 'Recharges through deep rest, quiet solitude, reflective writing, and filtering out emotional noise from crowded environments.',
    stressFlipZh: '思虑过重时容易把小问题在脑中层层放大，陷入犹豫观望或悄悄撤退逃避正面冲突。',
    stressFlipEn: 'Under prolonged pressure, rich imagination can amplify minor uncertainties into hesitation or quiet withdrawal.',
    relationStyleZh: '共情力强、懂得照顾他人隐秘情绪，但要防止过度揣测对方想法，试着直接发问核实。',
    relationStyleEn: 'Empathetic and attuned to unspoken moods; asking one direct clarifying question often prevents unnecessary guesswork.',
    experimentZh: '遇到犹豫超过 24 小时的选择时，写下“最小可逆一步”并在当天执行，用真实反馈替代空想。',
    experimentEn: 'Whenever a decision stalls past 24 hours, define the smallest reversible test step and run it the same day.',
  },
};

export interface TenGodProfile {
  workStyleZh: string;
  workStyleEn: string;
  moneyHabitZh: string;
  moneyHabitEn: string;
  blindSpotZh: string;
  blindSpotEn: string;
}

export const TEN_GOD_PROFILES: Record<string, TenGodProfile> = {
  比肩: {
    workStyleZh: '偏好独立掌控节奏、平等合作而非强层级压制，靠扎实自驱力与专业信誉立足。',
    workStyleEn: 'Prefers autonomous ownership and peer-level collaboration over rigid hierarchy, earning trust through self-reliance.',
    moneyHabitZh: '重自主掌控与稳扎稳打，不轻信他人画饼，但需留意和熟人合伙时提前写清权责分账。',
    moneyHabitEn: 'Values financial independence and direct control; when partnering with peers, written terms protect both trust and clarity.',
    blindSpotZh: '容易事必躬亲、觉得“自己干更快”，从而在需要借力放大时卡在个人时间天花板。',
    blindSpotEn: 'Can default to "I’ll just do it myself," hitting a personal bandwidth ceiling when delegation would multiply impact.',
  },
  劫财: {
    workStyleZh: '行动力与破冰感强，适合在竞争活跃、需要快速链接人脉与资源的项目环境中冲锋。',
    workStyleEn: 'High initiative and social momentum—well suited to competitive arenas that reward bold outreach and coalition building.',
    moneyHabitZh: '对风口与社交机会反应快，人情往来或冲动投入容易偏多，极需设置预算上限与冷静期。',
    moneyHabitEn: 'Quick to spot active opportunities yet vulnerable to generosity or impulse commitments; fixed budget ceilings work wonders.',
    blindSpotZh: '在情绪竞逐或面子驱动下容易过度承诺，把本该留给主线的精力分散在热闹事务里。',
    blindSpotEn: 'Competitive energy can trigger over-promising or chasing visibility over durable substance.',
  },
  食神: {
    workStyleZh: '讲究作品质感、舒适节奏与长期打磨，适合靠内容、技术、产品或审美口碑持续复利。',
    workStyleEn: 'Thrives on craft quality, sustainable pacing, and compounding reputation through thoughtful products, writing, or expertise.',
    moneyHabitZh: '偏向细水长流的专业变现与生活品质平衡，不爱高焦虑博弈，适合自动化储蓄配稳健规划。',
    moneyHabitEn: 'Favors steady craft-driven income and balanced quality of life over high-stress speculation.',
    blindSpotZh: '过于追求舒适区与理想节奏时，面对紧迫商业节点或枯燥琐事容易动作偏慢。',
    blindSpotEn: 'Strong preference for ease and flow can slow urgency when messy deadlines or tough negotiations demand swift action.',
  },
  伤官: {
    workStyleZh: '锐度高、不甘循规蹈矩，擅长打破陈旧流程、输出鲜明观点与高辨识度创意方案。',
    workStyleEn: 'Original, sharp, and allergic to stale bureaucracy—excels at redesigning broken systems and articulating bold perspectives.',
    moneyHabitZh: '擅长靠差异化才华与解决棘手问题创造溢价，但需防因情绪波动或厌倦感频繁中断积累。',
    moneyHabitEn: 'Creates value through standout skill and problem-solving, provided boredom or impatience does not interrupt compounding.',
    blindSpotZh: '表达犀利时容易无意刺痛他人自尊，或因看不惯低效流程而陷入不必要的口舌消耗。',
    blindSpotEn: 'Unfiltered critique can bruise collaborators unnecessarily or pull focus into friction instead of shipping.',
  },
  偏财: {
    workStyleZh: '对市场需求、资源错配与跨界杠杆敏感，适合在弹性高、结果导向、能整合多方资源的场景发力。',
    workStyleEn: 'Attuned to market signals, cross-domain leverage, and practical deal-making in outcome-driven environments.',
    moneyHabitZh: '敢于评估动态机会、讲究资金与时间的效率，但更要做好风险分层与底仓隔离。',
    moneyHabitEn: 'Comfortable weighing dynamic opportunities; separating a protected core reserve from capped trial bets keeps judgment sharp.',
    blindSpotZh: '战线拉得太宽时容易同时盯太多机会，导致每一个都只做到七分而错失真正的大复利。',
    blindSpotEn: 'Spotting too many angles at once can spread execution thin before any single bet matures.',
  },
  正财: {
    workStyleZh: '务实可靠、重投入产出比与清晰交付，适合在规则透明、靠持续履约积累信任的岗位深耕。',
    workStyleEn: 'Pragmatic, dependable, and ROI-minded—builds compounding credibility in transparent environments with clear deliverables.',
    moneyHabitZh: '重视现金流安全垫与长期稳步积累，消费理性克制，擅长制定并坚持可执行预算。',
    moneyHabitEn: 'Prioritizes steady reserves, predictable cash flow, and disciplined budgeting over flashy gambles.',
    blindSpotZh: '过度看重短期确定性时，容易对需要前期投入试错的新技能或长期跃迁显得过于谨慎。',
    blindSpotEn: 'Over-indexing on immediate certainty can cause hesitation around worthwhile learning investments with delayed payoff.',
  },
  七杀: {
    workStyleZh: '抗压攻坚能力突出，越到关键硬仗越能集中火力，适合统筹复杂难题、危机应对与高压交付。',
    workStyleEn: 'Sharp under high stakes—excels at tackling tough bottlenecks, crisis turnaround, and decisive execution.',
    moneyHabitZh: '敢于在关键节点果断下注与承担责任，但必须用书面风控清单对冲高压下的孤注一掷倾向。',
    moneyHabitEn: 'Willing to make bold high-responsibility calls; written downside limits prevent high-pressure overreach.',
    blindSpotZh: '长期处于紧绷备战状态容易耗干身心耐心，或对周围不够敏捷的节奏产生强烈压迫感。',
    blindSpotEn: 'Staying in permanent battle mode drains recovery reserves and can make everyday collaboration feel overly tense.',
  },
  正官: {
    workStyleZh: '重秩序、讲信誉、有清晰的责任边界与长期规划感，适合在专业体系中承担核心管理或把关职责。',
    workStyleEn: 'Structured, accountable, and stewardship-driven—naturally earns leadership and governance trust inside clear systems.',
    moneyHabitZh: '偏好合规、稳健、可预期的资源增长路径，重视信用记录与长期安全架构。',
    moneyHabitEn: 'Favors transparent, compliant, predictable wealth-building anchored to long-term reputation and security.',
    blindSpotZh: '太在意外部评价与“合乎规范”时，容易给自己套上过重的责任枷锁，忽略内心的真实喜好。',
    blindSpotEn: 'Over-focusing on duty and external approval can crowd out personal curiosity and create quiet burnout.',
  },
  偏印: {
    workStyleZh: '洞察刁钻、擅长独立钻研冷门深水区与非共识解法，适合研究、架构、策略与深度分析工作。',
    workStyleEn: 'Unconventional thinker drawn to deep research, hidden patterns, and non-consensus strategy over routine repetition.',
    moneyHabitZh: '对大众热门潮流天然保持警惕，更适合靠独特专业壁垒变现，避免盲目跟风消费或投入。',
    moneyHabitEn: 'Naturally skeptical of hype; thrives by monetizing niche insight while keeping financial rules simple and automatic.',
    blindSpotZh: '想得太深太远时容易与团队共识脱节，或因为迟迟看不到完美逻辑而推迟现实落地。',
    blindSpotEn: 'Deep abstraction can drift out of sync with practical teammates or delay simple real-world experiments.',
  },
  正印: {
    workStyleZh: '学习吸收快、重体系沉淀与长期口碑，适合在知识密集、需要辅导协调与方法论建设的环境发展。',
    workStyleEn: 'Absorbs frameworks rapidly and builds durable methodology—well suited to knowledge work, mentoring, and institutional trust.',
    moneyHabitZh: '偏向稳妥保守与长期保障，愿意为学习成长与身心安稳付费，但需留意行动力跟上认知速度。',
    moneyHabitEn: 'Prioritizes stability and learning investments; pairing thoughtful research with concrete execution deadlines unlocks value.',
    blindSpotZh: '容易陷入“再多学一点、再准备充分一点”的延迟行动循环，用收集资料替代直接实践。',
    blindSpotEn: 'Can slip into endless preparation—collecting one more reference instead of testing an idea in the wild.',
  },
};

export interface MonthSeasonProfile {
  seasonZh: string;
  seasonEn: string;
  metaphorZh: string;
  metaphorEn: string;
}

export const MONTH_SEASON_PROFILES: Record<string, MonthSeasonProfile> = {
  寅: { seasonZh: '孟春（初春解冻）', seasonEn: 'Early Spring (Thaw & First Sprouts)', metaphorZh: '寒意未尽而新芽初萌，重在定方向、铺底盘、忌急躁冒进。', metaphorEn: 'Frost lingers while first shoots emerge—ideal for setting direction and laying roots before sprinting.' },
  卯: { seasonZh: '仲春（生机舒展）', seasonEn: 'Mid-Spring (Active Growth)', metaphorZh: '草木蓬勃舒展，适合向外连接、快速迭代，同时定期修剪杂枝。', metaphorEn: 'Rapid outward growth—strong for outreach and iteration, balanced by pruning distractions.' },
  辰: { seasonZh: '季春（春末培土）', seasonEn: 'Late Spring (Grounding Transition)', metaphorZh: '由生发转入沉淀，适合把前期发散的想法收拢为可复用体系。', metaphorEn: 'Transition from sprouting to grounding—best for consolidating early ideas into repeatable systems.' },
  巳: { seasonZh: '孟夏（阳气初盛）', seasonEn: 'Early Summer (Rising Momentum)', metaphorZh: '热度渐起、视野打开，适合集中推进关键交付与扩大能见度。', metaphorEn: 'Warmth and visibility rise—well suited to pushing key projects into public view.' },
  午: { seasonZh: '仲夏（盛夏极明）', seasonEn: 'Mid-Summer (Peak Visibility)', metaphorZh: '能量最明朗外放，重在高效聚焦核心高地，并主动安排降温留白。', metaphorEn: 'Peak outward energy—focus on high-impact work while deliberately scheduling cool-down rest.' },
  未: { seasonZh: '季夏（夏末蕴熟）', seasonEn: 'Late Summer (Ripening & Care)', metaphorZh: '高温渐柔而果实酝酿，适合盘点成果、修复协作关系与积蓄余粮。', metaphorEn: 'Heat softens into ripening—ideal for harvesting lessons, tending relationships, and storing reserves.' },
  申: { seasonZh: '孟秋（初秋肃整）', seasonEn: 'Early Autumn (Crisp Refinement)', metaphorZh: '气场由散转收，适合果断做减法、厘清边界、打磨硬核竞争力。', metaphorEn: 'Energy turns crisp and selective—time to cut clutter, clarify boundaries, and sharpen craft.' },
  酉: { seasonZh: '仲秋（金秋定型）', seasonEn: 'Mid-Autumn (Precision Harvest)', metaphorZh: '清澈分明、重质不重量，适合验证标准、兑现口碑与沉淀精品。', metaphorEn: 'Clear and exacting—rewards quality standards, tangible deliverables, and selective focus.' },
  戌: { seasonZh: '季秋（秋末入库）', seasonEn: 'Late Autumn (Archiving & Guarding)', metaphorZh: '万物归藏前夕，适合复盘收口、固化资产与保护精力边界。', metaphorEn: 'Closing the harvest—best for wrapping loose ends, securing foundations, and protecting bandwidth.' },
  亥: { seasonZh: '孟冬（初冬蓄水）', seasonEn: 'Early Winter (Deep Gathering)', metaphorZh: '外静内动、潜流深广，适合跨界思考、深度学习与酝酿下一轮布局。', metaphorEn: 'Quiet outside, deep currents within—ideal for research, reflection, and preparing the next arc.' },
  子: { seasonZh: '仲冬（深冬藏精）', seasonEn: 'Mid-Winter (Core Stillness)', metaphorZh: '极静生明、洞察最深，适合守住核心主轴、避开无效喧嚣并养精蓄锐。', metaphorEn: 'Stillness sharpens insight—protect core focus, ignore noise, and rebuild deep reserves.' },
  丑: { seasonZh: '季冬（冬末待春）', seasonEn: 'Late Winter (Patient Preparation)', metaphorZh: '冻土之下暗育春机，重在耐心夯实基本功，静待下一个清晰窗口。', metaphorEn: 'Beneath winter soil, spring prepares—patient skill-building pays off when the next window opens.' },
};

export function getDayMasterProfile(stemZh: string | undefined): DayMasterProfile {
  return (stemZh && DAY_MASTER_PROFILES[stemZh]) || DAY_MASTER_PROFILES['甲'];
}

export function getTenGodProfile(tenGodZh: string | undefined): TenGodProfile {
  return (tenGodZh && TEN_GOD_PROFILES[tenGodZh]) || TEN_GOD_PROFILES['正官'];
}

export function getMonthSeasonProfile(branchZh: string | undefined): MonthSeasonProfile {
  return (branchZh && MONTH_SEASON_PROFILES[branchZh]) || MONTH_SEASON_PROFILES['寅'];
}
