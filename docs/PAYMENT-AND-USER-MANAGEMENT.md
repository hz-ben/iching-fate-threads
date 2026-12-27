# 充值支付、Credits 计费与用户管理说明（2026-12-25）

> 本文档整理当前线上服务（`https://app.ichingnames.com`）的 **Credits 计费体系与方案 B 直购链路**（Paddle Billing 为主通道，支持 Inline Price 任意金额充值/差额补足）、兑换码运维机制，以及用户账户/档案/隐私管理规则，口径与源码保持一致。

---

## 一、Credits 计费与付费解锁体系

### 1. 汇率与产品定价（Credits 为唯一平台计价单位）

- **汇率**：`100 Credits = $1.00 USD`（`1 Credit = 1 cent`）。
- **两款一次性数字报告产品**（定义于 `apps/web/src/lib/products.ts`），**无自动续费订阅**：

| 产品标识（`productType`） | 商品名称 | Credits 定价 | 等值美元 | 交付内容 |
|---|---|---|---|---|
| `natal_blueprint` | **The Natal Blueprint — 7-Chapter Five Elements & BaZi Dossier**（《本命典》） | `1,900 Credits` | `$19.00 USD` | 7 章深度个人命盘文化自省档案 |
| `timing_almanac` | **The Timing Almanac — Annual & 12-Month Solar-Term Guide**（《岁时历》） | `1,200 Credits` | `$12.00 USD` | 5 章流年概览 + 滚动 12 节气流月卡片 |

### 2. 固定充值档位（Top-up Packs）与消费规则

定义于 `apps/web/src/lib/credits/packs.ts`，**实充本金永不过期**，档位赠金规则如下：

| 档位标识（`packCode`） | 名称 | 支付金额 | 实充本金（Paid） | 活动赠金（Bonus） | 实得总计 |
|---|---|---|---|---|---|
| `pack_500` | Starter Pack / 入门档 | `$5.00` | `500` | `0` | `500` |
| `pack_1200` | Almanac Pack / 岁时档 | `$12.00` | `1,200` | `+100`（固定） | `1,300` |
| `pack_2000` | Blueprint Pack / 本命推荐档（推荐） | `$20.00` | `2,000` | `+300`（15%） | `2,300` |
| `pack_5000` | Collector Pack / 尊享典藏档 | `$50.00` | `5,000` | `+1,250`（25%） | `6,250` |

- **FEFO 扣减顺序**：购买报告时按 **即将过期赠金（`expires_at ASC`） → 永久赠金 → 实充本金** 顺序扣减。
- **新用户注册赠金**：首次 OTP 验证登录时按不可逆 `email_hash`（基于 `AUTH_OTP_PEPPER`）发放一次，默认 `SIGNUP_BONUS_CREDITS=200`、`SIGNUP_BONUS_EXPIRES_DAYS=90`（`signup_bonus_claims` 跨越账号注销保留，**删号重注不重复发放**）。
- **负余额冻结保护**：若因拒付/退款回收导致 `paid_balance < 0` 或存在未结争议（`disputed_open`），账户消费与自助删号将被暂时冻结，新充值优先抵扣欠额以维持不变量 `SUM(paid lots) === max(0, paid_balance)`。

### 3. 支付通道路由与 Paddle 商品映射

`apps/web/src/lib/payments/index.ts` 支持 `paddle`、`creem`、`stripe`、`demo` 四种适配器：
- 生产环境（`NODE_ENV=production`）**必须显式设置 `PAYMENT_PROVIDER`**（当前线上为 `paddle`），且严禁使用 `demo`。
- 外部支付通道**只处理 Credits 充值**（`pack` 档位充值与 `direct_shortfall` 差额直购），报告订单统一通过内部 Credits 账本原子结算。
- **Paddle Credits 商品（Inline Price 优先）**：
  - 一旦配置 `PADDLE_CREDITS_PRODUCT_ID`，Paddle 适配器对所有充值与差额直购均优先走 **Inline Price**，不会回退到旧版 `$19.99`/`$12.99` Catalog Price ID。
  - **Sandbox**：Product `pro_01mamcer5z9wsbskq397v9v063` / Webhook `ntfset_01macrwzczkqc17txcwj5qrbq4`（`https://app.ichingnames.com/api/webhooks/paddle`，事件：`transaction.completed`、`adjustment.created`、`adjustment.updated`）。
  - **Live**：Product `pro_01mamejsfrnm4tysqp7z2brhpb` / Webhook `ntfset_01mamemebkxzynfw105b96wbpx`（待完成 Live KYB/域名审核及 Live API Key / Client-side Token 创建）。
