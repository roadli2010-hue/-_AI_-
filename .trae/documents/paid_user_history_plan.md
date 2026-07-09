# 付费用户历史推演回看功能 — 实施计划

## Summary

为网站增加 **用户注册/登录 + 付费推演云端存档** 功能。付费用户重新进入网站时，登录后即可在「我的报告」中查看历史所有付费推演记录，并支持重新查看完整深度推演内容。

> 决策：手机号 + 密码 / 验证码登录、报告存多条、服务端数据库。
> 后端默认：Node.js + Express + SQLite（轻量、本地可跑、零外部依赖）。
> 验证码默认：开发期打印到控制台，预留短信服务接口。
> 支付默认：保留「模拟支付并解锁」逻辑，存档自动同步到云端。

---

## Current State Analysis

### 现有代码结构（[index.html](file:///workspace/index.html) 单文件 3815 行）

- **JS 数据**：`doBaziCalculation()` 计算八字 → `currentResult`（仅内存）
- **渲染管线**：`renderReport()` 调用 `BASIC_TEMPLATE.renderBasicReport()` + `PREMIUM_TEMPLATE.renderPremiumReport()` 渲染两份 HTML
- **付费弹窗**：`unlockBtn` → 打开 `payModal` → 点 `payConfirmBtn` → `unlockPremium()` 显示 `#premiumSection`
- **存储现状**：grep 结果确认 **0 处 localStorage / sessionStorage / IndexedDB / cookie** 使用
- **网络现状**：纯前端 SPA，无任何 fetch / axios 请求

### 用户场景痛点
1. 付费后刷新页面 → `#premiumSection` 被 `hidden`，`currentResult` 丢失
2. 无法在多设备/多浏览器查看同一份付费报告
3. 无法积累多份不同八字的付费报告

---

## Proposed Changes

### 1. 后端服务（新建）

