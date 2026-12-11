const bcrypt = require('bcryptjs');
const db = require('../db/pool');

const { AppError } = require('../helpers/errors');

// users + rolga mos info jadvali + asosiy bo'lim/lavozim + tyutor guruhlari — bitta qatorda
const SELECT_FULL = `
  SELECT u.id, u.ism, u.familiya, u.ochestva, u.login, u.role, u.phone,
         u.status, u.created_at, u.updated_at,
         s.guruh, s.kurs,
         COALESCE(s.tg_user, t.tg_user, d.tg_user) AS tg_user,
         (SELECT string_agg(g.guruh, ', ' ORDER BY g.guruh)
            FROM tyutor_guruh g WHERE g.tyutor_id = u.id) AS guruhlar,
         x.lavozim_nomi, x.bolim_nomi
  FROM users u
  LEFT JOIN student_info      s ON s.user_id = u.id
  LEFT JOIN teacher_info      t ON t.user_id = u.id
  LEFT JOIN dekanat_user_info d ON d.user_id = u.id
  LEFT JOIN LATERAL (
    SELECT l.nomi AS lavozim_nomi, b.nomi AS bolim_nomi
      FROM xodim_bolim xb
      JOIN bolimlar b   ON b.id = xb.bolim_id
      JOIN lavozimlar l ON l.id = xb.lavozim_id
     WHERE xb.user_id = u.id AND xb.status
     ORDER BY xb.asosiy DESC, xb.id
     LIMIT 1
  ) x ON TRUE
`;

async function list({ role, q } = {}) {
  const where = [];
  const params = [];
  if (role) {
    params.push(role);
    where.push(`u.role = $${params.length}`);
  }
  if (q) {
    params.push(`%${q}%`);
    where.push(`(u.ism ILIKE $${params.length} OR u.familiya ILIKE $${params.length}
                 OR u.login ILIKE $${params.length} OR u.phone ILIKE $${params.length})`);
  }
  const sql = `${SELECT_FULL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
               ORDER BY u.id DESC`;
  return (await db.query(sql, params)).rows;
}

async function findById(id) {
  return (await db.query(`${SELECT_FULL} WHERE u.id = $1`, [id])).rows[0] || null;
}

// Login uchun: parol hash'i bilan
async function findByLogin(login) {
  const r = await db.query('SELECT * FROM users WHERE login = $1', [login]);
  return r.rows[0] || null;
}

// "A1, A2; A3" -> ['A1', 'A2', 'A3'] (takrorlanmaydi)
function splitGuruhlar(v) {
  return [...new Set(String(v || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))];
}

// Rolga mos info jadvaliga yozadi (bor bo'lsa yangilaydi), boshqa rol jadvallarini tozalaydi
async function saveRoleInfo(client, userId, role, d) {
  if (role !== 'student') await client.query('DELETE FROM student_info WHERE user_id = $1', [userId]);
  if (role !== 'teacher') await client.query('DELETE FROM teacher_info WHERE user_id = $1', [userId]);
  if (role !== 'dekanat') await client.query('DELETE FROM dekanat_user_info WHERE user_id = $1', [userId]);
  await client.query('DELETE FROM tyutor_guruh WHERE tyutor_id = $1', [userId]);

  if (role === 'student') {
    await client.query(
      `INSERT INTO student_info (user_id, guruh, kurs, tg_user)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE
         SET guruh = EXCLUDED.guruh, kurs = EXCLUDED.kurs, tg_user = EXCLUDED.tg_user`,
      [userId, d.guruh, d.kurs, d.tg_user]
    );
  } else if (role === 'teacher') {
    await client.query(
      `INSERT INTO teacher_info (user_id, tg_user) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET tg_user = EXCLUDED.tg_user`,
      [userId, d.tg_user]
    );
  } else if (role === 'dekanat') {
    await client.query(
      `INSERT INTO dekanat_user_info (user_id, tg_user) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET tg_user = EXCLUDED.tg_user`,
      [userId, d.tg_user]
    );
  } else if (role === 'tyutor') {
    const list = splitGuruhlar(d.guruhlar);
    if (list.length) {
      await client.query(
        `INSERT INTO tyutor_guruh (tyutor_id, guruh) SELECT $1, unnest($2::varchar[])
         ON CONFLICT DO NOTHING`,
        [userId, list]
      );
    }
  }
}

