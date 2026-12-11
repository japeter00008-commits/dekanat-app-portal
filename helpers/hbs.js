const KUNLAR = ['', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'];
const ROLLAR = {
  admin: 'Admin',
  student: 'Talaba',
  teacher: "O'qituvchi",
  dekanat: 'Dekanat',
  tyutor: 'Tyutor',
  xodim: 'Xodim',
};

// bolimlar.turi / lavozimlar.bolim_turi
const TURI_NOMI = {
  dekanat: 'Dekanat',
  kafedra: 'Kafedra',
  tyutor: 'Tyutorlar',
  xizmat: "Talabalarga xizmat ko'rsatish bo'limi",
};
// murojaat_turlari.format (murojaatlar.format faqat onlayn | offlayn)
const FORMAT_NOMI = { onlayn: 'Onlayn', offlayn: 'Offlayn', ikkalasi: 'Onlayn va offlayn' };
// murojaatlar.status -> [yozuv, badge klassi]
const HOLATLAR = {
  yangi: ['Yangi', 'info'],
  tasdiqlandi: ['Tasdiqlandi', 'on'],
  bajarildi: ['Bajarildi', 'on'],
  rad_etildi: ['Rad etildi', 'off'],
  bekor_qilindi: ['Bekor qilindi', 'muted'],
  kelmadi: ['Kelmadi', 'off'],
};
const SLOT_HOLAT = { bosh: "Bo'sh", band: 'Band', yopiq: 'Yopiq' };

// Report Problem: murojaat holatlari va kategoriyalar
const RP_HOLATLAR = {
  kutilmoqda: ['Kutilmoqda', 'warn'],
  korib_chiqilmoqda: ["Ko'rib chiqilmoqda", 'info'],
  qoshimcha_malumot: ["Qo'shimcha ma'lumot kutilmoqda", 'warn'],
  hal_qilindi: ['Hal qilindi', 'on'],
  rad_etildi: ['Rad etildi', 'off'],
};
const RP_KATEGORIYALAR = [
  'Kontrakt',
  "O'quv jarayoni",
  'Yotoqxona',
  'IT/Texnik',
  'Stipendiya',
  'Boshqa',
];

// 540 -> "09:00"
function minToTime(m) {
  if (m === null || m === undefined || m === '') return '';
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

// "09:00" -> 540 ; noto'g'ri bo'lsa null
function timeToMin(s) {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(s || '').trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) <= 24 && Number(m[2]) < 60 && v <= 1440 ? v : null;
}

// Postgres time ("09:00:00") yoki daqiqa (540) -> "09:00"
function toHHMM(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'number') return minToTime(v);
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v));
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : String(v);
}

const p2 = (n) => String(n).padStart(2, '0');

// date ('YYYY-MM-DD' yoki Date) -> "09.10.2026"
function fmtDate(v) {
  if (!v) return '—';
  if (typeof v === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  }
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return `${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${d.getFullYear()}`;
}

// timestamp -> "09.10.2026 14:30"
function fmtDateTime(v) {
  if (!v) return '—';
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return `${fmtDate(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

// 'YYYY-MM-DD' -> "Dushanba, 19.10.2026"
function fmtDateDay(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  if (!m) return fmtDate(v);
  const js = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay(); // 0 = yakshanba
  return `${KUNLAR[((js + 6) % 7) + 1]}, ${m[3]}.${m[2]}.${m[1]}`;
}

const helpers = {
  eq: (a, b) => String(a) === String(b),
  // {{#if (isIn status "yangi" "tasdiqlandi")}}
  isIn: (v, ...rest) => rest.slice(0, -1).map(String).includes(String(v)),
  time: toHHMM,
  kun: (n) => KUNLAR[n] || '',
  rol: (r) => ROLLAR[r] || r,
  // {{qabul this}} -> "Dushanba, 09:00–11:00"
  qabul: (o) =>
    o && o.hafta_kuni ? `${KUNLAR[o.hafta_kuni]}, ${toHHMM(o.start_time)}–${toHHMM(o.end_time)}` : '—',
  fio: (o) => [o.familiya, o.ism, o.ochestva].filter(Boolean).join(' '),
  sana: fmtDate,
  sanaKun: fmtDateDay,
  vaqt: fmtDateTime,
  or: (a, b) => (a === null || a === undefined || a === '' ? b : a),
  holatNom: (s) => (HOLATLAR[s] ? HOLATLAR[s][0] : s),
  holatClass: (s) => (HOLATLAR[s] ? HOLATLAR[s][1] : ''),
  rpNom: (s) => (RP_HOLATLAR[s] ? RP_HOLATLAR[s][0] : s),
  rpClass: (s) => (RP_HOLATLAR[s] ? RP_HOLATLAR[s][1] : ''),
  formatNom: (f) => FORMAT_NOMI[f] || f,
  turiNom: (t) => TURI_NOMI[t] || t,
  slotNom: (h) => SLOT_HOLAT[h] || h,
  // 4 -> "★★★★☆"
  stars: (n) => '★'.repeat(Number(n) || 0) + '☆'.repeat(5 - (Number(n) || 0)),
};

module.exports = {
  helpers,
  KUNLAR,
  ROLLAR,
  TURI_NOMI,
  FORMAT_NOMI,
  HOLATLAR,
  RP_HOLATLAR,
  RP_KATEGORIYALAR,
  minToTime,
  timeToMin,
  toHHMM,
};