**新建 [server.js](file:///server.js)** — Node.js + Express + better-sqlite3

依赖：
```bash
npm init -y
npm install express better-sqlite3 cors jsonwebtoken bcryptjs
```

API 设计：
| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/send-code` | 发送验证码（开发期打印到 console） |
| POST | `/api/auth/register` | 手机号+密码注册，密码 bcrypt 哈希 |
| POST | `/api/auth/login` | 手机号+密码 / 验证码登录，签发 JWT |
| GET  | `/api/auth/me` | 校验 token，返回当前用户 |
| POST | `/api/reports` | 登录后保存推演记录（出生信息 + 完整 `fullResult` JSON） |
| GET  | `/api/reports` | 列出当前用户所有报告 |
| GET  | `/api/reports/:id` | 单条报告详情（带付费状态校验） |
| POST | `/api/reports/:id/pay` | 标记某条报告为已支付（模拟支付回调） |

数据表：
```sql
users(id, phone, password_hash, created_at)
reports(id, user_id, birth_date, birth_time, gender, province, city, longitude,
        full_result_json, is_paid, paid_at, created_at)
verify_codes(phone, code, expires_at)  -- 临时表
```

启动：
```bash
node server.js   # 监听 3000 端口
```

### 2. 前端 — 共享 API 工具（新建 [api.js](file:///workspace/api.js)）

封装 fetch，自动注入 JWT，错误处理：
```js
const API = {
  sendCode(phone), register(phone,password), login(phone,password?,code?),
  me(), getReports(), getReport(id), saveReport(data), payReport(id)
}
```

### 3. 前端 — 注册/登录模块（修改 [index.html](file:///workspace/index.html)）

新增 UI 元素（紧跟 `<nav>` 之后）：
- 顶部用户条 `.user-bar`：未登录显示「登录」按钮；已登录显示手机号+「退出」
- 登录弹窗 `#authModal`：
  - Tab 切换：「密码登录」/「验证码登录」/「注册」
  - 表单：手机号 + 密码 / 验证码 + 「获取验证码」按钮（60s 倒计时）
  - 注册时多一个「设置密码」字段

新增 JS（约 200 行，插在 `initForm()` 之前）：
- `initAuth()` — 启动时调 `me()` 恢复登录态
- `showAuthModal(mode)` / `hideAuthModal()`
- 三个表单的 submit handler，调用 `API`
- 登录成功 → 关闭弹窗、刷新顶部用户条、触发"历史横幅"

### 4. 前端 — 顶部「查看历史」横幅（修改 [index.html](file:///workspace/index.html)）

条件渲染（仅登录用户可见）：
```html
<div id="historyBanner" class="hidden bg-bamboo/10 ...">
  您有 <b id="reportCount">0</b> 份已保存的推演报告
  <button id="viewHistoryBtn">查看历史</button>
  <button id="closeBannerBtn">×</button>
</div>
```
- 进入首页时，若已登录且有报告 → 自动展开（带"暂不查看"关闭按钮）
- 关闭后本次会话不再弹出
- 点击"查看历史" → 滚动到 `#userCenterSection`

### 5. 前端 — 用户中心 / 报告列表（修改 [index.html](file:///workspace/index.html)）

新增 section `#userCenterSection`：
- 标题：我的推演报告
- 表格/卡片列表：每行显示出生日期+时间、付费状态、查看时间、操作按钮
- 操作：「查看基础报告」/「查看完整报告（已付费）」/「再次解锁（未付费）」

### 6. 前端 — 推演存档与重看（修改 [index.html](file:///workspace/index.html)）

修改 `renderReport()` 和 `unlockPremium()`：
- 用户登录后，每次成功提交表单 → 调 `API.saveReport()` 存到服务端
- 模拟支付成功 → 调 `API.payReport(reportId)` 标记付费
- 「查看历史」点击某条 → 调 `API.getReport(id)` 拿回 `fullResult` → 复用 `renderReport()` 渲染
- 已付费报告：直接显示 `#premiumSection`；未付费：显示"解锁"按钮（同原流程）

### 7. README 启动文档（新建 [README.md](file:///workspace/README.md)）

包含：
- 安装依赖命令
- 启动后端：`node server.js`
- 启动前端：用任意静态服务器（如 `python -m http.server 8080`）
- 验证码查看位置：服务端控制台
- 数据库文件位置：`./data.db`

---

## 关键文件改动清单

| 文件 | 动作 | 行数估计 |
|------|------|----------|
| [server.js](file:///server.js) | 新建 | ~250 |
| [package.json](file:///package.json) | 新建 | ~20 |
| [workspace/api.js](file:///workspace/api.js) | 新建 | ~80 |
| [workspace/index.html](file:///workspace/index.html) | 修改 | +500 |
| [workspace/README.md](file:///workspace/README.md) | 新建 | ~40 |

---

## Assumptions & Decisions

1. **后端栈默认 Node.js + SQLite**：轻量、零外部服务依赖、适合原型和小型生产。
2. **JWT 而非 session**：纯前后端分离，无跨域复杂场景。
3. **验证码默认打印到控制台**：避免接入真实短信服务的资质门槛，预留 `smsProvider` 抽象。
4. **支付保持模拟**：降低本期复杂度，存档接口独立可后续替换为真实支付回调。
5. **多报告列表**：每条报告按 `birth_date+birth_time+gender+user_id` 去重，同一生辰多次提交视为更新（避免重复计费）。
6. **数据迁移**：无 → 全新设计，不需要兼容旧数据。
7. **隐私**：用户主动注册才存储；手机号在数据库中以明文存（演示用），生产环境应至少脱敏。
8. **域名前缀**：所有 API 走 `/api/*`，前端 baseURL 通过 `window.location.origin + ':3000'` 拼接（开发期），生产可通过 Nginx 反代同域。

---

## Verification Steps

1. **后端单元测试**：
   ```bash
   node -e "
   const s = require('./server.js');
   // 注册 → 登录 → 保存报告 → 列出报告 → 标记付费 → 获取报告
   "
   ```
2. **端到端流程**：
   - 注册新手机号 13800138000 / 密码 123456
   - 提交一份八字 → 检查控制台/数据库是否存入 `reports` 表
   - 模拟支付 → `is_paid` 应为 1
   - 关闭浏览器、重新打开 → 登录 → 顶部应弹出"查看历史"横幅
   - 点击"查看完整报告" → 应直接显示 `#premiumSection`
   - 提交第二份不同八字 → 报告列表应显示 2 条
3. **边界用例**：
   - 未登录访问 `/api/reports` → 401
   - 重复提交同一条 → 应更新而非新增
   - 验证码过期 / 错误 → 友好提示
4. **UI 验收**：
   - 弹窗、列表、横幅的视觉风格与首页（米色+竹绿+水墨）一致
   - 移动端汉堡菜单…等等，本期已删除汉堡菜单，桌面/移动两套都直接展示用户条
