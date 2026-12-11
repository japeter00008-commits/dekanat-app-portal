// Testlar uchun: soxta DB (haqiqiy Postgres kerak emas) + soxta multer bilan butun Express ilovani ishga tushiradi.
// Bu route, ruxsatlar, shablonlar va oqim mantig'ini tekshiradi. SQL matnini tekshirmaydi.
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const Module = require('module');

const root = path.resolve(__dirname, '..');
process.env.PORT = '0';
process.env.SESSION_SECRET = 'test';
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dekanat-uploads-'));

// multer -> stub
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'multer') return path.join(__dirname, 'stubs', 'multer.js');
  return origResolve.call(this, request, ...rest);
};

const bcrypt = require(path.join(root, 'node_modules', 'bcryptjs'));
const HASH = bcrypt.hashSync('secret1', 4);
const base = { status: true, parol: HASH, created_at: '2026-01-01', updated_at: '2026-01-01' };
const users = {
  stu: { ...base, id: 10, ism: 'Ali', familiya: 'Valiyev', login: 'stu', role: 'student', phone: '+998', guruh: '101', kurs: 2 },
  stu2: { ...base, id: 11, ism: 'Vali', familiya: 'Aliyev', login: 'stu2', role: 'student' },
  tea: { ...base, id: 20, ism: 'Sardor', familiya: 'Karimov', login: 'tea', role: 'teacher' },
  adm: { ...base, id: 1, ism: 'Admin', familiya: 'Admin', login: 'adm', role: 'admin' },
  tyu: { ...base, id: 30, ism: 'T', familiya: 'Tyutor', login: 'tyu', role: 'tyutor', guruhlar: '101, 102' },
  xod: { ...base, id: 40, ism: 'X', familiya: 'Xodim', login: 'xod', role: 'xodim' }, // bo'limi yo'q
  dek: { ...base, id: 50, ism: 'D', familiya: 'Dekanat', login: 'dek', role: 'dekanat', lavozim_nomi: 'Dekan', bolim_nomi: 'Dekanat' },
};
const byId = Object.fromEntries(Object.values(users).map((u) => [u.id, u]));
const mur = { id: 5, student_id: 10, xodim_bolim_id: 7, murojaat_turi_id: 3, format: 'offlayn', slot_id: 99, navbat_raqami: 2, mavzu: 'Mavzu', status: 'yangi', rad_sababi: null, oldingi_murojaat_id: null, created_at: new Date(), updated_at: new Date(), tur_nomi: 'Spravka', bolim_id: 4, bolim_nomi: 'Dekanat', lavozim_nomi: 'Dekan', xodim_user_id: 20, xodim_fio: 'Karimov Sardor', student_fio: 'Valiyev Ali X', student_phone: '+998', student_guruh: '101', student_kurs: 2, slot_sana: '2026-10-19', slot_boshlanish: '10:00:00', slot_tugash: '10:15:00', xona: '214', baho: null };

// Test holati (testlar o'zgartiradi)
const st = { m: 'yangi', fmt: 'offlayn', rp: 'kutilmoqda', rpBolim: 4, rpStudent: 10, files: [], qabulUser: undefined };
const calls = [];
const rpRow = () => ({ id: 55, student_id: st.rpStudent, bolim_id: st.rpBolim, kategoriya: 'Kontrakt', mavzu: 'Tolov muammosi', matn: 'Matn matn matn', fayl_url: null, status: st.rp, javob_izoh: 'Javob', masul_xodim_id: 20, created_at: new Date(), updated_at: new Date(), bolim_nomi: 'Dekanat', student_fio: 'Valiyev Ali', student_phone: '+998', student_guruh: '101', student_kurs: 2, masul_fio: 'Karimov S' });

