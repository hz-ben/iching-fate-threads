# 上线部署与支付接入 TODO（2026-12-22）

> 本文档记录当前线上部署进度、Creem.io 审核被拒的上下文与原因分析，以及 Paddle Billing 接入进度与后续正式环境切换清单。

---

## 一、当前状态总览

### 已完成（✅）
1. **代码容器化与健康检查**：已合入 `main`（commit `eb5c4f4`、`155126b`、`819efdd`）
   - `Dockerfile`（Bun 1.4.4 构建 + Node 24 精简运行镜像，含 `tzdata` 与 `cities15000.tsv`）
   - `.dockerignore`
   - `railway.toml`（绑定 `/api/health` 健康检查）
   - `apps/web/next.config.ts`（开启 `output: 'standalone'`）
   - `apps/web/src/app/api/health/route.ts`
2. **Railway 基础设施就绪**：
   - 项目：`supportive-luck`（`https://railway.com/project/3e225e84-95a1-4717-af31-5382a2850ef6`）
   - Web 服务：`iching-fate-threads`（**Online**，已部署 commit `819efdd`）
   - 自定义域名：`https://app.ichingnames.com`（Namecheap CNAME 已生效，Let's Encrypt HTTPS 证书已签发正常）
   - 已配环境变量：`DATABASE_URL=${{Postgres.DATABASE_URL}}`、`NODE_ENV=production`、`APP_BASE_URL=https://app.ichingnames.com`、`FREE_LLM_DAILY_BUDGET_USD=20`、以及 `AUTH_OTP_PEPPER` / `CRON_SECRET` / `OPS_ADMIN_SECRET` / Resend 与 **Paddle Billing Sandbox 全套环境变量**。
3. **PostgreSQL 初始化与迁移完成**：
   - 已完成 `0001_*.sql`、`0002_*.sql` 与 `0003_paddle_provider_chk.sql`（通过 `node scripts/db-migrate.mjs` 幂等执行），17 张业务表及 `'paddle'` 约束全部就绪。
   - 临时 Public Access TCP Proxy 已关闭并移除，恢复纯内网访问（`postgres.railway.internal`）。
4. **免费与合规链路已上线（HTTP 200）**：
   - 排盘、免费五行画像、个人试读样章、易经起卦与邮箱 OTP 登录均已上线可用。
   - `/terms`、`/privacy`、`/refund`、`/checkout` 均已验证返回 HTTP `200`，首页展示 `$19.99 USD` / `$12.99 USD` 定价、`support@ichingnames.com` 及页脚合规链接。
5. **Paddle Billing Sandbox 联调已跑通（2026-12-22 ✅）**：
   - 已创建 2 个一次性 USD 商品与价格：
     - `pro_01macrra8ygdpv8ksq83t02mfc` / `pri_01macrs8b7t1yxzw4svb454t1j`（`The Natal Blueprint — 7-Chapter Five Elements & BaZi Dossier`，`$19.99 USD`）
     - `pro_01macrsrmpmwcanshc6x05wnfr` / `pri_01macrtfsvqxwkprf737nbnngn`（`The Timing Almanac — Annual & 12-Month Solar-Term Guide`，`$12.99 USD`）
   - 已设置 Checkout Default payment link 为 `https://app.ichingnames.com/checkout`。
   - 已创建 Webhook Destination `ntfset_01macrwzczkqc17txcwj5qrbq4`（`https://app.ichingnames.com/api/webhooks/paddle`，订阅 `transaction.completed`、`adjustment.created`、`adjustment.updated`）。
   - 已完成 Sandbox 真实浏览器结账全链路验证：测试交易 `txn_01macx06m3dvfjyxrgh4q4tfdz` → Webhook 验签返回 HTTP `200`（`outcome: "processed"`）→ 订单状态 `paid` / 权益 `active` / 报告生成 `ready`（`7/7` 章可阅读）。

### 进行中 / 待完成（⏳）
- Paddle Billing **Live 正式环境** 账户认证（KYC）、`app.ichingnames.com` 域名审核与 Live 商品/Webhook/环境变量切换
- 定时兜底任务（`/api/cron/sweeper`）配置
- Railway 账户升级 Hobby（\$5/月）

