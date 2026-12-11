const router = require('express').Router();
const Users = require('../queries/users');
const Qabul = require('../queries/qabul');
const Ref = require('../queries/ref');
const { requireRole } = require('../middleware/auth');
const { AppError } = require('../helpers/errors');
const { audit } = require('../helpers/audit');
const { TURI_NOMI } = require('../helpers/hbs');

const ROLES = ['admin', 'student', 'teacher', 'dekanat', 'tyutor', 'xodim'];
// Bo'lim/lavozim biriktiriladigan va qabul qiladigan rollar
const XODIM_ROLES = ['teacher', 'dekanat', 'tyutor', 'xodim'];

const str = (v) => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};
const num = (v) => {
  const s = str(v);
  if (s === null) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : NaN;
};

// Formadan kelgan ma'lumotni tozalaydi va tekshiradi
function parseForm(body, { isNew }) {
  const d = {
    ism: str(body.ism),
    familiya: str(body.familiya),
    ochestva: str(body.ochestva),
    login: str(body.login),
    parol: str(body.parol),
    role: str(body.role),
    phone: str(body.phone),
    status: body.status === 'on' || body.status === 'true',
    guruh: str(body.guruh),
    kurs: num(body.kurs),
    tg_user: num(body.tg_user),
    guruhlar: str(body.guruhlar),
    bolim_id: num(body.bolim_id),
    lavozim_id: num(body.lavozim_id),
  };
  const errors = [];
  if (!d.ism) errors.push('Ism kiritilmagan');
  if (!d.familiya) errors.push('Familiya kiritilmagan');
  if (!d.login) errors.push('Login kiritilmagan');
  if (isNew && !d.parol) errors.push('Parol kiritilmagan');
  if (d.parol && d.parol.length < 6) errors.push("Parol kamida 6 belgidan iborat bo'lsin");
  if (!ROLES.includes(d.role)) errors.push("Rol noto'g'ri");
  for (const k of ['kurs', 'tg_user', 'bolim_id', 'lavozim_id']) {
    if (Number.isNaN(d[k])) errors.push(`${k}: butun son bo'lishi kerak`);
  }
  if (d.role === 'student' && d.kurs !== null && !(d.kurs >= 1 && d.kurs <= 6)) {
    errors.push("Kurs 1 dan 6 gacha bo'lsin");
  }
  // Xodim roli uchun bo'lim va lavozim majburiy (aks holda unga hech qanday murojaat tushmaydi)
  if (XODIM_ROLES.includes(d.role)) {
    if (isNew && (!d.bolim_id || !d.lavozim_id)) errors.push("Xodim uchun bo'lim va lavozimni tanlang");
    if (!isNew && (!!d.bolim_id !== !!d.lavozim_id)) errors.push("Bo'lim va lavozimni birga tanlang");
  } else {
    d.bolim_id = null;
    d.lavozim_id = null;
  }
  return { d, errors };
}

// Postgres xatolarini tushunarli matnga aylantiradi
function dbError(err) {
  if (err.code === '23505') return 'Bu login band';
  return null;
}

async function renderForm(res, { user, isNew, errors, status = 200 }) {
  const [bolimlar, lavozimlar] = await Promise.all([Ref.bolimlar.options(), Ref.lavozimlar.options()]);
  res.status(status).render('users/form', {
    title: isNew ? 'Yangi foydalanuvchi' : 'Tahrirlash',
    user,
    isNew,
    errors,
    roles: ROLES,
    bolimOptions: bolimlar
      .filter((b) => b.status)
      .map((b) => ({ id: b.id, label: `${b.nomi} (${TURI_NOMI[b.turi]})`, selected: String(b.id) === String(user.bolim_id) })),
    lavozimOptions: lavozimlar.map((l) => ({
      id: l.id,
      label: `${l.nomi} — ${TURI_NOMI[l.bolim_turi]}`,
      selected: String(l.id) === String(user.lavozim_id),
    })),
  });
}

// Foydalanuvchilarni boshqarish — FAQAT administrator (dekanat va boshqa rollar kira olmaydi)
router.use(requireRole('admin'));

router.get('/', async (req, res, next) => {
  try {
    const role = ROLES.includes(req.query.role) ? req.query.role : null;
    const q = str(req.query.q);
    const users = await Users.list({ role, q });
    res.render('users/list', { title: 'Foydalanuvchilar', users, role, q, roles: ROLES });
  } catch (err) {
    next(err);
  }
});

