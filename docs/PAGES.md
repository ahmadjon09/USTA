# Sahifalar va holatlar ro‘yxati

Manba: `app/` marshrutlari, `components/service-app.tsx` ko‘rinish kaliti (`?view=`),
`components/app-modals.tsx` va `url-modal` (`?modal=`), `topics/src/location.ts`
(`?district=&organization=&device=`), `lib/server/router.ts` (API).
Har bandni 360 / 768 / 1440 px va light / dark rejimida tekshirish kerak.
Belgilash: `[ ]` tekshirilmagan, `[x]` Playwright bilan o‘tdi, `[!]` tekshirib bo‘lmadi (sabab yoziladi).

Rollar: **admin**, **xodim** (staff). Ruxsat tekshiruvi serverda (`lib/server/router.ts`).

## A. Marshrutlar (App Router)

- [x] `/login` (`app/login/page.tsx`) — hamma. Demo rejim belgisi. Holatlar: forma, xato, yuklanmoqda.
- [x] `/` (`app/page.tsx`) — kirgan foydalanuvchi; `?view=` va `?modal=` bilan ishlaydi. Kirmagan bo‘lsa `/login`.
- [x] `/crm` (`app/crm/page.tsx`) — kirgan. Tuman filtri, kursor bilan “keyingi” sahifa (`?before=`). Bo‘sh holat.
- [!] `/crm/records/[id]` (`app/crm/records/[id]/page.tsx`) — kirgan. Topilmasa `notFound`.
- [ ] `/q/[token]` (`app/q/[token]/page.tsx`) — ochiq (QR). Ommaviy holat sahifasi. Token noto‘g‘ri bo‘lsa 404.
- [x] `/topics` (Vite SPA, `topics/`) — faqat admin. Quyida B bo‘limi.
- [ ] `/api/*` — 28 ta yo‘nalish marshruti (`lib/server/router.ts`) va `app/api/[...path]/route.ts`, `app/api/telegram/forum/route.ts`. API o‘zgarsa, chaqiruvchilar bir commitda yangilanadi.

## B. Ilova ichidagi ko‘rinishlar (`/?view=`)

Yon panel (desktop) va pastki tab-bar (mobil) bir xil bandlarni ko‘rsatadi.

- [x] `overview` (marshrut va jadval holatlari; faollik “bo‘sh” holati demo ma’lumotda chiqmaydi — [!]) — Boshqaruv paneli (xodim va admin). Statistika kartalari, grafiklar, faollik ro‘yxati. Bo‘sh va yuklanmoqda holatlari.
- [x] `equipment` — Qurilmalar jadvali. Qidiruv, filtr, saralash, qator bosilganda tafsilot modali. Bo‘sh holat.
- [x] `organizations` (bo‘sh + tiklash: `org-empty.mjs`) — Tashkilotlar ro‘yxati (admin va xodim). Tahrirlash modali (`organization`).
- [x] `team` — Xodimlar (faqat admin). Qo‘shish, holat, o‘chirish modallari.
- [x] `reports` (eksport xatosi: `export-error.mjs`) — Hisobotlar, eksport (`export` modali).
- [x] `settings` — Sozlamalar (lazy chunk): profil, parol, til, ehtiyot qismlar, ilova sozlamalari.
- [x] `statistics` — Admin statistikasi (faqat admin, lazy chunk).

## C. Modallar (`/?modal=`)

Har bir modal URL bilan ochiladi; Orqaga tugmasi uni yopadi. Ro‘yxat `components/app-modals.tsx` dan.

- [x] `menu` — mobil menyu (ochiladi, lekin modal sifatida ko‘rinmaydi; yopiladi).
- [x] `add` — yangi qurilma qabul qilish formasi (ovoz yordamchisi bilan).
- [x] `equipment` + `id` — qurilma tafsiloti (tahrirlash, holat, izoh, rasm).
- [ ] `edit` + `id` — qurilmani tahrirlash.
- [x] `profile` — profil (avatar, ism, telefon).
- [x] `password` — parolni o‘zgartirish.
- [x] `scan` — QR skaner.
- [x] `export` — eksport formasi.
- [x] `worker` — yangi xodim (admin).
- [ ] `worker-status` + `id` — xodim holati (admin).
- [ ] `worker-delete` + `id` — xodimni o‘chirish tasdig‘i (admin).
- [x] `organization` + `id` — tashkilot tahriri.
- [x] `notifications` — bildirishnomalar.
- [x] `help` — yordam.
- [ ] `csv-analysis` — nafaqaga chiqarilgan; `?modal=csv-analysis` hech narsa ko‘rsatmaydi (tekshirish: yopiladi/bo‘sh qaytadi) — [!] tekshirilmagan.

Qo‘shimcha: `components/forms/*` (qurilma formasi, profil, telefon, tashkilot, yuklash, QR, eksport, ovoz yordamchisi), `components/public-status-view.tsx`, `components/organizations-directory.tsx`.

