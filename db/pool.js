require('dotenv').config();
const { Pool, types } = require('pg');

// bigint (OID 20) pg'da string bo'lib keladi -> number qilamiz
types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
// date (OID 1082) ni JS Date'ga aylantirmay 'YYYY-MM-DD' holida qoldiramiz
types.setTypeParser(1082, (v) => v);

const url = process.env.DATABASE_URL;
if (!url || !url.trim()) {
  console.error(
    "\nXATO: .env faylida DATABASE_URL bo'sh.\n" +
      "  Render/Neon: ularning 'External Database URL' manzilini qo'ying (DB_SSL=true)\n" +
      "  Lokal:       postgresql://postgres:PAROL@localhost:5432/dekanat (DB_SSL=false)\n"
  );
  process.exit(1);
}

// SSL: DB_SSL=true/false aniq berilsa o'sha; berilmasa avtomatik (lokal baza = SSL'siz, boshqalar = SSL bilan).
// Lokal manzilga DB_SSL=true yozilgan bo'lsa ham SSL o'chiriladi (lokal Postgres SSL'ni qo'llamaydi).
function useSsl() {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch (e) {
    /* noto'g'ri URL — pg o'zi xato beradi */
  }
  const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
  if (isLocal) return false;
  if (process.env.DB_SSL === 'false') return false;
  return { rejectUnauthorized: false };
}

const pool = new Pool({ connectionString: url, ssl: useSsl(), max: 5 });

// Tranzaksiya yordamchisi: fn(client) xato bersa ROLLBACK
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, tx, query: (text, params) => pool.query(text, params) };
