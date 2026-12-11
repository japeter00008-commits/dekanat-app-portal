// Ma'lumotnomalar CRUD: /bolimlar, /lavozimlar, /murojaat-turlari  (faqat admin)
const express = require('express');
const Ref = require('../queries/ref');
const { requireRole } = require('../middleware/auth');
const { TURI_NOMI, FORMAT_NOMI } = require('../helpers/hbs');

const router = express.Router();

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
const toOptions = (map) => Object.entries(map).map(([value, label]) => ({ value, label }));
const mark = (options, current) =>
  options.map((o) => ({ ...o, selected: String(o.value) === String(current ?? '') }));

// Jadvaldagi katak qiymatini matnga aylantiradi
function cell(value, type) {
  if (type === 'bool') return value ? 'Faol' : 'Faol emas';
  if (type === 'turi') return TURI_NOMI[value] || value;
  if (type === 'format') return FORMAT_NOMI[value] || value;
  return value === null || value === undefined || value === '' ? '—' : String(value);
}

const entities = [
  {
    path: 'bolimlar',
    title: "Bo'limlar",
    one: "bo'lim",
    q: Ref.bolimlar,
    columns: [
      { key: 'nomi', label: 'Nomi' },
      { key: 'turi', label: 'Turi', type: 'turi' },
      { key: 'parent_nomi', label: "Yuqori bo'lim" },
      { key: 'xona', label: 'Xona' },
      { key: 'xodim_soni', label: 'Xodimlar' },
      { key: 'status', label: 'Holat', type: 'bool' },
    ],
    list: () => Ref.bolimlar.list(),
    async fields(item) {
      const all = await Ref.bolimlar.options();
      return [
        { name: 'nomi', label: 'Nomi', type: 'text', required: true, value: item.nomi },
        { name: 'turi', label: 'Turi', type: 'select', required: true, options: mark(toOptions(TURI_NOMI), item.turi) },
        {
          name: 'parent_id',
          label: "Yuqori bo'lim (kafedra → fakultet)",
          type: 'select',
          options: mark(
            [{ value: '', label: "— yo'q —" }, ...all.filter((b) => b.id !== item.id).map((b) => ({ value: b.id, label: b.nomi }))],
            item.parent_id
          ),
        },
        { name: 'xona', label: 'Xona', type: 'text', value: item.xona },
        { name: 'status', label: 'Faol', type: 'checkbox', checked: item.status },
      ];
    },
    parse(b, id) {
      const d = {
        nomi: str(b.nomi),
        turi: str(b.turi),
        parent_id: num(b.parent_id),
        xona: str(b.xona),
        status: b.status === 'on',
      };
      const errors = [];
      if (!d.nomi) errors.push('Nomi kiritilmagan');
      if (!TURI_NOMI[d.turi]) errors.push("Tur noto'g'ri");
      if (Number.isNaN(d.parent_id)) errors.push("Yuqori bo'lim noto'g'ri");
      if (id && d.parent_id === id) errors.push("Bo'lim o'ziga bo'ysunmaydi");
      return { d, errors };
    },
  },
  {
    path: 'lavozimlar',
    title: 'Lavozimlar',
    one: 'lavozim',
    q: Ref.lavozimlar,
    columns: [
      { key: 'nomi', label: 'Nomi' },
      { key: 'bolim_turi', label: "Bo'lim turi", type: 'turi' },
      { key: 'daraja', label: 'Daraja' },
      { key: 'xodim_soni', label: 'Xodimlar' },
      { key: 'status', label: 'Holat', type: 'bool' },
    ],
    list: () => Ref.lavozimlar.list(),
    async fields(item) {
      return [
        { name: 'nomi', label: 'Nomi', type: 'text', required: true, value: item.nomi },
        {
          name: 'bolim_turi',
          label: "Bo'lim turi",
          type: 'select',
          required: true,
          options: mark(toOptions(TURI_NOMI), item.bolim_turi),
        },
        {
          name: 'daraja',
          label: "Daraja (kichik son = yuqori lavozim, ro'yxatda birinchi chiqadi)",
          type: 'number',
          required: true,
          value: item.daraja ?? 100,
        },
        { name: 'status', label: 'Faol', type: 'checkbox', checked: item.status },
      ];
    },
    parse(b) {
      const d = { nomi: str(b.nomi), bolim_turi: str(b.bolim_turi), daraja: num(b.daraja), status: b.status === 'on' };
      const errors = [];
      if (!d.nomi) errors.push('Nomi kiritilmagan');
      if (!TURI_NOMI[d.bolim_turi]) errors.push("Bo'lim turi noto'g'ri");
      if (d.daraja === null || Number.isNaN(d.daraja) || d.daraja < 0 || d.daraja > 32000) {
        errors.push("Daraja 0 dan 32000 gacha butun son bo'lsin");
      }
      return { d, errors };
    },
  },
  {
    path: 'murojaat-turlari',
    title: 'Murojaat turlari',
    one: 'murojaat turi',
    q: Ref.turlar,
    columns: [
      { key: 'bolim_nomi', label: "Bo'lim" },
      { key: 'nomi', label: 'Nomi' },
      { key: 'format', label: 'Format', type: 'format' },
      { key: 'status', label: 'Holat', type: 'bool' },
    ],
    list: () => Ref.turlar.list(),
    async fields(item) {
      const bolimlar = await Ref.bolimlar.options();
      return [
        {
          name: 'bolim_id',
          label: "Bo'lim",
          type: 'select',
          required: true,
          options: mark(
            [{ value: '', label: '— tanlang —' }, ...bolimlar.map((b) => ({ value: b.id, label: `${b.nomi} (${TURI_NOMI[b.turi]})` }))],
            item.bolim_id
          ),
        },
        { name: 'nomi', label: "Nomi (masalan: Ma'lumotnoma olish)", type: 'text', required: true, value: item.nomi },
        {
          name: 'format',
          label: 'Qabul formati',
          type: 'select',
          required: true,
          options: mark(toOptions(FORMAT_NOMI), item.format || 'ikkalasi'),
        },
        { name: 'status', label: 'Faol', type: 'checkbox', checked: item.status },
      ];
    },
    parse(b) {
      const d = { bolim_id: num(b.bolim_id), nomi: str(b.nomi), format: str(b.format), status: b.status === 'on' };
      const errors = [];
      if (!d.bolim_id || Number.isNaN(d.bolim_id)) errors.push("Bo'lim tanlanmagan");
      if (!d.nomi) errors.push('Nomi kiritilmagan');
      if (!FORMAT_NOMI[d.format]) errors.push("Format noto'g'ri");
      return { d, errors };
    },
  },
];

