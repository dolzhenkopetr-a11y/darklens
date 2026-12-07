require('dotenv').config();
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DB_FILE = path.join(__dirname, 'data', 'articles.sqlite');
const command = process.argv[2];
const login = process.argv[3];

(async () => {
  if (!fs.existsSync(DB_FILE)) throw new Error('База данных ещё не создана. Сначала запустите npm start.');
  const SQL = await initSqlJs({ locateFile: file => require.resolve(`sql.js/dist/${file}`) });
  const db = new SQL.Database(new Uint8Array(fs.readFileSync(DB_FILE)));
  const printRows = (sql, params = []) => {
    const statement = db.prepare(sql), rows = [];
    try { statement.bind(params); while (statement.step()) rows.push(statement.getAsObject()); }
    finally { statement.free(); }
    return rows;
  };
  const save = () => {
    const temp = `${DB_FILE}.tmp`;
    fs.writeFileSync(temp, Buffer.from(db.export()));
    fs.renameSync(temp, DB_FILE);
  };

  if (command === 'reports') {
    const reports = printRows("SELECT id,reporter_name,reporter_login,target_name,target_login,article_id,comment_id,reason,status,created_at FROM reports ORDER BY id DESC");
    if (!reports.length) { console.log('Обращений пока нет.'); return; }
    for (const r of reports) {
      console.log(`\n#${r.id} · ${r.created_at} · ${r.status}`);
      console.log(`От: ${r.reporter_name} (@${r.reporter_login})`);
      console.log(`На: ${r.target_name} (@${r.target_login})`);
      console.log(`Материал: ${r.article_id ? `статья ${r.article_id}` : '—'}${r.comment_id ? `, комментарий ${r.comment_id}` : ''}`);
      console.log(`Причина: ${r.reason}`);
    }
    return;
  }

  if (command === 'resolve') {
    const id = Number(login);
    if (!Number.isInteger(id) || id < 1) throw new Error('Укажите номер обращения: npm run resolve -- 12');
    db.run("UPDATE reports SET status='reviewed' WHERE id=?", [id]);
    if (!db.getRowsModified()) throw new Error('Обращение не найдено.');
    save(); console.log(`Обращение #${id} отмечено как рассмотренное.`); return;
  }

  if (command === 'ban' || command === 'unban') {
    if (!login) throw new Error(`Укажите логин: npm run ${command} -- login`);
    const row = printRows('SELECT id,login FROM users WHERE login=? COLLATE NOCASE', [login])[0];
    if (!row) throw new Error('Пользователь с таким логином не найден.');
    db.run('UPDATE users SET is_banned=? WHERE id=?', [command === 'ban' ? 1 : 0, row.id]);
    if (command === 'ban') db.run('DELETE FROM api_sessions WHERE user_id=?', [row.id]);
    save(); console.log(command === 'ban' ? `Аккаунт @${row.login} заблокирован.` : `Блокировка @${row.login} снята.`); return;
  }

  console.log('Команды: npm run reports | npm run resolve -- ID | npm run ban -- LOGIN | npm run unban -- LOGIN');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