router.get('/new', async (req, res, next) => {
  try {
    await renderForm(res, { user: { status: true, role: req.query.role || 'student' }, isNew: true });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  const { d, errors } = parseForm(req.body, { isNew: true });
  try {
    if (errors.length) return await renderForm(res, { user: d, isNew: true, errors, status: 400 });
    const id = await Users.create(d);
    audit(req, 'user.create', 'users', id, `${d.login} (${d.role})`);
    res.redirect(`/users/${id}`);
  } catch (err) {
    const msg = err instanceof AppError ? err.message : dbError(err);
    if (!msg) return next(err);
    renderForm(res, { user: d, isNew: true, errors: [msg], status: 400 }).catch(next);
  }
});

// Foydalanuvchi sahifasi; xodim bo'lsa bo'limlari va qabul vaqtlari ham ko'rsatiladi
async function showUser(res, id, { errors, status = 200 } = {}) {
  const user = await Users.findById(id);
  if (!user) return false;
  const isXodim = XODIM_ROLES.includes(user.role);
  let extra = {};
  if (isXodim) {
    const [xodimlar, qabullar, bolimlar, lavozimlar] = await Promise.all([
      Users.xodimBolimlar(user.id),
      Qabul.list({ userId: user.id }),
      Ref.bolimlar.options(),
      Ref.lavozimlar.options(),
    ]);
    extra = {
      xodimlar,
      qabullar,
      bolimOptions: bolimlar.filter((b) => b.status).map((b) => ({ id: b.id, label: `${b.nomi} (${TURI_NOMI[b.turi]})` })),
      lavozimOptions: lavozimlar.map((l) => ({ id: l.id, label: `${l.nomi} — ${TURI_NOMI[l.bolim_turi]}` })),
    };
  }
  res.status(status).render('users/show', { title: `${user.familiya} ${user.ism}`, user, isXodim, errors, ...extra });
  return true;
}

router.get('/:id(\\d+)', async (req, res, next) => {
  try {
    if (!(await showUser(res, req.params.id))) next();
  } catch (err) {
    next(err);
  }
});

router.get('/:id(\\d+)/edit', async (req, res, next) => {
  try {
    const user = await Users.findById(req.params.id);
    if (!user) return next();
    await renderForm(res, { user, isNew: false });
  } catch (err) {
    next(err);
  }
});

router.post('/:id(\\d+)', async (req, res, next) => {
  const id = Number(req.params.id);
  const { d, errors } = parseForm(req.body, { isNew: false });
  try {
    // Administrator o'z rolini o'zgartira olmaydi va o'zini bloklay olmaydi (tizimdan chiqib ketmasligi uchun)
    if (id === req.session.user.id && (d.role !== 'admin' || !d.status)) {
      errors.push("O'zingizning rolingizni o'zgartira olmaysiz va o'zingizni bloklay olmaysiz");
    }
    if (errors.length) return await renderForm(res, { user: { ...d, id }, isNew: false, errors, status: 400 });
    const ok = await Users.update(id, d);
    if (!ok) return next();
    audit(req, 'user.update', 'users', id, `${d.login} (${d.role})`);
    res.redirect(`/users/${id}`);
  } catch (err) {
    const msg = err instanceof AppError ? err.message : dbError(err);
    if (!msg) return next(err);
    renderForm(res, { user: { ...d, id }, isNew: false, errors: [msg], status: 400 }).catch(next);
  }
});

router.post('/:id(\\d+)/status', async (req, res, next) => {
  try {
    if (Number(req.params.id) === req.session.user.id && req.body.status !== 'true') {
      return res.status(400).render('error', { title: 'Xato', message: "O'zingizni bloklay olmaysiz." });
    }
    await Users.setStatus(req.params.id, req.body.status === 'true');
    audit(req, 'user.status', 'users', Number(req.params.id), `status=${req.body.status}`);
    res.redirect(req.get('Referer') || '/users');
  } catch (err) {
    next(err);
  }
});

router.post('/:id(\\d+)/delete', async (req, res, next) => {
  try {
    if (Number(req.params.id) === req.session.user.id) {
      return res.status(400).render('error', { title: 'Xato', message: "O'zingizni o'chira olmaysiz." });
    }
    await Users.remove(req.params.id);
    audit(req, 'user.delete', 'users', Number(req.params.id));
    res.redirect('/users');
  } catch (err) {
    if (err.code === '23503') {
      return res.status(400).render('error', {
        title: 'Xato',
        message: "Bu foydalanuvchiga murojaatlar bog'langan, o'chirib bo'lmaydi. Uning bo'limdagi biriktirishini faolsizlantiring yoki foydalanuvchini bloklang.",
      });
    }
    next(err);
  }
});

// --- xodim_bolim: bo'lim va lavozim biriktirish ---

async function xodimAction(req, res, next, fn) {
  try {
    await fn();
    res.redirect(`/users/${req.params.id}`);
  } catch (err) {
    if (err instanceof AppError) return showUser(res, req.params.id, { errors: [err.message], status: 400 }).catch(next);
    if (err.code === '23505') {
      return showUser(res, req.params.id, { errors: ["Bu bo'lim va lavozim allaqachon biriktirilgan"], status: 400 }).catch(next);
    }
    if (err.code === '23503') {
      return showUser(res, req.params.id, {
        errors: ["Bunga murojaatlar bog'langan, o'chirib bo'lmaydi. Faolsizlantiring."],
        status: 400,
      }).catch(next);
    }
    next(err);
  }
}

router.post('/:id(\\d+)/bolim', (req, res, next) =>
  xodimAction(req, res, next, async () => {
    const bolim_id = num(req.body.bolim_id);
    const lavozim_id = num(req.body.lavozim_id);
    if (!bolim_id || !lavozim_id) throw new AppError("Bo'lim va lavozimni tanlang");
    await Users.addXodimBolim(Number(req.params.id), { bolim_id, lavozim_id, asosiy: req.body.asosiy === 'on' });
    audit(req, 'xodim_bolim.add', 'users', Number(req.params.id), `bolim=${bolim_id}, lavozim=${lavozim_id}`);
  })
);

router.post('/:id(\\d+)/bolim/:xb(\\d+)/asosiy', (req, res, next) =>
  xodimAction(req, res, next, () => Users.setAsosiy(Number(req.params.id), Number(req.params.xb)))
);

router.post('/:id(\\d+)/bolim/:xb(\\d+)/status', (req, res, next) =>
  xodimAction(req, res, next, () => Users.toggleXodimBolim(Number(req.params.id), Number(req.params.xb)))
);

router.post('/:id(\\d+)/bolim/:xb(\\d+)/delete', (req, res, next) =>
  xodimAction(req, res, next, () => Users.removeXodimBolim(Number(req.params.id), Number(req.params.xb)))
);

module.exports = router;
