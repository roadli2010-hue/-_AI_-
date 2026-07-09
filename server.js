require('dotenv').config();

const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const path = require('path');
const rateLimit = require('express-rate-limit');
const winston = require('winston');
const fs = require('fs');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const CORS_ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:3000';
const CODE_EXPIRE_MINUTES = parseInt(process.env.CODE_EXPIRE_MINUTES || '5', 10);
const CODE_SEND_INTERVAL_SECONDS = parseInt(process.env.CODE_SEND_INTERVAL_SECONDS || '60', 10);
const CODE_DAILY_LIMIT = parseInt(process.env.CODE_DAILY_LIMIT || '5', 10);
const LOG_FILE = process.env.LOG_FILE || './logs/app.log';

if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error('❌ JWT_SECRET 必须设置且长度至少为32位');
  process.exit(1);
}

const logDir = path.dirname(LOG_FILE);
if (!fs.existsSync(logDir)) {
  fs.mkdirSync(logDir, { recursive: true });
}

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.json()
  ),
  transports: [
    new winston.transports.File({ filename: LOG_FILE, maxsize: 10 * 1024 * 1024, maxFiles: 5 }),
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        winston.format.printf(({ timestamp, level, message }) => {
          return `${timestamp} [${level}] ${message}`;
        })
      )
    })
  ]
});

const app = express();

app.use(cors({
  origin: CORS_ORIGIN,
  credentials: true
}));

app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, '/')));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: { error: '请求过于频繁，请稍后再试' },
  standardHeaders: true,
  legacyHeaders: false
});

const sendCodeLimiter = rateLimit({
  windowMs: CODE_SEND_INTERVAL_SECONDS * 1000,
  max: 1,
  message: { error: `请${CODE_SEND_INTERVAL_SECONDS}秒后再获取验证码` },
  standardHeaders: true,
  legacyHeaders: false
});

const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: { error: '登录尝试过于频繁，请稍后再试' },
  standardHeaders: true,
  legacyHeaders: false
});

app.use('/api/', apiLimiter);

