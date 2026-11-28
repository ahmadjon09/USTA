# Telegram audit botini ulash (o‘zbekcha qo‘llanma)

Bu **alohida bot emas**: audit jurnali mavjud bildirishnoma boti
(`TELEGRAM_BOT_TOKEN`) orqali yopiq xodimlar guruhiga **faqat chiquvchi**
xabar yuboradi. Webhook, yangi API yo‘li, D1 migratsiyasi yoki yangi
Cloudflare resursi kerak emas.

Audit boti nima yuboradi: xodim qurilmani ochganda «Qurilma ko‘rildi», holat,
ta’mir izohi yoki topshirish tasdig‘ini saqlaganda «Qurilma yangilandi».
Xabar ichida buyurtma raqami, xodim ismi va ID qisqartmasi, holat, UTC vaqt
bo‘ladi. Mijoz ismi, telefoni, apparat tavsifi, izoh matni, rasm va QR token
**yuborilmaydi**.

## Kerak bo‘ladigan narsalar

| Narsa | Izoh |
| --- | --- |
| Bot | BotFather’dan olingan bot; odatda qabul bildirishnomasi bilan bitta |
| Yopiq guruh | Faqat auditni ko‘rishga ruxsatli xodimlar; qabul kanalidan **boshqa** guruh |
| Bot huquqi | Guruhda **xabar yuborish** huquqi (admin qilish shart emas) |
| Workspace ID | `workspaces` jadvalidagi UUID; faqat shu workspace audit yuboradi |
| Guruh chat ID | Manfiy son, `-100…` ko‘rinishida |
| Topic ID (ixtiyoriy) | Guruh forum bo‘lsa, musbat topic raqami |

## 1-qadam. Botni guruhga qo‘shish

1. BotFather’da bot bor bo‘lsa, uni qayta yaratmang — mavjud
   `TELEGRAM_BOT_TOKEN` ishlatiladi.
2. Botni **yopiq audit guruhiga** a’zo qiling va «Xabar yuborish» huquqini
   bering. Guruh qabul kanali (`TELEGRAM_CHAT_ID`) bilan bir xil bo‘lmasligi
   shart: kod buni tekshiradi va bir xil bo‘lsa post yubormaydi.
3. Guruhga faqat auditni ko‘rishi mumkin bo‘lgan xodimlarni qo‘shing.

## 2-qadam. Workspace ID’ni olish

Cloudflare D1 konsolida:

```sql
SELECT id, name FROM workspaces ORDER BY name;
```

Olingan UUID keyinchalik `TELEGRAM_WORKSPACE_ID` bo‘ladi. Agar qabul
bildirishnomasi allaqachon sozlangan bo‘lsa, bu qiymat o‘rnatilgan.

## 3-qadam. Guruh chat ID’sini olish

1. Botni guruhga qo‘shgach, guruhga oddiy xabar yozing.
2. Botni vaqtincha **admin** qiling (admin bo‘lmagan bot privacy mode sababli
   guruh xabarlarini ko‘rmasligi mumkin).
3. Bot tokeni bilan `getUpdates` chaqiring va `message.chat.id` ni oling —
   u `-100…` bilan boshlanadi.

Token bilan ishlaganda ehtiyot bo‘ling: tokenni chatga, commit’ga yoki umumiy
terminal tarixiga yozmang. Tekshiruvdan keyin botni oddiy a’zo qilib qo‘ysangiz
ham bo‘ladi — audit uchun faqat yuborish huquqi yetarli.

## `TELEGRAM_AUDIT_THREAD_ID` nima?

Telegram’da **Topics (forum)** yoqilgan supergruppa ichidagi har bir mavzu
(topic) o‘z raqamiga ega — bu `message_thread_id`. Audit xabarlarini guruhning
umumiy chatiga emas, aynan bitta mavzuga (masalan, «Audit») yuborish uchun shu
raqam kerak.