function dispatch(sql, p = []) {
  calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), p });
  const q = (re) => re.test(sql);
  const rows = (r) => ({ rows: r, rowCount: r.length });
  // sessiya tekshiruvi
  if (q(/SELECT id, ism, familiya, role, status FROM users WHERE id = \$1/)) return rows(byId[p[0]] ? [byId[p[0]]] : []);
  // report_problem
  if (q(/FROM report_problem_shikoyatlar r\s+JOIN users su[\s\S]*WHERE r\.id = \$1/)) return rows([rpRow()]);
  if (q(/FROM report_problem_shikoyatlar r\s+JOIN users su[\s\S]*LIMIT 300/)) return rows([rpRow()]);
  if (q(/SELECT status, COUNT\(\*\)::int AS soni/)) return rows([{ status: 'kutilmoqda', soni: 2 }]);
  if (q(/FROM report_problem_tarix t/)) return rows([{ id: 1, eski_status: null, yangi_status: 'kutilmoqda', izoh: 'Murojaat yuborildi', created_at: new Date(), kim: 'Valiyev Ali', eski_bolim: 'Dekanat', yangi_bolim: 'Kafedra' }]);
  if (q(/FROM report_problem_fayllar f\s+LEFT JOIN users u/)) return rows(st.files);
  if (q(/SELECT \* FROM report_problem_fayllar WHERE id = \$1/)) return rows(st.files.filter((f) => f.id === Number(p[0])));
  if (q(/SELECT DISTINCT bolim_id FROM xodim_bolim/)) {
    const map = { 20: [4], 30: [4], 50: [4], 40: [] };
    return rows((map[p[0]] || []).map((bolim_id) => ({ bolim_id })));
  }
  if (q(/SELECT b\.id, b\.nomi, b\.turi FROM bolimlar b WHERE b\.status/)) return rows([{ id: 4, nomi: 'Dekanat', turi: 'dekanat' }, { id: 5, nomi: 'Kafedra', turi: 'kafedra' }]);
  if (q(/INSERT INTO report_problem_shikoyatlar/)) return rows([{ id: 55 }]);
  if (q(/FROM report_problem_shikoyatlar WHERE id = \$1 FOR UPDATE/)) return rows([{ id: 55, status: st.rp, bolim_id: st.rpBolim, student_id: st.rpStudent, mavzu: 'Tolov muammosi' }]);
  if (q(/SELECT 1 FROM bolimlar WHERE id = \$1 AND status/)) return rows([{}]);
  if (q(/SELECT DISTINCT xb\.user_id AS id/)) return rows(p[0] === 4 ? [{ id: 20 }, { id: 50 }] : []);
  if (q(/SELECT id FROM users WHERE role = 'admin'/)) return rows([{ id: 1 }]);
  if (q(/FROM audit_log a/)) return rows([{ id: 1, action: 'report.create', entity: 'report_problem', entity_id: 55, details: 'x', ip: '::1', created_at: new Date(), kim: 'Valiyev Ali' }]);
  // umumiy
  if (q(/FROM bildirishnomalar WHERE user_id = \$1 AND NOT oqildi/)) return rows([{ soni: 2 }]);
  if (q(/FROM bildirishnomalar WHERE user_id = \$1\s+ORDER/)) return rows([{ id: 1, murojaat_id: null, shikoyat_id: 55, turi: 'x', matn: 'Yangi', oqildi: false, created_at: new Date() }]);
  if (q(/UPDATE bildirishnomalar/)) return rows([{ murojaat_id: null, shikoyat_id: 55 }]);
  if (q(/SELECT \* FROM users WHERE login/)) return rows(users[p[0]] ? [users[p[0]]] : []);
  if (q(/WHERE u\.id = \$1/)) return rows([byId[p[0]]]);
  if (q(/GROUP BY role/)) return rows([{ role: 'student', soni: 3 }]);
  if (q(/FROM users u\s+LEFT JOIN student_info/)) return rows(Object.values(users));
  if (q(/SELECT xb\.id, xb\.asosiy, xb\.status, b\.nomi AS bolim_nomi/)) return rows(p[0] === 40 ? [] : [{ id: 7, asosiy: true, status: true, bolim_nomi: 'Dekanat', bolim_turi: 'dekanat', lavozim_nomi: 'Dekan' }]);
  if (q(/COALESCE\(q\.xona, b\.xona\) AS xona,\s+u\.ism/)) return rows([{ hafta_kuni: 1, start_time: '09:00:00', end_time: '11:00:00', xona: '1', ism: 'A', familiya: 'B', phone: '1', bolim_nomi: 'Dekanat', lavozim_nomi: 'Dekan' }]);
  if (q(/FROM qabul_vaqti q\s+JOIN xodim_bolim xb ON xb\.id = q\.xodim_bolim_id\s+JOIN users u/)) {
    st.qabulUser = p[0];
    return rows([{ id: 1, xodim_bolim_id: 7, hafta_kuni: 1, start_time: '09:00:00', end_time: '11:00:00', slot_min: 15, xona: '214', status: true, owner_id: 20, fio: 'Karimov Sardor', bolim_nomi: 'Dekanat', lavozim_nomi: 'Dekan', bosh_slot: 5 }]);
  }
  if (q(/SELECT xb\.id, xb\.user_id,\s+concat_ws/)) return rows([{ id: 7, user_id: 20, fio: 'Karimov Sardor', bolim_nomi: 'Dekanat', lavozim_nomi: 'Dekan' }]);
  if (q(/INSERT INTO qabul_slotlari/)) return { rows: [], rowCount: 8 };
  if (q(/FROM qabul_slotlari s\s+JOIN qabul_vaqti q ON q\.id = s\.qabul_vaqti_id AND q\.status\s+WHERE q\.xodim_bolim_id/)) return rows([{ id: 99, sana: '2026-10-19', boshlanish: '10:00:00', tugash: '10:15:00', xona: '214' }]);
  if (q(/INSERT INTO qabul_vaqti/)) return rows([{ id: 2 }]);
  if (q(/SELECT b\.id, b\.nomi, b\.turi, b\.xona, b\.status, p\.nomi/)) return rows([{ id: 4, nomi: 'Dekanat', turi: 'dekanat', xona: '1', status: true, parent_nomi: null, xodim_soni: 2 }]);
  if (q(/SELECT id, nomi, turi, status FROM bolimlar/)) return rows([{ id: 4, nomi: 'Dekanat', turi: 'dekanat', status: true }]);
  if (q(/SELECT b\.id, b\.nomi, b\.turi, b\.xona, COUNT\(xb\.id\)/)) return rows([{ id: 4, nomi: 'Dekanat', turi: 'dekanat', xona: '1', xodim_soni: 2 }]);
  if (q(/SELECT \* FROM bolimlar WHERE id/)) return rows([{ id: p[0], nomi: 'Dekanat', turi: 'dekanat', parent_id: null, xona: '1', status: true }]);
  if (q(/SELECT l\.id, l\.nomi, l\.bolim_turi, l\.daraja, l\.status/)) return rows([{ id: 1, nomi: 'Dekan', bolim_turi: 'dekanat', daraja: 1, status: true, xodim_soni: 1 }]);
  if (q(/SELECT id, nomi, bolim_turi FROM lavozimlar/)) return rows([{ id: 1, nomi: 'Dekan', bolim_turi: 'dekanat' }]);
  if (q(/SELECT t\.id, t\.nomi, t\.format, t\.status, b\.nomi AS bolim_nomi/)) return rows([{ id: 3, nomi: 'Spravka', format: 'ikkalasi', status: true, bolim_nomi: 'Dekanat' }]);
  if (q(/INSERT INTO (bolimlar|lavozimlar|murojaat_turlari) /)) return rows([{ id: 9 }]);
  if (q(/SELECT xb\.id, concat_ws\(' ', u\.familiya, u\.ism, u\.ochestva\) AS fio, l\.nomi AS lavozim_nomi, l\.daraja/)) return rows([{ id: 7, fio: 'Karimov Sardor', lavozim_nomi: 'Dekan', daraja: 1, ortacha: '4.5' }]);
  if (q(/SELECT xb\.id, xb\.user_id, xb\.bolim_id/)) return rows([{ id: 7, user_id: 20, bolim_id: 4, bolim_nomi: 'Dekanat', fio: 'Karimov Sardor', lavozim_nomi: 'Dekan' }]);
  if (q(/SELECT id, nomi, format FROM murojaat_turlari/)) return rows([{ id: 3, nomi: 'Spravka', format: 'ikkalasi' }]);
  if (q(/FILTER \(WHERE m\.status = 'yangi'\)/)) return rows([{ yangi: 1, tasdiqlandi: 2 }]);
  if (q(/JOIN users su/) && q(/WHERE m\.id = \$1\s*$/)) return rows([{ ...mur, status: st.m, format: st.fmt, slot_id: st.fmt === 'onlayn' ? null : 99 }]);
  if (q(/JOIN users su/)) return rows([{ ...mur, status: st.m }]);
  if (q(/FROM murojaat_tarixi t/)) return rows([{ eski_status: null, yangi_status: 'yangi', sabab: 'Murojaat yaratildi', created_at: new Date(), kim: 'Valiyev Ali' }]);
  if (q(/FROM murojaat_xabarlari x/)) return rows([]);
  if (q(/SELECT \* FROM fikr_mulohaza WHERE murojaat_id/)) return rows([]);
  if (q(/COUNT\(DISTINCT m\.id\)/)) return rows([{ id: 1, fio: 'X', nomi: 'N', turi: 'dekanat', bolim_nomi: 'B', lavozim_nomi: 'L', murojaat_soni: 3, baho_soni: 2, ortacha: '4.50', hal_boldi: 1 }]);
  if (q(/pg_advisory_xact_lock/)) return rows([{}]);
  if (q(/FOR UPDATE OF s/)) return rows(p[0] === 99 ? [{ id: 99, sana: '2026-10-19' }] : []);
  if (q(/COALESCE\(MAX\(m\.navbat_raqami\)/)) return rows([{ n: 3 }]);
  if (q(/INSERT INTO murojaatlar/)) return rows([{ id: 77 }]);
  if (q(/FOR UPDATE OF m/)) return rows([{ id: 5, status: st.m, format: st.fmt, slot_id: 99, student_id: 10, navbat_raqami: 2, xodim_user_id: 20 }]);
  if (q(/FROM xodim_bolim xb, users su, murojaat_turlari mt/)) return rows([{ xodim_user_id: 20, student_fio: 'V A', tur_nomi: 'Spravka' }]);
  if (q(/SELECT b\.turi AS bolim_turi, l\.bolim_turi AS lavozim_turi/)) return rows([{ bolim_turi: 'dekanat', lavozim_turi: p[1] === 2 ? 'kafedra' : 'dekanat' }]);
  if (q(/SELECT 1 FROM xodim_bolim/)) return rows([]);
  if (q(/^\s*(UPDATE|INSERT|DELETE)/)) return { rows: [{ id: 1 }], rowCount: 1 };
  throw new Error('MOCK: unhandled SQL: ' + sql.replace(/\s+/g, ' ').slice(0, 220));
}

