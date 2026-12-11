// murojaatlar + murojaat_tarixi + murojaat_xabarlari + fikr_mulohaza
const db = require('../db/pool');
const { AppError } = require('../helpers/errors');
const Notif = require('./bildirish');

// Holat o'tishlari: yangi → tasdiqlandi → bajarildi; yangi/tasdiqlandi → rad_etildi | bekor_qilindi; kelmadi (offlayn)
const TRANSITIONS = {
  yangi: ['tasdiqlandi', 'rad_etildi', 'bekor_qilindi'],
  tasdiqlandi: ['bajarildi', 'rad_etildi', 'bekor_qilindi', 'kelmadi'],
};
const STUDENT_ALLOWED = ['bekor_qilindi'];
const XODIM_ALLOWED = ['tasdiqlandi', 'bajarildi', 'rad_etildi', 'kelmadi'];

// Ro'yxat va bitta murojaat uchun umumiy so'rov (slot_* nomlari: "sana" helper bilan to'qnashmasligi uchun)
const BASE = `
  SELECT m.id, m.student_id, m.xodim_bolim_id, m.murojaat_turi_id, m.format, m.slot_id,
         m.navbat_raqami, m.mavzu, m.status, m.rad_sababi, m.oldingi_murojaat_id,
         m.created_at, m.updated_at,
         mt.nomi AS tur_nomi,
         b.id AS bolim_id, b.nomi AS bolim_nomi, l.nomi AS lavozim_nomi,
         xb.user_id AS xodim_user_id,
         concat_ws(' ', xu.familiya, xu.ism, xu.ochestva) AS xodim_fio,
         concat_ws(' ', su.familiya, su.ism, su.ochestva) AS student_fio,
         su.phone AS student_phone, si.guruh AS student_guruh, si.kurs AS student_kurs,
         s.sana AS slot_sana, s.boshlanish AS slot_boshlanish, s.tugash AS slot_tugash,
         COALESCE(q.xona, b.xona) AS xona,
         f.baho
    FROM murojaatlar m
    JOIN users su             ON su.id = m.student_id
    LEFT JOIN student_info si ON si.user_id = m.student_id
    JOIN xodim_bolim xb       ON xb.id = m.xodim_bolim_id
    JOIN users xu             ON xu.id = xb.user_id
    JOIN bolimlar b           ON b.id = xb.bolim_id
    JOIN lavozimlar l         ON l.id = xb.lavozim_id
    JOIN murojaat_turlari mt  ON mt.id = m.murojaat_turi_id
    LEFT JOIN qabul_slotlari s ON s.id = m.slot_id
    LEFT JOIN qabul_vaqti q    ON q.id = s.qabul_vaqti_id
    LEFT JOIN fikr_mulohaza f  ON f.murojaat_id = m.id
`;

async function list({ studentId = null, xodimUserId = null, status = null } = {}) {
  const r = await db.query(
    `${BASE}
      WHERE ($1::bigint IS NULL OR m.student_id = $1::bigint)
        AND ($2::bigint IS NULL OR xb.user_id = $2::bigint)
        AND ($3::varchar IS NULL OR m.status = $3::varchar)
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 300`,
    [studentId, xodimUserId, status]
  );
  return r.rows;
}

async function find(id) {
  return (await db.query(`${BASE} WHERE m.id = $1`, [id])).rows[0] || null;
}

// Bosh sahifa uchun: kutayotgan murojaatlar soni
async function stats({ studentId = null, xodimUserId = null } = {}) {
  const r = await db.query(
    `SELECT COUNT(*) FILTER (WHERE m.status = 'yangi')::int       AS yangi,
            COUNT(*) FILTER (WHERE m.status = 'tasdiqlandi')::int AS tasdiqlandi
       FROM murojaatlar m
       JOIN xodim_bolim xb ON xb.id = m.xodim_bolim_id
      WHERE ($1::bigint IS NULL OR m.student_id = $1::bigint)
        AND ($2::bigint IS NULL OR xb.user_id = $2::bigint)`,
    [studentId, xodimUserId]
  );
  return r.rows[0];
}

// --- Talaba tanlovi: bo'lim -> xodim -> tur ---