- **Musbat butun son**, 1–9 xonali, boshida nol yo‘q (`2`, `15`, `104` kabi).
- **Guruh oddiy guruh bo‘lsa** (Topics yo‘q) — bu sirni umuman o‘rnatmang.
- **Bo‘sh qoldirilsa** — xabar guruhning asosiy (General) chatiga tushadi.
- **Noto‘g‘ri qiymat** (manfiy son, harf, `0` bilan boshlanadigan) yozilsa,
  kod audit postini butunlay to‘xtatadi — xato logda ko‘rinadi, lekin xabar
  kelmaydi. Shubha bo‘lsa, sirni o‘chirib, umumiy chatga yuborishni sinang.
- `TELEGRAM_AUDIT_CHAT_ID` o‘zgarmaydi: u baribir guruhning `-100…` ID’si.

**Qanday topiladi:** mavzuni oching va havolasini nusxalang —
`https://t.me/c/1234567890/15`. Bu yerda `1234567890` — guruhning ichki ID’si,
`15` esa aynan `TELEGRAM_AUDIT_THREAD_ID`. Ishonchliroq usul: botni vaqtincha
admin qilib, mavzuga xabar yozing, `getUpdates` javobidagi
`message.message_thread_id` ni oling. Bu raqamni mavzu nomi bilan
almashtirmang — nom emas, faqat raqam qabul qilinadi.

## 4-qadam. Sirlarni Cloudflare’ga yozish

Qiymatlarni buyruq satriga argument qilib bermang — Wrangler so‘raganda
kiriting:

```bash
npm run wr -- secret put TELEGRAM_AUDIT_CHAT_ID
# Ixtiyoriy, forum topic uchun:
npm run wr -- secret put TELEGRAM_AUDIT_THREAD_ID
```

Avvaldan kerak bo‘lishi mumkin:

```bash
npm run wr -- secret put TELEGRAM_WORKSPACE_ID
npm run wr -- secret put TELEGRAM_BOT_TOKEN
```

Sirlar `xolt` Worker’iga yozilishi kerak. Lokal sinov uchun ularni faqat
gitga tushmaydigan `.dev.vars` fayliga yozing; `npm run demo` hech qachon
Telegram’ga xabar yubormaydi.

## 5-qadam. Kodni joylash

Agar audit kodi hali deploy qilinmagan bo‘lsa:

```bash
npm run cf:deploy
```

Faqat sir qo‘shgan bo‘lsangiz, qayta deploy shart emas — secret darhol
kuchga kiradi. Lekin kod eski bo‘lsa, audit funksiyasi umuman ishlamaydi.

## 6-qadam. Tekshirish

1. Xodimlar oqimida (`tel.xolt.uz`) ma’lum bir buyurtmani oching — guruhga
   «Qurilma ko‘rildi» xabari kelishi kerak.
2. O‘sha qurilmada holat yoki ta’mir izohini saqlang — «Qurilma yangilandi»
   xabari kelishi kerak.
3. Fon yangilanishlari (ro‘yxatni avtomatik yangilash) hodisa yaratmaydi.

Ikkita xabar kelmasa, quyidagi jadvalni tekshiring.

## Tez-tez uchraydigan sabablar

| Alomat | Sabab / yechim |
| --- | --- |
| Hech narsa kelmaydi | `TELEGRAM_WORKSPACE_ID` sessiyadagi workspace UUID’siga teng emas |
| Hech narsa kelmaydi | `TELEGRAM_AUDIT_CHAT_ID` manfiy `-100…` emas yoki qabul kanali ID’si bilan bir xil |
| Hech narsa kelmaydi | Bot guruhdan chiqarilgan yoki «xabar yuborish» huquqi yo‘q |
| Faqat «ko‘rildi» keladi | Saqlash amali `updated` hodisasini yuboradi; holat/izoh haqiqatan o‘zgarganini tekshiring |
| Xabar kechikadi | Yuborish 5 sekundlik muddat bilan **best effort**; qayta urinish yo‘q |
| Guruh forum, xabar umumiy chatga tushadi | `TELEGRAM_AUDIT_THREAD_ID` musbat topic raqami sifatida o‘rnatilmagan |
| Sirni almashtirdim, o‘zgarmadi | Secret noto‘g‘ri Worker’ga yozilgan yoki eski qiymat qolgan |

Muvaffaqiyatsiz yuborish saqlashni bekor qilmaydi va audit postini qayta
yubormaydi. Worker loglarida faqat umumiy xato va HTTP holat ko‘rinadi —
token, guruh ID va xabar matni logga tushmaydi.

