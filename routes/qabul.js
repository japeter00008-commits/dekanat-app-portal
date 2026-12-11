// Xodimning haftalik qabul jadvali (qabul_vaqti) va slotlarni yaratish
const router = require('express').Router();
const Qabul = require('../queries/qabul');
const { requireRole } = require('../middleware/auth');
const { timeToMin, toHHMM, KUNLAR } = require('../helpers/hbs');

const kunlar = KUNLAR.slice(1).map((nom, i) => ({ id: i + 1, nom }));
const SLOT_KUNLAR = 14;

// faqat admin hammaning jadvalini boshqaradi; dekanat, o'qituvchi, tyutor, xodim — faqat o'zining
const canAll = (me) => me.role === 'admin';
const scope = (me) => ({ userId: canAll(me) ? null : me.id });

function parseForm(body) {
  const d = {
    xodim_bolim_id: Number(body.xodim_bolim_id),
    hafta_kuni: Number(body.hafta_kuni),
    start_time: String(body.start_time || '').trim(),
    end_time: String(body.end_time || '').trim(),
    slot_min: Number(body.slot_min),
    xona: String(body.xona || '').trim() || null,
    status: body.status === 'on' || body.status === 'true',
  };
  const errors = [];
  const s = timeToMin(d.start_time);
  const e = timeToMin(d.end_time);
  if (!Number.isSafeInteger(d.xodim_bolim_id) || d.xodim_bolim_id < 1) errors.push('Xodim tanlanmagan');
  if (s === null) errors.push("Boshlanish vaqti noto'g'ri");
  if (e === null) errors.push("Tugash vaqti noto'g'ri");
  if (s !== null && e !== null && e <= s) errors.push("Tugash vaqti boshlanishdan keyin bo'lishi kerak");
  if (!(d.hafta_kuni >= 1 && d.hafta_kuni <= 7)) errors.push('Hafta kuni tanlanmagan');
  if (!Number.isInteger(d.slot_min) || d.slot_min < 5 || d.slot_min > 240) {
    errors.push("Qabul davomiyligi 5 dan 240 daqiqagacha bo'lsin");
  } else if (s !== null && e !== null && e > s && e - s < d.slot_min) {
    errors.push("Qabul oralig'i bitta slotdan qisqa");
  }
  if (d.xona && d.xona.length > 50) errors.push('Xona nomi juda uzun');
  return { d, errors };
}

async function form(res, me, o, status = 200) {
  const xodimlar = await Qabul.xodimOptions(scope(me));
  const item = o.item || {};
  const options = xodimlar.map((x) => ({
    ...x,
    selected: String(x.id) === String(item.xodim_bolim_id) || (xodimlar.length === 1 && !item.xodim_bolim_id),
  }));
  res.status(status).render('qabul/form', {
    title: 'Qabul vaqti',
    kunlar,
    xodimlar: options,
    ...o,
    item: { ...item, start_time: toHHMM(item.start_time), end_time: toHHMM(item.end_time) },
  });
}

// Ega bo'lmagan xodim boshqa birovning jadvaliga tegmasin
async function ownsXodim(me, xodimBolimId) {
  if (canAll(me)) return true;
  return (await Qabul.xodimOptions({ userId: me.id })).some((x) => x.id === xodimBolimId);
}
async function ownsQabul(me, id) {
  const q = await Qabul.findById(id);
  return q && (canAll(me) || q.owner_id === me.id) ? q : null;
}

const dbMsg = (err) => {
  if (err.code === '23505') return 'Bu xodim uchun shu vaqt allaqachon mavjud';
  if (err.code === '23514') return "Vaqt yoki davomiylik noto'g'ri";
  return null;
};

router.use(requireRole('admin', 'dekanat', 'teacher', 'tyutor', 'xodim'));

router.get('/', async (req, res, next) => {
  try {
    const me = req.session.user;
    const yaratildi = req.query.yaratildi !== undefined ? Number(req.query.yaratildi) : null;
    res.render('qabul/list', {
      title: canAll(me) ? 'Qabul vaqtlari' : 'Qabul vaqtlarim',
      qabullar: await Qabul.list(scope(me)),
      showXodim: canAll(me),
      slotKunlar: SLOT_KUNLAR,
      yaratildi: Number.isInteger(yaratildi) ? yaratildi : null,
    });
  } catch (err) {
    next(err);
  }
});

// Haftalik jadvaldan keyingi 14 kunlik slotlarni yaratadi
router.post('/slotlar', async (req, res, next) => {
  try {
    const me = req.session.user;
    let n = 0;
    if (canAll(me)) {
      n = await Qabul.generateSlots({ days: SLOT_KUNLAR });
    } else {
      for (const x of await Qabul.xodimOptions({ userId: me.id })) {
        n += await Qabul.generateSlots({ days: SLOT_KUNLAR, xodimBolimId: x.id });
      }
    }
    res.redirect(`/qabul?yaratildi=${n}`);
  } catch (err) {
    next(err);
  }
});

router.get('/new', async (req, res, next) => {
  try {
    await form(res, req.session.user, { item: { slot_min: 15, status: true }, isNew: true });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  const me = req.session.user;
  const { d, errors } = parseForm(req.body);
  try {
    if (!errors.length && !(await ownsXodim(me, d.xodim_bolim_id))) errors.push("Bu xodim uchun ruxsat yo'q");
    if (errors.length) return await form(res, me, { item: d, isNew: true, errors }, 400);
    await Qabul.create(d);
    res.redirect('/qabul');
  } catch (err) {
    const msg = dbMsg(err);
    if (!msg) return next(err);
    form(res, me, { item: d, isNew: true, errors: [msg] }, 400).catch(next);
  }
});

router.get('/:id(\\d+)/edit', async (req, res, next) => {
  try {
    const item = await ownsQabul(req.session.user, req.params.id);
    if (!item) return next();
    await form(res, req.session.user, { item, isNew: false });
  } catch (err) {
    next(err);
  }
});

router.post('/:id(\\d+)', async (req, res, next) => {
  const me = req.session.user;
  const id = Number(req.params.id);
  const { d, errors } = parseForm(req.body);
  try {
    if (!(await ownsQabul(me, id))) return next();
    if (!errors.length && !(await ownsXodim(me, d.xodim_bolim_id))) errors.push("Bu xodim uchun ruxsat yo'q");
    if (errors.length) return await form(res, me, { item: { ...d, id }, isNew: false, errors }, 400);
    if (!(await Qabul.update(id, d))) return next();
    res.redirect('/qabul');
  } catch (err) {
    const msg = dbMsg(err);
    if (!msg) return next(err);
    form(res, me, { item: { ...d, id }, isNew: false, errors: [msg] }, 400).catch(next);
  }
});

router.post('/:id(\\d+)/delete', async (req, res, next) => {
  try {
    if (!(await ownsQabul(req.session.user, req.params.id))) return next();
    await Qabul.remove(req.params.id);
    res.redirect('/qabul');
  } catch (err) {
    if (err.code === '23503') {
      return res.status(400).render('error', {
        title: 'Xato',
        message: "Bu vaqtga murojaatlar bog'langan, o'chirib bo'lmaydi. Uni faolsizlantiring.",
      });
    }
    next(err);
  }
});

module.exports = router;
