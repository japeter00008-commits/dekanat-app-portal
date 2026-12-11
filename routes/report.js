// "Report Problem": talaba muammo/shikoyat yuboradi (bir nechta fayl bilan), tanlangan bo'lim xodimi
// javob beradi, holatini o'zgartiradi yoki boshqa bo'limga yo'naltiradi.
//
// Kim nimani ko'radi:
//   talaba  — faqat o'zi yuborganlarni
//   xodim   — faqat o'ziga biriktirilgan (faol) bo'limlarga tushganlarni (dekanat, tyutor, o'qituvchi, xodim)
//   admin   — hammasini
const path = require('path');
const router = require('express').Router();
const Report = require('../queries/report');
const Upload = require('../helpers/upload');
const { requireLogin, requireRole } = require('../middleware/auth');
const { AppError } = require('../helpers/errors');
const { audit } = require('../helpers/audit');
const { RP_HOLATLAR, RP_KATEGORIYALAR } = require('../helpers/hbs');

const XODIM_ROLES = ['admin', 'dekanat', 'teacher', 'tyutor', 'xodim'];
// Xodim tanlashi mumkin bo'lgan holatlar ("kutilmoqda" — faqat yangi/qayta yuborilgan)
const XODIM_STATUS = ['korib_chiqilmoqda', 'qoshimcha_malumot', 'hal_qilindi', 'rad_etildi'];
const IMAGE_EXT = ['.png', '.jpg', '.jpeg'];

const str = (v) => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};
const num = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

const forbidden = (res) =>
  res.status(403).render('error', { title: "Ruxsat yo'q", message: "Bu murojaatga ruxsatingiz yo'q." });

// Foydalanuvchi qaysi murojaatlarni ko'ra oladi: { studentId } | { bolimIds } | {} (admin)
async function scopeOf(me) {
  if (me.role === 'student') return { studentId: me.id };
  if (me.role === 'admin') return {};
  return { bolimIds: await Report.userBolimIds(me.id) };
}

// Xodim shu murojaatga javob bera oladimi (admin yoki murojaat hozirgi bo'limining xodimi)
async function canRespond(me, r) {
  if (me.role === 'admin') return true;
  if (!XODIM_ROLES.includes(me.role)) return false;
  return (await Report.userBolimIds(me.id)).includes(r.bolim_id);
}

const kategoriyaOptions = (current) => RP_KATEGORIYALAR.map((k) => ({ value: k, selected: k === current }));

async function renderForm(res, { errors, form = {}, status = 200 }) {
  const bolimlar = await Report.bolimlar();
  res.status(status).render('report/new', {
    title: 'Muammo yuborish',
    errors,
    form,
    maxFiles: Upload.MAX_FILES,
    bolimlar: bolimlar.map((b) => ({ ...b, selected: String(b.id) === String(form.bolim_id) })),
    kategoriyalar: kategoriyaOptions(form.kategoriya),
  });
}

async function renderShow(req, res, id, { errors, status = 200 } = {}) {
  const me = req.session.user;
  const r = await Report.find(id);
  if (!r) return false;
  const isOwner = r.student_id === me.id;
  const staff = await canRespond(me, r);
  if (!isOwner && !staff) {
    forbidden(res);
    return true;
  }
  const [tarix, fayllar, bolimlar] = await Promise.all([
    Report.history(r.id),
    Report.files(r.id),
    staff ? Report.bolimlar() : [],
  ]);
  res.status(status).render('report/show', {
    title: `Muammo №${r.id}`,
    r,
    errors,
    tarix,
    fayllar: fayllar.map((f) => ({ ...f, isImage: IMAGE_EXT.includes(path.extname(f.fayl_nomi).toLowerCase()) })),
    maxFiles: Upload.MAX_FILES,
    showStudent: !isOwner,
    canRespond: staff,
    canReply: isOwner && r.status === 'qoshimcha_malumot',
    statuslar: XODIM_STATUS.map((value) => ({ value, label: RP_HOLATLAR[value][0] })),
    forwardBolimlar: bolimlar.filter((b) => b.id !== r.bolim_id),
  });
  return true;
}