function dbMessage(err) {
  if (err.code === '23505') return 'Bunday yozuv allaqachon mavjud';
  if (err.code === '23503') return "Bu yozuv boshqa ma'lumotlarga bog'langan. Avval bog'lanishlarni olib tashlang yoki uni faolsizlantiring.";
  return null;
}

for (const cfg of entities) {
  const sub = express.Router();
  const base = `/${cfg.path}`;
  sub.use(requireRole('admin'));

  const renderForm = async (res, { item, isNew, errors, status = 200 }) =>
    res.status(status).render('ref/form', {
      title: `${isNew ? 'Yangi' : 'Tahrirlash:'} ${cfg.one}`,
      cfg,
      base,
      isNew,
      errors,
      id: item.id,
      fields: await cfg.fields(item),
    });

  sub.get('/', async (req, res, next) => {
    try {
      const rows = (await cfg.list()).map((r) => ({
        id: r.id,
        inactive: r.status === false,
        cells: cfg.columns.map((c) => cell(r[c.key], c.type)),
      }));
      res.render('ref/list', { title: cfg.title, cfg, base, rows });
    } catch (err) {
      next(err);
    }
  });

  sub.get('/new', (req, res, next) => renderForm(res, { item: { status: true }, isNew: true }).catch(next));

  sub.post('/', async (req, res, next) => {
    const { d, errors } = cfg.parse(req.body, null);
    try {
      if (errors.length) return await renderForm(res, { item: d, isNew: true, errors, status: 400 });
      await cfg.q.create(d);
      res.redirect(base);
    } catch (err) {
      const msg = dbMessage(err);
      if (!msg) return next(err);
      renderForm(res, { item: d, isNew: true, errors: [msg], status: 400 }).catch(next);
    }
  });

  sub.get('/:id(\\d+)/edit', async (req, res, next) => {
    try {
      const item = await cfg.q.find(req.params.id);
      if (!item) return next();
      await renderForm(res, { item, isNew: false });
    } catch (err) {
      next(err);
    }
  });

  sub.post('/:id(\\d+)', async (req, res, next) => {
    const id = Number(req.params.id);
    const { d, errors } = cfg.parse(req.body, id);
    try {
      if (errors.length) return await renderForm(res, { item: { ...d, id }, isNew: false, errors, status: 400 });
      if (!(await cfg.q.update(id, d))) return next();
      res.redirect(base);
    } catch (err) {
      const msg = dbMessage(err);
      if (!msg) return next(err);
      renderForm(res, { item: { ...d, id }, isNew: false, errors: [msg], status: 400 }).catch(next);
    }
  });

  sub.post('/:id(\\d+)/delete', async (req, res, next) => {
    try {
      await cfg.q.remove(req.params.id);
      res.redirect(base);
    } catch (err) {
      const msg = dbMessage(err);
      if (!msg) return next(err);
      res.status(400).render('error', { title: 'Xato', message: msg });
    }
  });

  router.use(base, sub);
}

module.exports = router;
