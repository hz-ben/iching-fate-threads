# Agent 上下文与项目导航指引 (`agent.md`)

> 本文件面向刚进入本仓库的 AI Agent，用于快速建立全局认知，明确**去哪里找代码、去哪里找文档、修改代码前必须遵守哪些架构红线，以及如何运行验证**。

---

## 1. 项目概览与当前状态

- **产品定位**：面向海外用户的 AI 易经（I Ching）与八字五行（BaZi & Five Elements）自助 Web 应用。默认英文（`en`），全站支持中/英双语切换（`EN | 中文`），核心体验**免注册、免登录**。
- **核心设计原则**：**确定性程序计算命盘/流年流月/卦象，AI 仅在可追溯的确定性证据（`InterpretationEvidence`）与双语护栏内撰写解读**，定位为文化体验与自我反思，禁止宿命论与未验证的命理臆断。
- **技术栈**：Bun Monorepo · TypeScript · Next.js 16（App Router, Node.js Runtime）· React 19 · Tailwind CSS v4 · Drizzle ORM · PostgreSQL（本地 PG 17 TCP / 云端 Neon HTTP / 内存三模式）· **Paddle Billing（主 MoR，Inline Price）** / Creem / Stripe / Demo · Resend · Vercel AI SDK v7 · Railway Docker（`Dockerfile` + 启动自动幂等迁移 `scripts/db-migrate.mjs`）。
- **核心产品线与计费**：
  1. **路径 A · 免费八字五行画像与样章**：输入生日、时间（支持精确/时段 `range`/未知 `unknown`）与出生地点，输出真太阳时排盘、双口径生肖、五行分布、免费样章与无 PII 分享卡 SVG。
  2. **Credits 计费体系（`100 Credits = $1.00 USD`）**：固定充值档位（`pack_500` / `pack_1200` / `pack_2000` / `pack_5000`）、注册赠金（按不可逆 `email_hash` 终身限领一次）、单次/多次兑换码、FEFO 扣减（即将过期赠金 → 永久赠金 → 实充本金）及方案 B 差额直购（最低 `$1.00`）。
  3. **付费品 1 · 《本命典》（`natal_blueprint` · `1,900` Credits / \$19.00）**：7 章出版级八字深度档案（报告模板 v2，支持 A4 打印/PDF，向后兼容 v1 订单）。
  4. **付费品 2 · 《岁时历》（`timing_almanac` · `1,200` Credits / \$12.00）**：P1 独立产品，含 5 章流年解析 + 滚动 12 张节气流月卡片（精简本命 + 流年流月十神与原局地支互动）。
  5. **路径 B · 易经“一事一问”（`/iching`）**：模拟三枚铜钱投掷六次，创建即持久化 6 爻防刷、逐爻幂等揭晓、朱熹取辞与 AI 解读。
- **当前阶段**：P0（M0–M4）、全站双语、多档案与 OTP 登录、多渠道支付（Paddle 主通道）、《本命典》v2、P1《岁时历》及 **Phase 4 Credits 计费体系（方案 B + 兑换码）** 均已完成并部署至 Railway（`https://app.ichingnames.com`，Paddle Sandbox 环境，25 张 PG 表，commit `d2fd390`）；`bun run ci`（core 16 + web 60 项）与真实 PG `bun run test:pg`（7 项）全通。下一步为 Sandbox 线上实测联调、Paddle Live KYB 切换与 Sweeper 定时任务配置。
- **框架特别提醒**：`apps/web/AGENTS.md` 是 Next.js 16 自动维护的规则文件（提醒 Next.js 16 存在破坏性变更，改动 `apps/web` 时可查阅 `apps/web/node_modules/next/dist/docs/`）。**不要手动删除 `apps/web/AGENTS.md` 中的自动标记块。**

---

## 2. 仓库目录地图