// Bo'lim xodimlari lavozim darajasi bo'yicha (dekan, zamdekanlar, mudir, o'qituvchilar)
async function xodimlar(bolimId) {
  const r = await db.query(
    `SELECT xb.id, concat_ws(' ', u.familiya, u.ism, u.ochestva) AS fio, l.nomi AS lavozim_nomi, l.daraja,
            (SELECT ROUND(AVG(f.baho), 1) FROM murojaatlar m
               JOIN fikr_mulohaza f ON f.murojaat_id = m.id
              WHERE m.xodim_bolim_id = xb.id) AS ortacha
       FROM xodim_bolim xb
       JOIN users u      ON u.id = xb.user_id AND u.status
       JOIN lavozimlar l ON l.id = xb.lavozim_id AND l.status
      WHERE xb.bolim_id = $1 AND xb.status
      ORDER BY l.daraja, u.familiya, u.ism`,
    [bolimId]
  );
  return r.rows;
}

async function xodim(xodimBolimId) {
  const r = await db.query(
    `SELECT xb.id, xb.user_id, xb.bolim_id, b.nomi AS bolim_nomi,
            concat_ws(' ', u.familiya, u.ism, u.ochestva) AS fio, l.nomi AS lavozim_nomi
       FROM xodim_bolim xb
       JOIN users u      ON u.id = xb.user_id AND u.status
       JOIN bolimlar b   ON b.id = xb.bolim_id AND b.status
       JOIN lavozimlar l ON l.id = xb.lavozim_id
      WHERE xb.id = $1 AND xb.status`,
    [xodimBolimId]
  );
  return r.rows[0] || null;
}

async function turlar(bolimId) {
  const r = await db.query(
    'SELECT id, nomi, format FROM murojaat_turlari WHERE bolim_id = $1 AND status ORDER BY nomi',
    [bolimId]
  );
  return r.rows;
}

// --- Murojaat yaratish (navbat olish) ---

async function create(d) {
  return db.tx(async (client) => {
    // Bitta xodim uchun navbat raqamlari bir vaqtda takrorlanmasin
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [d.xodim_bolim_id]);

    let sana = null;
    if (d.format === 'offlayn') {
      const s = await client.query(
        `SELECT s.id, s.sana
           FROM qabul_slotlari s
           JOIN qabul_vaqti q ON q.id = s.qabul_vaqti_id AND q.status
          WHERE s.id = $1 AND q.xodim_bolim_id = $2 AND s.holat = 'bosh'
            AND (s.sana > CURRENT_DATE OR (s.sana = CURRENT_DATE AND s.boshlanish > LOCALTIME))
          FOR UPDATE OF s`,
        [d.slot_id, d.xodim_bolim_id]
      );
      if (!s.rowCount) throw new AppError('Bu vaqt band yoki mavjud emas. Boshqasini tanlang.', 409);
      sana = s.rows[0].sana;
    }

    // Navbat raqami: shu xodim uchun shu kundagi murojaatlar ketma-ketligi
    const nr = await client.query(
      `SELECT COALESCE(MAX(m.navbat_raqami), 0) + 1 AS n
         FROM murojaatlar m
         LEFT JOIN qabul_slotlari s ON s.id = m.slot_id
        WHERE m.xodim_bolim_id = $1
          AND COALESCE(s.sana, m.created_at::date) = COALESCE($2::date, CURRENT_DATE)`,
      [d.xodim_bolim_id, sana]
    );
    const navbat = nr.rows[0].n;

    const ins = await client.query(
      `INSERT INTO murojaatlar
         (student_id, xodim_bolim_id, murojaat_turi_id, format, slot_id, navbat_raqami, mavzu, status, oldingi_murojaat_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'yangi', $8)
       RETURNING id`,
      [d.student_id, d.xodim_bolim_id, d.murojaat_turi_id, d.format, d.slot_id, navbat, d.mavzu, d.oldingi_murojaat_id]
    );
    const id = ins.rows[0].id;

    if (d.slot_id) await client.query(`UPDATE qabul_slotlari SET holat = 'band' WHERE id = $1`, [d.slot_id]);

    await client.query(
      `INSERT INTO murojaat_tarixi (murojaat_id, eski_status, yangi_status, sabab, ozgartirgan_id)
       VALUES ($1, NULL, 'yangi', $2, $3)`,
      [id, d.oldingi_murojaat_id ? 'Qayta navbat olindi' : 'Murojaat yaratildi', d.student_id]
    );

    const info = await client.query(
      `SELECT xb.user_id AS xodim_user_id, concat_ws(' ', su.familiya, su.ism) AS student_fio, mt.nomi AS tur_nomi
         FROM xodim_bolim xb, users su, murojaat_turlari mt
        WHERE xb.id = $1 AND su.id = $2 AND mt.id = $3`,
      [d.xodim_bolim_id, d.student_id, d.murojaat_turi_id]
    );
    const x = info.rows[0];
    await Notif.notify(client, {
      user_id: x.xodim_user_id,
      murojaat_id: id,
      turi: 'yangi_murojaat',
      matn: `Yangi murojaat: ${x.student_fio} — ${x.tur_nomi} (${d.format}, navbat №${navbat})`,
    });
    return id;
  });
}

