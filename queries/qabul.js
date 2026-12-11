// qabul_vaqti (xodimning haftalik jadvali) va qabul_slotlari (aniq sanadagi bo'sh vaqtlar)
const db = require('../db/pool');

const SELECT_LIST = `
  SELECT q.id, q.xodim_bolim_id, q.hafta_kuni, q.start_time, q.end_time, q.slot_min, q.xona, q.status,
         xb.user_id AS owner_id,
         concat_ws(' ', u.familiya, u.ism) AS fio,
         b.nomi AS bolim_nomi, l.nomi AS lavozim_nomi,
         (SELECT COUNT(*) FROM qabul_slotlari s
           WHERE s.qabul_vaqti_id = q.id AND s.sana >= CURRENT_DATE AND s.holat = 'bosh')::int AS bosh_slot
    FROM qabul_vaqti q
    JOIN xodim_bolim xb ON xb.id = q.xodim_bolim_id
    JOIN users u        ON u.id = xb.user_id
    JOIN bolimlar b     ON b.id = xb.bolim_id
    JOIN lavozimlar l   ON l.id = xb.lavozim_id
`;

// userId berilsa faqat shu xodimning jadvali
async function list({ userId = null } = {}) {
  const r = await db.query(
    `${SELECT_LIST}
      WHERE ($1::bigint IS NULL OR xb.user_id = $1::bigint)
      ORDER BY u.familiya, u.ism, q.hafta_kuni, q.start_time`,
    [userId]
  );
  return r.rows;
}

async function findById(id) {
  return (await db.query(`${SELECT_LIST} WHERE q.id = $1`, [id])).rows[0] || null;
}

// Forma uchun: qabul vaqti biriktiriladigan xodim_bolim yozuvlari
async function xodimOptions({ userId = null } = {}) {
  const r = await db.query(
    `SELECT xb.id, xb.user_id,
            concat_ws(' ', u.familiya, u.ism) AS fio, b.nomi AS bolim_nomi, l.nomi AS lavozim_nomi
       FROM xodim_bolim xb
       JOIN users u      ON u.id = xb.user_id
       JOIN bolimlar b   ON b.id = xb.bolim_id
       JOIN lavozimlar l ON l.id = xb.lavozim_id
      WHERE xb.status AND ($1::bigint IS NULL OR xb.user_id = $1::bigint)
      ORDER BY u.familiya, u.ism, xb.id`,
    [userId]
  );
  return r.rows.map((x) => ({ ...x, label: `${x.fio} — ${x.bolim_nomi} (${x.lavozim_nomi})` }));
}

const COLS = ['xodim_bolim_id', 'hafta_kuni', 'start_time', 'end_time', 'slot_min', 'xona', 'status'];

async function create(d) {
  const r = await db.query(
    `INSERT INTO qabul_vaqti (xodim_bolim_id, hafta_kuni, start_time, end_time, slot_min, xona, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    COLS.map((c) => d[c])
  );
  return r.rows[0].id;
}

async function update(id, d) {
  return db.tx(async (client) => {
    const r = await client.query(
      `UPDATE qabul_vaqti
          SET xodim_bolim_id = $1, hafta_kuni = $2, start_time = $3, end_time = $4,
              slot_min = $5, xona = $6, status = $7
        WHERE id = $8`,
      [...COLS.map((c) => d[c]), id]
    );
    if (!r.rowCount) return false;
    // Jadval o'zgardi: band bo'lmagan kelajak slotlar qayta yaratiladi
    await client.query(
      `DELETE FROM qabul_slotlari WHERE qabul_vaqti_id = $1 AND holat = 'bosh' AND sana >= CURRENT_DATE`,
      [id]
    );
    return true;
  });
}

// Shu vaqtga murojaat bog'langan bo'lsa FK xatosi (23503) beradi
async function remove(id) {
  return (await db.query('DELETE FROM qabul_vaqti WHERE id = $1', [id])).rowCount > 0;
}

// Haftalik jadvaldan keyingi `days` kun uchun slotlar yaratadi (takror yaratilmaydi).
// xodimBolimId berilsa faqat shu xodim uchun.
async function generateSlots({ days = 14, xodimBolimId = null } = {}) {
  const r = await db.query(
    `INSERT INTO qabul_slotlari (qabul_vaqti_id, sana, boshlanish, tugash)
     SELECT q.id, d.sana,
            (q.start_time + (n * q.slot_min) * interval '1 minute')::time,
            (q.start_time + ((n + 1) * q.slot_min) * interval '1 minute')::time
       FROM qabul_vaqti q
       JOIN xodim_bolim xb ON xb.id = q.xodim_bolim_id AND xb.status
      CROSS JOIN generate_series(0, $1::int) AS k(k)
      CROSS JOIN LATERAL (SELECT (CURRENT_DATE + k) AS sana) AS d
      CROSS JOIN LATERAL generate_series(
              0, (EXTRACT(EPOCH FROM (q.end_time - q.start_time)) / 60)::int / q.slot_min - 1) AS n(n)
      WHERE q.status
        AND EXTRACT(ISODOW FROM d.sana) = q.hafta_kuni
        AND ($2::bigint IS NULL OR q.xodim_bolim_id = $2::bigint)
     ON CONFLICT (qabul_vaqti_id, sana, boshlanish) DO NOTHING`,
    [days, xodimBolimId]
  );
  return r.rowCount;
}

// Talaba tanlashi mumkin bo'lgan bo'sh slotlar (o'tib ketganlari ko'rsatilmaydi)
async function freeSlots(xodimBolimId) {
  const r = await db.query(
    `SELECT s.id, s.sana, s.boshlanish, s.tugash, q.xona
       FROM qabul_slotlari s
       JOIN qabul_vaqti q ON q.id = s.qabul_vaqti_id AND q.status
      WHERE q.xodim_bolim_id = $1
        AND s.holat = 'bosh'
        AND (s.sana > CURRENT_DATE OR (s.sana = CURRENT_DATE AND s.boshlanish > LOCALTIME))
      ORDER BY s.sana, s.boshlanish`,
    [xodimBolimId]
  );
  return r.rows;
}

// Bosh sahifadagi umumiy jadval: kim, qaysi kuni, soat nechada qabul qiladi
async function schedule() {
  const r = await db.query(`
    SELECT q.hafta_kuni, q.start_time, q.end_time,
           COALESCE(q.xona, b.xona) AS xona,
           u.ism, u.familiya, u.ochestva, u.phone,
           b.nomi AS bolim_nomi, l.nomi AS lavozim_nomi
      FROM qabul_vaqti q
      JOIN xodim_bolim xb ON xb.id = q.xodim_bolim_id AND xb.status
      JOIN users u        ON u.id = xb.user_id AND u.status
      JOIN bolimlar b     ON b.id = xb.bolim_id AND b.status
      JOIN lavozimlar l   ON l.id = xb.lavozim_id
     WHERE q.status
     ORDER BY q.hafta_kuni, q.start_time, u.familiya`);
  return r.rows;
}

module.exports = {
  list,
  findById,
  xodimOptions,
  create,
  update,
  remove,
  generateSlots,
  freeSlots,
  schedule,
};
