# Ustaxona dizayn tizimi (qoidalar)

Bu hujjat har bir dizayn qarorining manbasini yozadi. Qoida manba bilan birga
keladi. Qoida ustaxonaga mos kelmasa, `docs/DECISIONS.md` ga sabab yoziladi.

## 1. Yo‘nalish (Product, Character, World, Moments)

- **Product**: servis markazi ishchilari (qabul, ta’mir, topshirish) uchun ish vositasi.
  Asosiy vazifa tez va xatosiz yozuv kiritish va holatni o‘zgartirish.
- **Character**: sokin, aniq, ishonchli. Rang faqat holat va asosiy amal uchun ishlatiladi.
- **World**: tibbiy va texnik qurilmalar, tumanlar, tashkilotlar. Ma’lumot zich, lekin o‘qilishi oson.
- **Moments**: kutilmagan xatoda ham foydalanuvchi keyingi qadamni biladi (bo‘sh, yuklanmoqda, xato holatlari).
- **Signature**: holat (status) rangli chip va Telegram-uslubidagi mavzu ro‘yxati.

## 2. Qoidalar va manbalar

| # | Qoida | Manba |
|---|---|---|
| R1 | Asosiy navigatsiya desktopda doim ko‘rinadi (yashirilgan hamburger emas). Chap tomonda, muhim bandlar tepada. | [NN/G: Left-Side Vertical Navigation on Desktop](https://www.nngroup.com/articles/vertical-nav/) |
| R2 | Menyu bandlari: joriy joy belgilanadi, yordamchi bandlar pastda, dropdown kam ishlatiladi. | [NN/G: Menu-Design Checklist](https://www.nngroup.com/articles/menu-design/) |
| R3 | Mobil navigatsiya: pastki tab-bar 3–5 bo‘lim bilan; asosiy amal pastki qismda (thumb zone). | [Apple HIG: Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars), [Apple HIG: Layout](https://developer.apple.com/design/human-interface-guidelines/layout) |
| R4 | Tugma ierarxiyasi: bir ekranda bitta birlamchi (filled) amal; qolganlari tonal/outlined/text. | [Material 3: Buttons](https://m3.material.io/components/buttons/specs) |
| R5 | Rang faqat token orqali (`--md-sys-color-*` uslubidagi o‘zgaruvchilar). Sahifalarda hex yo‘q. | [Material 3: Color roles](https://m3.material.io/styles/color/roles) |
| R6 | Tip shkalasi: Display/Headline/Title/Body/Label. Matn o‘lchami foydalanuvchi sozlamasiga moslashadi. | [Material 3: Typography](https://m3.material.io/styles/typography/type-scale-tokens) |
| R7 | Sezgir nishonlar (touch target) kamida 44×44 pt (iOS) / 48×48 dp (Material). Web’da kamida 24×24 CSS px (WCAG 2.5.8), afzal 44 px. | [Apple HIG: Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility), [Material 3: Icon buttons](https://m3.material.io/components/icon-buttons/specs), [WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) |
| R8 | Fokus ko‘rinadi (focus visible), kontrast kamida 3:1 fokus halqasi uchun. Fokus ostida qolgan element yo‘q (not obscured). | [WCAG 2.4.7](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html), [WCAG 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html) |
| R9 | Matn va UI kontrasti: oddiy matn 4.5:1, katta matn va UI komponentlar 3:1. | [WCAG 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [WCAG 1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) |
| R10 | Modal: sarlavha, yopish tugmasi, ESC/orqaga bilan yopiladi, fokus ichkarida qoladi. Mobilda pastdan varaq (sheet). Har bir modal URL-marshrut bo‘lib, Orqaga tugmasi uni yopadi. | [Apple HIG: Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets), [Material 3: Dialogs](https://m3.material.io/components/dialogs/guidelines), [WCAG 2.1.2 No keyboard trap](https://www.w3.org/WAI/WCAG22/Understanding/no-keyboard-trap.html) |
| R11 | Forma: yorliq har doim maydon ustida, xato xabari maydon yonida, bitta ustun. Majburiy maydonlar belgilanadi. | [NN/G: Form design](https://www.nngroup.com/articles/form-design/), [WCAG 3.3.1 / 3.3.2](https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html) |
| R12 | Jadval: sarlavha qotirilgan, qator bosilganda tafsilot ochiladi, mobilda kartochka ko‘rinishi. | [NN/G: Data tables](https://www.nngroup.com/articles/data-tables/) |
| R13 | Har ekran: yuklanmoqda (skeleton, layout siljimaydi), bo‘sh (keyingi qadam bilan), xato (sabab + qayta urinish), muvaffaqiyat (toast). | [NN/G: Empty states](https://www.nngroup.com/articles/empty-state/), [NN/G: Response times](https://www.nngroup.com/articles/response-times-3-important-limits/) |
| R14 | Harakat 0.1–1 s oralig‘ida; 1 s dan uzoq ishda progress ko‘rsatiladi. Harakat sababi bo‘lmasa animatsiya yo‘q. Reduced motion hurmat qilinadi. | [Material 3: Motion](https://m3.material.io/styles/motion/overview), [WCAG 2.3.3](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html) |
| R15 | Safe area va klaviatura: pastki amal klaviatura ochilganda ko‘rinadi. Zoom bloklanmaydi (`user-scalable` yo‘q). | [Apple HIG: Layout](https://developer.apple.com/design/human-interface-guidelines/layout), [WCAG 1.4.4](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html) |
| R16 | Rang yolg‘iz ma’lumot tashuvchi emas: holat ham matn, ham belgi bilan beriladi. | [WCAG 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) |
| R17 | Ko‘rinish: bir aksent rang, yumshoq yuzalar, kartochka va tugmalarda soya minimal. Gradient, glow, emoji-ikonka, dekorativ nuqta, tracked-caps sarlavha ishlatilmaydi. | [unslop SKILL.md (heydamir/unslop)](https://github.com/heydamir/unslop), [unslop-anything (erkamyaman)](https://github.com/erkamyaman/unslop-anything) |
| R18 | Mavzu ro‘yxati (Topics): Telegram-uslubidagi zichlik, bubble, sana ajratgichi, pastga tugmasi, drafts. Telegram kodi yoki brendi nusxalanmaydi. | Telegram ommaviy UX (mobil va desktop ilovalar), Telegram Web A/K (layout tahlili). Kod va logotip ko‘chirilmaydi. |
| R19 | Yozuv va shablon: ko‘p tilli matn (uz latn, uz cyrl, ru). Kod izohlari o‘zbekcha, qisqa. | Loyiha talabi (`docs/PLAN.md`). |

## 3. Token ro‘yxati (reja)

- Rang: `--color-surface`, `--color-surface-raised`, `--color-on-surface`, `--color-muted`, `--color-outline`, `--color-primary`, `--color-on-primary`, `--color-danger`, `--color-warning`, `--color-success`. Har uchun light va dark qiymat.
- Bo‘shliq: 4 px asos (4, 8, 12, 16, 24, 32, 48).
- Radius: 6, 10, 14, 999.
- Tip: Display/Headline/Title/Body/Label, har biri `rem` bilan.
- Harakat: `--motion-fast` 150 ms, `--motion-base` 220 ms, `--motion-slow` 320 ms; ease-out.

Amalga oshirish: `app/globals.css` ichida `@theme` va `:root`/`[data-theme=dark]`.
Joriy holat va bosqichlar `docs/AUDIT.md` va `docs/PLAN.md` da.

## 4. Tekshiruv

- Har sahifa: 360, 768, 1440 px; light va dark.
- Har o‘zgarishdan keyin `node skills/unslop-anything/skills/unslop-anything/scripts/detect.js app components topics/src --json`.
- Natijalar `docs/AUDIT.md` ga yoziladi; hal qilinmagan topilma sababi bilan belgilanadi.