```text
.
├── agent.md                      # 本文件：Agent 全局上下文与导航地图
├── package.json                  # Bun workspace 根配置与统一脚本入口
├── .env.example                  # 环境变量模板（含本地零配置降级说明）
├── tsconfig.base.json            # 公共 TypeScript 编译配置
├── packages/
│   └── iching-core/              # [@iching/core] 纯 TS 领域计算包（零 DB、零网络依赖）
│       ├── data/                 # GeoNames 34,294 城市离线数据 (cities15000.tsv) 与归属声明
│       ├── src/                  # 时间/真太阳时、八字排盘、切段、证据、流年流月、易经、城市检索
│       └── test/                 # 黄金样盘、城市检索、4,096 卦象穷举测试（16 项）
├── apps/
│   └── web/                      # [@iching/web] Next.js 16 全栈 Web 应用
│       ├── AGENTS.md             # Next.js 16 自动生成的框架规则提示
│       ├── next.config.ts        # transpilePackages + outputFileTracingIncludes(cities15000.tsv)
│       ├── vercel.json           # 2 分钟 Cron Sweeper 调度配置
│       ├── drizzle.config.ts     # Drizzle Kit 数据库 Schema 推送配置
│       ├── src/
│       │   ├── app/              # App Router 页面与所有 /api/** 路由
│       │   ├── components/       # 前端 UI 组件（表单、命盘矩阵、结果页、双语切换、打印）
│       │   ├── db/               # Drizzle 10 表 Schema 与三模式 DB 客户端
│       │   └── lib/              # AI 路由/生成/质检、商业状态机、存储、支付、邮件、鉴权、i18n
│       └── test/                 # M2/M3/M4、双语、本地环境、v2 报告与岁时历集成测试（26 项）
├── scripts/
│   ├── sync-geonames.ts          # 同步更新 GeoNames cities15000.tsv 数据脚本
│   └── m0/                       # M0 量化验证脚本（25,550 天可售率、NOAA 均时差、样章原型）
└── docs/
    ├── README.md                 # 研究进度总览与文档索引（建议优先阅读）
    └── html/                     # 按阶段归档的 HTML/PDF 方案、决策、调研与验证报告
```

---

## 3. 去哪儿找代码（按模块快速索引）

### 3.1 核心领域包：`packages/iching-core/`（`@iching/core`）

纯 TypeScript 计算层，**严禁引入数据库、HTTP 请求或环境变量依赖**。统一出口在 `packages/iching-core/src/index.ts`。

| 关注点 | 文件路径 | 核心职责与关键导出 |
| --- | --- | --- |
| 规则版本与常量 | `packages/iching-core/src/constants.ts` | `RULESET_VERSION`（`bazi-v1.0.0-tst-zi23`）、`ICHING_RULESET_VERSION`（`iching-v1.0.0-zhuxi`）、`LIB_VERSIONS`（锁定 `tyme4ts@1.5.6` / `astronomy-engine@2.1.19` / `iching-kit@0.1.0`）、支持年份 `1900–2100`、`MULTI_TZ_COUNTRIES` |
| 类型与输入校验 | `packages/iching-core/src/types.ts` | `BirthInputSchema`、错误类 `BaziDomainError`（含 DST 歧义/不存在等错误码）、`Sellability`、`BaziChartResult`、`InterpretationEvidence`、`TimingAlmanacSnapshot`、`CityRecord` |
| IANA 时区与 DST | `packages/iching-core/src/time/iana.ts` | `validateSolarDate`、`validateIanaTimeZone`、`resolveWallTime`（识别夏令时跳过与重复时刻）、`resolveLocalWindowUtc` |
| 真太阳时与均时差 | `packages/iching-core/src/time/true-solar.ts` | `calcEquationOfTimeMinutes`（基于 `astronomy-engine`）、`calcTrueSolarWall`、`shiftTstMsToWall`（经度误差带 ±Δ 分钟偏移） |
| 四柱与五行计算 | `packages/iching-core/src/bazi/pillars.ts` | `calcSolarTermYearMonth`（节气定年月）、`calcDayHourFromWall`（23:00 换日）、`calcPillarsAtInstant`、`summarizePillar`（十神/藏干/纳音/空亡）、`countVisibleElements` |
| 时段/未知切段扫描 | `packages/iching-core/src/bazi/segments.ts` | `scanWindowPillars`：对 `range` / `unknown` 时间窗口做秒级二分切段，判定日主与三柱是否唯一稳定 |
| 排盘主入口 | `packages/iching-core/src/bazi/chart.ts` | `calculateBaziChart`：整合时区校验、双轨（Civil vs True Solar）对比、经度误差带检查、可售性判定、双口径生肖与无 PII `chartFingerprint` |
| 《本命典》证据包 | `packages/iching-core/src/bazi/evidence.ts` | `buildInterpretationEvidence`：生成 Ch1–Ch7 确定性事实边界与三柱隔离规则 |
| 《岁时历》流年流月 | `packages/iching-core/src/bazi/timing.ts` | `calculateTimingAlmanac`、`buildTimingInterpretationEvidence`：基于 `tyme4ts` 精确交节时刻计算当年/跨年流年、滚动 12 节气流月与原局地支互动（六冲/六合/六害/同支） |
| 易经起卦与取辞 | `packages/iching-core/src/iching/index.ts` | `tossThreeCoinsLine`、`generateSixCoinLines`（严格 1/8, 3/8, 3/8, 1/8 概率）、`castAndReadHexagram`（`iching-kit` 经文 + 朱熹动爻取辞） |
| 离线城市检索 | `packages/iching-core/src/geo/cities.ts` | `searchCities`、`getCityById`、`getCityCount`：读取 `packages/iching-core/data/cities15000.tsv`，支持多州同名消歧（如 Springfield） |

