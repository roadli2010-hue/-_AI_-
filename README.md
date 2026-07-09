# 知命 · 八字排盘（含付费用户历史推演）

> 基于东方命理 · 古籍参详风格的八字排盘系统，支持手机号注册登录、推演报告云端存档与历史回看。

## 功能

- 📜 完整八字排盘：四柱、五行、十神、旺衰、性格
- 🔮 高级深度推演（付费）：旺衰法全维度分析、大运流年详批
- 👤 用户系统：手机号 + 密码 / 验证码登录注册
- 💾 历史报告：付费推演自动存档到云端，重新登录即可回看

## 启动

### 1. 安装后端依赖

```bash
cd /workspace
npm install
```

> 需要 Node.js 16+。如果 `better-sqlite3` 安装失败，可尝试 `npm install --build-from-source`。

### 2. 启动后端

```bash
npm start
```

输出示例：
```
🟢 知命后端已启动: http://localhost:3000
   数据库: /workspace/data.db
   开发期验证码会打印到此处
```

### 3. 启动前端

新开一个终端：
```bash
cd /workspace
python3 -m http.server 8080
```

浏览器打开 [http://localhost:8080](http://localhost:8080)

## 验证码查看

开发期验证码会同时：
1. 打印到后端控制台（推荐）
2. 通过 `devCode` 字段返回给前端（弹窗中显示"开发期：xxxxxx"）

## 数据库

- 文件位置：`/workspace/data.db`
- 表结构：`users`、`reports`、`verify_codes`
- 第一次启动自动建表，无需手动初始化

## 短信服务

代码中预留了 `smsProvider` 抽象位置。接入真实短信时（如腾讯云、阿里云），修改 [server.js](file:///workspace/server.js) 中 `/api/auth/send-code` 的 `console.log` 处为 SDK 调用即可。

## 支付

当前为「模拟支付」流程：点击「模拟支付并解锁」即视为已付费。  
真实支付接入时，将 `unlockPremium()` 中的 `API.payReport()` 替换为等待支付回调即可。

## 项目结构

```
/workspace
├── server.js          # 后端：Express + SQLite + JWT
├── package.json       # 后端依赖
├── api.js             # 前端 API 封装（fetch + JWT）
├── index.html         # 前端单页（含排盘 + 用户中心 + 登录弹窗）
├── data.db            # SQLite 数据库（运行后生成）
├── README.md
└── .trae/documents/   # 计划与设计文档
```

## 测试账号

可以自己用任意手机号注册。开发期验证码看后端终端即可。
