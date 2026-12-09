require('dotenv').config();
const express = require('express');
const cors = require('cors');
const session = require('express-session');
const RedisStore = require('connect-redis').default;
const { createClient } = require('redis');

const connectDB = require('./config/db');
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const talentRoutes = require('./routes/talents');
const studentRoutes = require('./routes/students');
const configRoutes = require('./routes/config');

if (!process.env.SESSION_SECRET) {
  console.error('❌ 啟動失敗：請先在 .env 環境變數中設定 SESSION_SECRET');
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 5000;

app.disable('x-powered-by');

connectDB();

const redisClient = createClient({
  url: process.env.REDIS_URL || 'redis://127.0.0.1:6379'
});
redisClient.on('error', (err) => console.error('❌ Redis 連線錯誤:', err));
redisClient.connect()
  .then(() => console.log('✅ Redis 已成功連線'))
  .catch(console.error);

// 將 redisClient 掛載於 Express app，供活動紀錄編輯軟鎖（Ephemeral Edit Lock）使用
app.set('redisClient', redisClient);

const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`CORS 拒絕存取來源：${origin}`));
  },
  credentials: true
}));

app.use(session({
  name: 'tp.sid',
  store: new RedisStore({ client: redisClient, prefix: 'tp:sess:' }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 12
  }
}));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/talents', talentRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/config', configRoutes);

// 攔截所有未匹配的 /api/* 路徑並統一回傳 JSON 404（相容 Express 5 路由規範）
app.use('/api', (req, res) => {
  res.status(404).json({
    message: `找不到該 API 端點：${req.method} ${req.originalUrl}`
  });
});

// 全域錯誤攔截（確保 JSON 語法錯誤、Payload 超過 2MB 或 CORS 錯誤一律回傳 JSON）
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ message: '請求資料量超過上限（JSON 上限為 2MB）' });
  }
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ message: '無效的 JSON 格式，請檢查請求內容' });
  }
  if (err.message && err.message.startsWith('CORS ')) {
    return res.status(403).json({ message: err.message });
  }
  console.error('❌ 伺服器錯誤:', err);
  res.status(err.status || err.statusCode || 500).json({
    message: err.message || '伺服器內部錯誤'
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 後端伺服器已啟動，監聽位址：http://127.0.0.1:${PORT}`);
});