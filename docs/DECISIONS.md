# Qarorlar jurnali

1. **Skills o‘rnatish**: `skills/unslop` va `skills/unslop-anything` git klonlandi. Ular `.git/info/exclude` ga qo‘shildi (repoga commit qilinmaydi). Sabab: skill manbasi tashqi, loyiha kodining qismi emas.
2. **Detektor**: `unslop-anything` ning `scripts/detect.js` to‘g‘ridan-to‘g‘ri ishga tushirildi (`npx` o‘rniga, chunki CLI `hook` va `install` boshqa maqsad uchun). Natija 79 topilma.
3. **Dizayn yo‘nalishi**: ustaxona ichki vositasi; mavjud yashil aksent saqlanadi (brend). Yangi uslub Telegram-ga yaqin zichlik va Material 3 tokenlar bilan. Brend rangi o‘zgarmaydi (unslop qoidasi: brend g‘olib).
4. **Telegram**: UX namunasi sifatida o‘rganiladi; kod, logotip va brend nusxalanmaydi (talab).
5. **Modal**: mavjud `?modal=` URL mexanizmi saqlanadi (marshrut bo‘yicha qoida allaqachon bajarilgan), faqat umumiy komponentga birlashtiriladi.
6. **Retired modal `csv-analysis`**: foydalanuvchi uchun yo‘q qilinmaydi; `?modal=csv-analysis` yopiladi. Kod olib tashlash alohida commitda.
7. **Ma’lumot**: hech qanday migratsiya o‘chirish yoki qayta yozish qilmaydi. Indeks faqat qo‘shiladi.
8. **Mobil (Expo)**: bu ishda faqat detektor topilmalari hal qilinadi; to‘liq redizayn keyingi bosqich.
