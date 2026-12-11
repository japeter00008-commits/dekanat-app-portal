# Dekanat App

Student Portal: navbat tizimi (bo'lim → xodim → vaqt) va **Report Problem** (muammo/shikoyatlar moduli).

## Ishga tushirish
```
npm install
npm run migrate   # jadvallarni yaratadi / eski bazani yangilaydi (qayta ishga tushirish xavfsiz)
npm start         # http://localhost:3000
npm test          # testlar (haqiqiy baza kerak emas)
```
`.env`: `DATABASE_URL`, `DB_SSL` (lokal Postgres uchun `false`), `SESSION_SECRET`, `PORT`, `ADMIN_LOGIN`, `ADMIN_PAROL`.
Ixtiyoriy: `UPLOAD_DIR` (yuklangan fayllar papkasi), `COOKIE_SECURE=true` (HTTPS orqasida).

## Rollar
| Rol | Nima qila oladi |
|---|---|
| `admin` | Hammasi: foydalanuvchilar, bo'limlar, lavozimlar, murojaat turlari, hammaning qabul jadvali, hisobot, audit, barcha muammolar |
| `student` | Navbat olish, muammo yuborish, o'z murojaatlarini kuzatish, baho berish |
| `teacher`, `dekanat`, `tyutor`, `xodim` | Faqat o'ziga **biriktirilgan bo'limga** kelgan murojaat va muammolarni ko'radi va hal qiladi; o'z qabul jadvalini boshqaradi |

Muhim: xodimga bo'lim biriktirilmasa, unga hech narsa tushmaydi. Admin foydalanuvchi yaratganda bo'lim va lavozimni tanlaydi.

## Report Problem
`/report_problem` · `/yangi` · `/:id` · `/:id/javob` · `/:id/izoh` · `/:id/fayl/:fid`.
Talaba tanlagan bo'limga yuboradi → bo'lim xodimlariga bildirishnoma boradi → xodim status o'zgartiradi, javob yozadi, fayl biriktiradi yoki boshqa bo'limga yo'naltiradi. Barcha o'zgarishlar `report_problem_tarix` ga, muhim harakatlar `audit_log` ga yoziladi.
Fayllar: `.png`, `.jpg`, `.pdf`, 5 tagacha, har biri 5 MB gacha; mazmuni (magic bytes) tekshiriladi; faqat ruxsati borlarga beriladi.
