require('dotenv').config();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const sanitizeHtml = require('sanitize-html');
const initSqlJs = require('sql.js');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'articles.sqlite');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
let db;
function createDbAdapter(database) {
  const persist = () => {
    const temporary = `${DB_FILE}.tmp`;
    fs.writeFileSync(temporary, Buffer.from(database.export()));
    fs.renameSync(temporary, DB_FILE);
  };
  return {
    pragma(statement) { database.run(`PRAGMA ${statement}`); },
    exec(statement) { database.exec(statement); persist(); },
    prepare(sql) {
      return {
        get(...params) {
          const statement = database.prepare(sql);
          try { statement.bind(params); return statement.step() ? statement.getAsObject() : undefined; }
          finally { statement.free(); }
        },
        all(...params) {
          const statement = database.prepare(sql), rows = [];
          try { statement.bind(params); while (statement.step()) rows.push(statement.getAsObject()); return rows; }
          finally { statement.free(); }
        },
        run(...params) {
          const statement = database.prepare(sql);
          try {
            statement.run(params);
            const changes = database.getRowsModified();
            const inserted = database.exec('SELECT last_insert_rowid() AS id');
            persist();
            return { changes, lastInsertRowid: inserted[0]?.values[0]?.[0] || 0 };
          } finally { statement.free(); }
        }
      };
    }
  };
}
const schema = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT NOT NULL COLLATE NOCASE UNIQUE,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS api_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
`;

const production = process.env.NODE_ENV === 'production';
const allowedOrigin = (process.env.ALLOWED_ORIGIN || '').replace(/\/$/, '');
if (production && !allowedOrigin) throw new Error('Set ALLOWED_ORIGIN to the public website origin before starting in production.');
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use((req, res, next) => {
  const origin = req.get('origin');
  if (origin && allowedOrigin && origin !== allowedOrigin) return res.status(403).json({ error: 'Этот сайт не разрешён для доступа к API.' });
  if (origin && (!allowedOrigin || origin === allowedOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '8mb' }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d', immutable: true }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 180, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use('/api', (req, res, next) => {
  const match = String(req.get('authorization') || '').match(/^Bearer ([A-Za-z0-9_-]{40,})$/);
  if (match) {
    req.authTokenHash = crypto.createHash('sha256').update(match[1]).digest('hex');
    const session = db.prepare('SELECT user_id FROM api_sessions WHERE token_hash=? AND expires_at>?').get(req.authTokenHash, Math.floor(Date.now() / 1000));
    if (session) req.userId = session.user_id;
  }
  next();
});

const publicUser = row => row && ({ id: row.id, login: row.login, firstName: row.first_name, lastName: row.last_name, avatar: row.avatar, createdAt: row.created_at });
const currentUser = req => req.userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(req.userId) : null;
function issueToken(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  db.prepare('DELETE FROM api_sessions WHERE expires_at<=?').run(Math.floor(Date.now() / 1000));
  db.prepare('INSERT INTO api_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(tokenHash, userId, Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 14);
  return token;
}
function requireAuth(req, res, next) {
  if (!req.userId) return res.status(401).json({ error: 'Войдите в аккаунт, чтобы продолжить.' });
  next();
}
function cleanBody(value) {
  return sanitizeHtml(String(value || ''), {
    allowedTags: ['p','br','b','strong','i','em','u','s','blockquote','ul','ol','li','h2','h3','a','img'],
    allowedAttributes: { a: ['href','target','rel'], img: ['src','alt'] },
    allowedSchemes: ['http','https','data'],
    allowedSchemesByTag: { img: ['http','https','data'] },
    transformTags: { a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer', target: '_blank' }, true) }
  });
}
const publicFileUrl = (req, file) => `${req.protocol}://${req.get('host')}/uploads/${file}`;

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'Сборник статей' }));
app.get('/api/me', (req, res) => res.json({ user: publicUser(currentUser(req)) }));
app.post('/api/auth/register', (req, res) => {
  const login = String(req.body.login || '').trim();
  const firstName = String(req.body.firstName || '').trim();
  const lastName = String(req.body.lastName || '').trim();
  const password = String(req.body.password || '');
  if (!/^[\p{L}\p{N}_.-]{3,24}$/u.test(login)) return res.status(400).json({ error: 'Логин: от 3 до 24 символов, буквы, цифры, точка, дефис или подчёркивание.' });
  if (!firstName || firstName.length > 50 || !lastName || lastName.length > 50) return res.status(400).json({ error: 'Укажите имя и фамилию (до 50 символов).' });
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'Пароль должен содержать от 8 до 128 символов.' });
  try {
    const result = db.prepare('INSERT INTO users(login,first_name,last_name,password_hash) VALUES(?,?,?,?)')
      .run(login, firstName, lastName, bcrypt.hashSync(password, 12));
    const userId = Number(result.lastInsertRowid);
    res.status(201).json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(userId)), token: issueToken(userId) });
  } catch (error) {
    if (String(error.code).startsWith('SQLITE_CONSTRAINT')) return res.status(409).json({ error: 'Этот логин уже занят.' });
    throw error;
  }
});
app.post('/api/auth/login', (req, res) => {
  const row = db.prepare('SELECT * FROM users WHERE login = ?').get(String(req.body.login || '').trim());
  if (!row || !bcrypt.compareSync(String(req.body.password || ''), row.password_hash)) return res.status(401).json({ error: 'Неверный логин или пароль.' });
  res.json({ user: publicUser(row), token: issueToken(row.id) });
});
app.post('/api/auth/logout', requireAuth, (req, res) => {
  db.prepare('DELETE FROM api_sessions WHERE token_hash=?').run(req.authTokenHash);
  res.json({ ok: true });
});