### 3.2 Web 应用页面与 UI：`apps/web/src/app/` & `components/`

| 页面路由 / 组件 | 文件路径 | 用途 |
| --- | --- | --- |
| 首页（排盘输入入口） | `apps/web/src/app/page.tsx` | 路径 A 出生信息表单入口、路径 B 易经导航与 `HomePromoShowcase` 专题展播区 |
| 资讯广场与详情页 | `apps/web/src/app/guides/page.tsx` & `apps/web/src/app/guides/[slug]/page.tsx` | 站内公告、宣传专题与知识讲解聚合页（支持类型/分类筛选、搜索、Markdown 表格、外链视频与双语回退） |
| 轻量内容管理后台 | `apps/web/src/app/ops/content/page.tsx` | 受 `OPS_ADMIN_SECRET` 保护的单页 CMS，支持 `notice` / `guide` / `promo` 增删改、定时上下线与置顶排序 |
| 免费画像与双产品下单页 | `apps/web/src/app/chart/[id]/page.tsx` | 展示排盘矩阵、五行分布、免费样章、分享卡，支持切换购买《本命典》（\$19.99）与《岁时历》（\$12.99） |
| 支付状态与凭证兑换页 | `apps/web/src/app/order/status/page.tsx` | Stripe 支付回跳轮询页，凭 `iching_order_sess` Cookie 兑换正式报告访问凭证 |
| 付费报告阅读与打印页 | `apps/web/src/app/report/[orderId]/page.tsx` | 出版级报告阅读（支持《本命典》v2、旧版 v1 兼容、《岁时历》12 张流月卡片、吸顶目录、A4 打印/PDF） |
| 易经“一事一问”页 | `apps/web/src/app/iching/page.tsx` | 提问、六次投币逐爻揭晓、卦象与 AI 解读、一键删除 |
| 邮件找回报告页 | `apps/web/src/app/recover/page.tsx` | 输入购单邮箱重发 Magic Recovery 链接 |
| 隐私删除页 | `apps/web/src/app/privacy/delete/page.tsx` | 请求与确认删除个人命盘/订单/报告访问权 |
| 本地调试沙盒（仅非生产） | `apps/web/src/app/dev/sandbox/page.tsx` | 本地邮件拦截箱、模拟支付成功/退款、手动触发 Sweeper（`NODE_ENV=production` 返回 404） |
| 核心前端组件 | `apps/web/src/components/` | `BirthChartForm.tsx`（表单与城市联想）、`ChartResultView.tsx`（画像/样章/下单交互）、`BaziChartMatrix.tsx`（四柱/三柱含藏干纳音矩阵）、`LocaleProvider.tsx` & `LanguageToggle.tsx`（`EN \| 中文`）、`ReportPrintButton.tsx`、`SiteNoticeBanner.tsx`、`HomePromoShowcase.tsx`、`GuidesCatalogClient.tsx`、`GuideDetailClient.tsx`、`OpsContentManager.tsx`、`SimpleMarkdown.tsx`、`ContentVideoPlayer.tsx` |

