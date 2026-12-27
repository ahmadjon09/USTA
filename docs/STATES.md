# Holat ekranlari (yuklanish, bo‘sh, xato, muvaffaqiyat)

Usul: kod o‘qish + brauzer tekshiruvi. “Bor” — kodda alohida ko‘rinish bor.

| Ekran | Yuklanish | Bo‘sh | Xato | Holat |
|---|---|---|---|---|
| Qurilmalar jadvali (`equipment-table.tsx`) | bor (`loading-panel`) | bor (qo‘shish / tiklash) | bor (qayta urinish) | to‘liq |
| Tashkilotlar (`organizations-directory.tsx`) | yo‘q (ma’lumot ro‘yxatdan keladi) | filtrdan keyin bor: **tuzatildi** (EmptyState + tiklash) | yo‘q (ota komponent) | qisman |
| Tashkilotlar bo‘sh (ota, `service-app.tsx`) | — | bor (qo‘shish) | — | to‘liq |
| Tahrirlash modali (`app-modals.tsx` EditEquipment) | bor | — | bor: xabar + qayta urinish (`role=alert`), tekshirildi | to‘liq |
| Dashboard faoliyati (`dashboard-charts.tsx`) | — | bor (`emptyActivity`) | tekshirilmagan | qisman |
| Sozlamalar: ehtiyot qismlar (`settings-spare-parts.tsx`) | bootstrap orqali (alohida yuklanish yo‘q) | bor (matn) | yuklash xatosi endi saqlanadi va “qayta urinish” bilan ko‘rinadi, lekin hozir UI dan chaqirilmaydi (yashirin yo‘l) | qisman |

Qolgan bo‘shliqlar: xato holatlari (tashkilotlar, dashboard, sozlamalar) va modallardagi xato ko‘rinishi hali tekshirilmagan.

Yangilik: tahrirlash modali xatosi endi aniq xabar va “qayta urinish” bilan (`scripts/verify/edit-error.mjs`, 1440 px, xato 0).

Eslatma: ehtiyot qismlar bo‘limi “Ish joyi” (`?view=settings&tab=workspace`) yorlig‘ida. Tekshiruv: 360 va 1440 px da ko‘rinadi, xato 0 (`scripts/verify/settings-parts.mjs`).

## Forma xatolari (tekshiruv: `scripts/verify/form-errors.mjs`)

Qurilma qo‘shish formasi bo‘sh yuborilganda (360 va 1440 px):
- Faqat brauzerning o‘rnatilgan majburiy-maydon tekshiruvi ishlaydi; fokus birinchi maydonga o‘tadi.
- Matnli xato (`.field-error`) chiqmaydi, `aria-invalid` qo‘yilmaydi, `role=alert` yo‘q, toast yo‘q.
- Xulosa: WCAG 3.3.1 bo‘yicha xato matn bilan aniqlanmagan. Holat: xodim formasi (`Field` native maydoni) tuzatildi va `scripts/verify/worker-form.mjs` bilan tekshirildi. Qurilma formasidagi nom va tashkilot maydonlari maxsus komponentlar; ularga ham `invalid` ushlash va matnli xato qo‘shildi (fokus birinchi xato maydoniga o‘tadi).
