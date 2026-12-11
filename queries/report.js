// "Report Problem": talabaning muammo/shikoyatlari (report_problem_shikoyatlar),
// tarixi (report_problem_tarix) va fayllari (report_problem_fayllar)
const db = require('../db/pool');
const { AppError } = require('../helpers/errors');
const { RP_HOLATLAR } = require('../helpers/hbs');
const Notif = require('./bildirish');

const STATUSLAR = Object.keys(RP_HOLATLAR);

const BASE = `
  SELECT r.id, r.student_id, r.bolim_id, r.kategoriya, r.mavzu, r.matn, r.fayl_url, r.status,
         r.javob_izoh, r.masul_xodim_id, r.created_at, r.updated_at,
         b.nomi AS bolim_nomi,
         concat_ws(' ', su.familiya, su.ism, su.ochestva) AS student_fio,
         su.phone AS student_phone, si.guruh AS student_guruh, si.kurs AS student_kurs,
         concat_ws(' ', mu.familiya, mu.ism) AS masul_fio
    FROM report_problem_shikoyatlar r
    JOIN users su             ON su.id = r.student_id
    LEFT JOIN student_info si ON si.user_id = r.student_id
    JOIN bolimlar b           ON b.id = r.bolim_id
    LEFT JOIN users mu        ON mu.id = r.masul_xodim_id
`;

// Xodim qaysi bo'limlar murojaatlarini ko'ra oladi (faqat faol biriktirishlar)
async function userBolimIds(userId) {
  const r = await db.query('SELECT DISTINCT bolim_id FROM xodim_bolim WHERE user_id = $1 AND status', [userId]);
  return r.rows.map((x) => x.bolim_id);
}

// Talaba murojaat yo'naltira oladigan bo'limlar: barcha faol bo'limlar
async function bolimlar() {
  const r = await db.query('SELECT b.id, b.nomi, b.turi FROM bolimlar b WHERE b.status ORDER BY b.turi, b.nomi');
  return r.rows;
}

// studentId  — talaba faqat o'zinikini ko'radi
// bolimIds   — xodim faqat o'z bo'limlariniki; null bo'lsa (admin) hammasi
async function list({ studentId = null, bolimIds = null, status = null, kategoriya = null } = {}) {
  const r = await db.query(
    `${BASE}
      WHERE ($1::bigint IS NULL OR r.student_id = $1::bigint)
        AND ($2::bigint[] IS NULL OR r.bolim_id = ANY($2::bigint[]))
        AND ($3::varchar IS NULL OR r.status = $3::varchar)
        AND ($4::varchar IS NULL OR r.kategoriya = $4::varchar)
      ORDER BY (r.status IN ('kutilmoqda', 'qoshimcha_malumot')) DESC, r.updated_at DESC, r.id DESC
      LIMIT 300`,
    [studentId, bolimIds, status, kategoriya]
  );
  return r.rows;
}

async function find(id) {
  return (await db.query(`${BASE} WHERE r.id = $1`, [id])).rows[0] || null;
}

// Holatlar bo'yicha sonlar (statistika)
async function stats({ studentId = null, bolimIds = null } = {}) {
  const r = await db.query(
    `SELECT status, COUNT(*)::int AS soni
       FROM report_problem_shikoyatlar r
      WHERE ($1::bigint IS NULL OR r.student_id = $1::bigint)
        AND ($2::bigint[] IS NULL OR r.bolim_id = ANY($2::bigint[]))
      GROUP BY status`,
    [studentId, bolimIds]
  );
  const byStatus = Object.fromEntries(r.rows.map((x) => [x.status, x.soni]));
  return {
    jami: r.rows.reduce((a, x) => a + x.soni, 0),
    list: STATUSLAR.map((s) => ({ status: s, soni: byStatus[s] || 0 })),
  };
}

async function history(id) {
  const r = await db.query(
    `SELECT t.id, t.eski_status, t.yangi_status, t.izoh, t.created_at,
            concat_ws(' ', u.familiya, u.ism) AS kim, u.role AS kim_role,
            eb.nomi AS eski_bolim, yb.nomi AS yangi_bolim
       FROM report_problem_tarix t
       LEFT JOIN users u    ON u.id = t.user_id
       LEFT JOIN bolimlar eb ON eb.id = t.eski_bolim_id
       LEFT JOIN bolimlar yb ON yb.id = t.yangi_bolim_id
      WHERE t.shikoyat_id = $1
      ORDER BY t.created_at, t.id`,
    [id]
  );
  return r.rows;
}

