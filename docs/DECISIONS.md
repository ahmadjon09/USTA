# Qarorlar jurnali

1. **Skills o‘rnatish**: `skills/unslop` va `skills/unslop-anything` git klonlandi. Ular `.git/info/exclude` ga qo‘shildi (repoga commit qilinmaydi). Sabab: skill manbasi tashqi, loyiha kodining qismi emas.
2. **Detektor**: `unslop-anything` ning `scripts/detect.js` to‘g‘ridan-to‘g‘ri ishga tushirildi (skill ko‘rsatmasidagi yo‘l; `npx` bilan bir xil kod). Natija 79 topilma.
3. **Dizayn yo‘nalishi**: ustaxona ichki vositasi; mavjud yashil aksent saqlanadi (brend). Yangi uslub Telegram-ga yaqin zichlik va Material 3 tokenlar bilan. Brend rangi o‘zgarmaydi (unslop qoidasi: brend g‘olib).
4. **Telegram**: UX namunasi sifatida o‘rganiladi; kod, logotip va brend nusxalanmaydi (talab).
5. **Modal**: mavjud `?modal=` URL mexanizmi saqlanadi (marshrut bo‘yicha qoida allaqachon bajarilgan), faqat umumiy komponentga birlashtiriladi.
6. **Retired modal `csv-analysis`**: foydalanuvchi uchun yo‘q qilinmaydi; `?modal=csv-analysis` yopiladi. Kod olib tashlash alohida commitda.
7. **Ma’lumot**: hech qanday migratsiya o‘chirish yoki qayta yozish qilmaydi. Indeks faqat qo‘shiladi.
8. **Mobil (Expo)**: bu ishda faqat detektor topilmalari hal qilinadi; to‘liq redizayn keyingi bosqich.
9. **Mavzu standarti**: `system` (qurilma sozlamasi). Sabab: foydalanuvchi qorong‘i telefonda qorong‘i ko‘rishi kerak; yorug‘ rejim o‘zgarmaydi.
10. **Tokenlash usuli**: hex qiymatlar mavjud ranglarga eng yaqin token bo‘yicha xususiyat turiga qarab (matn, yuzа, chegara) almashtirildi. Gradient va soyalar tegilmadi. Natija ekran suratlari bilan tekshirildi; teskari ta’sirlar (chart, tugma) tuzatildi.
11. **Dev server bilan o‘lchov**: demo rejim `NODE_ENV=production` da o‘chiriladi, shuning uchun autentifikatsiyalangan sahifalar faqat dev serverda o‘lchandi. JS hajmi production build’dan olindi.
12. **Brauzer**: Playwright’ning standart brauzeri CDN’dan yuklanmadi; `@sparticuz/chromium` (npm) binari va al2023 kutubxonalari ishlatildi. Repoga qo‘shilmagan; `CHROME_PATH` orqali beriladi.
13. **Fon qatlamlari (`dropdown-dismiss`, `mobile-nav-backdrop`)**: klaviatura uchun yopish ESC va ochiq tugmalar orqali ta’minlanadi; fon `aria-hidden`. Sabab: bu sichqoncha uchun yopish maydoni, ekran o‘quvchi uchun ortiqcha.
14. **Telegram xabar emoji**: serverdan Telegram’ga ketadigan matnlardagi emoji saqlanadi; UI emas.
15. **`.lang-select-list` `outline: none`**: konteyner fokus olmaydi; fokus variantlarda ko‘rinadi.
16. **Status nuqtalari**: holat chipi, faol xodim, o‘qilmagan va jonli belgilar ma’noli; ular matn bilan birga beriladi (R16). Dekorativ nuqtalar olib tashlandi.
17. **Topics kompozitor yo‘q**: backend xabar yuborish API’sini bermaydi (faqat qurilma holati va ta’mir izohi). Yozish maydoni va qoralama (draft) qo‘shilmadi: ishlamaydigan tugma ko‘rsatilmasligi kerak (brif).
18. **Xabar menyusi**: o‘ng tugma va 500 ms uzoq bosish. Amallar: Tafsilotlar, buyurtma va seriya raqamini nusxalash (faqat ma’lumot bor bo‘lsa). Nusxalash brauzer `clipboard` API’siga bog‘liq; API bo‘lmasa yozish harakati ko‘rsatilmaydi.
19. **Forma xatolari mexanizmi**: `Field` native `invalid` hodisasini root’da capture bilan ushlaydi va xato matnini ko‘rsatadi (`fieldRequired`). Maxsus komponentlar (autocomplete, telefon) bu yo‘lga avtomatik kirmaydi; ularga alohida ulanish kerak. React `onInvalid` ishonchsiz deb topildi.
20. **`Input` va `Select` primitivlari**: ingichka native o‘ram (`forwardRef`), `invalid` aria-invalid qo‘yadi; vizual stil o‘zgarmaydi (`ui-input`/`ui-select` klasslari faqat ulash uchun). Xato matni `Field` da qoladi.
21. **Toast rollari**: xato `role="alert"`, muvaffaqiyat `role="status"`; konteyner `aria-live="polite"` qoladi. Yopish tugmasi 44 px (vizual: bildirishnoma biroz balandroq).
22. **Maydonlar orasidagi masofa**: `.field` pastki masofasi 18 px (modal formalari bilan bir xil). Kirish va parol formalari 19 px va 15 px dan 18 px ga o‘tkazildi. Sabab: formalar orasida bir xil ritm; bitta token keyinchalik `--field-gap` ga ko‘chiriladi. Sozlamalar “Afzalliklar” gridi qator masofasi ham 18 px (360 va 1440). Tekshiruv: `scripts/verify/margin-audit.mjs`, `field-rhythm.mjs`, `pages-smoke.mjs` (36 tekshiruv, 0 xato).
