# Holat ekranlari (yuklanish, bo‘sh, xato, muvaffaqiyat)

Usul: kod o‘qish + brauzer tekshiruvi. “Bor” — kodda alohida ko‘rinish bor.

| Ekran | Yuklanish | Bo‘sh | Xato | Holat |
|---|---|---|---|---|
| Qurilmalar jadvali (`equipment-table.tsx`) | bor (`loading-panel`) | bor (qo‘shish / tiklash) | bor (qayta urinish) | to‘liq |
| Tashkilotlar (`organizations-directory.tsx`) | yo‘q (ma’lumot ro‘yxatdan keladi) | filtrdan keyin bor: **tuzatildi** (EmptyState + tiklash) | yo‘q (ota komponent) | qisman |
| Tashkilotlar bo‘sh (ota, `service-app.tsx`) | — | bor (qo‘shish) | — | to‘liq |
| Tahrirlash modali (`app-modals.tsx` EditEquipment) | bor | — | bor: xabar + qayta urinish (`role=alert`), tekshirildi | to‘liq |
| Dashboard faoliyati (`dashboard-charts.tsx`) | — | bor (`emptyActivity`) | tekshirilmagan | qisman |
| Sozlamalar: ehtiyot qismlar (`settings-spare-parts.tsx`) | tekshirilmagan | bor (matn) | tekshirilmagan | qisman |

Qolgan bo‘shliqlar: xato holatlari (tashkilotlar, dashboard, sozlamalar) va modallardagi xato ko‘rinishi hali tekshirilmagan.

Yangilik: tahrirlash modali xatosi endi aniq xabar va “qayta urinish” bilan (`scripts/verify/edit-error.mjs`, 1440 px, xato 0).
