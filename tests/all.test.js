// Ishga tushirish: npm test
// Soxta DB bilan butun ilovani sinaydi: rollar/ruxsatlar, CSRF, sessiya, Report Problem oqimi, fayllar, IDOR, navbat tizimi.
const fs = require('fs');
const T = require('./harness');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
const PDF = Buffer.from('%PDF-1.4\n');
const N1 = '0123456789abcdef0123456789abcdef.png';
const N2 = 'abcdef0123456789abcdef0123456789.pdf';
const mf = (name, original, mimetype) => ({ filename: name, path: `${T.UPLOAD_DIR}/${name}`, originalname: original, mimetype, size: 8 });
const count = (re) => T.calls.filter((c) => re.test(c.sql)).length;

(async () => {
  await T.ready();
  const { get, req, login, check, st, users } = T;
  let r;

  console.log('== CSRF');
  r = await T.raw('POST', '/login', { body: { login: 'stu', parol: 'secret1' } });
  check('tokensiz POST rad etiladi (403)', r.status === 403, r.status);
  const s = await login('stu');
  r = await T.raw('POST', '/murojaat/5/status', { cookie: s, body: { holat: 'bekor_qilindi', _csrf: 'noto\'g\'ri' } });
  check("noto'g'ri token bilan POST rad etiladi (403)", r.status === 403, r.status);

  const cookies = { stu: s, stu2: await login('stu2'), tea: await login('tea'), adm: await login('adm'), tyu: await login('tyu'), xod: await login('xod'), dek: await login('dek') };

  console.log('== ROLLAR: faqat admin boshqaradigan sahifalar');
  const adminOnly = ['/users', '/users/new', '/bolimlar', '/lavozimlar', '/murojaat-turlari', '/hisobot', '/audit'];
  for (const who of ['stu', 'tea', 'tyu', 'xod', 'dek']) {
    for (const url of adminOnly) {
      r = await req('GET', url, { cookie: cookies[who] });
      check(`${who} ${url} -> 403`, r.status === 403, r.status);
    }
  }
  for (const url of adminOnly) await get(`admin ${url}`, url, cookies.adm, 200);
  r = await req('POST', '/bolimlar', { cookie: cookies.dek, body: { nomi: 'X', turi: 'kafedra', status: 'on' } });
  check('dekanat bo\'lim yarata olmaydi (403)', r.status === 403, r.status);
  r = await req('POST', '/users', { cookie: cookies.dek, body: { ism: 'a', familiya: 'b', login: 'c', parol: 'secret1', role: 'admin', status: 'on' } });
  check('dekanat admin user yarata olmaydi (403)', r.status === 403, r.status);
  r = await req('POST', '/users/10/delete', { cookie: cookies.tea });
  check("o'qituvchi user o'chira olmaydi (403)", r.status === 403, r.status);
  r = await get('dekanat menyusi', '/', cookies.dek, 200);
  check('dekanat menyusida "Foydalanuvchilar" yo\'q', !r.body.includes('href="/users"') && !r.body.includes('href="/audit"'));
  r = await get('admin menyusi', '/', cookies.adm, 200, ['href="/users"', 'href="/audit"']);

  console.log('== Qabul jadvali: xodim faqat o\'zinikini boshqaradi');
  await get('dekanat qabul', '/qabul', cookies.dek, 200, ['Qabul vaqtlarim']);
  check('dekanat uchun faqat o\'z jadvali so\'raladi', st.qabulUser === 50, st.qabulUser);
  await get('admin qabul', '/qabul', cookies.adm, 200, ['Qabul vaqtlari']);
  check('admin uchun hammasi so\'raladi', st.qabulUser === null, st.qabulUser);
  await get('talaba qabul', '/qabul', cookies.stu, 403);
  await get('dekanat boshqa odamning murojaati (navbat) -> 403', '/murojaat/5', cookies.dek, 403);
  await get('admin navbat murojaati', '/murojaat/5', cookies.adm, 200);

  console.log('== REPORT PROBLEM: talaba yuboradi (2 fayl bilan)');
  await get('talaba formasi', '/report_problem/yangi', cookies.stu, 200, ['multiple', 'enctype="multipart/form-data"', '_csrf=', 'Dekanat']);
  await get('xodim forma ocha olmaydi', '/report_problem/yangi', cookies.tea, 403);
  const body = { bolim_id: 4, kategoriya: 'Kontrakt', mavzu: 'Tolov muammosi', matn: 'Batafsil tavsif muammo haqida' };
  T.writeUpload(N1, PNG);
  T.writeUpload(N2, PDF);
  global.__files = [mf(N1, 'skrin.png', 'image/png'), mf(N2, 'hujjat.pdf', 'application/pdf')];
  r = await req('POST', '/report_problem/yangi', { cookie: cookies.stu, body });
  check('2 fayl bilan yuborildi -> /report_problem/55', r.status === 302 && r.headers.location === '/report_problem/55', r.status + r.body.slice(0, 200));
  check('ikkala fayl bazaga yozildi', count(/^INSERT INTO report_problem_fayllar/) === 2);
  check('bo\'lim xodimlariga bildirishnoma ketdi (2 ta)', count(/^INSERT INTO bildirishnomalar/) === 2, count(/^INSERT INTO bildirishnomalar/));
  check('audit yozildi', count(/^INSERT INTO audit_log/) >= 1);
  global.__files = [];
  r = await req('POST', '/report_problem/yangi', { cookie: cookies.stu, body });
  check('faylsiz ham yuboriladi', r.status === 302, r.status);
  for (const [name, patch, msg] of [
    ['bo\'sh mavzu', { mavzu: ' ' }, 'Mavzu kiritilmagan'],
    ['qisqa tavsif', { matn: 'qisqa' }, 'juda qisqa'],
    ['noto\'g\'ri kategoriya', { kategoriya: 'Hack' }, 'Kategoriya tanlanmagan'],
    ['mavjud bo\'lmagan bo\'lim', { bolim_id: 999 }, 'mavjud emas'],
    ['uzun mavzu', { mavzu: 'x'.repeat(300) }, '255'],
  ]) {
    r = await req('POST', '/report_problem/yangi', { cookie: cookies.stu, body: { ...body, ...patch } });
    check(`validatsiya: ${name}`, r.status === 400 && r.body.includes(msg), r.status);
  }
  global.__multerErr = Object.assign(new Error('x'), { name: 'MulterError', code: 'LIMIT_FILE_SIZE' });
  r = await req('POST', '/report_problem/yangi', { cookie: cookies.stu, body });
  check('katta fayl -> 400', r.status === 400 && r.body.includes('MB'), r.status);
  global.__multerErr = Object.assign(new Error('x'), { name: 'MulterError', code: 'LIMIT_FILE_COUNT' });
  r = await req('POST', '/report_problem/yangi', { cookie: cookies.stu, body });
  check('juda ko\'p fayl -> 400', r.status === 400 && r.body.includes('tagacha'), r.status);
  global.__multerErr = undefined;
  const BAD = 'ffffffffffffffffffffffffffffffff.png';
  T.writeUpload(BAD, Buffer.from('bu rasm emas'));
  global.__files = [mf(BAD, 'soxta.png', 'image/png')];
  r = await req('POST', '/report_problem/yangi', { cookie: cookies.stu, body });
  await new Promise((res) => setTimeout(res, 50));
  check('soxta png (imzo mos emas) -> 400 va diskdan o\'chadi', r.status === 400 && !fs.existsSync(`${T.UPLOAD_DIR}/${BAD}`), r.status);
  global.__files = [];

  console.log('== REPORT PROBLEM: kim ko\'radi (IDOR)');
  await get('egasi ko\'radi', '/report_problem/55', cookies.stu, 200, ['Muammo №55', 'Javoblar tarixi']);
  await get('boshqa talaba ko\'ra olmaydi', '/report_problem/55', cookies.stu2, 403);
  await get('shu bo\'lim xodimi (o\'qituvchi)', '/report_problem/55', cookies.tea, 200, ['Javob berish']);
  await get('shu bo\'lim dekanati', '/report_problem/55', cookies.dek, 200, ['Javob berish', 'Valiyev Ali']);
  await get('shu bo\'lim tyutori', '/report_problem/55', cookies.tyu, 200);
  await get('bo\'limsiz xodim ko\'ra olmaydi', '/report_problem/55', cookies.xod, 403);
  await get('admin ko\'radi', '/report_problem/55', cookies.adm, 200);
  r = await get('bo\'limsiz xodim ro\'yxati — ogohlantirish', '/report_problem', cookies.xod, 200, ["Sizga hali bo'lim biriktirilmagan"]);
  await get('dekanat ro\'yxati', '/report_problem', cookies.dek, 200, ['Tolov muammosi']);
  r = await req('POST', '/report_problem/55/javob', { cookie: cookies.stu, body: { status: 'hal_qilindi' } });
  check('talaba javob bera olmaydi (403)', r.status === 403, r.status);
  r = await req('POST', '/report_problem/55/javob', { cookie: cookies.xod, body: { status: 'hal_qilindi' } });
  check('bo\'limsiz xodim javob bera olmaydi (403)', r.status === 403, r.status);

  console.log('== REPORT PROBLEM: fayllarga kirish');
  st.files = [
    { id: 1, shikoyat_id: 55, fayl_nomi: N1, asl_nomi: 'skrin.png', created_at: new Date(), yuklagan: 'Valiyev Ali' },
    { id: 2, shikoyat_id: 99, fayl_nomi: N2, asl_nomi: 'boshqa.pdf', created_at: new Date(), yuklagan: 'Boshqa' },
    { id: 3, shikoyat_id: 55, fayl_nomi: '../../etc/passwd', asl_nomi: 'x', created_at: new Date(), yuklagan: 'X' },
  ];
  r = await get('egasi faylni oladi', '/report_problem/55/fayl/1', cookies.stu, 200);
  check('nosniff sarlavhasi', r.headers['x-content-type-options'] === 'nosniff');
  check('Content-Type image/png', /image\/png/.test(r.headers['content-type']), r.headers['content-type']);
  await get('xodim faylni oladi', '/report_problem/55/fayl/1', cookies.tea, 200);
  await get('boshqa talaba faylni ola olmaydi', '/report_problem/55/fayl/1', cookies.stu2, 403);
  await get('bo\'limsiz xodim faylni ola olmaydi', '/report_problem/55/fayl/1', cookies.xod, 403);
  await get('boshqa murojaat fayli (IDOR) -> 404', '/report_problem/55/fayl/2', cookies.stu, 404);
  await get('path traversal nomi -> 404', '/report_problem/55/fayl/3', cookies.stu, 404);
  await get('mavjud bo\'lmagan fayl -> 404', '/report_problem/55/fayl/77', cookies.stu, 404);
  await get('murojaat sahifasida ilovalar ro\'yxati', '/report_problem/55', cookies.stu, 200, ['skrin.png', '/report_problem/55/fayl/1']);
  st.files = [];

  console.log('== REPORT PROBLEM: xodim javobi va yo\'naltirish');
  const before = count(/^INSERT INTO bildirishnomalar/);
  r = await req('POST', '/report_problem/55/javob', { cookie: cookies.dek, body: { status: 'korib_chiqilmoqda', izoh: "Ko'rilmoqda" } });
  check('status o\'zgartirildi', r.status === 302, r.status);
  check('talabaga bildirishnoma ketdi', count(/^INSERT INTO bildirishnomalar/) === before + 1);
  r = await req('POST', '/report_problem/55/javob', { cookie: cookies.dek, body: { status: 'rad_etildi', izoh: '' } });
  check('sababsiz rad etish -> 400', r.status === 400 && r.body.includes('sababini'), r.status);
  r = await req('POST', '/report_problem/55/javob', { cookie: cookies.dek, body: { status: 'rad_etildi', izoh: 'Asossiz' } });
  check('sabab bilan rad etish', r.status === 302, r.status);
  r = await req('POST', '/report_problem/55/javob', { cookie: cookies.dek, body: { status: 'kutilmoqda' } });
  check('"kutilmoqda"ga qaytarib bo\'lmaydi (400)', r.status === 400, r.status);
  r = await req('POST', '/report_problem/55/javob', { cookie: cookies.dek, body: {} });
  check('hech narsa o\'zgarmasa -> 400', r.status === 400, r.status);
  r = await req('POST', '/report_problem/55/javob', { cookie: cookies.dek, body: { forward_bolim_id: '4' } });
  check('o\'sha bo\'limga yo\'naltirib bo\'lmaydi (400)', r.status === 400, r.status);
  const b2 = count(/^INSERT INTO bildirishnomalar/);
  r = await req('POST', '/report_problem/55/javob', { cookie: cookies.dek, body: { forward_bolim_id: '5', izoh: 'Kafedraga' } });
  check('boshqa bo\'limga yo\'naltirildi', r.status === 302, r.status + r.body.slice(0, 200));
  check('yo\'naltirishda audit yozildi', T.calls.some((c) => /^INSERT INTO audit_log/.test(c.sql) && c.p[1] === 'report.forward'));
  check('talabaga ham yangi bo\'limga ham bildirishnoma', count(/^INSERT INTO bildirishnomalar/) >= b2 + 1);
  // faqat fayl biriktirish
  global.__files = [mf(N1, 'javob.png', 'image/png')];
  r = await req('POST', '/report_problem/55/javob', { cookie: cookies.dek, body: {} });
  check('faqat fayl biriktirish mumkin', r.status === 302, r.status);
  global.__files = [];
  // yo'naltirilgandan keyin eski bo'lim xodimi ko'ra olmaydi
  st.rpBolim = 5;
  await get('yo\'naltirilgach dekanat ko\'ra olmaydi', '/report_problem/55', cookies.dek, 403);
  await get('admin hamon ko\'radi', '/report_problem/55', cookies.adm, 200);
  st.rpBolim = 4;
  // talaba qo'shimcha ma'lumot yuboradi
  st.rp = 'qoshimcha_malumot';
  await get('talaba javob formasini ko\'radi', '/report_problem/55', cookies.stu, 200, ['/report_problem/55/izoh']);
  r = await req('POST', '/report_problem/55/izoh', { cookie: cookies.stu, body: { matn: 'Mana hujjat' } });
  check('talaba qo\'shimcha ma\'lumot yubordi', r.status === 302, r.status);
  r = await req('POST', '/report_problem/55/izoh', { cookie: cookies.stu, body: { matn: '' } });
  check('bo\'sh javob -> 400', r.status === 400, r.status);
  r = await req('POST', '/report_problem/55/izoh', { cookie: cookies.stu2, body: { matn: 'Boshqa talaba' } });
  check('boshqa talaba javob yubora olmaydi (404)', r.status === 404 || r.status === 403, r.status);
  st.rp = 'kutilmoqda';
  r = await req('POST', '/bildirishnomalar/1/och', { cookie: cookies.stu });
  check('bildirishnoma muammo sahifasiga olib boradi', r.headers.location === '/report_problem/55', r.headers.location);

  console.log('== SESSIYA: bloklash va rol o\'zgarishi darhol kuchga kiradi');
  const tmpCookie = await login('tea');
  users.tea.status = false;
  r = await req('GET', '/', { cookie: tmpCookie });
  check('bloklangan foydalanuvchi darhol chiqariladi', r.status === 302 && r.headers.location === '/login', r.status);
  users.tea.status = true;
  const demoted = await login('dek');
  users.dek.role = 'student';
  r = await req('GET', '/users', { cookie: demoted });
  check('roli tushirilgan foydalanuvchi admin sahifaga kira olmaydi', r.status === 403, r.status);
  await get('endi u talaba sifatida ishlaydi', '/report_problem/yangi', demoted, 200);
  users.dek.role = 'dekanat';

  console.log('== KIRISH: parol tanlashdan himoya');
  let last;
  for (let i = 0; i < 9; i++) {
    const page = await T.raw('GET', '/login');
    last = await T.raw('POST', '/login', { cookie: page.headers['set-cookie'][0].split(';')[0], body: { login: 'ghost', parol: 'xato', _csrf: T.tok(page.body) } });
  }
  check('8 ta xato urinishdan keyin 429', last.status === 429, last.status);
  await login('stu');
  check('boshqa login ta\'sirlanmaydi', true);

  console.log('== FOYDALANUVCHI YARATISH: bo\'lim va lavozim');
  await get('yangi xodim formasi (bo\'lim/lavozim tanlash)', '/users/new?role=dekanat', cookies.adm, 200, ['name="bolim_id"', 'name="lavozim_id"', 'required']);
  await get('xodim sahifasi', '/users/20', cookies.adm, 200, ["Bo'limlar va lavozimlar"]);
  await get('tahrirlash formasi', '/users/20/edit', cookies.adm, 200, ['name="bolim_id"']);
  const u = { ism: 'Yangi', familiya: 'Xodim', login: 'yangi', parol: 'secret1', status: 'on' };
  r = await req('POST', '/users', { cookie: cookies.adm, body: { ...u, role: 'dekanat' } });
  check('xodim bo\'limsiz yaratilmaydi (400)', r.status === 400 && r.body.includes('bo&#x27;lim'), r.status);
  r = await req('POST', '/users', { cookie: cookies.adm, body: { ...u, role: 'dekanat', bolim_id: 4, lavozim_id: 1 } });
  check('bo\'lim va lavozim bilan yaratildi', r.status === 302, r.status + r.body.slice(0, 200));
  check('xodim_bolim yozuvi yaratildi', count(/^INSERT INTO xodim_bolim/) >= 1);
  r = await req('POST', '/users', { cookie: cookies.adm, body: { ...u, role: 'dekanat', bolim_id: 4, lavozim_id: 2 } });
  check('lavozim bo\'lim turiga mos bo\'lmasa (400)', r.status === 400 && r.body.includes('mos emas'), r.status);
  r = await req('POST', '/users', { cookie: cookies.adm, body: { ...u, role: 'student' } });
  check('talaba bo\'limsiz yaratiladi', r.status === 302, r.status);
  r = await req('POST', '/users/1', { cookie: cookies.adm, body: { ...u, login: 'adm', role: 'dekanat', bolim_id: 4, lavozim_id: 1 } });
  check('admin o\'z rolini o\'zgartira olmaydi (400)', r.status === 400, r.status);
  r = await req('POST', '/users/1/status', { cookie: cookies.adm, body: { status: 'false' } });
  check('admin o\'zini bloklay olmaydi (400)', r.status === 400, r.status);

  console.log('== NAVBAT TIZIMI (regressiya)');
  await get('3-qadam', '/murojaat/new?bolim=4&xodim=7', cookies.stu, 200, ['Dushanba, 19.10.2026', 'name="slot_id"']);
  r = await req('POST', '/murojaat', { cookie: cookies.stu, body: { xodim_bolim_id: 7, murojaat_turi_id: 3, format: 'offlayn', slot_id: 99, mavzu: 'Spravka' } });
  check('offlayn navbat olindi', r.status === 302 && r.headers.location === '/murojaat/77', r.status);
  r = await req('POST', '/murojaat', { cookie: cookies.stu, body: { xodim_bolim_id: 7, murojaat_turi_id: 3, format: 'offlayn', slot_id: 555, mavzu: 'x' } });
  check('band slot -> 409', r.status === 409, r.status);
  r = await req('POST', '/murojaat/5/status', { cookie: cookies.tea, body: { holat: 'tasdiqlandi' } });
  check('xodim tasdiqladi', r.status === 302, r.status);
  r = await req('POST', '/murojaat/5/status', { cookie: cookies.stu, body: { holat: 'tasdiqlandi' } });
  check('talaba tasdiqlay olmaydi (403)', r.status === 403, r.status);
  st.m = 'tasdiqlandi';
  r = await req('POST', '/murojaat/5/status', { cookie: cookies.tea, body: { holat: 'rad_etildi', sabab: 'Kasal' } });
  check('rad etildi va slot yopildi', r.status === 302 && T.calls.some((c) => c.sql.includes("SET holat = 'yopiq'")), r.status);
  r = await req('POST', '/murojaat/5/status', { cookie: cookies.stu, body: { holat: 'bekor_qilindi' } });
  check('talaba bekor qildi va slot bo\'shadi', r.status === 302 && T.calls.some((c) => c.sql.includes("SET holat = 'bosh'")), r.status);
  st.m = 'yangi';

  const { fails, passed } = T.summary();
  console.log(fails ? `\n${fails} ta xato, ${passed} ta o'tdi` : `\nHAMMASI O'TDI (${passed} ta tekshiruv)`);
  T.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(2);
});