### 本轮已完成代码整改（2026-12-21 ✅）
1. **公开合规页面与去算命化文案**：
   - 新增 `/terms`、`/privacy`、`/refund` 双语页面，全站 Footer 与结账卡补充链接、`support@ichingnames.com` 及非占卜免责声明
   - 首页无需登录即可直接查看 `$19.99`（《本命典》）与 `$12.99`（《岁时历》）定价、交付方式与自动化软件声明
   - 全面清理 `占卜` / `reading` / `fate` 等高风控词，统一品牌标识为 `IChingNames / Eastern Wisdom Studio`
2. **Paddle Billing 支付适配器与结账页**：
   - 新增 `apps/web/src/lib/payments/providers/paddle.ts`（`POST /transactions`、`Paddle-Signature` 防重放验签、MoR 含税/未税金额校验、退款 `POST /adjustments` 与拒付 `chargeback` / `chargeback_reverse` 生命周期）
   - 新增 `/checkout`（`Paddle.js v2` 运行时注入页面）与 `0003_paddle_provider_chk.sql` 约束迁移

---

## 二、当前阻塞问题上下文：Creem.io 商店被拒

### 1. 现场记录
- 尝试在 Creem.io 创建商店 `iching-fate` 及商品 `The Natal Blueprint — 7-Chapter BaZi Dossier`（`$19.99`）时，商店审核被拒绝。
- 系统提示：**“我们的审核已完成。遗憾的是，iching-fate 不符合我们的账户审核要求，无法在 CREEM 上处理付款。此决定为最终决定，不可申请上诉。”**
- 按 Creem 官方规则，被拒商店无法在该商店下申请重审（无 Re-review 入口）。

### 2. 根因分析
1. **正式站点与域名尚未就绪**：审核时自定义域名与 Resend 发信尚未完成，官网也缺少公开的法律合规页（Terms of Service、Privacy Policy、Refund Policy、支持邮箱）。
2. **命名与类目风控**：商店名 `iching-fate`（含 `fate`）搭配 `BaZi` 描述，在缺乏完整合规站点和明确非占卜免责声明的情况下，极易触发 MoR 平台的 **High-Risk Esoteric / Fortune-telling** 自动风控拒绝。

---

## 三、后续分阶段落地方案（按执行顺序）

### Phase 1：基础服务与免费功能上线（不依赖支付，可先跑通）
- [ ] **1. 完成自定义域名与 Resend 配置**
  - 在域名商/Cloudflare 完成 DNS 解析，将自定义域名绑定到 Railway `iching-fate-threads -> Settings -> Networking`。
  - 完成 Resend 域名 DNS 验证（SPF / DKIM），拿到 `RESEND_API_KEY` 与 `RESEND_FROM_EMAIL`（如 `reports@你的域名`）。
- [ ] **2. 补齐 Railway 内部密钥与 AI 环境变量**
  - 本地运行 `openssl rand -hex 32` 生成 3 个密钥，填入 `iching-fate-threads -> Variables`：
    - `AUTH_OTP_PEPPER`
    - `CRON_SECRET`
    - `OPS_ADMIN_SECRET`
    - `OPS_NOTIFY_EMAIL`（个人运维通知邮箱）
  - 填入域名与邮件配置：
    - `APP_BASE_URL=https://你的正式域名`
    - `RESEND_API_KEY`、`RESEND_FROM_EMAIL`
  - 填入 AI 模型配置（Gemini / DeepSeek / OpenRouter 任一）：
    - `AI_GATEWAY_BASE_URL`
    - `AI_GATEWAY_API_KEY`
    - `FREE_PROFILE_MODEL`、`PAID_REPORT_MODEL`
- [ ] **3. 配置 Sweeper 定时任务**
  - 方案 1（零费用）：在 `cron-job.org` 配置每 2–5 分钟请求 `GET https://你的正式域名/api/cron/sweeper`，Header 带 `Authorization: Bearer <CRON_SECRET>`。
  - 方案 2（Railway 内网）：新建 `curlimages/curl:latest` 服务，Cron Schedule 设 `*/2 * * * *`，内网请求 `http://${WEB_PRIVATE_HOST}:3000/api/cron/sweeper`。

---

### Phase 2：站点合规加固（提交任何支付平台审核前必做）
> 代码层已于 2026-12-21 完成以下 3 项，推送部署到 `https://app.ichingnames.com` 即可用于 Paddle 域名审核：

- [x] **1. 补齐公开法律页面**（放在网站页脚 Footer 全站可见）：
  - `/terms`（Terms of Service）
  - `/privacy`（Privacy Policy，联动 `/privacy/delete` 自助删除页）
  - `/refund`（Refund Policy，14 天退款保障 + 生成失败即时自动退款）
  - 公开客服邮箱：`support@ichingnames.com`
