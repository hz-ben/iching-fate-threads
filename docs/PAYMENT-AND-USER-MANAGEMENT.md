# 充值支付与用户管理说明（2026-12-22）

> 本文档整理当前线上服务（`https://app.ichingnames.com`）的付费充值链路（Paddle Billing 为主通道）与用户账户/档案/隐私管理机制，口径与源码保持一致。

---

## 一、充值与付费解锁体系

### 1. 商品与定价（一次性买断）

系统当前提供两款一次性 USD 数字报告产品（定义于 `apps/web/src/lib/products.ts`），**无自动续费订阅**：

| 产品标识（`productType`） | 商品名称 | 定价 | 交付内容 | 环境变量 |
|---|---|---|---|---|
| `natal_blueprint` | **The Natal Blueprint — 7-Chapter Five Elements & BaZi Dossier**（《本命典》） | `$19.99 USD`（`1999` cents） | 7 章深度个人命盘文化自省档案 | `PADDLE_PRICE_ID_NATAL_BLUEPRINT` |
| `timing_almanac` | **The Timing Almanac — Annual & 12-Month Solar-Term Guide**（《岁时历》） | `$12.99 USD`（`1299` cents） | 5 章流年概览 + 滚动 12 节气流月卡片 | `PADDLE_PRICE_ID_TIMING_ALMANAC` |

- **Paddle Sandbox 对应 ID**：
  - `natal_blueprint`：Product `pro_01macrra8ygdpv8ksq83t02mfc` / Price `pri_01macrs8b7t1yxzw4svb454t1j`
  - `timing_almanac`：Product `pro_01macrsrmpmwcanshc6x05wnfr` / Price `pri_01macrtfsvqxwkprf737nbnngn`

### 2. 支付通道路由

`apps/web/src/lib/payments/index.ts` 支持 `paddle`、`creem`、`stripe`、`demo` 四种适配器：
- 生产环境（`NODE_ENV=production`）**必须显式设置 `PAYMENT_PROVIDER`**（当前线上设为 `paddle`），且严禁使用 `demo`。
- 数据库约束迁移 `apps/web/drizzle/0003_paddle_provider_chk.sql` 已放行 `orders.payment_provider = 'paddle'`。

### 3. 下单、结账与履约全链路

1. **创建订单与交易（`POST /api/checkout`）**
   - 校验 `chartId` 所有权（`canReadChart`）；若命盘处于 `PREVIEW_ONLY_BLOCKED`（日主不唯一），拒绝下单。
   - **邮箱一致性校验**：已登录用户下单时，订单邮箱强制绑定为当前已验证账号邮箱（传入其他邮箱会返回 `400 ACCOUNT_EMAIL_MISMATCH`）；未登录访客则须传入有效 `email`。
   - 调用 `paddlePaymentProvider.createCheckout` 向 Paddle `POST /transactions`（Sandbox: `https://sandbox-api.paddle.com` / Live: `https://api.paddle.com`）创建交易，携带 `custom_data: { order_id, chart_id, product_type }`，返回结账地址 `/checkout?order_id=...&_ptxn=txn_...`。
2. **托管结账弹窗（`/checkout` + `PaddleCheckoutClient.tsx`）**
   - 服务端动态读取 `PADDLE_CLIENT_TOKEN` 与 `PADDLE_ENV`（无需构建期 `NEXT_PUBLIC_` 注入）。
   - 加载 `https://cdn.paddle.com/paddle/v2/paddle.js`（Sandbox 环境自动执行 `Paddle.Environment.set('sandbox')`）打开支付弹窗；付款成功后跳转 `/order/status?order_id=...`。
   - Paddle 后台 **Checkout → Checkout settings** 的 Default payment link 需设为 `https://app.ichingnames.com/checkout`。