### 3.3 Web API 路由清单：`apps/web/src/app/api/`

| 领域 | 路径与方法 | 说明 |
| --- | --- | --- |
| 城市与八字 | `GET /api/cities` | 离线城市模糊检索与消歧 |
| | `POST /api/bazi/profile` | 校验输入、算盘、落库 `bazi_charts`、生成/复用 `free_profiles`（受 IP 限流与日预算熔断保护） |
| | `GET /api/bazi/charts/[id]` | 获取已保存命盘与对应语种免费画像（支持切换语言即时补全缓存） |
| | `GET /api/share-card/[chartId]` | 生成无 PII 的中/英文 SVG 分享卡 |
| 商业与支付 | `POST /api/checkout` | 方案 B 结算：已登录余额充足走纯 Credits 原子扣款秒解；不足或访客创建 `direct_shortfall` 充值单（最低 `$1.00`，访客严格隔离） |
| | `POST /api/webhooks/[provider]` | 多渠道（`paddle` / `creem` / `stripe` / `demo`）验签、幂等去重、乱序一致状态机与自动履约 |
| | `GET /api/credits/me`、`POST /api/credits/topup`、`POST /api/credits/redeem`、`GET /api/topups/[topupOrderId]/status` | Credits 钱包余额与流水、固定档位充值、兑换码核销与充值单状态轮询 |
| | `POST/GET/PATCH /api/ops/redemption-batches`、`POST /api/ops/credits/adjust`、`POST /api/ops/topups/[topupOrderId]/refund` | 运维接口（受 `x-ops-secret: <OPS_ADMIN_SECRET>` 保护）：兑换码批次管理、人工调账、充值退款（未消费校验 / `force: true`） |
| | `GET /api/orders/[orderId]/status` | 查询订单与报告生成进度、返回 `selfRefundMode` / `remainingFiatRefundCents`，签发 `iching_rtok` 正式访问 Cookie |
| | `POST /api/orders/[orderId]/refund` | `failed_terminal` 状态下用户自助退款（已登录默认退 Credits，访客或已部分法币退款默认退剩余法币）或运维人工重跑 |
| 报告与找回 | `GET /api/reports/[orderId]` | 校验 Bearer Token / Cookie 与权益状态后返回完整付费报告 |
| | `POST /api/recover` | 发送邮件找回链接（防枚举） |
| 易经问答 | `POST /api/iching/sessions` | 创建/幂等复用易经会话（立即生成并持久化 6 爻） |
| | `GET / DELETE /api/iching/sessions/[id]` | 查询会话状态 / 立即清除问题与会话 |
| | `PATCH /api/iching/sessions/[id]/reveal` | 按 `{ lineNumber }` 幂等揭晓铜钱结果 |
| | `POST /api/iching/sessions/[id]/interpret` | 生成易经 AI 解读（失败可原卦重试） |
| 站内信息与内容管理 | `GET /api/contents` | 公开查询已生效的 `notice` / `guide` / `promo` 内容（自动按当前语言及回退规则解析） |
| | `GET/POST /api/ops/content`、`PATCH/DELETE /api/ops/content/[id]`、`POST/DELETE /api/ops/content/auth` | 受 `x-ops-secret` 或 `iching_ops_secret` Cookie 保护的内容管理 CRUD 与登录鉴权接口 |
| 隐私、埋点与运维 | `POST /api/privacy/delete` & `POST /api/privacy/delete/confirm` | 两步确认隐私删除（阻断进行中的报告任务） |
| | `POST /api/analytics` | 无 PII 漏斗与复访埋点 |
| | `GET /api/cron/sweeper` | 2 分钟兜底任务（受 `CRON_SECRET` 保护）：回收过期租约、重跑孤儿任务、重试未匹配 Webhook、补发邮件 |
| | `GET / POST /api/dev/sandbox` | 仅非生产环境可用的本地沙盒控制台接口 |

