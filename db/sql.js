// Ishlatish:
//   node db/sql.js "SELECT * FROM users"     -> bitta so'rov
//   node db/sql.js db/fix.sql                -> .sql fayl
const fs = require('fs');
const { pool } = require('./pool');

const arg = process.argv[2];
if (!arg) {
  console.error('SQL so\'rov yoki .sql fayl yo\'lini bering');
  process.exit(1);
}
const sql = arg.toLowerCase().endsWith('.sql') ? fs.readFileSync(arg, 'utf8') : arg;

pool
  .query(sql)
  .then((res) => {
    const r = Array.isArray(res) ? res[res.length - 1] : res;
    if (r.rows && r.rows.length) console.table(r.rows);
    console.log('OK', r.command || '', r.rowCount ?? '');
  })
  .catch((e) => {
    console.error('Xato:', e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