const DB_FILE = path.join(__dirname, 'data.db');
const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone TEXT UNIQUE,
    email TEXT UNIQUE,
    password_hash TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    birth_date TEXT NOT NULL,
    birth_time TEXT NOT NULL,
    gender TEXT NOT NULL,
    province TEXT,
    city TEXT,
    longitude REAL,
    full_result_json TEXT NOT NULL,
    is_paid INTEGER NOT NULL DEFAULT 0,
    paid_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(user_id, birth_date, birth_time, gender),
    FOREIGN KEY(user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS verify_codes (
    phone TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    sent_at INTEGER NOT NULL,
    daily_count INTEGER NOT NULL DEFAULT 1
  );
`);

function signToken(userId) {
  return jwt.sign({ uid: userId }, JWT_SECRET, { expiresIn: '30d' });
}

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return res.status(401).json({ error: '未登录' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId = payload.uid;
    next();
  } catch (e) {
    return res.status(401).json({ error: 'token 无效或已过期' });
  }
}

function genCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function isValidPhone(p) {
  return typeof p === 'string' && /^1[3-9]\d{9}$/.test(p);
}

function isValidEmail(e) {
  return typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

async function sendSMS(phone, code) {
  if (process.env.SMS_ENABLED === 'true') {
    logger.info(`[短信] 发送验证码到 ${phone}: ${code}`);
    return true;
  }
  logger.info(`[开发模式] 验证码 ${phone} -> ${code}`);
  return true;
}

app.post('/api/auth/send-code', sendCodeLimiter, async (req, res) => {
  const { phone } = req.body || {};
  if (!isValidPhone(phone)) return res.status(400).json({ error: '手机号格式不正确' });

  const now = Date.now();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayStartTs = todayStart.getTime();

  const existing = db.prepare('SELECT * FROM verify_codes WHERE phone = ?').get(phone);
  
  if (existing) {
    if (now - existing.sent_at < CODE_SEND_INTERVAL_SECONDS * 1000) {
      return res.status(400).json({ error: `请${CODE_SEND_INTERVAL_SECONDS}秒后再获取验证码` });
    }
    if (existing.daily_count >= CODE_DAILY_LIMIT) {
      return res.status(400).json({ error: '今日获取验证码次数已达上限，请明天再试' });
    }
  }

  const code = genCode();
  const expires = now + CODE_EXPIRE_MINUTES * 60 * 1000;

  try {
    await sendSMS(phone, code);
    
    if (existing) {
      db.prepare(`UPDATE verify_codes SET code=?, expires_at=?, sent_at=?, 
                  daily_count=CASE WHEN sent_at >= ? THEN daily_count + 1 ELSE 1 END
                  WHERE phone=?`)
        .run(code, expires, now, todayStartTs, phone);
    } else {
      db.prepare(`INSERT INTO verify_codes(phone, code, expires_at, sent_at, daily_count)
                  VALUES(?, ?, ?, ?, 1)`)
        .run(phone, code, expires, now);
    }

    logger.info(`验证码发送成功: ${phone}`);
    const response = { ok: true, message: '验证码已发送' };
    if (process.env.NODE_ENV !== 'production') {
      response.devCode = code;
    }
    res.json(response);
  } catch (e) {
    logger.error(`短信发送失败: ${phone}, error: ${e.message}`);
    res.status(500).json({ error: '短信发送失败，请稍后重试' });
  }
});

app.post('/api/auth/register', (req, res) => {
  const { phone, code } = req.body || {};
  if (!isValidPhone(phone)) return res.status(400).json({ error: '手机号格式不正确' });
  if (!code) return res.status(400).json({ error: '请填写验证码' });

  const row = db.prepare('SELECT * FROM verify_codes WHERE phone = ?').get(phone);
  if (!row) return res.status(400).json({ error: '请先获取验证码' });
  if (row.expires_at < Date.now()) return res.status(400).json({ error: '验证码已过期' });
  if (row.code !== code) return res.status(400).json({ error: '验证码错误' });

  const exists = db.prepare('SELECT id FROM users WHERE phone = ?').get(phone);
  if (exists) return res.status(400).json({ error: '该手机号已注册，请直接登录' });

  const info = db.prepare('INSERT INTO users(phone, created_at) VALUES(?,?)')
    .run(phone, Date.now());
  db.prepare('DELETE FROM verify_codes WHERE phone = ?').run(phone);

  const token = signToken(info.lastInsertRowid);
  logger.info(`用户注册成功: ${phone}`);
  res.json({ ok: true, token, user: { id: info.lastInsertRowid, phone } });
});

app.post('/api/auth/login', loginLimiter, (req, res) => {
  const { phone, password, code } = req.body || {};
  if (!isValidPhone(phone)) return res.status(400).json({ error: '手机号格式不正确' });

  const user = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
  if (!user) return res.status(400).json({ error: '该手机号未注册' });

  let ok = false;
  if (password) {
    ok = bcrypt.compareSync(password, user.password_hash || '');
  } else if (code) {
    const row = db.prepare('SELECT * FROM verify_codes WHERE phone = ?').get(phone);
    ok = row && row.expires_at > Date.now() && row.code === code;
    if (ok) {
      db.prepare('DELETE FROM verify_codes WHERE phone = ?').run(phone);
    }
  } else {
    return res.status(400).json({ error: '请输入密码或验证码' });
  }

  if (!ok) return res.status(400).json({ error: '密码或验证码错误' });

  const token = signToken(user.id);
  logger.info(`用户登录成功: ${phone}`);
  res.json({ ok: true, token, user: { id: user.id, phone: user.phone } });
});

app.get('/api/auth/me', authMiddleware, (req, res) => {
  const u = db.prepare('SELECT id, phone, email, created_at FROM users WHERE id = ?').get(req.userId);
  if (!u) return res.status(404).json({ error: '用户不存在' });
  res.json({ ok: true, user: u });
});

app.post('/api/auth/reset-password', (req, res) => {
  const { phone, code, newPassword } = req.body || {};
  if (!isValidPhone(phone)) return res.status(400).json({ error: '手机号格式不正确' });
  if (!code) return res.status(400).json({ error: '请填写验证码' });
  if (!newPassword || newPassword.length < 6) return res.status(400).json({ error: '密码长度至少6位' });

  const row = db.prepare('SELECT * FROM verify_codes WHERE phone = ?').get(phone);
  if (!row) return res.status(400).json({ error: '请先获取验证码' });
  if (row.expires_at < Date.now()) return res.status(400).json({ error: '验证码已过期' });
  if (row.code !== code) return res.status(400).json({ error: '验证码错误' });

  const passwordHash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE phone = ?').run(passwordHash, phone);
  db.prepare('DELETE FROM verify_codes WHERE phone = ?').run(phone);

  logger.info(`用户重置密码: ${phone}`);
  res.json({ ok: true, message: '密码重置成功' });
});

app.put('/api/users/profile', authMiddleware, (req, res) => {
  const { email } = req.body || {};
  if (email && !isValidEmail(email)) return res.status(400).json({ error: '邮箱格式不正确' });

  const updates = [];
  const params = [];

  if (email) {
    updates.push('email = ?');
    params.push(email);
  }

  if (updates.length === 0) return res.status(400).json({ error: '请提供要更新的字段' });

  params.push(req.userId);
  db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);

  const u = db.prepare('SELECT id, phone, email, created_at FROM users WHERE id = ?').get(req.userId);
  logger.info(`用户更新资料: ${req.userId}`);
  res.json({ ok: true, user: u });
});

app.delete('/api/users/profile', authMiddleware, (req, res) => {
  db.prepare('DELETE FROM reports WHERE user_id = ?').run(req.userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(req.userId);
  
  logger.info(`用户注销账号: ${req.userId}`);
  res.json({ ok: true, message: '账号已注销' });
});

app.post('/api/reports', authMiddleware, (req, res) => {
  const { birth_date, birth_time, gender, province, city, longitude, full_result_json } = req.body || {};
  if (!birth_date || !birth_time || !gender || !full_result_json) {
    return res.status(400).json({ error: '参数不完整' });
  }

  const now = Date.now();
  const jsonStr = typeof full_result_json === 'string' ? full_result_json : JSON.stringify(full_result_json);

  const existing = db.prepare(`SELECT id, is_paid FROM reports
                               WHERE user_id=? AND birth_date=? AND birth_time=? AND gender=?`)
    .get(req.userId, birth_date, birth_time, gender);

  if (existing) {
    db.prepare(`UPDATE reports SET province=?, city=?, longitude=?, full_result_json=?, updated_at=?
                WHERE id=?`)
      .run(province || '', city || '', longitude || 0, jsonStr, now, existing.id);
    return res.json({ ok: true, id: existing.id, is_paid: !!existing.is_paid, updated: true });
  }

  const info = db.prepare(`INSERT INTO reports
    (user_id, birth_date, birth_time, gender, province, city, longitude, full_result_json, is_paid, created_at, updated_at)
    VALUES(?,?,?,?,?,?,?,?,0,?,?)`)
    .run(req.userId, birth_date, birth_time, gender, province || '', city || '', longitude || 0, jsonStr, now, now);

  res.json({ ok: true, id: info.lastInsertRowid, is_paid: false, updated: false });
});

app.get('/api/reports', authMiddleware, (req, res) => {
  const rows = db.prepare(`SELECT id, birth_date, birth_time, gender, province, city, longitude,
                                  is_paid, paid_at, created_at, updated_at
                           FROM reports
                           WHERE user_id = ?
                           ORDER BY updated_at DESC`).all(req.userId);
  res.json({ ok: true, reports: rows });
});

app.get('/api/reports/:id', authMiddleware, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const row = db.prepare(`SELECT * FROM reports WHERE id = ? AND user_id = ?`)
    .get(id, req.userId);
  if (!row) return res.status(404).json({ error: '报告不存在' });
  let parsed = null;
  try { parsed = JSON.parse(row.full_result_json); } catch (e) { parsed = null; }
  res.json({
    ok: true,
    report: {
      id: row.id,
      birth_date: row.birth_date,
      birth_time: row.birth_time,
      gender: row.gender,
      province: row.province,
      city: row.city,
      longitude: row.longitude,
      is_paid: !!row.is_paid,
      paid_at: row.paid_at,
      created_at: row.created_at,
      updated_at: row.updated_at,
      full_result: parsed
    }
  });
});

app.post('/api/reports/:id/pay', authMiddleware, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const row = db.prepare('SELECT id, is_paid FROM reports WHERE id = ? AND user_id = ?')
    .get(id, req.userId);
  if (!row) return res.status(404).json({ error: '报告不存在' });
  if (row.is_paid) return res.json({ ok: true, is_paid: true, already: true });
  db.prepare('UPDATE reports SET is_paid = 1, paid_at = ? WHERE id = ?').run(Date.now(), id);
  logger.info(`报告支付成功: ${id}`);
  res.json({ ok: true, is_paid: true });
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: Date.now(), uptime: process.uptime() });
});

app.use((err, req, res, next) => {
  logger.error(`服务器错误: ${err.message}`, { stack: err.stack });
  res.status(500).json({ error: '服务器内部错误，请稍后重试' });
});

app.listen(PORT, () => {
  logger.info(`鉴辰后端已启动: http://localhost:${PORT}`);
  logger.info(`环境: ${process.env.NODE_ENV || 'development'}`);
  logger.info(`数据库: ${DB_FILE}`);
});
