const db = require('../db/pool');

// client berilsa tranzaksiya ichida, bo'lmasa oddiy ulanishda yozadi
// murojaat_id — navbat murojaati, shikoyat_id — Report Problem murojaati
async function notify(client, { user_id, murojaat_id = null, shikoyat_id = null, turi, matn }) {
  await (client || db).query(
    `INSERT INTO bildirishnomalar (user_id, murojaat_id, shikoyat_id, turi, matn) VALUES ($1, $2, $3, $4, $5)`,
    [user_id, murojaat_id, shikoyat_id, turi, matn]
  );
}

async function list(userId) {
  const r = await db.query(
    `SELECT id, murojaat_id, shikoyat_id, turi, matn, oqildi, created_at
       FROM bildirishnomalar WHERE user_id = $1
      ORDER BY created_at DESC, id DESC LIMIT 100`,
    [userId]
  );
  return r.rows;
}

async function unreadCount(userId) {
  const r = await db.query(
    'SELECT COUNT(*)::int AS soni FROM bildirishnomalar WHERE user_id = $1 AND NOT oqildi',
    [userId]
  );
  return r.rows[0].soni;
}

// o'qilgan qilib belgilaydi va murojaat id sini qaytaradi
async function markRead(id, userId) {
  const r = await db.query(
    `UPDATE bildirishnomalar SET oqildi = TRUE WHERE id = $1 AND user_id = $2 RETURNING murojaat_id, shikoyat_id`,
    [id, userId]
  );
  return r.rows[0] || null;
}

async function markAllRead(userId) {
  await db.query('UPDATE bildirishnomalar SET oqildi = TRUE WHERE user_id = $1 AND NOT oqildi', [userId]);
}

module.exports = { notify, list, unreadCount, markRead, markAllRead };
