# 易经与五行研究进度与文档索引

更新于 2027-01-01 · M0–M4、双语支持、报告版式 v2（《本命典》）、P1《岁时历》、**Credits 计费体系**、**报告追问（Ask Your Dossier）**、**站内信息展示与轻量内容管理（`/ops/content` + `/guides` 资讯广场）** 与 **Railway（`production` + `test`）自动迁移部署** 全部就绪

**首版（P0）全部开发里程碑（M0–M4）、全站中/英双语切换（`EN | 中文`）、《本命典》（`1,900` Credits / `$19.00`）与《岁时历》（`1,200` Credits / `$12.00`）双产品、Credits 钱包/充值档位/注册赠金/兑换码/方案 B 差额直购、公开合规页面（`/terms`、`/privacy`、`/refund`），以及站内信息展示与轻量 CMS（顶部公告栏、`/guides` 资讯广场、首页专题轮播、`/ops/content` 后台，`site_contents` + `0000_init.sql` 幂等冷启动迁移 + `0006_site_contents.sql`）已部署上线。**

## 当前下一步工作（正式收款前最后准备）

1. **Sandbox 线上实测联调**：在 `https://app.ichingnames.com` 完成测试邮箱 OTP 登录（领 `200` 赠金）、兑换码核销、`pack_500`（`$5`）充值与差额直购/全额 Credits 秒解全链路验证。
2. **Paddle Billing Live 切换**：在 `https://vendors.paddle.com` 完成 KYB 认证与 `https://app.ichingnames.com` 域名审核（Credits 商品 `pro_01mamejsfrnm4tysqp7z2brhpb` 与 Webhook `ntfset_01mamemebkxzynfw105b96wbpx` 已创建），生成 Live API Key / Client Token 后将 Railway 环境变量由 `sandbox` 切换为 `production`。
3. **运维兜底与配额升级**：配置 `/api/cron/sweeper` 定时任务（每 2–5 分钟携 `CRON_SECRET` 巡检断点续跑与过期赠金清零），并将 Railway 账户升级为 Hobby（\$5/月）。
4. **内容与体验人工核验**：
   - 将[英文样章试读包](html/research/working/iching-m0-english-samples.html)发给英语母语/非华裔读者完成复述理解度访谈；
   - 在 M4 面向大众推广前，独立完成 `iching-kit` 64 卦经文版本与三动爻权重（0.7）的经典校勘，并将 `iching-interpret.ts` 的英文锚点补充完整公版（James Legge 1882）经文引用。

## 已完成阶段记录