### 3.4 后端核心库与数据层：`apps/web/src/db/` & `apps/web/src/lib/`

| 分类 | 文件路径 | 核心职责 |
| --- | --- | --- |
| 数据库 Schema（27 表） | `apps/web/src/db/schema.ts` | 认证（4 表）+ 命盘与档案（3 表）+ 订单与履约（4 表）+ 多渠道支付与退款（3 表）+ **Credits 账本与兑换码（8 表）** + 易经（1 表）+ 成本与埋点（2 表）+ 报告追问与站内内容（2 表：`report_followups`、`site_contents`）；迁移位于 `apps/web/drizzle/0000–0006`（含 `0000_init.sql` 幂等基线） |
| Credits 核心库 | `apps/web/src/lib/credits/` | `packs.ts`（汇率/档位/赠金）、`ledger.ts`（账户/Lots/FEFO/退款/争议冻结与恢复/过期清零/注册赠金）、`redemption.ts`（兑换码批次与并发核销）、`topups.ts`（充值单存取与事件路由） |
| 支付适配器与退款 | `apps/web/src/lib/payments/` | `index.ts`、`providers/{paddle,creem,stripe,demo}.ts`、`refund.ts`、`webhook.ts`、`types.ts` |
| 数据库驱动路由 | `apps/web/src/db/client.ts` | `getDb()` / `getDbDriverMode()`：无 `DATABASE_URL` → 内存模式；`.neon.tech` 或 `DATABASE_DRIVER=neon` → Neon HTTP；其余 PG URL → `pg` TCP 连接池 |
| 数据存取层 | `apps/web/src/lib/store.ts` | 命盘、免费画像缓存、LLM 成本记账、埋点读写（PG 与内存双实现） |
| | `apps/web/src/lib/store-commercial.ts` | 订单、报告任务（Fencing Token 租约、章节 Checkpoint）、访问凭证、邮件原子认领锁、Stripe 乱序状态机 |
| | `apps/web/src/lib/iching-store.ts` | 易经会话创建、逐爻揭晓、解读状态更新与立即删除 |
| | `apps/web/src/lib/content-store.ts`、`content-i18n.ts`、`ops-content-auth.ts` | 站内内容（公告/知识/宣传）PG 与内存双模式存取、双语缺失回退、外链视频解析（YouTube/Bilibili/MP4）与 Ops Cookie 鉴权 |
| AI 模型路由与生成 | `apps/web/src/lib/ai-provider.ts` | 优先级：`AI_GATEWAY_BASE_URL`（本地/第三方 OpenAI 兼容网关）> `AI_GATEWAY_API_KEY`（Vercel AI Gateway）> 零成本确定性模板回退；自动判断 `supportsStructuredOutputs`（Gemini/OpenAI 为 `true`，DeepSeek 等为 `false`） |
| | `apps/web/src/lib/free-profile-gen.ts` | 免费画像与样章生成、Schema 校验与双语确定性兜底 |
| | `apps/web/src/lib/paid-report-gen.ts` | 《本命典》v2（`paid-v2.0.0`）7 章生成 Worker（`lease_epoch` 租约、45s 心跳、章节断点续跑、3 次退避重试、`failed_terminal`） |
| | `apps/web/src/lib/timing-report-gen.ts` | 《岁时历》（`timing-v1.0.0`）5 章 + 12 张节气流月卡片生成与质检 |
| | `apps/web/src/lib/iching-interpret.ts` | 易经双语解读生成与确定性模板（无动爻只解本卦） |
| 护栏与限流 | `apps/web/src/lib/report-guardrails.ts` | 共享中/英文违禁推断正则（禁谈身旺/喜用神/五行缺X/迷信改运/未算大运；三柱禁谈时柱/晚年/子女宫） |
| | `apps/web/src/lib/guardrails.ts` | IP 小时/日频控 + 免费 LLM 日预算熔断（`FREE_LLM_DAILY_BUDGET_USD`） |
| 商业、鉴权与邮件 | `apps/web/src/lib/products.ts` | 双产品目录（`natal_blueprint` / `timing_almanac`），通过 `orders.attribution.productType` 实现零 PG 迁移扩展 |
| | `apps/web/src/lib/stripe.ts` | Stripe Checkout、Webhook 验签解析、退款接口（含本地无 Key 模拟模式） |
| | `apps/web/src/lib/email.ts` | Resend 事务邮件发送与本地内存拦截箱（`/dev/sandbox` 查看） |
| | `apps/web/src/lib/visitor.ts` & `order-auth.ts` | `iching_vid` 访客 Cookie、`iching_order_sess` 下单会话 Cookie、`iching_rtok` 报告访问 Cookie（均存 SHA-256 哈希） |
| 国际化 | `apps/web/src/lib/i18n.ts` & `dict.ts` | 语言解析优先级（`body -> ?lang= -> iching_locale cookie -> 'en'`）、`free-v1.0.0:en/zh` 缓存隔离、全站中英文 UI 字典 |

