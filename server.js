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
function ensureColumn(table,column,declaration) {
  const exists=db.prepare(`PRAGMA table_info(${table})`).all().some(row=>row.name===column);
  if(!exists)db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${declaration}`);
}
const schema = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT NOT NULL COLLATE NOCASE UNIQUE,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar TEXT,
    bio TEXT NOT NULL DEFAULT '',
    is_banned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Другое',
    tags_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    parent_id INTEGER REFERENCES comments(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS article_likes (
    article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (article_id,user_id)
  );
  CREATE TABLE IF NOT EXISTS bookmarks (
    article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (article_id,user_id)
  );
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reporter_name TEXT NOT NULL,
    reporter_login TEXT NOT NULL,
    target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    target_name TEXT NOT NULL,
    target_login TEXT NOT NULL,
    article_id INTEGER REFERENCES articles(id) ON DELETE SET NULL,
    comment_id INTEGER REFERENCES comments(id) ON DELETE SET NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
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
    const session = db.prepare('SELECT s.user_id FROM api_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.is_banned=0').get(req.authTokenHash, Math.floor(Date.now() / 1000));
    if (session) req.userId = session.user_id;
  }
  next();
});

const publicUser = row => row && ({ id: row.id, login: row.login, firstName: row.first_name, lastName: row.last_name, avatar: row.avatar, bio: row.bio || '', createdAt: row.created_at });
const CATEGORIES = ['Учёба','Техника','Советы','Жизнь','Другое'];
function normalizeTags(value) {
  const items = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Map(items.map(item => String(item).trim().replace(/^#/, '').slice(0, 30)).filter(Boolean).map(tag => [tag.toLocaleLowerCase('ru'), tag])).values()].slice(0, 10);
}
const eventClients = new Set();
function broadcast(type, payload = {}) {
  const frame = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of eventClients) { try { client.write(frame); } catch { eventClients.delete(client); } }
}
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
app.get('/api/events', (req,res)=>{
  res.status(200).set({ 'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no' });
  res.flushHeaders();res.write('retry: 4000\n\n');eventClients.add(res);
  const heartbeat=setInterval(()=>{if(!res.destroyed)res.write(': ping\n\n');},20000);
  req.on('close',()=>{clearInterval(heartbeat);eventClients.delete(res);});
});
app.get('/api/categories', (req,res)=>res.json({categories:CATEGORIES}));
app.get('/api/me', (req, res) => res.json({ user: publicUser(currentUser(req)) }));
app.put('/api/profile', requireAuth, (req,res)=>{
  const bio=String(req.body.bio||'').trim().slice(0,280);
  db.prepare('UPDATE users SET bio=? WHERE id=?').run(bio,req.userId);
  res.json({user:publicUser(currentUser(req))});
});
app.get('/api/users/:login', (req,res)=>{
  const row=db.prepare('SELECT * FROM users WHERE login=? COLLATE NOCASE AND is_banned=0').get(String(req.params.login).slice(0,24));
  if(!row)return res.status(404).json({error:'Автор не найден.'});
  res.json({user:publicUser(row),articles:listArticles({userId:req.userId||0,author:row.login})});
});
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
  if (row.is_banned) return res.status(403).json({ error: 'Доступ к аккаунту временно ограничен.' });
  res.json({ user: publicUser(row), token: issueToken(row.id) });
});
app.post('/api/auth/logout', requireAuth, (req, res) => {
  db.prepare('DELETE FROM api_sessions WHERE token_hash=?').run(req.authTokenHash);
  res.json({ ok: true });
});

function listArticles({ userId = 0, q = '', category = '', tag = '', author = '', bookmarksOnly = false, sort = 'new' } = {}) {
  const clauses = ["u.is_banned=0"];
  const params = [userId, userId];
  if (q) { clauses.push('(a.title LIKE ? OR a.body LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (category) { clauses.push('a.category=?'); params.push(category); }
  if (tag) { clauses.push('a.tags_json LIKE ?'); params.push(`%${tag}%`); }
  if (author) { clauses.push('u.login=? COLLATE NOCASE'); params.push(author); }
  if (bookmarksOnly) { clauses.push('EXISTS(SELECT 1 FROM bookmarks b WHERE b.article_id=a.id AND b.user_id=?)'); params.push(userId); }
  const order = sort === 'popular' ? 'like_count DESC, comment_count DESC, a.created_at DESC' : 'a.created_at DESC';
  return db.prepare(`
    SELECT a.id,a.title,a.body,a.category,a.tags_json,a.created_at,a.updated_at,
      u.id author_id,u.login,u.first_name,u.last_name,u.avatar,u.bio,
      (SELECT COUNT(*) FROM comments c WHERE c.article_id=a.id) comment_count,
      (SELECT COUNT(*) FROM article_likes l WHERE l.article_id=a.id) like_count,
      EXISTS(SELECT 1 FROM article_likes l WHERE l.article_id=a.id AND l.user_id=?) liked,
      EXISTS(SELECT 1 FROM bookmarks b WHERE b.article_id=a.id AND b.user_id=?) bookmarked
    FROM articles a JOIN users u ON u.id=a.author_id
    WHERE ${clauses.join(' AND ')} ORDER BY ${order} LIMIT 100`).all(...params)
    .map(a => ({
      id:a.id,title:a.title,body:a.body,category:a.category,tags:JSON.parse(a.tags_json || '[]'),
      createdAt:a.created_at,updatedAt:a.updated_at,commentCount:a.comment_count,likeCount:a.like_count,
      liked:Boolean(a.liked),bookmarked:Boolean(a.bookmarked),
      author:{id:a.author_id,login:a.login,firstName:a.first_name,lastName:a.last_name,avatar:a.avatar,bio:a.bio || ''}
    }));
}
app.get('/api/articles', (req, res) => {
  const q=String(req.query.q||'').trim().slice(0,100);
  const category=CATEGORIES.includes(String(req.query.category||''))?String(req.query.category):'';
  const tag=String(req.query.tag||'').trim().slice(0,30);
  const author=String(req.query.author||'').trim().slice(0,24);
  res.json({articles:listArticles({userId:req.userId||0,q,category,tag,author,sort:req.query.sort==='popular'?'popular':'new'})});
});
app.get('/api/bookmarks', requireAuth, (req,res)=>res.json({articles:listArticles({userId:req.userId,bookmarksOnly:true})}));
app.post('/api/articles', requireAuth, (req, res) => {
  const title = String(req.body.title || '').trim();
  const body = cleanBody(req.body.body);
  const category=CATEGORIES.includes(req.body.category)?req.body.category:'Другое';
  const tags=normalizeTags(req.body.tags);
  if (title.length < 3 || title.length > 140) return res.status(400).json({ error: 'Заголовок должен быть от 3 до 140 символов.' });
  if (!sanitizeHtml(body, { allowedTags: [], allowedAttributes: {} }).trim()) return res.status(400).json({ error: 'Добавьте текст статьи.' });
  const result = db.prepare('INSERT INTO articles(author_id,title,body,category,tags_json) VALUES(?,?,?,?,?)').run(req.userId, title, body, category, JSON.stringify(tags));
  const id=Number(result.lastInsertRowid);
  broadcast('articles-changed',{id,action:'created'});
  res.status(201).json({ id });
});
app.put('/api/articles/:id', requireAuth, (req, res) => {
  const article = db.prepare('SELECT * FROM articles WHERE id=?').get(req.params.id);
  if (!article) return res.status(404).json({ error: 'Статья не найдена.' });
  if (article.author_id !== req.userId) return res.status(403).json({ error: 'Редактировать может только автор.' });
  const title = String(req.body.title || '').trim();
  const body = cleanBody(req.body.body);
  const category=CATEGORIES.includes(req.body.category)?req.body.category:'Другое';
  const tags=normalizeTags(req.body.tags);
  if (title.length < 3 || title.length > 140 || !sanitizeHtml(body, { allowedTags: [], allowedAttributes: {} }).trim()) return res.status(400).json({ error: 'Проверьте заголовок и текст статьи.' });
  db.prepare("UPDATE articles SET title=?,body=?,category=?,tags_json=?,updated_at=datetime('now') WHERE id=?").run(title, body, category, JSON.stringify(tags), article.id);
  broadcast('articles-changed',{id:article.id,action:'updated'});
  res.json({ ok: true });
});
app.delete('/api/articles/:id', requireAuth, (req, res) => {
  const article = db.prepare('SELECT * FROM articles WHERE id=?').get(req.params.id);
  if (!article) return res.status(404).json({ error: 'Статья не найдена.' });
  if (article.author_id !== req.userId) return res.status(403).json({ error: 'Удалить может только автор.' });
  db.prepare('DELETE FROM articles WHERE id=?').run(article.id);
  broadcast('articles-changed',{id:article.id,action:'deleted'});
  res.json({ ok: true });
});
app.post('/api/articles/:id/like', requireAuth, (req,res)=>{
  if(!db.prepare('SELECT id FROM articles WHERE id=?').get(req.params.id))return res.status(404).json({error:'Статья не найдена.'});
  const exists=db.prepare('SELECT 1 FROM article_likes WHERE article_id=? AND user_id=?').get(req.params.id,req.userId);
  if(exists)db.prepare('DELETE FROM article_likes WHERE article_id=? AND user_id=?').run(req.params.id,req.userId);
  else db.prepare('INSERT INTO article_likes(article_id,user_id) VALUES(?,?)').run(req.params.id,req.userId);
  const likeCount=db.prepare('SELECT COUNT(*) count FROM article_likes WHERE article_id=?').get(req.params.id).count;
  broadcast('articles-changed',{id:Number(req.params.id),action:'liked'});
  res.json({liked:!exists,likeCount});
});
app.post('/api/articles/:id/bookmark', requireAuth, (req,res)=>{
  if(!db.prepare('SELECT id FROM articles WHERE id=?').get(req.params.id))return res.status(404).json({error:'Статья не найдена.'});
  const exists=db.prepare('SELECT 1 FROM bookmarks WHERE article_id=? AND user_id=?').get(req.params.id,req.userId);
  if(exists)db.prepare('DELETE FROM bookmarks WHERE article_id=? AND user_id=?').run(req.params.id,req.userId);
  else db.prepare('INSERT INTO bookmarks(article_id,user_id) VALUES(?,?)').run(req.params.id,req.userId);
  res.json({bookmarked:!exists});
});
app.post('/api/reports',rateLimit({windowMs:60*60_000,limit:5,standardHeaders:'draft-7',legacyHeaders:false}),requireAuth,(req,res)=>{
  const targetLogin=String(req.body.targetLogin||'').trim().slice(0,24);
  const targetName=String(req.body.targetName||'').trim().slice(0,100);
  const reason=String(req.body.reason||'').trim().slice(0,1500);
  const reporter=db.prepare('SELECT * FROM users WHERE id=?').get(req.userId);
  const target=targetLogin?db.prepare('SELECT * FROM users WHERE login=? COLLATE NOCASE').get(targetLogin):null;
  const articleId=req.body.articleId?Number(req.body.articleId):null;
  const commentId=req.body.commentId?Number(req.body.commentId):null;
  if(!targetLogin||!targetName||reason.length<10)return res.status(400).json({error:'Укажите автора и опишите причину подробнее (минимум 10 символов).'});
  if(articleId&&!db.prepare('SELECT id FROM articles WHERE id=?').get(articleId))return res.status(404).json({error:'Статья не найдена.'});
  if(commentId){const comment=db.prepare('SELECT id,article_id FROM comments WHERE id=?').get(commentId);if(!comment)return res.status(404).json({error:'Комментарий не найден.'});if(articleId&&Number(comment.article_id)!==articleId)return res.status(400).json({error:'Комментарий не относится к этой статье.'});}
  const result=db.prepare('INSERT INTO reports(reporter_id,reporter_name,reporter_login,target_user_id,target_name,target_login,article_id,comment_id,reason) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(req.userId,`${reporter.first_name} ${reporter.last_name}`,reporter.login,target?.id||null,targetName,targetLogin,articleId,commentId,reason);
  res.status(201).json({ticketId:Number(result.lastInsertRowid)});
});
app.get('/api/articles/:id/comments', (req, res) => {
  const comments = db.prepare(`SELECT c.id,c.text,c.parent_id,c.created_at,u.id user_id,u.login,u.first_name,u.last_name,u.avatar FROM comments c JOIN users u ON u.id=c.author_id WHERE c.article_id=? AND u.is_banned=0 ORDER BY c.created_at ASC`).all(req.params.id);
  res.json({ comments: comments.map(c => ({ id:c.id,text:c.text,parentId:c.parent_id,createdAt:c.created_at,author:{id:c.user_id,login:c.login,firstName:c.first_name,lastName:c.last_name,avatar:c.avatar} })) });
});
app.post('/api/articles/:id/comments', requireAuth, (req, res) => {
  const text = String(req.body.text || '').trim();
  if (!db.prepare('SELECT id FROM articles WHERE id=?').get(req.params.id)) return res.status(404).json({ error: 'Статья не найдена.' });
  const parentId=req.body.parentId?Number(req.body.parentId):null;
  if(parentId&&!db.prepare('SELECT id FROM comments WHERE id=? AND article_id=?').get(parentId,req.params.id))return res.status(400).json({error:'Комментарий для ответа не найден.'});
  if (!text || text.length > 2000) return res.status(400).json({ error: 'Комментарий: от 1 до 2000 символов.' });
  const result = db.prepare('INSERT INTO comments(article_id,author_id,text,parent_id) VALUES(?,?,?,?)').run(req.params.id, req.userId, text,parentId);
  broadcast('comments-changed',{articleId:Number(req.params.id)});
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
  ensureColumn('users','bio',"TEXT NOT NULL DEFAULT ''");
  ensureColumn('users','is_banned','INTEGER NOT NULL DEFAULT 0');
  ensureColumn('articles','category',"TEXT NOT NULL DEFAULT 'Другое'");
  ensureColumn('articles','tags_json',"TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('comments','parent_id','INTEGER REFERENCES comments(id) ON DELETE CASCADE');
  app.listen(PORT, '0.0.0.0', () => console.log(`Сборник статей API: http://localhost:${PORT}`));
})().catch(error => { console.error('Не удалось запустить базу данных:', error); process.exit(1); });