// Murojaatning barcha fayllari (kim va qachon yuklagani bilan)
async function files(shikoyatId) {
  const r = await db.query(
    `SELECT f.id, f.shikoyat_id, f.tarix_id, f.fayl_nomi, f.asl_nomi, f.mime, f.hajm, f.created_at,
            concat_ws(' ', u.familiya, u.ism) AS yuklagan
       FROM report_problem_fayllar f
       LEFT JOIN users u ON u.id = f.yuklagan_id
      WHERE f.shikoyat_id = $1
      ORDER BY f.created_at, f.id`,
    [shikoyatId]
  );
  return r.rows;
}

async function fileById(id) {
  return (await db.query('SELECT * FROM report_problem_fayllar WHERE id = $1', [id])).rows[0] || null;
}

async function insertFiles(client, shikoyatId, tarixId, userId, list) {
  for (const f of list || []) {
    await client.query(
      `INSERT INTO report_problem_fayllar (shikoyat_id, tarix_id, fayl_nomi, asl_nomi, mime, hajm, yuklagan_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [shikoyatId, tarixId, f.fayl_nomi, f.asl_nomi, f.mime, f.hajm, userId]
    );
  }
}

// Bo'limning faol xodimlariga bildirishnoma. Bo'limda xodim bo'lmasa — adminlarga,
// shunda murojaat hech kimga ko'rinmay qolib ketmaydi.
async function notifyBolim(client, bolimId, shikoyatId, turi, matn, excludeUserId = null) {
  let r = await client.query(
    `SELECT DISTINCT xb.user_id AS id
       FROM xodim_bolim xb JOIN users u ON u.id = xb.user_id AND u.status
      WHERE xb.bolim_id = $1 AND xb.status`,
    [bolimId]
  );
  if (!r.rowCount) r = await client.query(`SELECT id FROM users WHERE role = 'admin' AND status`);
  for (const row of r.rows) {
    if (row.id === excludeUserId) continue;
    await Notif.notify(client, { user_id: row.id, shikoyat_id: shikoyatId, turi, matn });
  }
}

async function create(d) {
  return db.tx(async (client) => {
    const first = d.files && d.files[0] ? d.files[0].fayl_nomi : null;
    const r = await client.query(
      `INSERT INTO report_problem_shikoyatlar (student_id, bolim_id, kategoriya, mavzu, matn, fayl_url)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [d.student_id, d.bolim_id, d.kategoriya, d.mavzu, d.matn, first]
    );
    const id = r.rows[0].id;
    const t = await client.query(
      `INSERT INTO report_problem_tarix (shikoyat_id, user_id, eski_status, yangi_status, eski_bolim_id, yangi_bolim_id, izoh)
       VALUES ($1, $2, NULL, 'kutilmoqda', NULL, $3, 'Murojaat yuborildi') RETURNING id`,
      [id, d.student_id, d.bolim_id]
    );
    await insertFiles(client, id, t.rows[0].id, d.student_id, d.files);
    await notifyBolim(client, d.bolim_id, id, 'report_yangi', `Yangi muammo №${id}: ${d.kategoriya} — ${d.mavzu}`);
    return id;
  });
}