### 3.5 脚本：`scripts/`

- `scripts/sync-geonames.ts`：下载/重建 `packages/iching-core/data/cities15000.tsv`（命令：`bun run sync:geonames`）。
- `scripts/m0/`：M0 阶段可复现实验脚本（`sim-sellability.ts` 25,550 天可售率仿真、`verify-eot-noaa.ts` 972 点均时差校验、`build-evidence.ts`、`core-calc.ts`）。

---

## 4. 去哪儿找文档（`docs/` 全量索引）

> **入口建议**：先读 [`docs/README.md`](docs/README.md)，再按需查阅 `docs/html/*/working/` 下的专题文档。

| 想了解什么 | 文档路径 | 状态与阅读提示 |
| --- | --- | --- |
| 全局进度、里程碑与总索引 | `docs/README.md` | **最新总纲**（记录 M0–M4、双语、本命典 v2、岁时历 P1 与上线前待办）。 |
| 首版（P0）技术方案与验收标准 | `docs/html/solutions/working/iching-p0-technical-solution.html` | **已落地蓝本（2.1 修订版）**。含数据模型、乱序支付/退款/拒付/删除三态机、租约与 Sweeper 设计、经度/时间误差解耦及 **AC-01 ~ AC-28** 完整验收标准。 |
| 开源选型与排盘核心口径拍板 | `docs/html/decisions/working/iching-open-source-selection-decision.html` | **已拍板口径（2.1）**。说明为何选 `tyme4ts@1.5.6` + `astronomy-engine@2.1.19` + `iching-kit@0.1.0`，以及真太阳时联动日柱 + 23:00 换日决定。 |
| 开源项目横向对比与排盘差异 | `docs/html/architecture/working/iching-open-source-architecture.html` | 8 个候选开源项目的实测对比（含立春、晚子时、夏令时、4,096 卦象核对依据）。 |
| 产品定位、需求与商业验证 | `docs/html/requirements/working/iching-requirements-research.html` | 讨论稿 1.0：海外目标用户、首版体验边界、竞品定价与 7 天转化/复访验证指标。 |
| M0 可售率与 NOAA 均时差验证 | `docs/html/research/working/iching-m0-validation-report.html` | 10 城 × 7 年代（25,550 天）可售率数据与 NOAA 972 点均时差误差报告（最大 3.50s）。 |
| M0 英文样章试读包 | `docs/html/research/working/iching-m0-english-samples.html` | 纽约四柱、伦敦下午时段三柱、悉尼立春前猪年四柱 3 位 Persona 试读样章。 |
| 线上部署与 Paddle 接入进度 | `docs/DEPLOYMENT-PAYMENT-TODO.md` | Railway 自动迁移部署（`d2fd390`）、Paddle Sandbox & Live Credits 商品/Webhook ID 及 Live 切换清单。 |
| Credits 计费与用户管理手册 | `docs/PAYMENT-AND-USER-MANAGEMENT.md` | 汇率、档位赠金、方案 B 直购、兑换码生成 API、退款争议规则及 OTP/档案/注销说明。 |
| 数据库 Schema 明细（HTML） | `docs/html/architecture/working/iching-db-schema.html` | 25 张 PostgreSQL 业务表全字段、约束、索引与 `0001–0004` 迁移讲解。 |
| 账号、Profile 与多渠道支付方案 | `docs/html/solutions/working/iching-account-profile-payment-solution.html` | **已实施基线（v2.1）**：Email OTP 账号、个人档案投影、权限隔离与多渠道 `PaymentProvider`。 |
| 中文起名方向定价与营收测算 | `docs/html/research/working/I-Ching-Names.html` / `.pdf` | 早期独立研究方向的财务测算模型（保留作对比参考，非当前主线）。 |