- **第一步 · 开源选型与核心排盘口径（已完成）**：对比 12 个开源项目 + 1 个天文库，确立独立建设应用、以 `Brhiza/mingyu` 为头号工程参考，采用 `tyme4ts@1.5.6` + `astronomy-engine@2.1.19` + `iching-kit@0.1.0`；拍板**真太阳时联动日柱与时柱**、**晚子时按 23:00（子初）换日**。详见[选型决策 2.1](html/decisions/working/iching-open-source-selection-decision.html)。
- **第二步 · 首版（P0）技术方案（已完成 2.1 修订）**：收敛至 Next.js (Node.js Runtime) + Vercel + Neon (PostgreSQL) + Drizzle + Stripe Checkout + Resend + Vercel AI SDK + 2 分钟 Cron 兜底，完成两轮 Review 修订与 AC-01 ~ AC-28 验收设计。详见[首版技术方案 2.1](html/solutions/working/iching-p0-technical-solution.html)。
- **M0 · 关键假设量化验证与样章原型（已完成）**：在 `scripts/m0/` 跑通 25,550 天样本实测（全天稳定 0.18%，引入 `range` 后上午/下午/傍晚达 99.1%–99.5%）、972 点 NOAA 均时差对比（最大差 3.50s，均值 1.003s），以及 3 位 Persona 的英文样章原型。详见[M0 验证报告](html/research/working/iching-m0-validation-report.html)与[英文样章包](html/research/working/iching-m0-english-samples.html)。
- **M1 · `@iching/core` 核心计算包与黄金样盘测试（已完成）**：建成纯 TS 零网络/DB 依赖的 `packages/iching-core`（含双轨八字排盘、经度与时间误差带解耦、秒级二分切段、Ch1–Ch7 `InterpretationEvidence`、易经三钱起卦与朱熹取辞、GeoNames 34,294 城市离线检索与多州消歧）；`bun run typecheck:core` 与 `bun run test:core`（14 项测试）全量通过。
- **M2 · `@iching/web` 路径 A 免费体验与埋点（已完成）**：建成 Next.js 16 + Tailwind v4 + Drizzle 10 表 Schema（Neon / 内存双模式）、AI SDK v7 免费画像与质检器、IP 限流 + 日预算熔断、无 PII 分享卡 SVG 及英文表单与结果页（4 项集成测试通过）。
- **M3 · 商业交付、三态机与故障注入演练（已完成）**：落地 `/api/checkout`、乱序一致 Stripe Webhook 三态机、`/order/status`（Cookie 换正式凭证）、7 章 Worker（Fencing Token `lease_epoch` + 45s 心跳 + 断点续跑 + 3 次退避重试 + `failed_terminal` 自助退款与人工重跑互斥）、2 分钟 `/api/cron/sweeper` + 邮件原子认领锁、`/recover` 找回与 `/privacy/delete` 删除阻断；`m3-commercial.test.ts`（7 项全故障注入测试，覆盖 AC-05/07/08/13~18/21~24/28）全通过。
- **M4 · 易经“一事一问”问答上线（已完成）**：落地持久化会话（创建即生成 6 爻防刷）、按 `{ lineNumber }` 幂等揭晓、无动爻只解本卦、失败原卦重试、一键删除隐私保护与 `/iching` 交互页面；`m4-iching.test.ts`（2 项测试覆盖 AC-06/19/25）全通过。
- **双语支持 · 全站中/英切换（`EN | 中文` 已完成）**：新增 `iching_locale` Cookie 与 `LocaleProvider` / `LanguageToggle` 顶部切换，支持保留英文默认同时全站界面、错误提示、免费画像缓存（`free-v1.0.0:en` / `free-v1.0.0:zh` 独立隔离）、无隐私分享卡 SVG、七章付费报告、易经解读与事务邮件中英文一致呈现，并与中英文违禁推断质检（`身旺`/`喜用神`、三柱禁谈`时柱`/`晚年`、明确标注`假设情境`）对齐；`bilingual.test.ts`（5 项集成测试）全通过。
- **本地全真运行环境与多模型适配（已完成）**：`db/client.ts` 支持本地 PostgreSQL 17 TCP（`pg`）与线上 Neon HTTP 自动切换，已创建本地 `iching_dev` 库并同步 10 张表；`ai-provider.ts` 支持本地网关 / DeepSeek / Google Gemini OpenAI 端点智能识别 `supportsStructuredOutputs`、推理模型输出预算（`3072–4096` tokens）及严格 JSON 字段提示词约束；新增仅限非生产环境的 `/dev/sandbox` 本地邮件拦截箱与支付/Sweeper 模拟台；`local-env.test.ts`（4 项测试）与 `deepseek-flash` 实测全通过。
- **报告模板 v2 升级 · 《本命典》（The Natal Blueprint · $19.99，已完成）**：结合市面与 GitHub 报告模板调研，升级 `evidence.ts` 确定性蓝图（去 PII 化 `basisSummary` 与三柱严格隔离）、抽取共享质检规则 `report-guardrails.ts` 并修复三柱兜底前缀误触 Bug；将 `PaidChapterOutputSchema` 升级为 7 字段全量 `required`（兼容 Gemini `strict: true` 与 DeepSeek `json_object`），每章结构化拆分为核心洞察、确定性依据锚点、主干综述、编号子板块、可落地建议与自省问题；升级 `/report/[orderId]` 为出版级典藏版式（深绿视觉抬头、吸顶目录 + 打印目录、四柱/三柱含藏干纳音矩阵、五行比例条、购前锁定快照与 A4 打印/PDF 导出），完整向后兼容旧版 v1 订单。
- **P1 独立产品 · 《岁时历》（The Timing Almanac · $12.99，已完成）**：在 `@iching/core` 新增纯确定性流年与滚动 12 个节气流月引擎 `timing.ts`（基于 `tyme4ts` 精确交节时刻、当年/立春跨年流年干支、十神及与原局地支六冲/六合/六害/同支共振）；通过 `orders.attribution.productType` 实现零 PG 迁移双产品支持（`natal_blueprint` $19.99 / 7 章 vs `timing_almanac` $12.99 / 5 章 + 12 张节气流月卡片）；升级 `/chart/[id]` 为双产品切换下单，在 `/report/[orderId]` 呈现流年总览、12 张节气流月卡片（发力重点 + 避坑注意事项）与两品交叉引导；新增 `paid-report-upgrade.test.ts`（4 项测试），全量 42 项测试与 `next build` 全通过。

