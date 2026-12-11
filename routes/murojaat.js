// Navbat tizimi: talaba bo'lim -> xodim -> format/vaqtni tanlab murojaat qiladi,
// xodim tasdiqlaydi/rad etadi/bajaradi, talaba baho beradi.
const router = require('express').Router();
const M = require('../queries/murojaat');
const Ref = require('../queries/ref');
const Qabul = require('../queries/qabul');
const { requireLogin, requireRole } = require('../middleware/auth');
const { AppError } = require('../helpers/errors');
const { audit } = require('../helpers/audit');
const { HOLATLAR } = require('../helpers/hbs');

const num = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const str = (v) => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};

// try/catch o'rami: AppError foydalanuvchiga xato sahifasida ko'rsatiladi
const h = (fn) => async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (err) {
    if (err instanceof AppError) {
      return res.status(err.status).render('error', { title: 'Xato', message: err.message });
    }
    next(err);
  }
};

const forbidden = (res) =>
  res.status(403).render('error', { title: "Ruxsat yo'q", message: "Bu murojaatga ruxsatingiz yo'q." });

// Slotlarni sanasi bo'yicha guruhlaydi
function groupSlots(slots, selectedId) {
  const map = new Map();
  for (const s of slots) {
    if (!map.has(s.sana)) map.set(s.sana, { date: s.sana, items: [] });
    map.get(s.sana).items.push({ ...s, checked: String(s.id) === String(selectedId) });
  }
  return [...map.values()];
}

// Navbat olish sahifasi: 1) bo'lim  2) xodim  3) tur + format + (offlayn bo'lsa) vaqt
async function renderNew(res, { bolimId, xodimId, oldingi, errors, form = {}, status = 200 }) {
  const base = { title: 'Navbat olish', errors, oldingi, form };

  if (xodimId) {
    const xodim = await M.xodim(xodimId);
    if (!xodim) throw new AppError('Xodim topilmadi yoki faol emas', 404);
    await Qabul.generateSlots({ xodimBolimId: xodimId });
    const [turlar, slots] = await Promise.all([M.turlar(xodim.bolim_id), Qabul.freeSlots(xodimId)]);
    return res.status(status).render('murojaat/new', {
      ...base,
      step3: true,
      xodim,
      turlar: turlar.map((t) => ({ ...t, selected: String(t.id) === String(form.murojaat_turi_id) })),
      kunlar: groupSlots(slots, form.slot_id),
      hasSlots: slots.length > 0,
      formatOnlayn: form.format === 'onlayn',
      formatOflayn: form.format === 'offlayn',
    });
  }

  if (bolimId) {
    const bolim = await Ref.bolimlar.find(bolimId);
    if (!bolim || !bolim.status) throw new AppError("Bo'lim topilmadi", 404);
    return res.status(status).render('murojaat/new', { ...base, step2: true, bolim, xodimlar: await M.xodimlar(bolimId) });
  }

  return res.status(status).render('murojaat/new', { ...base, step1: true, bolimlar: await Ref.bolimlar.forStudents() });
}

// --- Ro'yxat ---

router.get('/', requireLogin, h(async (req, res) => {
  const me = req.session.user;
  const status = HOLATLAR[req.query.status] ? req.query.status : null;
  const filter = me.role === 'student' ? { studentId: me.id } : me.role === 'admin' ? {} : { xodimUserId: me.id };
  const rows = await M.list({ ...filter, status });
  res.render('murojaat/list', {
    title: me.role === 'student' ? 'Mening murojaatlarim' : 'Kelgan murojaatlar',
    rows,
    status,
    statuslar: Object.entries(HOLATLAR).map(([value, [label]]) => ({ value, label, selected: value === status })),
    showStudent: me.role !== 'student',
    showXodim: me.role === 'student' || me.role === 'admin',
  });
}));

// --- Yangi murojaat (talaba) ---

router.get('/new', requireRole('student'), h(async (req, res) => {
  await renderNew(res, {
    bolimId: num(req.query.bolim),
    xodimId: num(req.query.xodim),
    oldingi: num(req.query.oldingi),
  });
}));