router.use(requireLogin);

// --- Ro'yxat ---
router.get('/', async (req, res, next) => {
  try {
    const me = req.session.user;
    const status = RP_HOLATLAR[req.query.status] ? req.query.status : null;
    const kategoriya = RP_KATEGORIYALAR.includes(req.query.kategoriya) ? req.query.kategoriya : null;
    const scope = await scopeOf(me);
    const [rows, stats] = await Promise.all([Report.list({ ...scope, status, kategoriya }), Report.stats(scope)]);
    res.render('report/list', {
      title: me.role === 'student' ? 'Mening muammolarim' : 'Muammo va shikoyatlar',
      rows,
      stats,
      status,
      kategoriya,
      statuslar: Object.entries(RP_HOLATLAR).map(([value, [label]]) => ({ value, label, selected: value === status })),
      kategoriyalar: kategoriyaOptions(kategoriya),
      showStudent: me.role !== 'student',
      // Xodimga bo'lim biriktirilmagan bo'lsa, unga hech qanday muammo tushmaydi — buni aytib qo'yamiz
      noBolim: Array.isArray(scope.bolimIds) && scope.bolimIds.length === 0,
    });
  } catch (err) {
    next(err);
  }
});

// --- Yangi muammo ---
router.get('/yangi', requireRole('student'), (req, res, next) => renderForm(res, {}).catch(next));

router.post('/yangi', requireRole('student'), async (req, res, next) => {
  let files = [];
  try {
    try {
      files = await Upload.receive(req, res); // multipart: fayllar saqlanadi, matn maydonlari req.body ga tushadi
    } catch (err) {
      if (err instanceof AppError) return await renderForm(res, { errors: [err.message], form: req.body || {}, status: 400 });
      throw err;
    }

    const b = req.body || {};
    const form = { bolim_id: b.bolim_id, kategoriya: b.kategoriya, mavzu: b.mavzu, matn: b.matn };
    const errors = [];

    const bolimId = num(b.bolim_id);
    const bolimlar = await Report.bolimlar();
    if (!bolimId || !bolimlar.some((x) => x.id === bolimId)) errors.push("Bo'lim tanlanmagan yoki mavjud emas");

    const kategoriya = str(b.kategoriya);
    if (!kategoriya || !RP_KATEGORIYALAR.includes(kategoriya)) errors.push('Kategoriya tanlanmagan');

    const mavzu = str(b.mavzu);
    if (!mavzu) errors.push('Mavzu kiritilmagan');
    else if (mavzu.length < 3) errors.push('Mavzu juda qisqa (kamida 3 belgi)');
    else if (mavzu.length > 255) errors.push('Mavzu 255 belgidan oshmasin');

    const matn = str(b.matn);
    if (!matn) errors.push('Muammo tavsifi kiritilmagan');
    else if (matn.length < 10) errors.push('Tavsif juda qisqa (kamida 10 belgi)');
    else if (matn.length > 5000) errors.push('Tavsif 5000 belgidan oshmasin');

    if (errors.length) {
      Upload.remove(files);
      return await renderForm(res, { errors, form, status: 400 });
    }

    let id;
    try {
      id = await Report.create({ student_id: req.session.user.id, bolim_id: bolimId, kategoriya, mavzu, matn, files });
    } catch (err) {
      Upload.remove(files);
      throw err;
    }
    audit(req, 'report.create', 'report_problem', id, `${kategoriya}: ${mavzu}${files.length ? ` [${files.length} fayl]` : ''}`);
    res.redirect(`/report_problem/${id}`);
  } catch (err) {
    next(err);
  }
});

// --- Bitta murojaat ---
router.get('/:id(\\d+)', async (req, res, next) => {
  try {
    if (!(await renderShow(req, res, req.params.id))) next();
  } catch (err) {
    next(err);
  }
});