---

## 5. 修改代码前必须遵守的架构红线与不变量

1. **排盘口径不可擅自漂移**：
   - 真太阳时同时联动**日柱与时柱**；晚子时固定按 **23:00（子初）换日**。
   - 若修改任何影响排盘结果的逻辑，必须同步更新 `RULESET_VERSION`（`packages/iching-core/src/constants.ts`）并核对黄金样盘测试。
   - `PREVIEW_ONLY_BLOCKED` 状态（如跨节气或跨 23:00 导致日主不唯一）严禁创建付费订单。
2. **AI 输出与质检护栏不可绕过**：
   - 所有免费画像、《本命典》、《岁时历》均须经过 `apps/web/src/lib/report-guardrails.ts` 校验。
   - 严禁出现未计算的推断词（`身旺`/`身弱`/`喜用神`、`五行缺X`、`十年大运`/`起运年龄`、`favorable element`、`DaYun` 等）与迷信导流。
   - 三柱模式（`hourPillarOmitted = true`）严禁提及 `时柱`/`晚年`/`子女宫`（`Hour Pillar`/`late-life`/`children's palace`）。
   - 修改结构化输出 Zod Schema 时，必须保持**全部属性 `required` 且无 `null` union**，以同时兼容 Gemini `strict: true`（`json_schema`）和 DeepSeek `json_object`。
3. **商业状态机、Credits 账本与并发安全**：
   - **Paid Lot 守恒不变量**：每次账本变更后必须严格满足 `SUM(paid credit_lots.remaining_credits) === Math.max(0, credit_accounts.paid_balance)`；已过期未用赠金必须通过 `bonus_expired` 流水清零，不得计为已消费赠金反扣本金。
   - **全局统一锁序（PG `FOR UPDATE` 与内存异步锁）**：`topup_orders -> orders -> credit_accounts -> credit_lots / redemption_codes`。禁止在 `db.transaction` 内误调 `getDb()`；禁止逆序加锁。
   - **终态单调性与乱序兼容**：`orders` 与 `topup_orders` 分离支付/权益/删除状态；非全额退款不得覆写 `disputed_open`/`disputed_lost`，终态 `disputed_lost` 不得回退；纯 Credits / 兑换订单忽略外部支付 Webhook。
   - `report_jobs` 写入章节与结果必须携带 Fencing Token（`lease_epoch`）防旧 Worker 覆写；用户隐私删除与删号必须原子复检无负余额与未结争议并保留 `signup_bonus_claims.email_hash`。
   - 订单通过 `orders.free_profile_id` 锁定购前样章版本，确保购前所见与购后报告一致。
4. **隐私与无 PII 隔离**：
   - `free_profiles`、`analytics_events`、分享卡 SVG 和 `chartFingerprint` 不得包含出生城市原文、邮箱或精确时间戳等 PII。
5. **跨模式与部署打包约束**：
   - 所有 `apps/web/src/lib/store*.ts` 改动必须同时维护 **PostgreSQL（Drizzle）** 与 **内存回退** 两套路径（单测默认运行在内存模式）。
   - `apps/web/next.config.ts` 中的 `outputFileTracingIncludes` 负责把 `cities15000.tsv` 打包进 Serverless 路由，调整数据路径时须同步更新。

---

## 6. 常用命令、测试映射与环境变量