- **Creem.io（备选）**：支持 `CREEM_CREDITS_PRODUCT_ID` + `custom_price` 动态金额；如同时配置单品 ID，需保持其价格与 `$19.00`/`$12.00` 一致或清空。
- **Stripe（兜底 / 历史订单）**：使用 `price_data` 动态传金额。

### 4. 方案 B 直购、结账与履约全链路

1. **路径 1 · 全额 Credits 秒解（已登录且余额充足）**
   - `POST /api/checkout` 调用 `createAndFinalizeCreditsOrderTx` 在单事务内原子扣减 Credits（`orders.settlement_mode = 'credits'`、`payment_provider = NULL`）并激活权益，跳过外部收银台，直接跳转 `/order/status?order_id=...` 开始生成报告。
2. **路径 2 · 差额直购（`direct_shortfall`：已登录余额不足 / 未登录访客）**
   - **已登录余额不足**：仅向外部支付通道收取差额（最低 `$1.00 USD`，`0` 赠金）；Webhook 回调先入账 `topup_paid`，再在同事务内按 `topup_orders -> orders -> credit_accounts -> credit_lots` 全局锁序调用 `spendCreditsFEFO` 扣齐报告全款并激活生成。
   - **未登录访客直购隔离**：绑定静默账户（不发注册赠金）并强制 `restrictToSourceId = topup.id`、`allowExistingBalance = false`，**绝不动用同邮箱已有账号的实充或赠金余额**；若该邮箱存在负余额或未结争议，直接返回 `409 ACCOUNT_IN_DEBT` 拦截。
3. **托管结账弹窗（`/checkout` + `PaddleCheckoutClient.tsx`）**
   - 服务端动态读取 `PADDLE_CLIENT_TOKEN` 与 `PADDLE_ENV`，加载 `Paddle.js v2` 打开支付弹窗；付款后跳转 `/order/status?order_id=...`。
4. **Webhook 验签与乱序一致状态机（`POST /api/webhooks/paddle`）**
   - 校验 `Paddle-Signature`（300 秒防重放容差）；兼容 `checkout_completed` / `refund_updated`（部分与全额）/ `dispute_opened` / `dispute_closed` 任意乱序与重复投递；按争议周期独立生成幂等键，终态 `disputed_lost` 不可回退。
   - **纯 Credits 或兑换订单隔离**：`settlement_mode === 'credits'`、`order_source === 'redeem'` 或 `payment_provider === NULL` 的订单直接忽略外部 Webhook。
5. **进度轮询与报告阅读（`GET /api/orders/[orderId]/status` → `/report/[orderId]`）**
   - `/order/status` 返回 `selfRefundMode`（`'credits' | 'fiat'`）与 `remainingFiatRefundCents`；权益激活后自动签发 `HttpOnly` 报告访问 Cookie，进入 `/report/[orderId]` 阅读与导出 A4 PDF。

### 5. Credits 与兑换码 API 一览

#### 用户侧接口（需登录会话）
- `GET /api/credits/me`：查询实充余额、赠金余额、14 天内将过期赠金与近期流水。
- `POST /api/credits/topup`：发起固定档位充值（`{ packCode, locale? }`），返回 `checkoutUrl` 与 `topupOrderId`。
- `POST /api/credits/redeem`：兑换码核销（`{ code, locale? }`，不区分大小写，自动忽略空格/连字符）。
- `GET /api/topups/[topupOrderId]/status`：查询单笔充值单支付与入账状态（`/setting` 轮询用，遇到终态/冻结/争议自动停止轮询）。

#### 运维侧接口（Header 须带 `x-ops-secret: <OPS_ADMIN_SECRET>`）
1. **生成批量「一码一次」兑换码（`single_use`）**：
   ```bash
   curl -X POST https://app.ichingnames.com/api/ops/redemption-batches \
     -H "Content-Type: application/json" \
     -H "x-ops-secret: <OPS_ADMIN_SECRET>" \
     -d '{"name":"内测赠金首批","codeMode":"single_use","creditsAmount":500,"count":10,"expiresInDays":60,"maxClaimsPerUser":1}'
   ```