// --- Holatni o'zgartirish ---
// by = 'student' | 'xodim'. Ruxsat (kim ekanligi) tekshiruvi route'da qilinadi.
// Rad etilsa slot 'yopiq' bo'ladi (boshqa talaba ham olmaydi), bekor qilinsa 'bosh' (bo'shaydi).
async function changeStatus(id, newStatus, { by, actorId, sabab = null }) {
  return db.tx(async (client) => {
    const r = await client.query(
      `SELECT m.id, m.status, m.format, m.slot_id, m.student_id, m.navbat_raqami,
              xb.user_id AS xodim_user_id
         FROM murojaatlar m
         JOIN xodim_bolim xb ON xb.id = m.xodim_bolim_id
        WHERE m.id = $1
        FOR UPDATE OF m`,
      [id]
    );
    const m = r.rows[0];
    if (!m) throw new AppError('Murojaat topilmadi', 404);

    const allowed = by === 'student' ? STUDENT_ALLOWED : XODIM_ALLOWED;
    if (!allowed.includes(newStatus) || !(TRANSITIONS[m.status] || []).includes(newStatus)) {
      throw new AppError("Murojaat holatini bunday o'zgartirib bo'lmaydi.");
    }
    if (newStatus === 'kelmadi' && m.format !== 'offlayn') {
      throw new AppError('"Kelmadi" faqat offlayn murojaat uchun.');
    }
    const reason = String(sabab || '').trim() || null;
    if (newStatus === 'rad_etildi' && !reason) throw new AppError('Rad etish sababi majburiy.');

    if (newStatus === 'rad_etildi') {
      await client.query(
        `UPDATE murojaatlar SET status = $2, rad_sababi = $3, updated_at = now() WHERE id = $1`,
        [id, newStatus, reason]
      );
    } else {
      await client.query(`UPDATE murojaatlar SET status = $2, updated_at = now() WHERE id = $1`, [id, newStatus]);
    }

    if (m.slot_id && newStatus === 'rad_etildi') {
      await client.query(`UPDATE qabul_slotlari SET holat = 'yopiq' WHERE id = $1`, [m.slot_id]);
    }
    if (m.slot_id && newStatus === 'bekor_qilindi') {
      await client.query(`UPDATE qabul_slotlari SET holat = 'bosh' WHERE id = $1`, [m.slot_id]);
    }

    await client.query(
      `INSERT INTO murojaat_tarixi (murojaat_id, eski_status, yangi_status, sabab, ozgartirgan_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, m.status, newStatus, reason, actorId]
    );

    const no = `№${m.navbat_raqami ?? m.id}`;
    if (by === 'student') {
      await Notif.notify(client, {
        user_id: m.xodim_user_id,
        murojaat_id: id,
        turi: newStatus,
        matn: `Talaba murojaatni bekor qildi (navbat ${no}).`,
      });
    } else {
      const matn = {
        tasdiqlandi: `Murojaatingiz tasdiqlandi (navbat ${no}).`,
        bajarildi: `Murojaatingiz bajarildi. Xizmat sifatini baholashingiz mumkin.`,
        rad_etildi: `Murojaatingiz rad etildi. Sabab: ${reason}. Qayta navbat olishingiz mumkin.`,
        kelmadi: `Siz qabulga kelmadingiz deb belgilandi (navbat ${no}).`,
      }[newStatus];
      await Notif.notify(client, { user_id: m.student_id, murojaat_id: id, turi: newStatus, matn });
    }
    return { eski: m.status, yangi: newStatus };
  });
}

// --- Tarix, yozishma, baho ---

async function history(id) {
  const r = await db.query(
    `SELECT t.eski_status, t.yangi_status, t.sabab, t.created_at,
            concat_ws(' ', u.familiya, u.ism) AS kim
       FROM murojaat_tarixi t
       LEFT JOIN users u ON u.id = t.ozgartirgan_id
      WHERE t.murojaat_id = $1
      ORDER BY t.created_at, t.id`,
    [id]
  );
  return r.rows;
}

async function messages(id) {
  const r = await db.query(
    `SELECT x.id, x.user_id, x.matn, x.fayl_url, x.created_at,
            concat_ws(' ', u.familiya, u.ism) AS kim
       FROM murojaat_xabarlari x
       JOIN users u ON u.id = x.user_id
      WHERE x.murojaat_id = $1
      ORDER BY x.created_at, x.id`,
    [id]
  );
  return r.rows;
}

// Yozishma faqat onlayn va ochiq (yangi/tasdiqlandi) murojaatda
async function addMessage(m, userId, matn, faylUrl) {
  if (m.format !== 'onlayn' || !['yangi', 'tasdiqlandi'].includes(m.status)) {
    throw new AppError('Bu murojaatda yozishma yopiq.');
  }
  return db.tx(async (client) => {
    await client.query(
      `INSERT INTO murojaat_xabarlari (murojaat_id, user_id, matn, fayl_url) VALUES ($1, $2, $3, $4)`,
      [m.id, userId, matn, faylUrl]
    );
    const toStudent = userId !== m.student_id;
    await Notif.notify(client, {
      user_id: toStudent ? m.student_id : m.xodim_user_id,
      murojaat_id: m.id,
      turi: 'xabar',
      matn: `Murojaat №${m.id} bo'yicha yangi xabar.`,
    });
  });
}