- **Phase 4 · Credits 计费体系、方案 B 直购与兑换码（已完成并上线 Railway，2026-12-25）**：引入 `100 Credits = $1.00 USD` 统一计价（《本命典》`1,900` Credits / `$19.00`、《岁时历》`1,200` Credits / `$12.00`），新增固定充值档位（`pack_500`/`1200`/`2000`/`5000`）、FEFO 扣减（即将过期赠金 → 永久赠金 → 实充本金）、按 `email_hash` 终身限领一次的注册赠金（默认 `200` Credits / `90` 天）、单次/多次兑换码与运维调账/退款接口、方案 B 差额直购（最低 `$1.00`）与访客静默账户隔离；经 **4 轮冷启动三视角独立 Review（Code & Architecture / Schema & Storage / Test-Guard）** 收口全部 P0–P2，通过 `bun run ci`（core `16` + web `60` 项）与本地真实 PostgreSQL `bun run test:pg`（`7` 项），改造 `Dockerfile` + `scripts/db-migrate.mjs`（`schema_migrations` + `pg_advisory_lock`）实现容器启动自动幂等迁移，已部署至 `https://app.ichingnames.com`（commit `d2fd390`，25 张业务表）。

## 文档索引

| 想了解什么 | 原文 | 阅读提示 |
| --- | --- | --- |
| 线上部署与 Paddle 接入进度 | [`DEPLOYMENT-PAYMENT-TODO.md`](DEPLOYMENT-PAYMENT-TODO.md) | Railway 部署（`d2fd390` 自动迁移）、Postgres 25 表迁移（`0001–0004`）、Paddle Sandbox & Live Credits 商品/Webhook ID 与上线清单。 |
| Credits 计费、支付与用户管理手册 | [`PAYMENT-AND-USER-MANAGEMENT.md`](PAYMENT-AND-USER-MANAGEMENT.md) | 汇总 `1,900`/`1,200` Credits 定价、充值档位赠金、方案 B 直购、兑换码生成/运维接口、退款争议规则，以及 OTP 登录、档案管理与账号注销机制。 |
| 数据库 Schema 明细与讲解（HTML） | [IChingNames · 数据库 Schema 明细与架构讲解](html/architecture/working/iching-db-schema.html) | 25 张 PostgreSQL 业务表全字段、约束、部分唯一索引、Credits 账本与 `0001–0004` 启动自动迁移讲解（支持打印/导出 PDF）。 |
| 命书、运书与一事一问内容生成策略（HTML） | [IChingNames · 内容生成策略、物料机制与优化路线](html/architecture/working/iching-content-generation-strategy.html) | 系统阐述《本命典》《岁时历》与易经「一事一问」的确定性物料、Prompt 推演、双护栏自修正、差异化兜底及 P0–P2 下一步优化空间（支持打印/导出 PDF）。 |
| M2–M4 Web 应用（全栈交付与易经） | [`@iching/web`](../apps/web/package.json) | 含路径 A 免费画像/样章、中英双语切换、Stripe 三态机与 7 章断点报告、2m Cron 兜底、找回/删除、路径 B 易经问答、`/dev/sandbox` 本地模拟台，以及 22 项全流程测试。 |
| M1 核心领域包（八字/易经/GeoNames） | [`@iching/core`](../packages/iching-core/src/index.ts) | 纯 TS 零 DB/网络依赖；含 34,294 城市离线检索与 14 项 Vitest 验收（覆盖 AC-01~04, 06, 09~12, 20, 26~27）。 |
| M0 25,550 样本可售率与 NOAA 972 点验证 | [M0 关键假设量化验证报告](html/research/working/iching-m0-validation-report.html) | 10 城 × 7 年代可售率明细（含高偏经度城市深夜分化）、NOAA 均时差误差（最大 3.50s）与 3 位 Persona 实跑摘要。 |
| M0 英文读者试读样章（3 位 Persona） | [Five Elements &amp; BaZi · 英文样章试读包](html/research/working/iching-m0-english-samples.html) | 严格由 `build-evidence.ts` 驱动：纽约四柱、伦敦下午时段三柱（6 字透明限制）、悉尼立春前猪年四柱 + 反馈清单。 |
| M0 可复现实验脚本（本地 TS） | [`scripts/m0/`](../scripts/m0/package.json) | 含 `sim-sellability.ts`、`verify-eot-noaa.ts`、`build-evidence.ts` 与 `core-calc.ts`。 |
| 账号、权限、基础档案与 Creem.io 支付 | [账号权限、个人档案与多渠道支付技术方案（v2.1 开发基线）](html/solutions/working/iching-account-profile-payment-solution.html) | 二轮复审通过的开发基线（Auth / Access / Profile / Entitlements / Payments）：含 <code>isOwner</code> 防空值越权、登出全凭证清理、退款单调累加、全量入口权限清单、支付安全迁移约束及 AC-01~19 验收矩阵。 |
| 首版架构、数据模型、支付交付与验收 | [易经与五行 · 首版（P0）技术方案（2.1）](html/solutions/working/iching-p0-technical-solution.html) | 修订稿 2.1（二次 Review 完结）。含乱序支付/退款/拒付/删除完整状态表、永久失败退款互斥、经度/时间误差解耦、M0–M4 与 AC-01~28。 |
| 选型收敛、mingyu 拆解与已拍板口径 | [易经与五行 · 开源选型决策方案（2.1）](html/decisions/working/iching-open-source-selection-decision.html) | 含 `mingyu` 8 模块拆解、九大海外场景原型实测、优先 `tyme4ts@1.5.6` 结论，以及已拍板的真太阳时联动日柱 + 23:00 换日口径。 |
| 哪些代码能复用、排盘为何不同 | [易经与五行 · 开源项目比较与排盘准确性评估](html/architecture/working/iching-open-source-architecture.html) | [八个候选项目及提交版本](html/architecture/working/iching-open-source-architecture.html#s2)、[实测差异](html/architecture/working/iching-open-source-architecture.html#s3)、[架构取舍](html/architecture/working/iching-open-source-architecture.html#s4)。 |
| 给谁做、首版做什么、如何验证 | [易经与五行 · 海外 AI 产品需求调研报告](html/requirements/working/iching-requirements-research.html) | 讨论稿 1.0。先看[首版体验与验收](html/requirements/working/iching-requirements-research.html#first)，再看[定价与商业验证](html/requirements/working/iching-requirements-research.html#test)。 |
| 中文起名的定价、人工成本和保本条件 | [I-Ching Names · 首版定价与营收计划（HTML）](html/research/working/I-Ching-Names.html) | 第 3 页可调整访客量、首购率和专家成本，刷新恢复初始值。 |
| 查阅起名计划的初始测算或打印 | [I-Ching Names · 首版定价与营收计划（PDF）](html/research/working/I-Ching-Names.pdf) | 同一计划的 4 页静态版。第 2 页列市场证据，第 3 页保留初始参数，第 4 页列 90 天实验。 |

## 研究方向如何演变

最初从海外用户取中文名的具体需求出发，研究了免费给一个名字、付费比较三个候选名、加购真人复核的模式。随后，[需求讨论稿](html/requirements/working/iching-requirements-research.html#scope)把跨文化表达、可核验的收入和减少人工交付作为筛选条件，提出优先尝试英文自助产品。技术调研沿用这一范围。中文起名仍是独立研究方向，其测算可供比较。

| 方向 | 价格假设（美元） | 已知与待验证 |
| --- | --- | --- |
| 个人八字报告 | 先试一次性 19.99，样章稳定后可与 29.99 比较 | [竞品调研](html/requirements/working/iching-requirements-research.html#rivals)记录了 4.90 和 39.99 两个公开报价。目标用户的购买意愿、各渠道获客成本仍待实测。 |
| 易经一事一问 | 首次免费 | 先看首次起卦后 7 天内再次使用的比例。若有独立复访需求，再测试按次收费。 |
| 中文起名 | 标准版 19.90，含专家复核版 69.90 | 假设每月 1 万新访客、2% 首购、10% 买家选专家版，预计月亏约 488 美元。该模型含人工复核成本，不能直接套算八字报告收益。 |

## 首版建议与技术进度

- **个人画像与报告**。输入出生日期、当地时间和地点，允许时辰未知。免费展示生肖、五行和生活化解读，读完个人样章后可直接购买、在线阅读、通过邮件找回。免费与付费内容沿用同一版计算结果，购买前说明资料缺失会影响哪些章节。
- **易经问答**。用户提出一个问题，模拟投掷三枚铜钱六次。保存六次结果，解读失败时用原卦重试。无动爻时只解释本卦。两个入口均可免注册体验。
- **共同边界**。程序计算命盘与卦象，AI 根据可追溯的结果写英文解读，用于文化体验和自我反思。按[功能优先级](html/requirements/working/iching-requirements-research.html#plan)，年度报告、双人关系和已购报告追问留待首版验证后评估，紫微斗数另行验盘。

技术调研比较了 8 个项目，其中涉及 5 套八字实现和 2 套易经实现。以下是原调研记录的结果。

| 已有证据 | 对下一步的影响 |
| --- | --- |
| 上海 2025 年 2 月 3 日立春前后一分钟，五套实现的年柱、月柱一致，但当天 23:30 的默认日柱有两种结果。 | 需分别规定何时换日、晚子时的时干按哪一天推算。部分实现共享底层代码，不能靠多数票选库。 |
| 纽约夏令时跳过或重复的时刻，两套实现处理不同。上海立春日缺时辰时，两套实现都只给了交节前的结果。 | 先校验当地时间。生日已知、时辰未知时，比较全天可能结果，只展示稳定项。例如立春当天连年柱和月柱都可能无法唯一确定。 |
| Wenbu 与 iching-kit 统一爻位编号后，全部 4,096 种组合的本卦、变卦和动爻位置一致。 | 还需核对投币概率、多爻变化时选用哪段经文、原文版本和英文译释。 |

## 技术方案确定后的验证事项

1. **验证英文内容与交付。** 按[质量要求](html/requirements/working/iching-requirements-research.html#quality)请熟悉和不熟悉中国文化的英语读者复述样章，记录他们愿意付费深入了解的内容。实测模型生成、报告访问权限、重复支付通知、邮件失败恢复和退款。
2. **分别记录成交与复访。** 按[渠道实验](html/requirements/working/iching-requirements-research.html#market)区分搜索和分享来源。画像入口看完成画像后 7 天内首次付款的比例，扣除退款、支付、生成和免费体验成本后再判断首单能否覆盖获客。易经入口单独记录 7 天复访率。

后续新增研究时，在索引中补上原文链接和用途，更新日期，并注明新证据解决了哪个问题、哪些判断仍待验证。
