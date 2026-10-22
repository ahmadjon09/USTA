# xolt · 1.1 — sozlamalar va sandbox tuzatishlari

2026-10-22. Loyiha katalogi: `xolt/`. Yangilangan manba arxivi: `xolt-source.zip`.

## Sozlamalar qayerda?

Chap menyudagi **Sozlamalar** yoki yuqoridagi ⚙ tugmasini bosing. Telefonda ham yuqoridagi tugma doim ko‘rinadi.

Bo‘limlar:

- **Ko‘rinish** — har bir foydalanuvchi uchun qurilmada saqlanadigan shaxsiy sozlamalar.
- **Servis markazi** — markaz nomi, shahar, topshirish rasmi siyosati. Buni faqat administrator o‘zgartiradi; serverga saqlanadi.
- **Printer** — shu qurilmaning BLE GATT UUID va ESC/POS sozlamalari.
- **Xavfsizlik** — profil, tizimdan chiqish va PWA o‘rnatish.

### Ko‘rinish sozlamalari

| Sozlama             | Tanlovlar                                                         |
| ------------------- | ----------------------------------------------------------------- |
| Sana                | `22.10.2026`, `22/10/2026`, `2026-10-22`, `22 okt 2026`, `22-okt` |
| Soat                | 24 soat / 12 soat (AM/PM)                                         |
| Soniyalar           | Ko‘rsatish / yashirish                                            |
| Faollik vaqti       | “5 daqiqa oldin” / to‘liq sana va vaqt                            |
| Shrift              | Inter / tizim shrifti / klassik (Georgia)                         |
| Matn o‘lchami       | Kichik / standart / katta                                         |
| Qalinlik            | Odatdagi / qalinroq                                               |
| Elementlar oralig‘i | Qulay / ixcham                                                    |
| Til                 | Lotin / kirill                                                    |

O‘zgarishlar darhol qo‘llanadi va **avtomatik saqlanadi**. “Sozlamalarni saqlash” tugmasi ham mavjud. “Standartga qaytarish” foydalanuvchi ma’lumotlarini emas, faqat ko‘rinish sozlamalarini tiklaydi. Yon tomondagi jonli namuna natijani ko‘rsatadi.

Ular bosh sahifa, qurilmalar jadvali, qurilma tafsiloti/tarixi, faollik, hisobotlar, xodimlar, profil va ochiq QR sahifasidagi tegishli matn/sanalarga qo‘llanadi. Excel ham tanlangan sana/soat formatidan foydalanadi; vaqt Toshkent vaqtida chiqadi. Offline sahifa matn sozlamalarini xavfsiz o‘qiydi. Sana/vaqt ko‘rinishini almashtirish bazadagi ISO/UTC qiymatlarini, saralashni yoki tarixni o‘zgartirmaydi. Vaqt mintaqasi — Toshkent, UTC+5.

### Lokal saqlash

Kalit: `localStorage['xolt.preferences.v1']`. Bu shaxsiy formatlar serverga yuborilmaydi, admin huquqini talab qilmaydi va boshqa xodimlarning qurilmasiga ta’sir qilmaydi. Bir brauzer profilidagi ochiq xolt tablari o‘zaro yangilanadi. Bir origin/brauzer profilida turli akkauntlar bir xil qurilma sozlamalaridan foydalanadi. Boshqa domen yoki brauzer — alohida xotira.

Oldingi `ustax-locale` va `ustax-printer` kalitlari moslik uchun o‘qiladi. Autentifikatsiya tokenlari localStorage’da saqlanmaydi. Rebrendingda sessiya cookie nomi `xolt_session` (production’da `__Host-xolt_session`) bo‘ldi; oldingi tab login so‘rasa qayta kiring. Bazadagi yozuvlar o‘chirilmaydi.

**Muhim:** brauzer yoki iframe lokal xotirani taqiqlasa yoki disk kvotasi to‘lsa, doimiy saqlashni ilova majburlay olmaydi. Bunda xolt ishlashda davom etadi, tanlovlar joriy seans xotirasida turadi va Sozlamalarda ogohlantirish chiqadi. Doimiy saqlash uchun alohida oynada oching va sayt xotirasiga ruxsat bering. Brauzer ma’lumotlarini o‘chirish sozlamalarni ham o‘chiradi.

## Sandbox bo‘yicha o‘zgartirishlar

Bu o‘zgarishlar foydalanuvchi duch kelgan har bir xatoning yagona sababi tasdiqlandi degani emas. Quyidagi buzilish yo‘llari tuzatildi va regressiya sinovlari qo‘shildi:

1. **Xotira xatolari butun interfeysni yiqitmaydi.** Avval locale o‘qish/yozish va printer saqlashda himoyalanmagan localStorage murojaatlari bor edi. Endi SecurityError, kvota, buzilgan JSON va cookie cheklovlari ushlanadi.
2. **Navigatsiya mustaqil kuzatiladi.** Sahifalar, filtrlar va URL-modal holati `useSyncExternalStore`, o‘zgarish hodisasi va `popstate` orqali yangilanadi. Next’ning ichki `__NA` holati ko‘chirilmaydi. Oddiy rejimda Back/Forward ishlaydi. History API taqiqlansa, seans ichida navigatsiya davom etadi; brauzer taqiqlagan manzil/Back tarixini bu rejimda majburan yozib bo‘lmaydi.
3. **Mobil menyu tuzatildi.** Menyudan sahifa tanlash menyu history yozuvini almashtiradi. Sidebar kichik balandlikda scroll bo‘ladi; Sozlamalar asosiy menyuga va yuqori panelga chiqarildi.
4. **Cheksiz kutish va tushunarsiz API xatolari kamaytirildi.** So‘rovlar 20 soniyali limitga ega; proxy JSON o‘rniga bloklovchi HTML yuborsa, foydalanuvchiga tushunarli xabar chiqadi. Backend xatolari va CSRF/RBAC tekshiruvlari saqlanadi.
5. **Eski preview resurslari.** Development rejimida ilovaning oldingi service workeri ro‘yxatdan chiqariladi, eski xolt/ustax statik keshlari tozalanadi. Development CSP inline/HMR skriptlariga mos; production nonce CSP, HTTPS va iframe himoyalari yumshatilmagan.
6. **Tugmalar.** Umumiy Button odatda `type="button"`; haqiqiy formalar aniq `type="submit"`. Nusxalash uchun Clipboard API cheklansa, eski brauzer fallback’i ishlatiladi.

### Sinovlar va ularning chegarasi

- **40/40**: 29 unit + 11 haqiqiy PostgreSQL 17 testi.
- **18/18**: Playwright brauzer ssenariylari. Barcha olti sahifa, sozlamalar tablari, Back/Forward, formalar, saqlash, public QR, Excel, worker huquqlari va 360 px mobil ekran qamrab olindi.
- Alohida testlar localStorage va History API’ni ataylab bloklaydi. Navigatsiya va modal oynalar ishlashda davom etdi.
- Haqiqiy lokal HTTP serverdan boshqa origindagi `sandbox="allow-scripts allow-same-origin allow-forms"` iframe sinovi o‘tdi. Yangi format/navigatsiya testlarida browser runtime/hydration xatolari kuzatilmadi.
- TypeScript, Next production/OpenNext build, Wrangler dry run va Pages artifact tayyorlash o‘tdi. **Haqiqiy Cloudflare deployment qilinmadi.**

Tashqi `e2b.app` manziliga bevosita, platforma tokenisiz kirish urinishida gateway **403 “Missing traffic access token”** qaytardi. Shu sababli Arena’ning autentifikatsiyalangan tashqi iframe’ini shu tekshiruvdan to‘liq tasdiqlash mumkin emas. Lokal testlar tashqi platforma tekshiruvi deb ko‘rsatilmaydi. Preview’ni Arena’dagi **Live Preview** boshqaruvi orqali oching; eski tab bo‘lsa qayta yuklang. Gateway ruxsatini ilova ichidagi CSRF’ni o‘chirib yoki haqiqiy secret’larni brauzerga chiqarib hal qilish mumkin emas.

File viewer’dagi tarmoqsiz `allow-scripts` preview Next.js serverining o‘rnini bosmaydi: to‘liq ilova uchun Live Preview yoki `npm run demo` kerak. Kamera, Bluetooth, yuklab olish, popup va print ruxsatlari iframe/brauzer tomonidan alohida cheklanishi mumkin. Bunday apparat/platforma ruxsatlarini dastur yashirincha chetlab o‘tmaydi; QR uchun qo‘lda qidirish mavjud. Fizik printer sinovdan o‘tkazilmagan.

## Qo‘shimcha: dizayn va sticky header

- Sozlamalar stili alohida `components/settings-view.module.css` ga ko‘chirildi va komponentga bevosita ulandi. Umumiy CSS’dagi eski, takrorlangan sozlama qoidalari olib tashlandi.
- Sana/vaqt va matn alohida kartalarda. Inputlar, switchlar, shrift tanlash, saqlash amallari va jonli namuna yagona dizaynda qayta ishlangan.
- Mobil ekranda to‘rtta tab 2×2 ko‘rinishda joylashadi; oxirgi bo‘lim yashirinib qolmaydi.
- Asosiy header `position: sticky; top: 0` bilan sahifa scrollida yuqorida turadi. Oq fon kontent aralashib ketishiga yo‘l qo‘ymaydi. Modal va mobil menyu header’dan yuqori qatlamda qoladi.
- Desktop va 360 px mobil testlari CSS yuklanganini, header joyini, katta matnda toshib ketmaslikni hamda modal/menyu qatlamlarini tekshiradi. Yangilangan **18/18** Playwright ssenariysi o‘tdi. Bu kosmetik o‘zgarishlardan keyin to‘liq tashqi Cloudflare deploy qayta bajarilmadi; oldingi build/dry-run natijalari 1.1 bazasiga tegishli.

## Ishga tushirish

```bash
cd xolt
npm ci
npm run demo
```

Node 22 tavsiya etiladi (`.nvmrc`). Ilova `0.0.0.0:3000` da ochiladi. Demo administrator bo‘lib ochiladi. Login zarur bo‘lsa: **+998901234567 / XoltDemo2026!**. Bu faqat demo; production uchun [DEPLOYMENT.md](DEPLOYMENT.md) dagi talablarni bajaring.

Asosiy yangi modullar: `lib/display-preferences.ts`, `lib/client/storage.ts`, `lib/client/navigation.ts`, `components/providers.tsx`, `components/settings-view.tsx`. To‘liq kod va sozlamalar arxivda bor; shaxsiy `.env.local`, demo ma’lumotlari va dependency/build papkalari arxivga kiritilmagan.