- [x] **2. 品牌与文案“去算命化”**：
  - 品牌统一为 `IChingNames / Eastern Wisdom Studio`，移除 `占卜`、`reading`、`predict fate` 等高危风控词。
  - 统一定位为：**Automated SaaS / digital self-reflection & cultural philosophy report based on classical Five Elements & solar-term calculations（非人工咨询、非预测服务）**。
- [x] **3. 首页与结账前明示免责声明与定价**：
  - 落地页无需登录即可看到清晰定价（`$19.99` / `$12.99`）、交付方式（网页阅读 + A4 PDF + 邮件 Magic Link）以及免责声明。

---

### Phase 3：支付通道接入（两套备选方案）

#### 方案 A（已选定并完成代码适配）：接入 **Paddle Billing**（中国个人开发者最稳的 MoR）
- **为什么选 Paddle**：支持中国大陆个人开发者 KYC，提现可走 **Payoneer（派安盈）→ 国内银行卡**（满 `$100` 月结），且对“数字化自我反思/文化工具类 SaaS”在合规页面齐全时过审率较高。
- **接入步骤**：
  - [x] 在 `apps/web/src/lib/payments/` 下新增 `providers/paddle.ts`，在 `index.ts` 注册 `'paddle'`（Webhook 路径 `/api/webhooks/paddle`，新增 `/checkout` Paddle.js 页面与 `0003_paddle_provider_chk.sql` 约束迁移）。
  - [x] 推送当前代码至 `main`（`155126b`、`819efdd`）并部署至 Railway，确认 `https://app.ichingnames.com/terms`、`/privacy`、`/refund`、`/checkout` 均返回 HTTP `200`。
  - [x] 在 Paddle **Sandbox**（`sandbox-vendors.paddle.com`）完成商户注册、2 个一次性 USD 商品价格（`pri_01macrs8b7t1yxzw4svb454t1j` / `pri_01macrtfsvqxwkprf737nbnngn`）、Default payment link（`https://app.ichingnames.com/checkout`）与 Webhook（`ntfset_01macrwzczkqc17txcwj5qrbq4`）配置。
  - [x] 对 Railway Postgres 执行 `0003_paddle_provider_chk.sql`（`node scripts/db-migrate.mjs`）并关闭临时 TCP Proxy，在 Railway Variables 配置好 Sandbox 环境变量并跑通 Sandbox 支付闭环。
  - [ ] 使用 `https://app.ichingnames.com` 提交 Paddle **Live**（`vendors.paddle.com`）商户认证与域名审核（定位填写 Automated cultural & astronomical self-reflection SaaS）。
  - [ ] 审核通过后在 Paddle Live 创建同名 2 个一次性 USD 商品价格、Checkout Default payment link 与 Webhook，并将 Railway 环境变量切换为 Live（`PADDLE_ENV=production`、`pdl_live_...`、`live_...`、`pdl_ntfset_...` 及 Live `pri_...`）。

#### 方案 B（如果重申 Creem）：新建商店再试一次
- **前提**：必须等 **Phase 2 全部完成**（正式域名上线 + 合规页齐全 + 商店名改掉 `iching-fate`）后再尝试新建商店，切勿在未整改前重复提交（有较大概率再次关联风控被拒）。
- **商品参数（与 `apps/web/src/lib/products.ts` 严格一致）**：
  - 模板均选 **简单产品（Simple Product / One-time）**：
    1. `The Natal Blueprint — 7-Chapter BaZi Dossier` — **`$19.99 USD`** (`1999` cents)
    2. `The Timing Almanac — Annual & 12-Month Solar-Term Guide` — **`$12.99 USD`** (`1299` cents)
  - Return URL 若表单必填，可填兜底：`https://你的正式域名/order/status`（代码发起结账时会自动动态传带 `order_id` 的 `success_url`）。
  - Webhook URL：`https://你的正式域名/api/webhooks/creem`

---

### Phase 4：正式开卖前最后检查
- [ ] Railway 账户从 Trial 升级至 **Hobby（\$5/月）** 并设置月消费上限（如 \$10–15），防止试用额度耗尽停服。
- [ ] 在测试模式完整走通 1 次：`输入出生资料 → 免费画像 → 发起支付 → Webhook 回调 → 7 章生成 → Magic Link 邮件送达 → 报告阅读与 /recover 找回`。
- [ ] 切换支付环境变量为正式模式（`live`），开始小范围对外投放。