async function feedback(id) {
  return (await db.query('SELECT * FROM fikr_mulohaza WHERE murojaat_id = $1', [id])).rows[0] || null;
}

// Baho faqat bajarilgan murojaatga, bir marta (UNIQUE + trigger ham tekshiradi)
async function addFeedback(m, { baho, muammo_hal_boldi, izoh }) {
  if (m.status !== 'bajarildi') throw new AppError('Baho faqat bajarilgan murojaatga qo\'yiladi.');
  try {
    await db.tx(async (client) => {
      await client.query(
        `INSERT INTO fikr_mulohaza (murojaat_id, baho, muammo_hal_boldi, izoh) VALUES ($1, $2, $3, $4)`,
        [m.id, baho, muammo_hal_boldi, izoh]
      );
      await Notif.notify(client, {
        user_id: m.xodim_user_id,
        murojaat_id: m.id,
        turi: 'fikr',
        matn: `Murojaat №${m.id} bo'yicha baho: ${baho}/5.`,
      });
    });
  } catch (err) {
    if (err.code === '23505') throw new AppError('Bu murojaat allaqachon baholangan.');
    throw err;
  }
}

// --- Xizmat sifati: AVG(baho) har bir xodim va bo'lim uchun ---
async function rating() {
  const xodimlar = await db.query(`
    SELECT xb.id, concat_ws(' ', u.familiya, u.ism) AS fio, b.nomi AS bolim_nomi, l.nomi AS lavozim_nomi,
           COUNT(DISTINCT m.id)::int AS murojaat_soni,
           COUNT(f.id)::int AS baho_soni,
           ROUND(AVG(f.baho), 2) AS ortacha,
           COUNT(f.id) FILTER (WHERE f.muammo_hal_boldi)::int AS hal_boldi
      FROM xodim_bolim xb
      JOIN users u      ON u.id = xb.user_id
      JOIN bolimlar b   ON b.id = xb.bolim_id
      JOIN lavozimlar l ON l.id = xb.lavozim_id
      LEFT JOIN murojaatlar m   ON m.xodim_bolim_id = xb.id
      LEFT JOIN fikr_mulohaza f ON f.murojaat_id = m.id
     GROUP BY xb.id, u.id, b.id, l.id
     ORDER BY ortacha DESC NULLS LAST, u.familiya`);
  const bolimlar = await db.query(`
    SELECT b.id, b.nomi, b.turi,
           COUNT(DISTINCT m.id)::int AS murojaat_soni,
           COUNT(f.id)::int AS baho_soni,
           ROUND(AVG(f.baho), 2) AS ortacha,
           COUNT(f.id) FILTER (WHERE f.muammo_hal_boldi)::int AS hal_boldi
      FROM bolimlar b
      LEFT JOIN xodim_bolim xb  ON xb.bolim_id = b.id
      LEFT JOIN murojaatlar m   ON m.xodim_bolim_id = xb.id
      LEFT JOIN fikr_mulohaza f ON f.murojaat_id = m.id
     GROUP BY b.id
     ORDER BY ortacha DESC NULLS LAST, b.nomi`);
  return { xodimlar: xodimlar.rows, bolimlar: bolimlar.rows };
}

module.exports = {
  list,
  find,
  stats,
  xodimlar,
  xodim,
  turlar,
  create,
  changeStatus,
  history,
  messages,
  addMessage,
  feedback,
  addFeedback,
  rating,
};