app.get('/api/articles', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const rows = db.prepare(`
    SELECT a.id,a.title,a.body,a.created_at,a.updated_at,u.id author_id,u.login,u.first_name,u.last_name,u.avatar,
      (SELECT COUNT(*) FROM comments c WHERE c.article_id=a.id) comment_count
    FROM articles a JOIN users u ON u.id=a.author_id
    WHERE (?='' OR a.title LIKE ? OR a.body LIKE ?)
    ORDER BY a.created_at DESC LIMIT 100`).all(q, `%${q}%`, `%${q}%`);
  res.json({ articles: rows.map(a => ({ id:a.id, title:a.title, body:a.body, createdAt:a.created_at, updatedAt:a.updated_at, commentCount:a.comment_count, author: {id:a.author_id,login:a.login,firstName:a.first_name,lastName:a.last_name,avatar:a.avatar} })) });
});
app.post('/api/articles', requireAuth, (req, res) => {
  const title = String(req.body.title || '').trim();
  const body = cleanBody(req.body.body);
  if (title.length < 3 || title.length > 140) return res.status(400).json({ error: 'Заголовок должен быть от 3 до 140 символов.' });
  if (!sanitizeHtml(body, { allowedTags: [], allowedAttributes: {} }).trim()) return res.status(400).json({ error: 'Добавьте текст статьи.' });
  const result = db.prepare('INSERT INTO articles(author_id,title,body) VALUES(?,?,?)').run(req.userId, title, body);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});
app.put('/api/articles/:id', requireAuth, (req, res) => {
  const article = db.prepare('SELECT * FROM articles WHERE id=?').get(req.params.id);
  if (!article) return res.status(404).json({ error: 'Статья не найдена.' });
  if (article.author_id !== req.userId) return res.status(403).json({ error: 'Редактировать может только автор.' });
  const title = String(req.body.title || '').trim();
  const body = cleanBody(req.body.body);
  if (title.length < 3 || title.length > 140 || !sanitizeHtml(body, { allowedTags: [], allowedAttributes: {} }).trim()) return res.status(400).json({ error: 'Проверьте заголовок и текст статьи.' });
  db.prepare("UPDATE articles SET title=?,body=?,updated_at=datetime('now') WHERE id=?").run(title, body, article.id);
  res.json({ ok: true });
});
app.delete('/api/articles/:id', requireAuth, (req, res) => {
  const article = db.prepare('SELECT * FROM articles WHERE id=?').get(req.params.id);
  if (!article) return res.status(404).json({ error: 'Статья не найдена.' });
  if (article.author_id !== req.userId) return res.status(403).json({ error: 'Удалить может только автор.' });
  db.prepare('DELETE FROM articles WHERE id=?').run(article.id);
  res.json({ ok: true });
});
app.get('/api/articles/:id/comments', (req, res) => {
  const comments = db.prepare(`SELECT c.id,c.text,c.created_at,u.id user_id,u.login,u.first_name,u.last_name,u.avatar FROM comments c JOIN users u ON u.id=c.author_id WHERE c.article_id=? ORDER BY c.created_at ASC`).all(req.params.id);
  res.json({ comments: comments.map(c => ({ id:c.id,text:c.text,createdAt:c.created_at,author:{id:c.user_id,login:c.login,firstName:c.first_name,lastName:c.last_name,avatar:c.avatar} })) });
});
app.post('/api/articles/:id/comments', requireAuth, (req, res) => {
  const text = String(req.body.text || '').trim();
  if (!db.prepare('SELECT id FROM articles WHERE id=?').get(req.params.id)) return res.status(404).json({ error: 'Статья не найдена.' });
  if (!text || text.length > 2000) return res.status(400).json({ error: 'Комментарий: от 1 до 2000 символов.' });
  const result = db.prepare('INSERT INTO comments(article_id,author_id,text) VALUES(?,?,?)').run(req.params.id, req.userId, text);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

async function saveImage(req, res, field, prefix) {
  try {
    const data = String(req.body.data || '');
    const match = data.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return res.status(400).json({ error: 'Поддерживаются изображения JPG, PNG, WebP и GIF.' });
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length || buffer.length > 3 * 1024 * 1024) return res.status(413).json({ error: 'Изображение должно быть меньше 3 МБ.' });
    const file = `${prefix}-${crypto.randomUUID()}.${match[1].split('/')[1].replace('jpeg','jpg')}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, file), buffer, { flag: 'wx' });
    return publicFileUrl(req, file);
  } catch { res.status(400).json({ error: 'Не удалось сохранить изображение.' }); return null; }
}
app.post('/api/profile/avatar', requireAuth, async (req, res) => {
  const url = await saveImage(req, res, 'avatar', 'avatar');
  if (!url) return;
  db.prepare('UPDATE users SET avatar=? WHERE id=?').run(url, req.userId);
  res.json({ avatar: url });
});
app.post('/api/images', requireAuth, async (req, res) => {
  const url = await saveImage(req, res, 'image', 'article');
  if (url) res.status(201).json({ url });
});

if (process.env.SERVE_FRONTEND === '1') app.use(express.static(path.join(ROOT, 'public')));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Внутренняя ошибка сервера.' });
});

(async () => {
  const SQL = await initSqlJs({ locateFile: file => require.resolve(`sql.js/dist/${file}`) });
  const database = fs.existsSync(DB_FILE) ? new SQL.Database(new Uint8Array(fs.readFileSync(DB_FILE))) : new SQL.Database();
  db = createDbAdapter(database);
  db.pragma('foreign_keys = ON');
  db.exec(schema);
  app.listen(PORT, '0.0.0.0', () => console.log(`Сборник статей API: http://localhost:${PORT}`));
})().catch(error => { console.error('Не удалось запустить базу данных:', error); process.exit(1); });
