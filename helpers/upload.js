// Fayl yuklash (multer): faqat .png, .jpg/.jpeg, .pdf; bir martada 5 tagacha, har biri 5 MB gacha.
// Fayllar uploads/ papkasida tasodifiy nom bilan saqlanadi va faqat avtorizatsiyadan o'tgan
// route orqali beriladi (statik papka sifatida ochilmaydi).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { AppError } = require('./errors');

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads'));
const MAX_BYTES = 5 * 1024 * 1024; // har bir fayl uchun 5 MB
const MAX_FILES = 5;

// kengaytma -> ruxsat etilgan MIME turlari va fayl boshidagi "imzo" (magic bytes)
const ALLOWED = {
  '.png': { mime: ['image/png'], magic: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  '.jpg': { mime: ['image/jpeg'], magic: Buffer.from([0xff, 0xd8, 0xff]) },
  '.jpeg': { mime: ['image/jpeg'], magic: Buffer.from([0xff, 0xd8, 0xff]) },
  '.pdf': { mime: ['application/pdf'], magic: Buffer.from('%PDF') },
};
const NAME_RE = /^[a-f0-9]{32}\.(png|jpe?g|pdf)$/;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) =>
      cb(null, crypto.randomBytes(16).toString('hex') + path.extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: MAX_BYTES, files: MAX_FILES },
  fileFilter: (req, file, cb) => {
    const rule = ALLOWED[path.extname(file.originalname).toLowerCase()];
    if (!rule || !rule.mime.includes(file.mimetype)) {
      return cb(new AppError('Faqat .png, .jpg va .pdf fayllar qabul qilinadi'));
    }
    cb(null, true);
  },
}).array('fayllar', MAX_FILES);

// Fayl haqiqatan e'lon qilingan turdami (kengaytmani almashtirib yuborishdan himoya)
function hasValidSignature(filePath) {
  const rule = ALLOWED[path.extname(filePath).toLowerCase()];
  if (!rule) return false;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(rule.magic.length);
    fs.readSync(fd, buf, 0, buf.length, 0);
    return buf.equals(rule.magic);
  } finally {
    fs.closeSync(fd);
  }
}

// Diskdan o'chiradi: nom ham, nomlar ro'yxati ham, {fayl_nomi} obyektlari ro'yxati ham bo'ladi
function remove(files) {
  for (const f of [].concat(files || [])) {
    const name = typeof f === 'string' ? f : f && (f.fayl_nomi || f.filename);
    if (name && NAME_RE.test(name)) fs.unlink(path.join(UPLOAD_DIR, name), () => {});
  }
}

// Foydalanuvchi yuklagan nomni xavfsiz ko'rsatish uchun tozalaydi
function cleanName(name) {
  const base = path.basename(String(name || 'fayl').replace(/\\/g, '/'));
  return base.replace(/[\u0000-\u001f<>]/g, '').slice(0, 200) || 'fayl';
}

// multipart so'rovni qabul qiladi. Saqlangan fayllar ro'yxatini qaytaradi (bo'lmasa []).
// Noto'g'ri fayl bo'lsa AppError tashlaydi va bu so'rovda yuklangan hamma fayl diskdan o'chiriladi.
function receive(req, res) {
  return new Promise((resolve, reject) => {
    upload(req, res, (err) => {
      const files = Array.isArray(req.files) ? req.files : [];
      if (err) {
        remove(files);
        if (err.code === 'LIMIT_FILE_SIZE') return reject(new AppError(`Har bir fayl ${MAX_BYTES / 1024 / 1024} MB dan oshmasin`));
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
          return reject(new AppError(`Bir vaqtda ${MAX_FILES} tagacha fayl yuklash mumkin`));
        }
        if (err.name === 'MulterError') return reject(new AppError("Fayl yuklashda xatolik: noto'g'ri so'rov"));
        return reject(err);
      }
      if (files.some((f) => !hasValidSignature(f.path))) {
        remove(files);
        return reject(new AppError('Fayl mazmuni kengaytmasiga mos kelmaydi'));
      }
      resolve(
        files.map((f) => ({
          fayl_nomi: f.filename,
          asl_nomi: cleanName(f.originalname),
          mime: f.mimetype,
          hajm: f.size,
        }))
      );
    });
  });
}

module.exports = { receive, remove, UPLOAD_DIR, NAME_RE, MAX_BYTES, MAX_FILES };
