// Audit jurnali: muhim harakatlarni audit_log jadvaliga yozadi.
// Jurnal yozilmay qolsa asosiy amal buzilmasligi uchun xato yutiladi (faqat konsolga chiqadi).
const db = require('../db/pool');

// audit(req, 'report.create', 'report_problem', 12, 'Kontrakt: mavzu')
async function audit(req, action, entity = null, entityId = null, details = null) {
  try {
    const user = req.session && req.session.user;
    await db.query(
      `INSERT INTO audit_log (user_id, action, entity, entity_id, details, ip)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [user ? user.id : null, action, entity, entityId, details ? String(details).slice(0, 1000) : null, req.ip || null]
    );
  } catch (err) {
    console.error('audit() yozilmadi:', err.message);
  }
}

async function list(limit = 200) {
  const r = await db.query(
    `SELECT a.id, a.action, a.entity, a.entity_id, a.details, a.ip, a.created_at,
            concat_ws(' ', u.familiya, u.ism) AS kim
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $1`,
    [limit]
  );
  return r.rows;
}

module.exports = { audit, list };