// Yuklangan fayl faqat murojaat egasi va murojaat hozir turgan bo'lim xodimiga (yoki adminga) beriladi.
// Fayl id si shu murojaatga tegishliligi tekshiriladi (boshqa murojaat fayliga o'tib ketishdan himoya).
router.get('/:id(\\d+)/fayl/:fid(\\d+)', async (req, res, next) => {
  try {
    const me = req.session.user;
    const r = await Report.find(req.params.id);
    const f = r && (await Report.fileById(req.params.fid));
    if (!r || !f || f.shikoyat_id !== r.id || !Upload.NAME_RE.test(f.fayl_nomi)) return next();
    if (!(r.student_id === me.id || (await canRespond(me, r)))) return forbidden(res);
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(path.join(Upload.UPLOAD_DIR, f.fayl_nomi), { headers: { 'Content-Disposition': 'inline' } }, (err) => {
      if (err && !res.headersSent) next();
    });
  } catch (err) {
    next(err);
  }
});

// --- Xodim javobi: status, izoh, fayl, boshqa bo'limga yo'naltirish ---
router.post('/:id(\\d+)/javob', requireRole(...XODIM_ROLES), async (req, res, next) => {
  const me = req.session.user;
  const id = Number(req.params.id);
  let files = [];
  try {
    const r = await Report.find(id);
    if (!r) return next();
    if (!(await canRespond(me, r))) return forbidden(res);

    files = await Upload.receive(req, res);

    const status = str(req.body.status);
    const forwardBolimId = str(req.body.forward_bolim_id) ? num(req.body.forward_bolim_id) : null;
    if (status && !XODIM_STATUS.includes(status)) throw new AppError("Status noto'g'ri");
    if (str(req.body.forward_bolim_id) && !forwardBolimId) throw new AppError("Bo'lim noto'g'ri");
    const izoh = str(req.body.izoh);
    if (izoh && izoh.length > 5000) throw new AppError('Izoh 5000 belgidan oshmasin');

    const out = await Report.respond(id, { userId: me.id, status, izoh, forwardBolimId, files });
    if (out.forwarded) audit(req, 'report.forward', 'report_problem', id, `${r.bolim_id} -> ${out.bolim_id}`);
    if (out.eski !== out.yangi || (izoh && !out.forwarded) || files.length) {
      audit(req, 'report.status', 'report_problem', id,
        `${out.eski} -> ${out.yangi}${izoh ? ' (izoh bilan)' : ''}${files.length ? ` [${files.length} fayl]` : ''}`);
    }
    res.redirect(`/report_problem/${id}`);
  } catch (err) {
    Upload.remove(files);
    if (err instanceof AppError) {
      return renderShow(req, res, id, { errors: [err.message], status: err.status === 404 ? 404 : 400 }).catch(next);
    }
    next(err);
  }
});

// --- Talaba so'ralgan qo'shimcha ma'lumotni (va fayllarni) yuboradi ---
router.post('/:id(\\d+)/izoh', requireRole('student'), async (req, res, next) => {
  const me = req.session.user;
  const id = Number(req.params.id);
  let files = [];
  try {
    files = await Upload.receive(req, res);
    const matn = str(req.body.matn);
    if (!matn) throw new AppError("Xabar matni bo'sh");
    if (matn.length > 5000) throw new AppError('Xabar 5000 belgidan oshmasin');
    await Report.studentReply(id, me.id, matn, files);
    audit(req, 'report.reply', 'report_problem', id, `Talaba qo'shimcha ma'lumot yubordi${files.length ? ` [${files.length} fayl]` : ''}`);
    res.redirect(`/report_problem/${id}`);
  } catch (err) {
    Upload.remove(files);
    if (err instanceof AppError) {
      return renderShow(req, res, id, { errors: [err.message], status: 400 }).then((ok) => ok || next()).catch(next);
    }
    next(err);
  }
});

module.exports = router;
