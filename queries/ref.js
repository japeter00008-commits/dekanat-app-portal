// Ma'lumotnomalar: bolimlar, lavozimlar, murojaat_turlari
const db = require('../db/pool');

// Oddiy CRUD. table va cols faqat shu fayldagi o'zgarmas qiymatlar (foydalanuvchi kiritmaydi).
function crud(table, cols) {
  const names = cols.join(', ');
  const marks = cols.map((_, i) => `$${i + 1}`).join(', ');
  const sets = cols.map((c, i) => `${c} = $${i + 1}`).join(', ');
  return {
    async find(id) {
      return (await db.query(`SELECT * FROM ${table} WHERE id = $1`, [id])).rows[0] || null;
    },
    async create(d) {
      const r = await db.query(
        `INSERT INTO ${table} (${names}) VALUES (${marks}) RETURNING id`,
        cols.map((c) => d[c])
      );
      return r.rows[0].id;
    },
    async update(id, d) {
      const r = await db.query(`UPDATE ${table} SET ${sets} WHERE id = $${cols.length + 1}`, [
        ...cols.map((c) => d[c]),
        id,
      ]);
      return r.rowCount > 0;
    },
    async remove(id) {
      return (await db.query(`DELETE FROM ${table} WHERE id = $1`, [id])).rowCount > 0;
    },
  };
}

const bolimlar = {
  ...crud('bolimlar', ['nomi', 'turi', 'parent_id', 'xona', 'status']),
  async list() {
    const r = await db.query(`
      SELECT b.id, b.nomi, b.turi, b.xona, b.status, p.nomi AS parent_nomi,
             (SELECT COUNT(*) FROM xodim_bolim x WHERE x.bolim_id = b.id AND x.status)::int AS xodim_soni
        FROM bolimlar b
        LEFT JOIN bolimlar p ON p.id = b.parent_id
       ORDER BY b.turi, b.nomi`);
    return r.rows;
  },
  // Formalardagi tanlov ro'yxati uchun
  async options() {
    return (await db.query('SELECT id, nomi, turi, status FROM bolimlar ORDER BY turi, nomi')).rows;
  },
  // Talaba uchun (navbat): faol, xodimi va murojaat turi bor bo'limlar
  async forStudents() {
    const r = await db.query(`
      SELECT b.id, b.nomi, b.turi, b.xona, COUNT(xb.id)::int AS xodim_soni
        FROM bolimlar b
        JOIN xodim_bolim xb ON xb.bolim_id = b.id AND xb.status
        JOIN users u        ON u.id = xb.user_id AND u.status
       WHERE b.status
         AND EXISTS (SELECT 1 FROM murojaat_turlari t WHERE t.bolim_id = b.id AND t.status)
       GROUP BY b.id
       ORDER BY b.turi, b.nomi`);
    return r.rows;
  },
};

const lavozimlar = {
  ...crud('lavozimlar', ['nomi', 'bolim_turi', 'daraja', 'status']),
  async list() {
    const r = await db.query(`
      SELECT l.id, l.nomi, l.bolim_turi, l.daraja, l.status,
             (SELECT COUNT(*) FROM xodim_bolim x WHERE x.lavozim_id = l.id)::int AS xodim_soni
        FROM lavozimlar l
       ORDER BY l.bolim_turi, l.daraja, l.nomi`);
    return r.rows;
  },
  async options() {
    return (
      await db.query('SELECT id, nomi, bolim_turi FROM lavozimlar WHERE status ORDER BY bolim_turi, daraja, nomi')
    ).rows;
  },
};

const turlar = {
  ...crud('murojaat_turlari', ['bolim_id', 'nomi', 'format', 'status']),
  async list() {
    const r = await db.query(`
      SELECT t.id, t.nomi, t.format, t.status, b.nomi AS bolim_nomi
        FROM murojaat_turlari t
        JOIN bolimlar b ON b.id = t.bolim_id
       ORDER BY b.nomi, t.nomi`);
    return r.rows;
  },
};

module.exports = { bolimlar, lavozimlar, turlar };