## D. Mavzular (Topics, `/topics/`)

Ma’lumot ierarxiyasi: tuman → tashkilot → mavzu (qurilma). Marshrut: `?district=&organization=&device=`.

- [x] Tumanlar ro‘yxati (`topics/src/sidebar.tsx`, `DistrictPane`). Qidiruv, o‘qilmagan belgisi, oxirgi xabar, vaqt. Bo‘sh holat.
- [x] Tashkilotlar ro‘yxati (`OrganizationPane`). Tuman ichida. Qaytish tugmasi.
- [ ] Mavzu lentasi (`topics/src/thread.tsx`). Xabarlar, sana ajratgichlari, javob, pastga tugmasi, qoralama (draft), yuklash (cursor).
- [x] Qurilma paneli (`topics/src/device.tsx`, lazy) — 1440 px: xabardagi “Batafsil” bilan ochiladi, forma maydonlari (3) va saqlash bor, yopiladi, 44 px dan kichik 0 (telefon havolasi tuzatildi). `scripts/verify/topics-device.mjs`. 360 px: tuman → tashkilot → xabar → qurilma paneli ochiladi, yopiladi, URL qaytadi, 44 px dan kichik 0 (`scripts/verify/topics-phone.mjs`). Demo qurilmada rasm yo‘q.
- [!] Rasm ko‘ruvchi (`topics/src/image-viewer.tsx`). Sabab: demo qurilmada bosiladigan rasm miniatyurasi yo‘q; kod tekshirildi, brauzerda ochilmadi.
- [x] Ofllayn holat (`cache-banner`): yuklangan, keyin ofllaynda banner ko‘rinadi (360/1440). Oldindan onlayn tashrif bo‘lgan ofllayn ochilish: “Lentani ochish uchun internetga ulaning” + qayta urinish; 44 px (tuzatildi). `scripts/verify/topics-offline.mjs`. [!] Birinchi marta ofllaynda ochish: SW hali o‘rnatilmagan, brauzer xato sahifasi chiqadi (SW ning o‘zi kerak; kutilgan cheklov). O‘rnatish (`promptInstall`): tugma bor, bosilganda maslahat chiqadi. Chiqish: tekshirilmadi.
- [ ] Kirish ekrani (`launch-screen`), sessiya o‘zgarishi, admin bo‘lmagan kirish (qayta yo‘naltirish).

## E. Holatlar (har sahifa uchun)

- [x] Yuklanmoqda (qurilmalar jadvali; boshqa sahifalar tekshirilmagan)
- [x] Bo‘sh (qurilmalar jadvali)
- [x] Xato (sabab + qayta urinish; qurilmalar jadvali)
- [ ] Muvaffaqiyat (toast)
- [ ] Ruxsat yo‘q (403 / qayta yo‘naltirish)
- [ ] Tarmoqsiz (ofllayn)

## F. Har bir element uchun tekshiruv

- [ ] Tugmalar bosiladi va vazifasini bajaradi (ko‘rinadigan, ishlamaydigan tugma yo‘q)
- [ ] Formalar yuboriladi, validatsiya xabarlari ko‘rinadi
- [ ] Konsolda xato yo‘q, tarmoq so‘rovlari kutilganidek (takror yo‘q)
- [ ] Klaviatura bilan yetib boriladi, fokus ko‘rinadi
- [ ] Touch target 44 px dan kichik emas (web minimum 24 px)


## G. Natija (`scripts/verify/pages-smoke.mjs`, 360/768/1440 × açık/tun)

- Marshrut va modal tekshiruvi: 18 tekshiruv (9 marshrut + 9 modal) × 6 kombinatsiya (360/768/1440 × açık/tun) = 108. Sahifa xatosi 0, konsol xatosi 0, gorizontal siljish 0.
- 44 px dan kichik ko‘rinadigan tugma/havola: 0 (360 va 1440 px, ikki rejim); 768 px da QR skaner tugmasi tuzatildi (35 → 44 px). Tuzatilgan joylar: modal footer tugmalari, eksport chiplari, tasdiqlash qatori, AI maydon tugmasi (ko‘rinish 26 px, teginish 44 px), matnli tugmalar, Topics filtrlari, ikonka tugmalari, xabar tugmasi.
- `[!]` tekshirilmagan: `/q/[token]` (haqiqiy token kerak), `/crm/records/[id]` (yozuv IDsi kerak), `equipment`/`edit`/`worker-status`/`worker-delete` modallari (ID kerak), `csv-analysis` (nafaqaga chiqarilgan, hali tekshirilmagan), Topics kompozitori va qoralama (backend yo‘q), holatlar (E bandi) — yuklanish/xato/ruxsat yo‘q holatlari alohida tekshirilmagan.
- CRM: bo‘sh holat ko‘rinadi (“Hozircha yozuv yo‘q”).
- F bandi (klaviatura, forma yuborish, konsol har element uchun): umumiy 0 xato, lekin har element uchun alohida tekshirilmagan.