const client = { query: async (s, p) => dispatch(s, p) };
const fake = { pool: { query: async (s, p) => dispatch(s, p), end() {} }, tx: async (fn) => fn(client), query: async (s, p) => dispatch(s, p) };
const poolPath = require.resolve(path.join(root, 'db', 'pool.js'));
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: fake };

process.chdir(root);
const express = require(path.join(root, 'node_modules', 'express'));
let server;
express.application.listen = function () {
  server = http.createServer(this);
  return server.listen(0);
};
require(path.join(root, 'app.js'));

function raw(method, url, { cookie, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? new URLSearchParams(body).toString() : null;
    const headers = { ...(cookie ? { cookie } : {}), ...(data ? { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(data) } : {}) };
    const r = http.request({ port: server.address().port, path: url, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
const tok = (html) => (/name="_csrf" value="([a-f0-9]+)"/.exec(html) || [])[1];
const tokens = {};

async function login(l, password = 'secret1') {
  let r = await raw('GET', '/login');
  let cookie = r.headers['set-cookie'][0].split(';')[0];
  r = await raw('POST', '/login', { cookie, body: { login: l, parol: password, _csrf: tok(r.body) } });
  if (r.status !== 302) throw new Error(`login failed ${l}: ${r.status}`);
  cookie = r.headers['set-cookie'] ? r.headers['set-cookie'][0].split(';')[0] : cookie;
  return cookie;
}
// POST'larda CSRF tokeni avtomatik qo'shiladi (sessiyadagi token orqali)
async function req(method, url, o = {}) {
  if (method === 'POST' && o.cookie && o.csrf !== false) {
    if (!tokens[o.cookie]) tokens[o.cookie] = tok((await raw('GET', '/nope', { cookie: o.cookie })).body);
    o = { ...o, body: { ...(o.body || {}), _csrf: tokens[o.cookie] } };
  }
  return raw(method, url, o);
}

let fails = 0;
let passed = 0;
function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log('  ok  ', name);
  } else {
    fails++;
    console.log('  FAIL', name, extra || '');
  }
}
async function get(name, url, cookie, expect = 200, contains = []) {
  const r = await req('GET', url, { cookie });
  const miss = contains.filter((c) => !r.body.includes(c));
  check(`GET ${url} [${name}] -> ${r.status}`, r.status === expect && !miss.length, miss.join(' | ') + (r.status !== expect ? ' ' + r.body.slice(0, 160) : ''));
  return r;
}
function writeUpload(name, bytes) {
  const file = path.join(process.env.UPLOAD_DIR, name);
  fs.writeFileSync(file, bytes);
  return file;
}
const ready = () => new Promise((res) => { const t = setInterval(() => { if (server && server.address()) { clearInterval(t); res(); } }, 20); });

module.exports = { users, st, calls, req, raw, login, get, check, writeUpload, ready, tok, summary: () => ({ fails, passed }), close: () => server.close(), UPLOAD_DIR: process.env.UPLOAD_DIR };
