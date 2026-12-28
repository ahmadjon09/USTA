# Holat ekranlari (yuklanish, bo‘sh, xato, muvaffaqiyat)

Usul: kod o‘qish + brauzer tekshiruvi. “Bor” — kodda alohida ko‘rinish bor.

| Ekran | Yuklanish | Bo‘sh | Xato | Holat |
|---|---|---|---|---|
| Qurilmalar jadvali (`equipment-table.tsx`) | bor (`loading-panel`, `is-loading`); tekshirildi: `scripts/verify/equipment-states.mjs` | bor (qidiruv natijasi yo‘q → tiklash qatorlarni qaytaradi) | bor (qayta urinish qatorlarni qaytaradi) | to‘liq |
| Tashkilotlar (`organizations-directory.tsx`) | yo‘q (server snapshot, client so‘rovi yo‘q) | bor: EmptyState + tiklash; tekshirildi `scripts/verify/org-empty.mjs` (360/1440) | ota yo‘l: `app/error.tsx` (qayta urinish), birlik testi `tests/error-page.test.ts` | to‘liq (ma’lumot snapshot) |
| Eksport (`export-form.tsx`, hisobotlar) | bor (`busy` holati) | ma’lumot bo‘lmasa xabar | bor: toast + qayta yoqiladigan tugma; tekshirildi `scripts/verify/export-error.mjs` (360/1440) | to‘liq |
| Tashkilotlar bo‘sh (ota, `service-app.tsx`) | — | bor (qo‘shish) | — | to‘liq |
| Tahrirlash modali (`app-modals.tsx` EditEquipment) | bor | — | bor: xabar + qayta urinish (`role=alert`), tekshirildi | to‘liq |
| Dashboard (`service-app.tsx` overview) | yuklash: `loading.tsx` va `Suspense` (matn tarjima qilinmagan) | bor (`emptyActivity`) | ota yo‘l: `app/error.tsx` (qayta urinish); birlik testi bor, brauzerda xato in’ektsiyasi hali yo‘q | qisman |
| Sozlamalar: ehtiyot qismlar (`settings-spare-parts.tsx`) | bootstrap orqali (alohida yuklanish yo‘q) | bor (matn) | yuklash xatosi endi saqlanadi va “qayta urinish” bilan ko‘rinadi, lekin hozir UI dan chaqirilmaydi (yashirin yo‘l) | qisman |

Qolgan bo‘shliqlar: dashboard va tashkilotlar uchun server xatosini brauzerda in’ektsiya qilib tekshirish — `scripts/verify/server-error-inject.mjs` bajarildi: /api/ GET 500 qilindi, lekin bu sahifalar ma’lumotni server render qiladi va client API so‘rovi yubormaydi (0 ta so‘rov), shuning uchun in’ektsiya xatoni keltirib chiqarmadi; sahifa 360/1440 da odatdagidek ochildi. Hujjat tugmasi 500 qilish `app/error.tsx` ni ishga tushirmaydi (Next xato sahifasi chiqadi), shuning uchun bu yo‘l faqat birlik testi bilan tekshirilgan; modallardagi xato ko‘rinishi; `Suspense` fallback matni (“Yuklanmoqda…”) server tomonida tarjima qilinmagan.

Yangilik: tahrirlash modali xatosi endi aniq xabar va “qayta urinish” bilan (`scripts/verify/edit-error.mjs`, 1440 px, xato 0).

Eslatma: ehtiyot qismlar bo‘limi “Ish joyi” (`?view=settings&tab=workspace`) yorlig‘ida. Tekshiruv: 360 va 1440 px da ko‘rinadi, xato 0 (`scripts/verify/settings-parts.mjs`).

## Forma xatolari (tekshiruv: `scripts/verify/form-errors.mjs`)

Qurilma qo‘shish formasi bo‘sh yuborilganda (360 va 1440 px):
- Faqat brauzerning o‘rnatilgan majburiy-maydon tekshiruvi ishlaydi; fokus birinchi maydonga o‘tadi.
- Matnli xato (`.field-error`) chiqmaydi, `aria-invalid` qo‘yilmaydi, `role=alert` yo‘q, toast yo‘q.
- Xulosa: WCAG 3.3.1 bo‘yicha xato matn bilan aniqlanmagan. Holat: xodim formasi (`Field` native maydoni) tuzatildi va `scripts/verify/worker-form.mjs` bilan tekshirildi. Qurilma formasidagi nom va tashkilot maydonlari maxsus komponentlar; ularga ham `invalid` ushlash va matnli xato qo‘shildi (fokus birinchi xato maydoniga o‘tadi).


Tuzatish: filtr bekor qilinib boshlang‘ich sahifaga qaytilganda jadval bo‘sh qolardi (`fallbackData` SWR da yangilanmasdi). Endi kalit o‘zgarganda qayta so‘rov yuboriladi; birinchi yuklashda so‘rov yo‘q (`equipment-table.tsx`).