3. **Webhook 验签与状态机（`POST /api/webhooks/paddle`）**
   - 校验请求头 `Paddle-Signature`（`ts=<unix_sec>;h1=<hmac_sha256>`，300 秒防重放容差）。**注意**：`PADDLE_WEBHOOK_SECRET`（`pdl_ntfset_...`）含大小写字母与 `/`、`+`，复制时切勿手敲混淆 `I` / `l` / `1`。
   - 订阅事件：`transaction.completed`、`adjustment.created`、`adjustment.updated`。
   - 校验含税/未税金额一致后，幂等推进订单状态（`paymentStatus: paid`、`entitlementStatus: active`）并异步触发 `runReportJobWorker` 生成章节。
4. **进度轮询与报告阅读（`GET /api/orders/[orderId]/status` → `/report/[orderId]`）**
   - `/order/status` 每数秒轮询订单与章节进度（`0/7` → `7/7`），权益激活后自动签发 `HttpOnly` 报告访问 Cookie，进入 `/report/[orderId]` 阅读与导出 A4 PDF。

### 4. 退款、重跑与合规页面

- **自助退款（`POST /api/orders/[orderId]/refund`）**：当报告生成任务进入 `failed_terminal` 时，买家凭登录态或下单会话 Cookie 可触发自助退款；`executeOrderRefund` 会调用 Paddle `POST /adjustments` 发起全额退款。
- **运维人工操作**：携带请求头 `x-ops-secret: <OPS_ADMIN_SECRET>` 可随时发起退款或执行 `{"action":"rerun"}` 重跑失败任务。
- **公开合规页**：`/terms`（服务条款）、`/privacy`（隐私政策）、`/refund`（14 天退款保障与生成失败即时退款），统一客服邮箱 `support@ichingnames.com`。

---

## 二、用户管理与隐私控制

### 1. 访客体验与邮箱 OTP 登录

- **免注册体验**：访客无需登录即可在首页排盘、查看免费五行画像、以及在 `/iching` 体验起卦；匿名资产通过 `HttpOnly` 的 `visitor_token` Cookie 关联。
- **邮箱 OTP 登录（`/setting`）**：
  - 请求验证码：`POST /api/auth/otp/request`
  - 验证登录：`POST /api/auth/otp/verify`（使用 `AUTH_OTP_PEPPER` 加盐哈希校验，签发会话 Cookie `SESSION_COOKIE_NAME`）
  - 退出登录：`POST /api/auth/logout`（清理登录会话凭证）

### 2. 匿名资产认领与清理（`POST /api/auth/claim`）

- **认领资产（`{"action": "claim", "chartIds"?: [...], "readingIds"?: [...]}`）**：已登录用户可将当前浏览器 `visitor_token` 下未归属的命盘与易经问答记录一键绑定到自己名下。
- **清理匿名缓存（`{"action": "clear"}`）**：清空当前访客 Cookie 关联的匿名命盘与易经会话记录。

### 3. 多命盘档案管理（Profiles）与个人总览

- **档案列表与新建（`GET / POST /api/profiles`）**、**单档案编辑与删除（`PATCH / DELETE /api/profiles/[id]`）**：
  - 仅限已登录用户操作；支持字段：`label`（1–60 字符）、`relationType`（`self` / `partner` / `family` / `friend`）、`gender`（`male` / `female` / `unspecified`）、`isPrimary`、`latestChartId`。
- **个人总览（`GET /api/me/overview`）**：聚合返回当前登录态、档案列表、名下命盘与订单状态，驱动 `/setting` 管理页展示。

### 4. 订单找回与隐私/账号注销

- **订单找回（`/recover`、`POST /api/recover`）**：输入购买邮箱后发送带 Magic Link 的找回邮件，即使更换浏览器/设备也可重新获取已购报告访问权。
- **数据删除（`/privacy/delete`、`POST /api/privacy/delete`、`POST /api/privacy/delete/confirm`）**：支持用户按邮箱确认链路删除指定命盘或订单关联的个人数据。
- **账号彻底注销（`POST /api/account/delete`）**：
  - 仅限已登录用户调用，且请求体须显式传入 `{"confirm": "DELETE"}`。
  - 调用 `deleteUserAccountCompletely` 清除用户账户与关联数据，吊销浏览器报告访问 Token，清除所有认证/订单/报告 Cookie，并轮换签发新的 `visitor_token`。