2. **生成宣发「通用活动码」（`multi_use`）**：
   ```bash
   curl -X POST https://app.ichingnames.com/api/ops/redemption-batches \
     -H "Content-Type: application/json" \
     -H "x-ops-secret: <OPS_ADMIN_SECRET>" \
     -d '{"name":"上线活动通用码","codeMode":"multi_use","customCode":"LAUNCH2026","creditsAmount":300,"maxRedemptionsPerCode":100,"maxClaimsPerUser":1,"expiresInDays":30,"validFrom":"2026-12-25T00:00:00Z","validUntil":"2027-01-31T23:59:59Z"}'
   ```
3. **查询 / 暂停 / 吊销批次**：`GET /api/ops/redemption-batches`、`PATCH /api/ops/redemption-batches`（`{ batchId, status: 'active' | 'paused' | 'revoked' }`）。
4. **人工调账**：`POST /api/ops/credits/adjust`（`{ userId, bucket: 'paid' | 'bonus', delta, reason, idempotencyKey }`，幂等键按用户隔离）。
5. **运维充值退款**：`POST /api/ops/topups/[topupOrderId]/refund`（对 `pack`、未成交 `direct_shortfall`、已退成 Credits 的 `direct_shortfall` 默认校验未消费，若已消耗须显式传 `{ "force": true }`）。

### 6. 退款、重跑与合规页面

- **自助退款（`POST /api/orders/[orderId]/refund`）**：当报告生成任务进入 `failed_terminal` 时触发：
  - **已登录且未发生部分法币退款**：默认瞬时退回 Credits（`refundCreditsOrderAtomic`，已过期赠金享 **7 天宽限期**）；
  - **未登录访客直购 / 已发生部分法币退款**：默认退回剩余法币（调用 Paddle `POST /adjustments`，在单事务内原子锁 `topup_orders -> orders` 杜绝双退）。
- **运维人工重跑**：携带 `x-ops-secret` 传入 `{"action":"rerun"}` 重跑失败任务。
- **公开合规页**：`/terms`、`/privacy`、`/refund`，统一客服邮箱 `support@ichingnames.com`。

---

## 二、用户管理与隐私控制

### 1. 访客体验与邮箱 OTP 登录

- **免注册体验**：访客无需登录即可在首页排盘、查看免费五行画像、在 `/iching` 体验起卦及直接购买报告；匿名资产通过 `HttpOnly` 的 `visitor_token` Cookie 关联。
- **邮箱 OTP 登录（`/setting`）**：
  - `POST /api/auth/otp/request` → `POST /api/auth/otp/verify`（同时触发一次 `claimSignupBonusIfEligible`）
  - 退出登录：`POST /api/auth/logout`（清理登录会话凭证及前端充值轮询状态）

### 2. 匿名资产认领与清理（`POST /api/auth/claim`）

- **认领资产（`{"action": "claim", "chartIds"?: [...], "readingIds"?: [...]}`）**：已登录用户可将当前设备匿名命盘与易经问答记录一键绑定到自己名下。
- **清理匿名缓存（`{"action": "clear"}`）**：清空当前访客 Cookie 关联的匿名命盘与易经会话记录。

### 3. 多命盘档案管理（Profiles）与个人总览

- **档案 CRUD**：`GET / POST /api/profiles`、`PATCH / DELETE /api/profiles/[id]`（支持 `label`、`relationType`、`gender`、`isPrimary`、`latestChartId`）。
- **个人总览（`GET /api/me/overview`）**：聚合登录态、档案、命盘、订单以及 **Credits 钱包摘要、充值档位与充值记录**，驱动 `/setting` 页面。

### 4. 订单找回与隐私/账号注销

- **订单找回（`/recover`、`POST /api/recover`）**：输入购买邮箱发送 Magic Link，跨设备恢复报告访问权。
- **数据删除（`/privacy/delete`、`POST /api/privacy/delete`、`POST /api/privacy/delete/confirm`）**：支持用户按邮箱确认链路删除指定命盘或订单关联的个人数据。
- **账号彻底注销（`POST /api/account/delete`）**：
  - 仅限已登录用户调用，请求体须显式传入 `{"confirm": "DELETE"}`。
  - 注销事务内按 `topup_orders -> credit_accounts` 顺序加锁原子复检：若存在**负余额欠额或未结争议（`disputed_open`）**，返回 `409 ACCOUNT_IN_DEBT` 拒绝注销。
  - 通过后清空所有余额与剩余 lots（写 `account_deleted` 审计流水），**保留 `signup_bonus_claims.email_hash`**（将 `user_id` 置空）防止删号重注反复刷注册赠金，吊销所有会话与报告 Token，并轮换 `visitor_token`。
