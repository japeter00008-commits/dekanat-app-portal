// CSRF himoyasi: sessiyada token saqlanadi, har bir POST/PUT/DELETE so'rovda tekshiriladi.
// Formada {{> csrf}} bo'lishi shart. Fayl yuklanadigan (multipart) formada token
// action manzilida ham yuboriladi: action="/yo'l?_csrf={{csrfToken}}"
const crypto = require('crypto');

function csrf(req, res, next) {
  if (!req.session) return next();
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrfToken = req.session.csrf;

  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const sent = String((req.body && req.body._csrf) || req.query._csrf || req.get('x-csrf-token') || '');
  const a = Buffer.from(sent);
  const b = Buffer.from(req.session.csrf);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();

  res.status(403).render('error', {
    title: 'Xavfsizlik xatosi',
    message: "Sahifa muddati o'tgan yoki so'rov tasdiqlanmadi. Sahifani yangilab, qayta urinib ko'ring.",
  });
}

module.exports = { csrf };