router.post('/', requireRole('student'), h(async (req, res) => {
  const me = req.session.user;
  const b = req.body;
  const xodimId = num(b.xodim_bolim_id);
  const oldingi = num(b.oldingi_murojaat_id);
  const form = { murojaat_turi_id: b.murojaat_turi_id, format: b.format, slot_id: b.slot_id, mavzu: b.mavzu };

  const xodim = xodimId ? await M.xodim(xodimId) : null;
  if (!xodim) throw new AppError('Xodim tanlanmagan yoki faol emas');

  const errors = [];
  const tur = (await M.turlar(xodim.bolim_id)).find((t) => String(t.id) === String(b.murojaat_turi_id));
  if (!tur) errors.push('Murojaat turi tanlanmagan');

  const format = b.format;
  if (!['onlayn', 'offlayn'].includes(format)) {
    errors.push('Format tanlanmagan');
  } else if (tur && tur.format !== 'ikkalasi' && tur.format !== format) {
    errors.push(`Bu murojaat turi faqat ${tur.format} qabul qilinadi`);
  }

  const slotId = format === 'offlayn' ? num(b.slot_id) : null;
  if (format === 'offlayn' && !slotId) errors.push("Bo'sh vaqt tanlanmagan");

  const mavzu = str(b.mavzu);
  if (!mavzu) errors.push('Mavzu kiritilmagan');
  else if (mavzu.length > 2000) errors.push('Mavzu 2000 belgidan oshmasin');

  if (oldingi) {
    const old = await M.find(oldingi);
    if (!old || old.student_id !== me.id || old.status !== 'rad_etildi') {
      errors.push("Qayta navbat uchun tanlangan murojaat noto'g'ri");
    }
  }

  if (errors.length) return renderNew(res, { xodimId, oldingi, errors, form, status: 400 });

  try {
    const id = await M.create({
      student_id: me.id,
      xodim_bolim_id: xodimId,
      murojaat_turi_id: tur.id,
      format,
      slot_id: slotId,
      mavzu,
      oldingi_murojaat_id: oldingi,
    });
    audit(req, 'murojaat.create', 'murojaatlar', id, `${tur.nomi} (${format})`);
    res.redirect(`/murojaat/${id}`);
  } catch (err) {
    // 23505: bir vaqtda boshqa talaba shu slotni olib ulgurgan
    if (err instanceof AppError || err.code === '23505') {
      const msg = err.code === '23505' ? 'Bu vaqt hozirgina band qilindi. Boshqasini tanlang.' : err.message;
      return renderNew(res, { xodimId, oldingi, errors: [msg], form: { ...form, slot_id: null }, status: 409 });
    }
    throw err;
  }
}));

// --- Bitta murojaat ---

router.get('/:id(\\d+)', requireLogin, h(async (req, res, next) => {
  const m = await M.find(req.params.id);
  if (!m) return next();
  const me = req.session.user;
  const isStudent = m.student_id === me.id;
  const isXodim = m.xodim_user_id === me.id;
  const isAdmin = me.role === 'admin';
  if (!(isStudent || isXodim || isAdmin)) return forbidden(res);

  const canAct = isXodim || isAdmin;
  const open = ['yangi', 'tasdiqlandi'].includes(m.status);
  const [tarix, xabarlar, fikr] = await Promise.all([M.history(m.id), M.messages(m.id), M.feedback(m.id)]);

  res.render('murojaat/show', {
    title: `Murojaat №${m.id}`,
    m,
    tarix,
    xabarlar: xabarlar.map((x) => ({ ...x, mine: x.user_id === me.id })),
    fikr,
    showStudent: !isStudent,
    canConfirm: canAct && m.status === 'yangi',
    canFinish: canAct && m.status === 'tasdiqlandi',
    canReject: canAct && open,
    canNoShow: canAct && m.status === 'tasdiqlandi' && m.format === 'offlayn',
    canCancel: isStudent && open,
    canMessage: m.format === 'onlayn' && open && (isStudent || canAct),
    canFeedback: isStudent && m.status === 'bajarildi' && !fikr,
    canRequeue: isStudent && m.status === 'rad_etildi',
  });
}));

router.post('/:id(\\d+)/status', requireLogin, h(async (req, res, next) => {
  const m = await M.find(req.params.id);
  if (!m) return next();
  const me = req.session.user;
  const holat = String(req.body.holat || '');

  let by;
  if (holat === 'bekor_qilindi') {
    if (m.student_id !== me.id) return forbidden(res);
    by = 'student';
  } else {
    if (!(m.xodim_user_id === me.id || me.role === 'admin')) return forbidden(res);
    by = 'xodim';
  }
  await M.changeStatus(m.id, holat, { by, actorId: me.id, sabab: req.body.sabab });
  audit(req, 'murojaat.status', 'murojaatlar', m.id, `${m.status} -> ${holat}`);
  res.redirect(`/murojaat/${m.id}`);
}));

router.post('/:id(\\d+)/xabar', requireLogin, h(async (req, res, next) => {
  const m = await M.find(req.params.id);
  if (!m) return next();
  const me = req.session.user;
  if (!(m.student_id === me.id || m.xodim_user_id === me.id || me.role === 'admin')) return forbidden(res);

  const matn = str(req.body.matn);
  if (!matn) throw new AppError("Xabar matni bo'sh");
  if (matn.length > 4000) throw new AppError('Xabar juda uzun');
  const fayl = str(req.body.fayl_url);
  if (fayl && !/^https?:\/\/\S+$/i.test(fayl)) throw new AppError('Fayl havolasi http:// yoki https:// bilan boshlansin');

  await M.addMessage(m, me.id, matn, fayl);
  res.redirect(`/murojaat/${m.id}#yozishma`);
}));

router.post('/:id(\\d+)/fikr', requireLogin, h(async (req, res, next) => {
  const m = await M.find(req.params.id);
  if (!m) return next();
  const me = req.session.user;
  if (m.student_id !== me.id) return forbidden(res);

  const baho = Number(req.body.baho);
  if (!Number.isInteger(baho) || baho < 1 || baho > 5) throw new AppError("Baho 1 dan 5 gacha bo'lsin");
  await M.addFeedback(m, {
    baho,
    muammo_hal_boldi: req.body.muammo_hal_boldi === 'on',
    izoh: str(req.body.izoh),
  });
  res.redirect(`/murojaat/${m.id}`);
}));

module.exports = router;