## Xavfsizlik ro‘yxati

- Bot tokeni va chat ID hech qachon frontendga, gitga yoki chatga
  qo‘yilmaydi; faqat Worker secret’i yoki `.dev.vars`.
- Audit guruhini qabul kanali bilan aralashtirmang: kod ID’lar teng bo‘lsa
  post yubormaydi.
- Guruhga kirishni faqat auditni ko‘rishi mumkin bo‘lgan xodimlar bilan
  cheklang.
- Token tasodifan oshkor bo‘lsa, BotFather orqali darhol bekor qiling
  (`/revoke`) va yangi tokenni secret sifatida yozing.
- Avtomatik so‘rov trace’ini yoqmang: Bot API tokeni URL ichida bo‘ladi.

## Audit bot ishlamayapti: tekshirish tartibi

1. **Alohida bot yaratmadingizmi?** Audit uchun yangi token yo‘q:
   `TELEGRAM_AUDIT_BOT_TOKEN` degan o‘zgaruvchi mavjud emas. Audit postlari
   `TELEGRAM_BOT_TOKEN` (qabul bildirishnomasi boti) orqali yuboriladi. Yangi
   bot yaratgan bo‘lsangiz, u hech qachon ishlatilmaydi — o‘sha yangi botni
   guruhga qo‘shish ham yordam bermaydi, tokenni
   `TELEGRAM_BOT_TOKEN`ga yozish esa qabul bildirishnomasini buzadi.
2. **Qayerda amal bajarildi?** Audit faqat **xodimlar oqimida**
   (`tel.xolt.uz`) qurilmani ochish yoki saqlashda yuboriladi. Asosiy ilovada
   (`xolt.uz`) qabul qilish faqat qabul bildirishnomasini yuboradi; audit
   posti chiqmaydi. Sinovni feed’da bajaring.
3. **Workspace mos keladimi?** `TELEGRAM_WORKSPACE_ID` — xodim sessiyasidagi
   workspace UUID’si bilan **aynan** bir xil bo‘lishi kerak. Boshqa workspace
   hech narsa yubormaydi.
4. **Chat ID qoidalari.** `TELEGRAM_AUDIT_CHAT_ID`:
   - manfiy, `-100…` ko‘rinishida (`@username` emas);
   - `TELEGRAM_CHAT_ID` (qabul kanali) bilan bir xil bo‘lmasligi shart;
   - bot o‘sha guruhda bo‘lishi va **xabar yuborish** huquqi bo‘lishi kerak
     (admin qilish shart emas).
5. **Thread ID.** Forum topic uchun `TELEGRAM_AUDIT_THREAD_ID` musbat son
   bo‘lishi kerak. Noto‘g‘ri qiymat butun auditni o‘chirib qo‘yadi. Guruh
   forum bo‘lmasa, bu sirni o‘chiring.
6. **Sirlar qayerda?** `npm run wr -- secret list` bilan nomlarni tekshiring.
   Qiymatlar `xolt` Worker’ida bo‘lishi kerak; lokal testda `.dev.vars`.
7. **Demo rejim.** `npm run demo` va `DEMO_MODE=true` hech qachon Telegram’ga
   yozmaydi.

Loglarni ko‘rish:

```bash
npm run wr -- tail
```

Endi sozlama xatosi jimgina yo‘qolmaydi: logda
`Topic audit is disabled by configuration` va `reason`
(`TELEGRAM_AUDIT_CHAT_ID`, `TELEGRAM_AUDIT_THREAD_ID`,
`TELEGRAM_WORKSPACE_ID-or-TELEGRAM_BOT_TOKEN`, `DEMO_MODE`) chiqadi. Qiymatning
o‘zi logga tushmaydi.

Yuborish **best effort**: 5 sekundlik muddat, avtomatik qayta urinish yo‘q.
Telegram vaqtincha ishlamasa ham saqlash bekor qilinmaydi — keyingi amalda
yana uriniladi. Guruhga hech narsa kelmasa va logda sozlama xatosi bo‘lmasa,
botning guruhdan chiqarilmaganini va yozish huquqini tekshiring.