async function create(d) {
  const hash = await bcrypt.hash(d.parol, 10);
  return db.tx(async (client) => {
    const r = await client.query(
      `INSERT INTO users (ism, familiya, ochestva, login, parol, role, phone, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [d.ism, d.familiya, d.ochestva, d.login, hash, d.role, d.phone, d.status]
    );
    const id = r.rows[0].id;
    await saveRoleInfo(client, id, d.role, d);
    if (d.bolim_id && d.lavozim_id) await assignTx(client, id, { bolim_id: d.bolim_id, lavozim_id: d.lavozim_id, asosiy: true });
    return id;
  });
}

async function update(id, d) {
  const hash = d.parol ? await bcrypt.hash(d.parol, 10) : null;
  return db.tx(async (client) => {
    // parol bo'sh qoldirilsa eski hash saqlanadi
    const r = await client.query(
      `UPDATE users
          SET ism = $1, familiya = $2, ochestva = $3, login = $4,
              parol = COALESCE($5, parol), role = $6, phone = $7, status = $8
        WHERE id = $9`,
      [d.ism, d.familiya, d.ochestva, d.login, hash, d.role, d.phone, d.status, id]
    );
    if (!r.rowCount) return false;
    await saveRoleInfo(client, id, d.role, d);
    if (d.bolim_id && d.lavozim_id) await assignTx(client, id, { bolim_id: d.bolim_id, lavozim_id: d.lavozim_id, asosiy: false });
    return true;
  });
}

async function setStatus(id, status) {
  await db.query('UPDATE users SET status = $1 WHERE id = $2', [status, id]);
}

// info jadvallaridagi qatorlar ON DELETE CASCADE bilan birga o'chadi
async function remove(id) {
  return (await db.query('DELETE FROM users WHERE id = $1', [id])).rowCount > 0;
}

async function countByRole() {
  const r = await db.query('SELECT role, COUNT(*)::int AS soni FROM users GROUP BY role');
  return Object.fromEntries(r.rows.map((x) => [x.role, x.soni]));
}

// --- Xodimning bo'limlari va lavozimlari (xodim_bolim) ---

async function xodimBolimlar(userId) {
  const r = await db.query(
    `SELECT xb.id, xb.asosiy, xb.status, b.nomi AS bolim_nomi, b.turi AS bolim_turi, l.nomi AS lavozim_nomi
       FROM xodim_bolim xb
       JOIN bolimlar b   ON b.id = xb.bolim_id
       JOIN lavozimlar l ON l.id = xb.lavozim_id
      WHERE xb.user_id = $1
      ORDER BY xb.asosiy DESC, l.daraja, xb.id`,
    [userId]
  );
  return r.rows;
}

// Tranzaksiya ichida biriktirish. Birinchi biriktirish avtomatik "asosiy" bo'ladi;
// asosiy tanlansa boshqalaridan olinadi. Lavozim turi bo'lim turiga mos bo'lishi shart.
async function assignTx(client, userId, { bolim_id, lavozim_id, asosiy }) {
  const chk = await client.query(
    `SELECT b.turi AS bolim_turi, l.bolim_turi AS lavozim_turi
       FROM bolimlar b, lavozimlar l WHERE b.id = $1 AND l.id = $2`,
    [bolim_id, lavozim_id]
  );
  if (!chk.rowCount) throw new AppError("Bo'lim yoki lavozim topilmadi");
  if (chk.rows[0].bolim_turi !== chk.rows[0].lavozim_turi) {
    throw new AppError("Lavozim tanlangan bo'lim turiga mos emas");
  }
  const has = await client.query('SELECT 1 FROM xodim_bolim WHERE user_id = $1 AND asosiy', [userId]);
  const makeMain = !!asosiy || !has.rowCount;
  if (makeMain) await client.query('UPDATE xodim_bolim SET asosiy = FALSE WHERE user_id = $1', [userId]);
  // Shu bo'lim va lavozim allaqachon bo'lsa — faqat qayta faollashtiramiz
  const r = await client.query(
    `INSERT INTO xodim_bolim (user_id, bolim_id, lavozim_id, asosiy) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, bolim_id, lavozim_id) DO UPDATE SET status = TRUE, asosiy = EXCLUDED.asosiy
     RETURNING id`,
    [userId, bolim_id, lavozim_id, makeMain]
  );
  return r.rows[0].id;
}

async function addXodimBolim(userId, d) {
  return db.tx((client) => assignTx(client, userId, d));
}

async function setAsosiy(userId, xbId) {
  return db.tx(async (client) => {
    const own = await client.query('SELECT 1 FROM xodim_bolim WHERE id = $1 AND user_id = $2', [xbId, userId]);
    if (!own.rowCount) return false;
    await client.query('UPDATE xodim_bolim SET asosiy = FALSE WHERE user_id = $1', [userId]);
    await client.query('UPDATE xodim_bolim SET asosiy = TRUE WHERE id = $1', [xbId]);
    return true;
  });
}

async function toggleXodimBolim(userId, xbId) {
  const r = await db.query('UPDATE xodim_bolim SET status = NOT status WHERE id = $1 AND user_id = $2', [xbId, userId]);
  return r.rowCount > 0;
}

// Unga murojaatlar bog'langan bo'lsa FK xatosi (23503) beradi — u holda faolsizlantirish kerak
async function removeXodimBolim(userId, xbId) {
  return (await db.query('DELETE FROM xodim_bolim WHERE id = $1 AND user_id = $2', [xbId, userId])).rowCount > 0;
}

// Sessiyani tekshirish uchun: foydalanuvchi hali faolmi va roli o'zgarmadimi
async function sessionInfo(id) {
  const r = await db.query('SELECT id, ism, familiya, role, status FROM users WHERE id = $1', [id]);
  return r.rows[0] || null;
}

module.exports = {
  sessionInfo,
  list,
  findById,
  findByLogin,
  create,
  update,
  setStatus,
  remove,
  countByRole,
  xodimBolimlar,
  addXodimBolim,
  setAsosiy,
  toggleXodimBolim,
  removeXodimBolim,
};
