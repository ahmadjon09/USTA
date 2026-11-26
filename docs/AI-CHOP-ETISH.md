# AI orqali yorliq/chop etish

Ikkala AI ham foydalanuvchi ruxsatidan keyin `print_label` tool’ini chaqiradi. Tool faqat brauzerdagi oddiy yorliq sahifasini (`lib/client/print.ts`) ishga tushiradi; server hech qanday bosma buyrug‘ini bajarmaydi.

## Ruxsat oqimi

1. Foydalanuvchi „Yorliq chiqarib ber“ yoki „Check chop et“ deydi.
2. AI qisqa: „Chop etishga ruxsat berasizmi?“ deb so‘raydi.
3. Foydalanuvchi „ha“ desa, AI `confirm=true` bilan `print_label` chaqiradi.
4. Brauzer 58 × 40 mm yorliq oynasini ochadi. Hech qanday yozuv avtomatik saqlanmaydi.

## Avtomatik (sizsiz) chop etish

Brauzer xavfsizligi saytga foydalanuvchi ishtirokisiz printerga yozishni taqiqlaydi. Chrome’da `window.print()` oldindagi oynani chetlab o‘tish uchun qurilmani kiosk rejimida ishga tushiring:

```text
chrome.exe --kiosk-printing https://usta.uz
```

Linux: `google-chrome --kiosk --kiosk-printing https://usta.uz`

Bu holda standart printerga darhol chop etiladi. E’tibor boring: bu faqat **standart printer** uchun ishlaydi va printer drayverida 58 × 40 mm qog‘oz o‘lchami sozlangan bo‘lishi kerak. Firefox’da `print.always_print_silent = true` sozlamasi mavjud. Boshqa printerga yo‘naltirish yoki to‘liq sizsiz bulutli chop etish uchun alohida lokal agent yoki PrintNode kabi xizmat talab qilinadi; veb-sahifa buni o‘zi bajara olmaydi.

Manba: [Gemini Live API — Tool use](https://ai.google.dev/gemini-api/docs/live-api/tools), [Chrome kiosk printing](https://stackoverflow.com/questions/21073959/print-without-confirmation-on-google-chrome).