// Xodim javobi: status o'zgartirish, izoh yozish, fayl biriktirish yoki boshqa bo'limga yo'naltirish.
// Ruxsat (xodim shu bo'limga tegishlimi) route'da tekshiriladi.
async function respond(id, { userId, status, izoh, forwardBolimId, files: fl = [] }) {
  return db.tx(async (client) => {
    const r = await client.query(
      'SELECT id, status, bolim_id, student_id, mavzu FROM report_problem_shikoyatlar WHERE id = $1 FOR UPDATE',
      [id]
    );
    const cur = r.rows[0];
    if (!cur) throw new AppError('Murojaat topilmadi', 404);

    const note = String(izoh || '').trim() || null;
    let newStatus = status || cur.status;
    let newBolim = cur.bolim_id;

    if (status && !STATUSLAR.includes(status)) throw new AppError("Status noto'g'ri");
    if (status === 'kutilmoqda') throw new AppError('Murojaatni "kutilmoqda" holatiga qaytarib bo\'lmaydi.');

    if (forwardBolimId) {
      if (forwardBolimId === cur.bolim_id) throw new AppError("Murojaat allaqachon shu bo'limda.");
      const b = await client.query('SELECT 1 FROM bolimlar WHERE id = $1 AND status', [forwardBolimId]);
      if (!b.rowCount) throw new AppError("Yo'naltiriladigan bo'lim topilmadi.");
      newBolim = forwardBolimId;
      newStatus = 'kutilmoqda'; // yangi bo'lim uchun yangi murojaat sifatida
    }

    if (newStatus === 'rad_etildi' && !note) throw new AppError('Rad etish sababini yozing.');
    if (newStatus === cur.status && newBolim === cur.bolim_id && !note && !fl.length) {
      throw new AppError("Hech narsa o'zgarmadi: status tanlang, izoh yozing, fayl biriktiring yoki bo'limni o'zgartiring.");
    }

    await client.query(
      `UPDATE report_problem_shikoyatlar
          SET status = $2, bolim_id = $3, javob_izoh = COALESCE($4, javob_izoh),
              masul_xodim_id = $5, updated_at = now()
        WHERE id = $1`,
      [id, newStatus, newBolim, note, userId]
    );
    const t = await client.query(
      `INSERT INTO report_problem_tarix (shikoyat_id, user_id, eski_status, yangi_status, eski_bolim_id, yangi_bolim_id, izoh)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [id, userId, cur.status, newStatus, cur.bolim_id, newBolim, note]
    );
    await insertFiles(client, id, t.rows[0].id, userId, fl);

    const forwarded = newBolim !== cur.bolim_id;
    // Talabaga xabar
    const holatNom = RP_HOLATLAR[newStatus] ? RP_HOLATLAR[newStatus][0] : newStatus;
    await Notif.notify(client, {
      user_id: cur.student_id,
      shikoyat_id: id,
      turi: 'report_javob',
      matn: forwarded
        ? `Muammo №${id} boshqa bo'limga yo'naltirildi.`
        : `Muammo №${id} bo'yicha yangilanish: ${holatNom}.`,
    });
    // Yangi bo'limga xabar
    if (forwarded) {
      await notifyBolim(client, newBolim, id, 'report_yangi', `Sizga yo'naltirilgan muammo №${id}: ${cur.mavzu}`, userId);
    }
    return { eski: cur.status, yangi: newStatus, forwarded, bolim_id: newBolim };
  });
}

// Talaba so'ralgan qo'shimcha ma'lumotni (va fayllarni) yuboradi: murojaat yana "kutilmoqda" bo'ladi
async function studentReply(id, studentId, matn, fl = []) {
  return db.tx(async (client) => {
    const r = await client.query(
      'SELECT id, status, bolim_id, student_id FROM report_problem_shikoyatlar WHERE id = $1 FOR UPDATE',
      [id]
    );
    const cur = r.rows[0];
    if (!cur || cur.student_id !== studentId) throw new AppError('Murojaat topilmadi', 404);
    if (cur.status !== 'qoshimcha_malumot') throw new AppError("Hozir qo'shimcha ma'lumot so'ralmagan.");
    await client.query(
      `UPDATE report_problem_shikoyatlar SET status = 'kutilmoqda', updated_at = now() WHERE id = $1`,
      [id]
    );
    const t = await client.query(
      `INSERT INTO report_problem_tarix (shikoyat_id, user_id, eski_status, yangi_status, eski_bolim_id, yangi_bolim_id, izoh)
       VALUES ($1, $2, $3, 'kutilmoqda', $4, $4, $5) RETURNING id`,
      [id, studentId, cur.status, cur.bolim_id, matn]
    );
    await insertFiles(client, id, t.rows[0].id, studentId, fl);
    await notifyBolim(client, cur.bolim_id, id, 'report_yangi', `Muammo №${id} bo'yicha talaba qo'shimcha ma'lumot yubordi.`);
  });
}

module.exports = {
  STATUSLAR,
  userBolimIds,
  bolimlar,
  list,
  find,
  stats,
  history,
  files,
  fileById,
  create,
  respond,
  studentReply,
};