### 6.1 常用开发与验收命令（在仓库根目录执行）

```bash
# 全量 CI（check:basic + typecheck + test + build:web）
bun run ci

# 真实 PostgreSQL 集成测试（需本地或远程 DATABASE_URL）
bun run test:pg

# 运行幂等数据库迁移（Railway 容器启动时自动执行）
node scripts/db-migrate.mjs

# 本地开发与生产构建
bun run dev:web
bun run build:web

# 重建 GeoNames 城市离线表
bun run sync:geonames
```

### 6.2 测试文件与验收场景对照

| 测试文件 | 覆盖范围与验收编号 |
| --- | --- |
| `packages/iching-core/test/bazi-golden.test.ts` | AC-01~04, 09~12, 20, 27：跨洲立春、真太阳时 23:00 换日、DST 边界、未知/时段切段、经度误差带、Civil 对比、岁时历引擎 |
| `packages/iching-core/test/cities.test.ts` | GeoNames >30,000 城市加载、按 ID 查询、同名多州消歧 |
| `packages/iching-core/test/iching-exhaustive.test.ts` | AC-06, 26：三钱概率精确分布、4,096 种六爻组合与朱熹取辞穷举 |
| `apps/web/test/m2-funnel.test.ts` | 路径 A 端到端、免费质检、IP 限流、日预算熔断、城市接口、无 PII 分享卡 |
| `apps/web/test/m3-commercial.test.ts` | AC-05, 07~08, 13~18, 21~24, 28：Webhook 重放/乱序退款/拒付、断点续跑、Fencing Token、Sweeper 救活、`failed_terminal` 退款与重跑互斥、隐私删除阻断 |
| `apps/web/test/m4-iching.test.ts` | AC-06, 19, 25：创建即持久化 6 爻、刷新恢复、幂等揭晓、无动爻隐藏变卦、失败原卦重试与删除 |
| `apps/web/test/bilingual.test.ts` | 语言解析优先级、EN/ZH 免费缓存隔离、中文质检、中文分享卡/报告/邮件/易经解读 |
| `apps/web/test/local-env.test.ts` | AI Provider 路由优先级、Structured Outputs 自动探测、PG TCP / Neon / 内存模式切换、`/dev/sandbox` 生产 404 |
| `apps/web/test/paid-report-upgrade.test.ts` | 《本命典》v2 strict JSON Schema、质检失败重试、v1/v2 兼容渲染、《岁时历》5 章 + 12 节气卡片端到端 |
| `apps/web/test/phase4-credits.test.ts` | Credits 汇率/档位、注册赠金防刷、FEFO/过期清零、方案 B 直购与访客隔离、多周期争议/乱序退款/双退互斥、兑换码并发、Ops 鉴权 |
| `apps/web/test/pg-integration.pg.test.ts` | 真实 PostgreSQL 集成测试（`FOR UPDATE` 并发幂等、纯 Credits 约束、双表原子退款竞态、删号保留 `email_hash`） |

### 6.3 环境变量速查（参考 `.env.example`）

- **本地零配置启动**：不设 `DATABASE_URL`、`AI_GATEWAY_*`、`STRIPE_*`、`RESEND_API_KEY` 也可直接运行（自动切换为内存库 + 确定性双语模板 + Demo 支付 + `/dev/sandbox` 邮件拦截箱）。
- **本地全真联调**：`DATABASE_URL` 填本地 PG（如 `postgresql://localhost:5432/iching_dev`），`AI_GATEWAY_BASE_URL` 指向兼容网关（可选 `AI_SUPPORTS_STRUCTURED_OUTPUTS=true|false` 强制覆盖），配合 `/dev/sandbox` 模拟支付与 Sweeper。
- **线上生产必配**：`DATABASE_URL`（Neon）、`AI_GATEWAY_API_KEY`、`STRIPE_SECRET_KEY`、`STRIPE_WEBHOOK_SECRET`、`RESEND_API_KEY`、`RESEND_FROM_EMAIL`、`CRON_SECRET`、`OPS_ADMIN_SECRET`、`APP_BASE_URL`。
