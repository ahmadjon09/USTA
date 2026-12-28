# Ustaxona · 1.15 - mikrofon yo‘li tuzatildi: AudioWorklet, statik worker va «nima ishlamayapti» javobi

2026-12-28.

**Uch narsa buzilgan edi.**

1. **Ovoz hech narsa qaytarmasdi va konsolda xato ham yo‘q edi.** Ikki sabab
   bir-birini yashirgan:
   - ishchi (worker) kodi `Function.prototype.toString()` bilan yig‘ilib, blob
     URL dan ishga tushardi — ya’ni brauzerda ishlaydigan kod bundler nima
     yozsa, o‘sha bo‘lardi. Bundler bitta yordamchi funksiya qo‘shsa, ishchi
     umuman ishlamay qolardi;
   - model yuklanishida xato bo‘lsa, xabar **hech kimga yuborilmasdi**
     (`reported` bayrog‘i butun xabarni yutib yuborardi). Natija: «tugma
     bosiladi, hech narsa bo‘lmaydi», konsol toza.
   Endi ishchi — oddiy statik fayl: `public/voice/asr-worker.js`,
   `worker-src 'self'` ruxsat beradi, blob ham, `toString()` ham yo‘q. Xato
   bo‘lsa, sababi panelda va `console.error` da ko‘rinadi.

2. **`ScriptProcessorNode` eskirgan** (konsoldagi deprecation ogohlantirish
   shundan). U asosiy oqimda ishlaydi, ya’ni uzoq render yoki Gemini javobi
   ovozdan bo‘laklarni yeb qo‘yardi. Endi ovoz **AudioWorklet** ichida
   yig‘iladi (`public/voice/capture-worklet.js`, 2048 kadr = ~43 ms), asosiy
   oqim faqat 16 kHz ga keltiradi. AudioWorklet bo‘lmagan brauzerda avtomatik
   eski usulga qaytadi — jimlikdan ko‘ra eski usul yaxshi.

3. **Sozlamalar sahifasi mavzuga bo‘ysunmasdi.** `settings-view.module.css`
   butunlay hex bilan yozilgan edi (170 ta qiymat), shuning uchun qorong‘i
   mavzuda katta bloklar oqligicha qolardi. Endi sahifaning o‘z tokenlari bor
   (`--settings-surface`, `--settings-ink`, `--settings-line`, …), ular yorug‘
   va qorong‘i rejim uchun ikki marta e’lon qilinadi, va `app/globals.css` dagi
   23 ta adashgan hex ham tokenlarga o‘girildi. `tests/settings-theme.test.ts`
   qoidani ushlab turadi: sahifa CSS’ida hex faqat token ta’rifida bo‘lishi
   mumkin.

**Ikkinchi va keyingi yozuvlar umuman ishlamasdi.** Ishchi `stop` dan keyin
seansni bo‘shatadi, klient esa yangi seans so‘ramasdi (`start` xabari hech
qachon yuborilmasdi). Natijada ikkinchi bosishdan boshlab audio bor joyga
ketardi: xato yo‘q, matn yo‘q. Endi har bir yozuv boshida `start` yuboriladi
(`tests/on-device-asr.test.ts` shuni qo‘riqlaydi), va seanssiz audio kelsa
ishchi konsolga ogohlantirish yozadi.

**«Nima ishlamayapti?» degan savolga javob.** Yozuv paytida panel endi ikki
narsani ajratadi: agar 2.5 soniya ichida mikrofon umuman ovoz eshitmasa —
«Ovoz eshitilmayapti…», agar mikrofondan ovoz kelsa-yu model javob bermasa —
«Model javob bermayapti…». Ishchi xatosi bo‘lsa, xabar oxirida texnik sabab
ham ko‘rsatiladi. Bu — «ishlamayapti» degan xabarni tekshirsa bo‘ladigan
xabarga aylantiradi.

**Tekshiruv.** `tests/tinyasr-capture.test.ts` (AudioWorklet oqimi, 16 kHz ga
keltirish, ScriptProcessor zaxirasi, mikrofon darajasi) va statik ishchi
protokoli; `tests/settings-theme.test.ts` (qorong‘i rejim qamrovi, hex
qoidasi). Ishchi fayli Node’da haqiqiy wasm + model bilan uchidan-uchiga
yurgizildi: `init` → `ready` ~1.1 s, `audio` → hodisalar, `stop` → `finished`.

# Ustaxona · 1.14 - ovoz endi haqiqiy real vaqtda: tinyasr (WebAssembly) va Gemini'ga barqaror matn

2026-12-28.

**Nega «lokal model» ishlamayotgan edi?** Sozlamalardagi kartada o‘zbek modeli
(`ahmadjon09/tinyasr`, `models/uz.tzf.gz`) yuklab olinardi, lekin **hech qanday
kod uni ishlatmasdi**: mikrofon eski Whisper yo‘lida qolgan edi. Whisper esa har
bir bo‘lakni alohida transkripsiya qilardi — 3–6 soniyalik kechikish, takror
so‘zlar va «model yuklanmadi» xatolari. Endi haqiqiy dvigatel ulandi.

**Tinyasr — oqim (streaming) bilan ishlaydi.** `lib/client/tinyasr-worker.ts`
WebAssembly modulini yuklaydi (`web/tinyasr.wasm`, ~0.9 MB) va 16 kHz mono PCM
ni to‘g‘ridan-to‘g‘ri modelga uzatadi. Model ichida Silero VAD va «gap tugadi»
(eou) kallasi bor, shuning uchun:

- so‘zlar **~300 ms** ichida ko‘rinadi (avval 3–6 s kutish bor edi);
- tugallangan so‘z bir marta `commit` bo‘ladi va boshqa o‘zgarmaydi, ochiq
  qolgan so‘zlar esa `partial` bo‘lib yangilanadi — shu sababli jonli matn
  «sakrab» ketmaydi;
- `eou` signali (p > 0.5) fikr tugaganini aytadi — formani aynan shu paytda
  to‘ldirish uchun ishlatiladi;
- VAD tufayli jimlik va shovqin modelga umuman yetib bormaydi.

**Uch yozuv varianti.** Sozlamalarda tanlangan yozuv endi haqiqatan ham
natijaga ta’sir qiladi: lotin → `uz-Latn`, kirill → `uz-Cyrl`, aralash →
`uz-Latin-Russian` (ruscha texnik atamalar saqlanadi). Modelning o‘zi 39 MB
xotiraga ochiladi, ~33 MB yuklab olinadi va Cache API’da saqlanadi; dvigatel va
VAD ham shu keshda, shuning uchun keyingi seanslar **oflayn** ishlaydi. Birinchi
yuklab olish paytida aytilgan gap yo‘qolmaydi: ishchi oqim 120 soniyagacha
audioni buferlaydi va model tayyor bo‘lishi bilan tanidiradi.

**Gemini’ga matn yuborish ham o‘zgardi.** Ilgari har bir `partial` (yarim
so‘zlar bilan) `/api/ai/fill` ga ketardi. Endi faqat **commit qilingan** matn
yuboriladi: 550 ms debounce, 4 ta yangi so‘z bo‘lsa 120 ms, va model «gap
tugadi» desa darhol. Ya’ni forma jonli to‘ldiriladi, lekin keyin o‘zgarib
ketadigan so‘z maydonga tushmaydi.

**Lug‘at biasing.** Model endi texnikaning o‘z so‘zlarini kutadi:
`lib/accessories.ts` dagi qurilma va aksessuar lug‘ati (`EKG kabeli`, `ЭКГ`,
`elektrokardiograf`, `USI datchigi`, `Ultrafon gel`, `kartridj`, `220V kabel`)
`session_set_context` orqali dekodlashga beriladi — shu so‘zlar oddiy o‘zbek
modelida eng ko‘p buziladigan so‘zlar edi.

**Sozlamalar kartasi.** «Yuklab olish» tugmasi endi model bilan birga dvigatel
(wasm) va VAD ni ham keshlaydi, kesh hajmi ular bilan birga hisoblanadi va
«O‘chirish» ikkala keshni ham tozalaydi. Ya’ni tugma «qurilma tayyor, oflayn
ishlaydi» degani — ilgari faqat 33 MB model yuklanib, dvigatel keyin
kerak bo‘lardi.

**Gemini’ga matn yuborish bo‘yicha tadqiqot.** Live API (`BidiGenerateContent`)
imkoniyatlari, `realtimeInput.text` va `clientContent.turnComplete` farqi,
120 soniyalik jimlik qoidasi va bu loyihaga qaysi biri mos kelishi
`docs/GEMINI-LIVE-MATN.md` da yozildi.

**Tekshiruv.** `tests/tinyasr-web.test.ts` hodisalarni matnga aylantirish,
til kodlari va «audio qurilmadan chiqmaydi» qoidalarini qamraydi. Dvigatelning
o‘zi Node’da haqiqiy wasm + model bilan uchidan-uchiga tekshirildi: model
~270 ms da yuklandi, seans ochildi, 3.2 s jimlik `events: []` qaytardi.
`tests/tinyasr-store.test.ts` esa «bitta tugma — butun oflayn tanigich»
va’dasini ushlab turadi.

**Litsenziya.** tinyasr — dvigatel ham, model fayllari ham **GPL-3.0-or-later**
(Silero VAD — MIT). Ya’ni tarqatiladigan build GPL-3.0 bo‘lishi va manba kodi
ochiq bo‘lishi kerak. Repozitoriy ochiq, lekin `LICENSE` fayli yo‘q — agar bu
yo‘l tanlansa, GPL-3.0 matnini qo‘shish kerak. Muqobil sifatida MIT litsenziyali
eski Whisper yo‘li (`lib/asr-model.ts`, `/api/ai/model/...`) kodda saqlanib
qoldirildi.

# Ustaxona · 1.13 - barcha selectlar matn maydoni kabi, mikrofonni vaqtincha yashirish

2026-12-28.

**Endi har bir tanlash maydoni oddiy matn maydoniga o‘xshaydi.** Ilgari
`<select>` brauzerning o‘z ko‘rinishida qolgan edi: matni o‘chgan, o‘qchasi
operatsion tizimniki, ro‘yxati esa OS menyusi — «Muassasa» maydoni yonida
begona ko‘rinardi. Endi bitta komponent (`components/ui/select-field.tsx`)
hamma joyda ishlaydi: chegara, balandlik, shrift va fokus halqasi boshqa
maydonlar bilan bir xil, o‘qcha o‘zimizniki, ro‘yxat esa ilova ichida
ochiladi va joriy variant belgilanadi.

Xatti-harakati ham bir xil:

- **Birinchi bosishdayoq fokus matnga tushadi** — desktopda ham, telefonda
  ham (ikkinchi tegish kerak emas), xuddi «Muassasa» maydonidek. Fokus bilan
  ro‘yxat ham ochiladi, matn tanlanadi, shuning uchun birinchi harf yozilishi
  bilan filtr boshlanadi.
- Yozib filtrash kirill/lotin farqini bilmaydi (`чуст` → «Chust»).
- O‘qcha bosilsa ro‘yxat ochiladi/yopiladi, telefonda klaviatura chiqmaydi.
- Klaviatura: ↓/↑ tanlaydi, Enter tasdiqlaydi, Escape bekor qiladi, Tab yopadi
  va tanlovni saqlaydi.
- Tashqariga bosilsa ro‘yxat yopiladi, yozilgan matn tashlanadi va maydon
  tanlangan variant nomiga qaytadi. Tanlov o‘zgarmasa `onChange`
  chaqirilmaydi (statistika filtri keraksiz so‘rov yubormaydi).

**Mikrofon panelini vaqtincha yashirish.** «Qurilma qo‘shish» modalida ovoz
panelining o‘ng yuqorisida × paydo bo‘ldi: uni bossangiz panel yig‘iladi
(yozuv bo‘lsa bekor qilinadi) va o‘rnida ixcham «Ovozli kiritish» tugmasi
qoladi. Maydonlarni mikrofon panelisiz to‘ldirish kerak bo‘lganda shu tugma
bilan qaytariladi. Holat saqlanmaydi — modal yopilib qayta ochilsa, panel
yana o‘z joyida turadi.

**Testlar.** `tests/select-field.test.ts` yangi komponentning fokus, filtr,
klaviatura va tanlash xatti-harakatini jsdom’da tekshiradi (`jsdom` dev
bog‘liqligi sifatida qo‘shildi). e2e spetsifikatsiyalari `selectOption()`
o‘rniga `tests/e2e/select-helpers.ts` dagi `chooseOption()` /
`chooseOptionByLabel()` / `openOptionCount()` yordamchilarini ishlatadi, joriy
qiymat esa `data-value` atributidan o‘qiladi.

# Ustaxona · 1.12 - ovoz modeli endi to‘liq o‘z serverimizdan (CSP tuzatildi)

2026-12-28.

**Nega «qurilmadagi» model Hugging Face’ga so‘rov yuborardi?** Modelning o‘zi
qurilmada hisoblaydi (audio hech qayerga ketmaydi), lekin uning *fayllari* va
Transformers.js kutubxonasi ilova ichida emas edi: ishchi oqim ularni birinchi
bosishda `cdn.jsdelivr.net` va `huggingface.co` dan yuklab olardi. Ilovaning
qat’iy CSP’si (`connect-src 'self'`) buni to‘g‘ri bloklaydi, shuning uchun
mikrofon umuman ishlamay, konsolda `Refused to connect` / `ERR_BLOCKED_BY_CLIENT`
xatolari ko‘rinardi. Endi bu ikki manba ham **o‘z domenimizdan** beriladi:

- model fayllari — `/api/ai/model/<repo>/<fayl>` (`app/api/ai/model/[...file]`),
  faqat `davron112/whisper-tiny-uz-onnx` repo’sining ruxsat etilgan fayllari;
- Transformers.js va ONNX Runtime wasm — `/asr/<versiya>/<fayl>`
  (`app/asr/[version]/[...file]`), faqat qotirilgan bitta versiya.

Ikkalasi ham bir yillik `immutable` kesh bilan qaytadi, Cloudflare chekkasida
keshlanadi va brauzer ularni Cache API’da saqlaydi — shuning uchun 60 MB’lik
model qurilmaga bir marta tushadi, keyingi safar (internet bo‘lmasa ham)
qaytadan yuklanmaydi. Yorliqda faqat ilovaning o‘z manzillari ko‘rinadi,
CSP esa kengaytirilmadi: `connect-src 'self'` o‘z holida qoldi. WebAssembly
uchun `script-src`ga faqat `'wasm-unsafe-eval'` qo‘shildi (u satr-eval’ga
ruxsat bermaydi, faqat wasm kompilyatsiyasini ochadi) — usiz brauzer ONNX
Runtime’ni umuman ishga tushirmasdi.

Qo‘shimcha: `npm run asr:prepare` bilan runtime fayllarini `public/asr/`
ichiga ko‘chirib qo‘yish mumkin — u holda statik fayllar proxy o‘rniga
javob beradi va jsDelivr’ga umuman murojaat qilinmaydi.

# Ustaxona · 1.11 - ovozli kiritish: qulflash, sticky panel, jonli animatsiyalar va tezroq pagination

2026-12-28.

**Mikrofon endi Telegram’nikiga o‘xshab qulflanadi.** Tugmani bosib turish
oldingidek ishlaydi, lekin endi yana uchta yo‘l bor: tez tegish yozuvni
qulflaydi, yozib turgan holatda barmoqni tepaga surish ham qulflaydi (yoki
yonidagi qulf tugmasi), chapga surish yozuvni tashlab yuboradi. Qulflanganda
tugma «Yuborish» bo‘ladi va holati qulflangan ko‘rinishda ajralib turadi;
klaviaturadan ham xuddi shunday — Enter/Space yozuvni qulflaydi, yana bosish
yuboradi, Escape bekor qiladi. Har bir maydondagi kichik mikrofon ham shu
tartibda ishlaydi, faqat chapga sursa maydon yozuv boshlanishidan oldingi
qiymatiga qaytadi.

**Panel formani aylantirganda ham ko‘rinib turadi.** Ovoz paneli modal
ichida sticky bo‘ldi: pastga scroll qilinganda ham tepada qoladi, yozuvni
yuborish uchun yuqoriga qaytish shart emas.

**Jonli ta’sir.** Yozib turganda jonli yozuv oxirida miltillovchi kursor,
ovoz darajasiga mos harakatlanadigan to‘lqin chiziqlari va o‘tgan vaqt
hisoblagichi chiqadi; qulfga o‘tishda va yuborishda yengil tebranish
(vibration) bor. Model endi tugmaga hover/fokus bo‘lganda oldindan
yuklana boshlaydi — birinchi gapirishdagi kutish qisqaradi. Partial
yozuvlar ham tezroq yuboriladi: yangi so‘zlar ko‘payganda Gemini’ga
tekshirish uchun darhol, jim bo‘lganda 0,55 soniya debounce bilan.
AI to‘ldirgan maydon bir zum yashil halo bilan yonganib, ko‘zga tashlanadi
— qaysi maydonlar to‘ldirilgani qidirib o‘tirish shart emas. Ishora hintlari faqat birinchi marta ko‘rinadi: birinchi yozuvdan keyin (yoki × bilan yopilganda) shu qurilmada qayta chiqmaydi.

**Pagination va SWR kesh.** Jadval sahifalari endi so‘ralgan sahifa
o‘lchamini (8/16/32) to‘g‘ri hisoblaydi — oldin 8 qat’iy yozilgandi.
Avval ko‘rilgan sahifa/filtrga qaytganda server so‘rovi ketmaydi (SWR
kesh), tugma ustiga olib borilganda yoki fokuslanganda maqsad sahifa
oldindan yuklanadi, sahifa almashtirish tugmalari esa fon yangilanishi
tugashini kutmay turib bosiladi. Biror joyda o‘zgarish bo‘lganda (qo‘shish,
tahrir, holat) ko‘rinib turgan sahifa yangilanadi va qolgan keshlangan
sahifalar tashlab yuboriladi — eskirgan nusxa ko‘rinmaydi.

# Ustaxona · 1.10 - CSP tuzatishlari, settings kartasi dizayni va Vebox footer havolasi

2026-12-28.

**Brauzer konsolidagi ikki CSP xatosi tuzatildi.** Birinchisi — mavzu
skripti: ildiz layoutdagi inline skript middleware har so‘rovda chiqaradigan
nonce’ni olmasdan qolgan, shu bois qat’iy production CSP uni bloklagan
(«Executing inline script violates … script-src»). Endi layout `x-nonce`
sarlavhasini o‘qib, skriptga shu nonce’ni beradi. Ikkinchisi — ovoz modeli:
«Modelni yuklab olish» `github.com` manzilidan boshlanib, u yerdan
`raw.githubusercontent.com` ga yo‘naltirilardi; ikkala qadam ham
`connect-src` ga kirmagani uchun yuklash bloklangan. Model endi to‘g‘ridan-
to‘g‘ri raw manzildan yuklanadi va aynan shu bitta manzil `connect-src` ga
qo‘shildi (skript emas, faqat `fetch` — begona kod bajarilmaydi). Ilgari
demo/sinovda shu modelni keshlab olgan qurilmalar uni qayta yuklamaydi.
CSP’ning o‘zi `lib/security-policy.ts` dagi `buildContentSecurityPolicy`
funksiyasiga chiqarildi va testlar model manzili bilan allowlist bir xil
manzilni ko‘rsatishini ham, layout skripti nonce olishini ham tekshiradi.

**Settingsdagi ovoz kartasi qolgan bo‘limlar bilan bir xil dizaynga
keltirildi.** Kartochka ilgari mavjud bo‘lmagan CSS klasslariga tayanib,
hammasi inline stillar va ko‘k rang bilan chizilgandi. Endi u «Ko‘rinish»
bo‘limidagi kartochkalar bilan bir xil: oq panel, `settings-section-heading`
sarlavhasi (ikonka qutisi, tavsif, «03» raqami), shrift variantlaridek
tanlangan holati yashil radio-variantlar, yashil progress chizig‘i va umumiy
`form-error` xatosi. Boshqa sahifalardagi kabi tugmalar ham umumiy
`Button` orqali qoladi.

**Footer Vebox’ga bog‘landi.** Asosiy footer endi «© 2026 Ustaxona. Vebox
tomonidan boshqariladi» deb yoziladi, mijoz QR sahifasidagi footer ham
shunday; «Vebox» so‘zi `https://vebox.uz` havolasiga aylandi (yangi
oynada ochiladi). Matn uchala tilde ham yangilandi — kirill yozuvunda ham
«Vebox» lotincha qoladi.

# Ustaxona · 1.9 - ovozli kiritish: mavjud muassasani tanlash va tezroq javob

2026-11-27.

**Ikki muammo tuzatildi.** Ilgari AI ovozdan eshitgan muassasa nomini
o‘zicha to‘liq rasmiy nomga aylantirardi yoki qisqartmani («22 o.p.») matn
sifatida qoldirardi, natijada ro‘yxatda allaqachon bor muassasa ustiga yangi
nusxa yaratilardi. Endi model faqat **transkripsiya** qiladi (nomni
kengaytirmaydi, to‘qimaydi), muassasa va tuman esa **lokal**, ilova allaqachon
yuklagan ro‘yxat bo‘yicha moslanadi (`lib/organization-directory.ts`).

**Qanday moslanadi.** «Pop tumani 22 o.p.», «Pop tuman 22 OP», «Поп тумани
22 о.п.» va «pop tumani 22-son oilaviy poliklinikasi» — barchasi mavjud
**Pop tuman 22-son oilaviy poliklinika** yozuvini tanlaydi. Qisqartmalar
(`o.p.`, `OP`, `OSHP`, `TTB`, `SES`) va imlo farqlari (lotin/kirill, tutuq
belgisi, bitta harf xatosi) hisobga olinadi. Qoidalar ehtiyotkor: aytilgan
**har bir raqam** mos kelishi shart («22» hech qachon «21-sonli»ga
tushmaydi), nomda **aytilmagan raqam** bo‘lsa mos kelmaydi («Chodak» —
«Chodak-2» emas) va ko‘pi bilan **ikki** aytilmagan so‘z qolishi mumkin.
Shubhali yoki noma’lum nom o‘zgartirilmaydi: u aytilganidek qoladi va
**Qabul qilish** uni shu nom bilan yangi muassasa sifatida saqlaydi — bu
talab qilingan xatti-harakat.

**Tuman.** «Pop tumani» iborasi muassasa nomi ichida kelsa ham tuman
tanlanadi; «Namangan shahri» va «Namangan tumani» aralashtirilmaydi. Faqat
nosozlik aytilsa, formada allaqachon tanlangan tuman (`x-ustaxona-district`
sarlavhasi) qidiruv doirasini toraytiradi.

**Tezlik.** System prompt qisqartirildi va 260 muassasa ro‘yxati endi
promptga qo‘shilmaydi — so‘rov kichik qoladi. `temperature: 0`, minimal
thinking, 512 tokenli javob chegarasi va 12 soniyalik timeout bilan javob
tezroq qaytadi; ovoz va katalog bir vaqtda o‘qiladi.

Sinovlar: `tests/organization-directory.test.ts` qisqartma, kirill, shahar/
tuman farqi, raqam qoidalari va noaniq holatlarni; `tests/voice-assistant.test.ts`
esa uchdan-uchga oqimni (mavjud muassasani qayta ishlatish, yangi nomni
saqlash, tanlangan tuman bo‘yicha qisqartma, prompt hajmi) tekshiradi.

# Ustaxona · 1.8 - «Tuzatilmadi» holati

2026-11-16.

**Ta’mirlash bosqichining ikkinchi yakuni.** Qurilmani yangilash oynasida
(«Holatni yangilash») «Tuzatildi» va «Egasiga topshirildi» yonida
**«Tuzatilmadi»** maydoni paydo bo‘ldi. Usta qurilmani ta’mirlab bo‘lmasligini
belgilaydi va sababini yozadi: «Plata kuygan, ehtiyot qism topilmadi». Ikkala
yakun bir-birini istisno qiladi; «Egasiga topshirildi» tanlangan yakun ustiga
qo‘yiladi, chunki ta’mirlanmagan qurilma ham mijozga qaytariladi. Tanlov
qaytarilsa (ikkala belgi olib tashlansa) qurilma yana «Ta’mirlanmoqda»ga o‘tadi
va sanalar tozalanadi.

**Qayerda ko‘rinadi.** Holat belgisi, qurilmalar jadvalidagi filtr tabi va
hisoblagichi, dashboard halqasi (alohida bo‘lak va izoh), bildirishnomalar
(«3 ta qurilma ta’mirlanmadi»), Excel eksporti (yangi «Tuzatilmadi sanasi»
ustuni va holat filtri), mijoz QR sahifasi («Afsuski, qurilmangizni
ta’mirlab bo‘lmadi…») va qurilma tarixi: 3-bosqich «Ta’mirlash yakunlandi:
tuzatilmadi» deb, sabab, sana va uni belgilagan xodim bilan ko‘rsatiladi.

**Sanalar va ma’lumot.** Har bir yakun o‘z ustunida: tuzatilgan qurilmada
`repaired_at`, tuzatilmaganda yangi `unrepaired_at`, topshirilganda
`returned_at`. Ta’mirlanmagan qurilmada «Tuzatilgan sana» hech qachon
ko‘rsatilmaydi va hisobotga tushmaydi; tarix yozuvlari 24 soatdan keyin
tozalansa ham sana va sabab joyida qoladi. Sabab avvalgi «Tuzatish izohi»
maydonida saqlanadi, faqat yorlig‘i «Tuzatilmadi sababi» bo‘ladi.

**Migratsiya.** SQLite CHECK cheklovini joyida o‘zgartira olmaydi, shuning uchun
`0011_unrepaired_status.sql` `equipment` va `repair_logs` jadvallarini qayta
quradi: nomini o‘zgartirish → yangi shakl → qatorlarni nusxalash → eski nusxani
o‘chirish → indeks va triggerlarni tiklash. `equipment_images` ham shu sababli
qayta quriladi (ota jadvalga havolasi yangi nomga o‘tib qolmasligi uchun).
Barcha qatorlar, `repair_logs` ning `rowid` tartibi, indekslar, triggerlar va
tashqi kalitlar saqlanadi. D1 har bir migratsiyani bitta transaksiyada bajaradi
va `PRAGMA foreign_keys=OFF` ni qabul qilmaydi, shuning uchun ketma-ketlik har
bir qadamda tashqi kalitlarni buzmaydigan qilib tanlandi; `PRAGMA
defer_foreign_keys` zaxira sifatida qoldirildi.

Sinovlar: `tests/unrepaired-status.test.ts` sana qoidalarini va migratsiyani
to‘ldirilgan bazaga qo‘llab, ma’lumotlar butunligini (`PRAGMA
foreign_key_check`, `integrity_check`) tekshiradi; `tests/d1.test.ts` butun
oqimni (tuzatilmadi → topshirildi → qayta ochildi → tuzatildi) haqiqiy SQLite
ustida bajaradi; `tests/equipment-history.test.ts` yangi holatning lotin va
kirill ko‘rinishini tekshiradi.

Migratsiyani qo‘llash: `npm run d1:migrate` (`0011_unrepaired_status.sql`).

# Ustaxona · 1.6 - filtrlangan Excel, keshlangan tashkilotlar, aksessuarlar va fon yangilanishi

2026-11-02.

**Excel eksporti endi filtr oynasi.** Yuklab olishdan oldin ma’lumotni
holat bo‘yicha (**Barchasi / Ta’mirlanmoqda / Tayyor / Topshirilgan**) va
qabul davri bo‘yicha (**Shu oy / Shu yil / Tanlangan muddat / Barcha vaqt**)
tanlash mumkin. «Tanlangan muddat» `from_date` va `to_date` sanalarini oladi;
server ikkalasini Toshkent (UTC+5) vaqti bo‘yicha bitta yarim-ochiq oraliqqa
aylantiradi va har bir sahifaga bir xil qo‘llaydi. Mos qurilma topilmasa, bo‘sh
fayl yuklanmaydi — oyna ochiq qoladi. Jadvalga **Aksessuarlar** ustuni (18-ustun)
qo‘shildi; rasm ustunlari o‘z o‘rnida qoldi.

**Tashkilotlar xotirada keshlanadi.** Ilova ochilganda Namangan tumanlari va
muassasalari ro‘yxati bir marta olinadi. Qabul formasida avval tuman tanlanadi;
keyin faqat shu tumandagi muassasalar ko‘rinadi. Yangi nom kiritilsa, qurilma
saqlanganda u shu tumandagi tashkilot sifatida qo‘shiladi. Qidiruv lotin va
kirill yozuvida ishlaydi va serverga qayta so‘rov yubormaydi.

**Yangi apparatga aksessuarlar.** Aparat nomiga qarab tez-tez ishlatiladigan
aksessuarlar taklif qilinadi (masalan, _EKG_ uchun `EKG kabeli`, `EKG qog‘ozi`),
`220V kabel` doim mavjud va ustaxona o‘z aksessuarini qo‘lda qo‘shishi mumkin.
Qidiruv kirill/lotin yozuviga moslashadi. Aksessuarlar qidiruvda, qurilma
kartochkasida va Excel hisobotida ko‘rinadi.

**Sahifani qayta yuklamasdan yangilash.** Har bir asosiy sahifada
«Ma’lumotlarni yangilash» tugmasi bor: u bootstrap ma’lumotini qayta oladi va
keshdagi `/api/*` so‘rovlarini joyida yangilaydi (skroll, filtr va ochiq oynalar
saqlanadi). Fon taymeri har ikki daqiqada xuddi shu invalidsiyani takrorlaydi.

Migratsiyani qo‘llash: `npm run d1:migrate` (`0008_accessories.sql`).

# xolt · sessiya cookie nomi v2 - hamma qaytadan kiradi

2026-10-31.

Umumiy kompyuterda eski login osilib qolmasligi uchun sessiya cookie nomlari
versiyalandi: production’da `__Host-xolt_session_v2`, lokalda `xolt_session_v2`.
Eski `__Host-xolt_session` va `xolt_session` nomlari **o‘qilmaydi**; ularni
ko‘rgan javob (middleware, login, logout) ularni darhol o‘chiradi.

Shu sabab hozir login bo‘lgan barcha foydalanuvchi bir marta `/login`
sahifasiga tushadi, qaytadan kiradi va ilova avvalgidek ishlayveradi. Bazadagi
sessiya yozuvlari, hisoblar va ma’lumotlar o‘chirilmaydi.

Keyingi safar hammani chiqarish kerak bo‘lsa, `lib/security-policy.ts` dagi
`SESSION_COOKIE_VERSION` ni oshirish va iste’fodagi nomni
`LEGACY_SESSION_COOKIES` ro‘yxatiga qo‘shish kifoya.

# Ustaxona: nom va logotip yangilandi

Ilova Ustaxona nomi va yangi logotip bilan ishlaydi. Brauzer, o‘rnatiladigan ilova va offline sahifa ikonkalari yangilandi. Lotin va kirill matnlaridagi imlo, texnik qisqartmalar va tinish belgilariga aniqlik kiritildi.

Mavjud servis markazi nomi va logotipi, ma’lumotlar, kirish seanslari, qurilma sozlamalari, domen va Cloudflare resurslari o‘zgartirilmaydi.

# Ustaxona · Bluetooth funksiyasi olib tashlandi

Bluetooth sahifasi va ilovadan to‘g‘ridan-to‘g‘ri Bluetooth printerga ulanish olib tashlandi. Oddiy QR yorliq, ommaviy yorliq va sinov yorlig‘ini brauzer orqali chop etish saqlanadi. Yorliq sozlamalari endi **Sozlamalar → Servis markazi** bo‘limida va barcha xodimlar uchun mavjud.

Quyidagi avvalgi versiya yozuvlari tarixiy. Hozirgi yorliq sahifasi 58 × 40 mm, mazmun maydoni 54 × 36 mm; qo‘llab-quvvatlanadigan yo‘nalishlar odatiy va 180°.

# xolt · API yopildi - faqat xolt.uz va www.xolt.uz

Mijoz sahifasi (`/q/<token>` va `/api/public/<token>`) ochiq qoladi. Qolgan
barcha API sessiya bo‘lmasa **403** qaytaradi. `workers.dev` o‘chiq.
Login va logout sessiya talab qilmaydi, aks holda tizimga kirib bo‘lmaydi;
ular ham faqat shu ikki domendan qabul qilinadi.

# xolt · 1.10 - chop etish kodi va CSS alohida fayllarda

2026-10-23.

Chop etishga oid hamma narsa - **bitta yorliq**, **ko'p yorliq** (ommaviy
chop etish) va **sinov yorlig'i** - endi ikkita faylda yig'ilgan. Boshqa
joyda chop etishga oid kod yoki stil qolmadi, shuning uchun bitta va ko'p
yorliq hech qachon bir-biridan farq qilib qolmaydi.

| Fayl                  | Nima saqlanadi                                                                       |
| --------------------- | ------------------------------------------------------------------------------------ |
| `app/print.css`       | `@page 58mm 40mm`, yorliq kartasi, 6 ta orientatsiya, `@media print`                 |
| `lib/client/print.ts` | `printBrowserLabel()` (bitta), `printBrowserLabelSheet()` (ko'p), `printLabelTest()` |

- `lib/client/printer.ts` → `lib/client/print.ts` (nomi ham chop etishga mos);
- `app/globals.css` 5941 → 5488 qator: `@media print` bloki shu yerdan
  `app/print.css` ga ko'chdi, sozlamalar ekranidagi printer vidjetlari esa
  `components/settings-view.module.css` ga;
- `app/layout.tsx` `print.css` ni `globals.css` dan keyin yuklaydi;
- `tests/print-module.test.ts` - fayllar ajralib qolmasligini tekshiradigan
  yangi test (bitta va ko'p yorliq bitta kartani ishlatadi).

# xolt · 1.9 - 50×30 mm xavfsiz maydon va 2 klikli kalibrovka

2026-10-23.

Chop etishdagi barcha yo'riqnomalar bajarilgandan keyin ham yorliq 90° burilib
chiqdi. Sabab brauzer/drayver tomonda bo'lgani uchun endi yechim ikki qismga
bo'lindi.

## 1. Matn 50 × 30 mm maydonda

Yorliqning jismoniy o'lchami **58 × 40 mm** bo'lib qoladi, sahifa ham shunday
(`@page`). Lekin chop etiladigan mazmun **50 × 30 mm**:

- yonlarda **4 mm**, tepa/pastda **5 mm** bo'sh joy;
- printer 2-4 mm surib yuborsa ham matn chetga chiqmaydi, kesilmaydi;
- sahifa balandligi o'zgarmagani uchun ikkinchi yorliqqa o'tmaydi.

QR 15 mm, matn 4.6-7.2 pt - barchasi to'liq o'qiladi.

## 2. Ikki klikli kalibrovka

`Sozlamalar → Servis markazi → «Sinov yorlig'ini chop etish (50×30)»` - yorliqda
**↑ strelka** chiqadi. U qayerga qaraganiga qarab bitta tugma bosiladi:

| Natija       | Tugma            | Yoqiladigan rejim  |
| ------------ | ---------------- | ------------------ |
| Tik          | «Tik chiqdi ✓»   | burilmasdan        |
| Chapga yotdi | «← Chapga yotdi» | 90° kompensatsiya  |
| O'ngga yotdi | «Yotdi →»        | 270° kompensatsiya |
| Teskari      | «Teskari chiqdi» | 180° kompensatsiya |

Tanlov qurilmada saqlanadi va keyingi barcha chop etishlarga qo'llanadi -
qaysi tomonga burilsa ham yorliq tik chiqadi.

# xolt · 1.8 - «Книжная» drayveri uchun portret rejim va sinov yorlig‘i

2026-10-23.

Foydalanuvchi yuborgan skrinshotlarda BarTender/Seagull «Настройка печати»
oynasi ko‘rindi: Комплект - **MED XOLT (58.0 mm × 40.0 mm)**, Ориентация -
**Книжная (Portrait)**. Shu holatda drayver sahifani o‘zi 90° ga buradi, natijada
yorliq yonboshlab chiqadi va uzun tomoni 58 mm bo‘lgani uchun **ikkinchi
yorliqqa o‘tib ketadi**.

## Yechim: sahifa o‘lchamini drayverga moslash

CSS orqali drayver orientatsiyasini majburlab bo‘lmaydi, lekin **sahifa
o‘lchamini** tanlash mumkin. Shuning uchun ikkita yangi rejim qo‘shildi:

| Rejim                                | So‘raladigan sahifa | Qachon ishlatiladi                                                    |
| ------------------------------------ | ------------------- | --------------------------------------------------------------------- |
| `58×40 sahifa - burilmasdan`         | 58 × 40 mm          | Standart; drayverda Альбомная bo‘lsa                                  |
| `40×58 sahifa - drayver o‘zi buradi` | 40 × 58 mm          | Drayverda **Книжная** bo‘lsa - drayver buradi, natija to‘g‘ri chiqadi |
| `40×58 sahifa - 180° teskari`        | 40 × 58 mm          | Portret rejimda yorliq teskari chiqsa                                 |
| `58×40 sahifa - 90° / 270°`          | 58 × 40 mm          | Boshqa drayverlar burab yuborsa                                       |

- `@page` qoidasi har bir chop etishda dinamik qo‘shiladi (`<style id="xolt-label-page-box">`),
  shuning uchun tanlov darhol kuchga kiradi - sahifa o‘lchami CSS faylda
  qotib qolmaydi.
- Portret rejimlarda karta 36 × 54 mm qilib tuziladi; 40 × 58 sahifa ichida
  to‘liq markazda turadi va hech qachon oshib ketmaydi.

## Sinov yorlig‘i

Sozlamalar → Servis markazi bo‘limiga **«Sinov yorlig‘ini chop etish (58×40)»**
tugmasi qo‘shildi. U bitta yorliqqa ramka, `58 × 40 mm` yozuvi, 10 mm
o‘lchov chizig‘i va tanlangan rejim nomini chiqaradi:

- ramka yorliq chetidan ~1 mm ichkarida va yozuv tik bo‘lsa - hammasi joyida;
- yozuv yonboshlab chiqsa - boshqa rejimni tanlang;
- ramka ikki yorliqqa bo‘linib ketsa - drayverda Комплект 58×40 mm va
  Высота зазора 3.0 mm ekanini tekshiring.

## Drayver sozlamalari (bir marta)

BarTender/Seagull oynasida: Комплект - **58.0 × 40.0 mm**, Метод - **Прямая
термопечать**, Тип - **Этикетки с зазорами**, Высота зазора - **3.0 mm**,
Ориентация - **Альбомная** (yoki bizning tomonda «40×58 sahifa» rejimini
tanlang). Chrome’da: Paper size 58×40 mm, Margins - None, Scale - 100%.

# xolt · 1.7 - yorliq yonboshlab chiqishi va ikkinchi yorliqqa o‘tishi tuzatildi

2026-10-23.

Muammo: bitta QR yorliq printerdan **yotiq (90° burilgan)** holda chiqardi va
uning davomi **keyingi yorliqqa** o‘tib ketardi (bitta buyurtma ikki yorliqni
egallardi).

Sabab ikkita edi:

1. **Aylantirish xatosi.** Avvalgi versiyada 54×36 mm karta 90° ga burilardi.
   Burilgandan keyin uning egallagan maydoni 36×54 mm bo‘lib qoladi - ya’ni
   balandligi 54 mm, sahifa esa 40 mm. Shu sababli karta sahifadan chiqib
   ketardi. Endi buriladigan (vertikal) rejimda karta **36×54 mm** qilib
   tuziladi: burilgandan keyin 54×36 mm bo‘lib, 58×40 mm sahifaga bemalol
   sig‘adi.
2. **Sahifa balandligi.** Karta sahifa oqimida turgani uchun balandligi
   sahifaga qo‘shilib, oxirgi millimetrlar keyingi yorliqqa o‘tardi. Endi
   karta `position: absolute` bilan markazga qo‘yiladi (oqimga balandlik
   qo‘shmaydi), sahifa esa 39.6 mm - Chrome sahifani pikselga yumaloqlaganda
   ham ortib ketmaydi.

## Nima o‘zgardi

- **Standart yo‘nalish - gorizontal:** hech narsa burilmaydi, dizayn qanday
  bo‘lsa shunday chiqadi (`Sozlamalar → Servis markazi → Yorliq yo‘nalishi`).
  Vertikal variantlar faqat printer o‘zi 90° burab chiqarganda kerak:
  `Vertikal - 90°` va `Vertikal - 270°`.
- **Ikkita holat ham bir xil o‘lchamda:** bitta yorliq va ommaviy chop etish
  bir xil 58×40 mm sahifani, bitta QR kod va bitta qurilma ma’lumotini
  chiqaradi; svertka qilingan karta hech qachon sahifadan oshmaydi.
- **Sozlamalarda amaliy yo‘riqnoma:** printer drayveri (58×40 mm, Portrait,
  Scale 100%, «Fit to page» yopiq), Chrome chop etish oynasi (Margins - None,
  Scale - 100%) va «Print using system dialog» (Ctrl+Shift+P) bo‘yicha
  qadamlar ko‘rsatiladi.
- Yorliq namunasi tanlangan yo‘nalishga moslashadi.

# xolt · 1.6 - har bir sahifada bitta 58×40 yorliq va tik (vertikal) chiqarish

2026-10-23.

## 1. Bitta yorliq - bitta sahifa (58 × 40 mm)

- **Bitta qurilma yorlig'i ham, «Hammasini chop etish» ham bir xil o'lchamda.**
  Tanlangan har bir qurilma uchun alohida sahifa ochiladi: sahifa 58×40 mm,
  ustida **bitta QR kod** va **bitta qurilma ma'lumoti** (markaz nomi +
  logo, buyurtma raqami, qurilma nomi, egasi, telefoni, qisqa kod).
  Avvalgi A4 varaqdagi 2×4 katakli to'r olib tashlandi - endi termal
  yorliq printerida to'g'ridan-to'g'ri chiqadi.
- **Avtomatik markazlash.** Har bir sahifa gorizontal va vertikal markazga
  tekislanadi; chetlarda qo'shimcha bo'sh joy qolmaydi (`@page` margin 0).
- Yorliq matni va QR o'lchamlari 58×40 mm ichiga to'liq sig'adigan qilib
  qayta hisoblandi (QR 20-22 mm, matn 6-8 pt), hech qanday matn kesilmaydi.

## 2. Vertikal (tik) chiqarish

- `@page` o'lchami 58×40 mm bo'lib qoldi, lekin **mazmun sahifa ichida
  burilib** chiqadi: yorliq 36×54 mm tik joylashuvda tuziladi va 90° ga
  buriladi. Shu tufayli ba'zi drayverlar «landshaft» sahifani 90° ga
  aylantirib yuborganda ham yorliq printerdan tik holatda chiqadi.
- **Sozlamalar → Servis markazi → «Yorliq yo'nalishi»**: `Vertikal - 90°`
  (standart), `Vertikal - 270°`, `Gorizontal - burilmasdan`. Tanlov shu
  qurilmada saqlanadi va bitta chop etishda ham, ommaviy chop etishda ham
  qo'llanadi. Agar printer yorliqni teskari tomonga burab chiqarsa, 270°
  variantini tanlash kifoya.
- Sozlamalardagi yorliq namunasi ham yangi tik ko'rinishga moslandi.

## 3. Chop etish tugmasi

- «Yorliqlarni chop etish (A4)» → **«Yorliqlarni chop etish (58×40 mm)»**.
  Tanlov paneli, sahifalar bo'ylab tanlash va QR mazmuni o'zgarmadi.

# Faollik, xavfsiz o‘chirish, sana filtrlari va ko‘p rasmli galereya

2026-10-22.

- **So‘nggi faollik va bildirishnomalar faqat 24 soatni ko‘rsatadi.** Har bir harakatda bajargan xodimning joriy avatar rasmi chiqadi. Qurilmaning to‘liq ta’mir tarixi 24 soatdan keyin ham o‘chirilmaydi.
- **Jamoa va qurilmalarni o‘chirish** tasdiqlash oynasi orqali ishlaydi. Xodimning sessiyalari darhol yopiladi; o‘z hisobini va oxirgi faol administratorni o‘chirish himoyalangan. Yozuvlar bazada soft-delete qilinadi: ro‘yxat, statistika, eksport va ochiq QR sahifadan yo‘qoladi, lekin audit tarixi va bog‘lanishlar buzilmaydi.
- Qurilmalar filtriga **Bugun qo‘shilganlar / Kecha qo‘shilganlar / Shu oy qo‘shilganlar** qo‘shildi. Kun chegaralari Toshkent vaqti (UTC+5) bilan hisoblanadi; filtr qidiruv, holat va saralash bilan birga ishlaydi.
- Qurilma qabulida ham, egasiga topshirishda ham **10 tagacha rasm** yuklanadi. Bir nechta faylni birgalikda tanlash yoki sudrab tashlash mumkin. Preview’ni bosish faqat katta rasm modalini ochadi, fayl tanlash oynasini ochmaydi. Har bir rasmni alohida olib tashlash mumkin; birinchi rasm eski API va ochiq QR sahifa uchun asosiy rasm bo‘lib qoladi.
- Production’ga chiqarishdan oldin `npm run d1:migrate` bilan **0004_multi_images_and_safe_delete.sql** migratsiyasini qo‘llang. Mavjud rasmlar avtomatik ravishda yangi galereya jadvaliga ko‘chadi, eski bir-rasmli API so‘rovlar ham ishlayveradi.

# xolt · 1.5 - mijoz sahifasida rasm, markazlashgan Excel, R2 saqlash

2026-10-22.

## 1. Mijoz QR sahifasida qurilma rasmi

Muammo: mijoz QR kodni skanerlagan (`/q/<token>`) sahifada qurilmaning
haqiqiy surati ko‘rinmasdi - faqat ikonka chiqardi. Endi:

- **Qurilma rasmi mijoz sahifasida ko‘rinadi.** Rasm qabul paytida yuklangan
  surat; rasm bo‘lmasa avvalgi `DeviceArtwork` ikonkasi qoladi, ya’ni
  joylashuv sakrab ketmaydi.
- Rasm **token orqali** beriladi: `/api/public/<token>/photo`. Upload `id`
  mijozga hech qachon chiqmaydi, shuning uchun bitta mijozning havolasi bilan
  boshqa qurilma rasmini so‘rab bo‘lmaydi (noto‘g‘ri token → `404`).
- Ochiq sahifada faqat **qurilma surati** ko‘rsatiladi. Qabul dalolatnomasi
  (`receipt`) va boshqa ichki rasmlar avvalgidek yopiq qoladi.
- Rasmsiz qurilmalar uchun API `photoUrl: null` qaytaradi - mijoz sahifasi va
  har 30 soniyalik yangilanish ikkalasi ham shu maydondan foydalanadi.

## 2. Excel: katakda ID yo‘q, rasm o‘rtada

- Rasm ustunlarida (`devicePhoto`, `handoverPhoto`) endi **`/api/images/<id>`
  manzil yoki ID yozilmaydi**. Katak bo‘sh qoladi, ichida faqat surat turadi.
  Avval bu matn katakda ko‘rinib, rasm esa uning ustida turardi.
- Har bir surat o‘z ustuniga (jadvalda 12 va 13-ustun) joylashadi, katak
  ichida **proporsiya saqlanib, gorizontal va vertikal markazga** tekislanadi.
  Ustun kengligi 208 px, qator balandligi 128 px - surat chegaraga yopishmaydi.
- Rasm yuklanmasa eksport to‘xtamaydi; hisobot oxirida nechta rasm
  qo‘shilmagani ko‘rsatiladi (avvalgidek).

## 3. imgbb o‘rniga Cloudflare R2

imgbb ba’zi paytlarda `server error` qaytargani uchun yuklash oqimi
o‘zgartirildi. Endi tartib quyidagicha:

| Tartib | Qayerda saqlanadi                     | Qachon ishlatiladi                                       |
| ------ | ------------------------------------- | -------------------------------------------------------- |
| 1      | **Cloudflare R2** (`UPLOADS` binding) | bucket ulangan bo‘lsa - asosiy yo‘l                      |
| 2      | imgbb                                 | R2 yo‘q yoki R2 xato bersa va `IMGBB_API_KEY` bor bo‘lsa |
| 3      | D1 satri (`/api/images/<id>` proksi)  | ikkalasi ishlamasa; 1.4 MB gacha                         |

- **Yuklash endi uchinchi tomon nosozligi sababli to‘xtamaydi.** 1.4 da
  `IMGBB_API_KEY` bo‘lmasa `503`, imgbb rad etsa `502` qaytarilardi. Endi xato
  faqat uchala yo‘l ham ishlamaganda chiqadi.
- R2 ni yoqish (bir marta):

  ```bash
  npm run r2:setup      # "xolt-uploads" bucket yaratadi + wrangler.toml dagi blokni izohdan chiqaradi
  npm run d1:migrate    # 0003_upload_r2.sql (remote)
  npm run cf:deploy
  ```

  `npm run r2:check` holatni ko‘rsatadi. `wrangler.toml` dagi `[[r2_buckets]]`
  bloki ataylab izohda turadi: bucket mavjud bo‘lmasa `wrangler deploy` xato
  beradi, shuning uchun avval bucket yaratiladi.

- R2 ning bepul tarifi yetadi (10 GB saqlash, oyiga 1 mln Class A va 10 mln
  Class B amal). R2 ni Cloudflare dashboard’ida bir marta «Enable R2» qilish
  kerak; to‘lov kartasi talab qilinishi mumkin - bu Cloudflare tomonda.
- `uploads` jadvaliga `storage` ustuni qo‘shildi (`r2` / `imgbb` / `d1`,
  eski satrlarda `NULL`). Shu sababli rasm qayerdan o‘qilishini taxmin qilish
  shart emas. Jadval qayta qurilmadi (0002 dagi kabi sabab: `equipment`
  `ON DELETE RESTRICT` bilan bog‘langan).
- **Eski rasmlar o‘z joyida qoladi:** avval imgbb’ga yuklanganlari ham, D1 da
  saqlanganlari ham avvalgidek ko‘rinadi. R2 ga faqat yangi rasmlar tushadi.

# xolt · 1.4 - A4 yorliqlar, kesh va imgbb

2026-10-22.

## 1. Bir nechta qurilma yorlig'ini A4 da chop etish

Qurilmalar jadvalida har bir qator oldida tanlash katakchasi (checkbox) paydo
bo'ldi; sarlavhadagi katakcha sahifadagi hammasini tanlaydi. Qurilmalarni
turli sahifalardan ham yig'ib borsangiz bo'ladi - tanlov sahifa almashganda
yo'qolmaydi. Tanlanganlar soni chiqib turgan panelda **«Yorliqlarni chop
etish (A4)»** tugmasi bor: brauzerning chop etish oynasi ochiladi (printerga
ham, «Save as PDF» qilsa ham bo'ladi).

- A4 varaq 2×4 qilib **teng sakkiz bo'lakka** bo'linadi - **bitta varaqda
  8 ta yorliq** (orada 5 mm bo'shliq). Har bir yorliqda **mijoz ismi,
  telefon raqami va QR kod** (buyurtma raqami va qurilma nomi bilan) chiqadi;
  matn chapda, QR o'ngda joylashadi.
- Yorliqlar chegarasi kesishga qulay qilib **uzuq-uzuq (dashed) chiziq**
  bilan chizilgan - bir-biriga yopishmaydi.
- 8 tadan ko'p tanlansa, keyingilari ikkinchi varaqqa o'tadi. QR kod
  mijozning kuzatuv sahifasiga (`/q/…`) olib boradi - avvalgi bitta yorliq
  chop etishdagi kabi. Bitta yorliq chop etishda QR endi rasm tayyor
  bo'lgachgina chiqariladi (bo'sh QR bilan chiqib ketmaydi).

## 2. Keshlash: modal ochish/yopishda ortiqcha so'rovlar bo'lmaydi

Barcha API so'rovlar endi **axios** asosidagi yagona mijoz (`lib/client/api.ts`)
orqali ketadi, o'qishlar esa **SWR** keshida saqlanadi:

- Qurilma tafsilotlari (modal) bir marta ochilgach, qayta ochishda keshdan
  darhol chiqadi - serverga yangi so'rov bormaydi; «Tahrirlash» ham shu
  keshni ishlatadi.
- Jadval sahifalari/filtrlari ham keshlanadi: oldinga-orqaga o'tishda
  qayta yuklanmaydi. Ma'lumot o'zgarganda (qo'shish, status, tahrir)
  ro'yxat odatdagidek yangilanadi.
- Sozlamalar: kesh 20 soniya ichidagi takroriy so'rovlarni bitta qiladi,
  oyna fokusga qaytganda avtomatik qayta so'rov bo'lmaydi.

## 3. Rasmlar endi faqat imgbb'ga saqlanadi

**Talab:** production Worker'da `IMGBB_API_KEY` secret qo'yilgan bo'lishi
shart (`npm run wr -- secret put IMGBB_API_KEY`). 1.3 dagi «kalit bo'lmasa
D1 ga saqlash» rejimi olib tashlandi:

- Kalit bo'lsa - rasm imgbb'ga yuklanadi (`i.ibb.co` manzil).
- Kalit yo'q bo'lsa - yuklash `503 UPLOAD_NOT_CONFIGURED` xatosi bilan to'xtaydi.
- imgbb rad etsa - xato chiqadi, rasm jimgina D1 ga yashirib qo'yilmaydi.
- 1.3 da D1 ga saqlangan eski rasmlar `/api/images/<id>` orqali ishlab
  turaveradi. Demo rejimi o'zgarmaydi (imgbb chaqirilmaydi).

## 4. Excel eksporti tartibga keltirildi

- Ustunlar kengaytirildi, qatorlar balandroq; **barcha katakchalar markazda**
  (gorizontal + vertikal) - matn endi chiziqlarga yopishib qolmaydi.
  Katakchalarga chegaralar (border) qo'shildi, varaq A4 landscape chop
  etishga moslangan.
- Rasmlar katakka **proporsiyani saqlab, markazda** joylashadi (avval
  132×98 qutiga majburan cho'zilardi - suratlar ezilib chiqardi).

## 5. Har bir rasmni kattalashtirib ko'rish (viewer)

Qurilma rasmini (jadvaldagi kichik rasm, tafsilotlardagi rasm yoki forma
previewsi) bossangiz - rasm butun ekranga katta bo'lib ochiladi. Yopish:
orqa fonni bosish, ✕ tugma yoki `Esc`.

## 6. QR skaner tuzatildi

Kamera bilan skaner qilganda xatolar (topilmadi, noto'g'ri kod) endi ekranda
ko'rinadi. Avval BarcodeDetector rejimida xato «yutilib» ketib, skaner
jim-jit qidirishda qolib ketardi - qurilma hech qachon ochilmasdi. Bir xil
o'qilmagan kod endi API'ni har kadrda qayta so'rab bezovta qilmaydi.

---

# xolt · 1.3 - rasmlar, parollar va telefon maydonlari

2026-10-22. Bu versiya uchta amaliy muammoni hal qiladi.

## 1. Rasm yuklash xatosi

**Sabablari.** Avval rasm yuklash imgbb kalitiga qattiq bog‘langan edi: `IMGBB_API_KEY`
bo‘lmasa API `503 UPLOAD_NOT_CONFIGURED` qaytarardi, ya’ni mahalliy demo va kalitsiz
o‘rnatishda hech qanday rasm qabul qilinmasdi. Bundan tashqari:

- fayl turi `file.type` bo‘yicha tekshirilardi - telefonlar ko‘pincha `image/heic`
  yoki bo‘sh MIME yuboradi va sog‘lom rasm ham rad etilardi;
- siqish bir marta, 0.78 sifat bilan bajarilardi va katta suratlar 5 MB limitdan
  oshib ketishi mumkin edi;
- xato faqat toast’da chiqardi, maydon yonida ko‘rinmasdi.

**Nima o‘zgardi.**

- `IMGBB_API_KEY` bo‘lsa, avvalgidek imgbb ishlatiladi. Kalit bo‘lmasa yoki imgbb
  xato qaytarsa, siqilgan rasm D1’ga saqlanadi va `/api/images/<id>` himoyalangan
  proksi orqali beriladi. Shuning uchun hech qanday tashqi akkaunt shart emas.
- Fayl turi dekodlangan baytlar bo‘yicha aniqlanadi; `image/*`, `.heic`, `.heif`
  tanlash va sudrab tashlash mumkin. O‘lchamlar 1600 px (avatar 512 px) gacha
  kichraytiriladi, sifat esa natija ~850 KB bo‘lguncha bosqichma-bosqich
  pasaytiriladi. EXIF orientatsiyasi saqlanadi, shaffof PNG oq fonga qo‘yiladi.
- Rasm `20 MB`dan katta bo‘lsa yoki brauzer uni o‘qiy olmasa, sabab aniq yoziladi.
  Xato maydon ostida ham, toast’da ham ko‘rinadi.
- Yangi `0002_upload_storage.sql` migratsiyasi `uploads` jadvaliga `path` va `data`
  ustunlarini qo‘shadi. Jadval qayta qurilmaydi: `equipment` `ON DELETE RESTRICT`
  bilan shu jadvalga bog‘langan, shuning uchun `DROP TABLE` mavjud bazada
  xatolik beradi. **Yangilashdan keyin `npm run d1:migrate` bajaring.**

D1’ga saqlangan rasm 2 MB satr limitidan oshmasligi uchun 1.4 MB bilan
cheklangan; bu Free tarifdagi 500 MB bazaga hisoblanadi. Ko‘p rasmli uzoq
muddatli ish uchun imgbb’ni yoqib qo‘yish tavsiya etiladi.

## 2. Foydalanuvchi o‘z parolini o‘zgartira oladi

**Sozlamalar → Xavfsizlik → Parolni o‘zgartirish** yoki **Profil → Parolni
o‘zgartirish**. Administrator ham, xodim ham o‘z parolini o‘zi almashtiradi.

- Joriy parol serverda PBKDF2 orqali qayta tekshiriladi.
- Yangi parol kamida 10 belgi, 72 baytdan oshmaydi va joriy paroldan farq qilishi shart.
- Urinishlar hisob bo‘yicha cheklanadi (daqiqada 8 ta).
- Parol o‘zgargach, boshqa qurilmalardagi barcha seanslar bekor qilinadi; shu
  qurilmadagi seans ochiq qoladi. Yangi parol bilan qayta kirish mumkin.
- Parol localStorage’da saqlanmaydi; hech qayerda ko‘rsatilmaydi.

## 3. Telefon raqami maydonlari

Barcha telefon maydonlari (kirish, qabul qilish, tahrirlash, profil, yangi xodim)
`react-phone-number-input` kutubxonasiga o‘tkazildi:

- Standart davlat - O‘zbekiston (`+998`), davlatni ro‘yxatdan almashtirish mumkin.
- Yozish paytida formatlanadi; API’ga har doim E.164 ko‘rinishi (`+998901234567`) ketadi.
- `+998 90 ...` ko‘rinishida yozilgan yoki paste qilingan raqam ham to‘g‘ri qabul
  qilinadi (takroriy davlat kodi avtomatik olib tashlanadi).
- Mijoz maydonida avval qabul qilingan raqamlar taklif qilinadi (kamida 5 raqam
  terilganda).
- Noto‘g‘ri raqam bilan forma yuborilmaydi - maydon ostida
  “Telefon raqamini tekshiring” chiqadi.
- Davlat bayroqlari tashqi rasm emas, kichik ISO belgisi sifatida chiziladi:
  shu bilan CSP yumshartirilmaydi va PWA oflayn rejimda ham ishlaydi.

## Sinovlar

- **70** unit/integratsiya testi o‘tdi (14 tasi haqiqiy SQLite’da ikkala migratsiya bilan).
- **21** Playwright ssenariysi o‘tdi; yangi uchtasi parol o‘zgartirish, telefon
  validatsiyasi va bo‘sh MIME turidagi rasm yuklashni qamraydi.
- `npm run typecheck`, `next build` va `npm run d1:migrate:local` muvaffaqiyatli.
- Haqiqiy Cloudflare hisobiga deploy va imgbb kaliti bilan jonli sinov bu
  muhitda bajarilmadi.

---

# xolt · 1.1 - sozlamalar va sandbox tuzatishlari

2026-10-22. Loyiha katalogi: `xolt/`. Yangilangan manba arxivi: `xolt-source.zip`.

## Sozlamalar qayerda?

Chap menyudagi **Sozlamalar** yoki yuqoridagi ⚙ tugmasini bosing. Telefonda ham yuqoridagi tugma doim ko‘rinadi.

Bo‘limlar:

- **Ko‘rinish** - har bir foydalanuvchi uchun qurilmada saqlanadigan shaxsiy sozlamalar.
- **Servis markazi** - markaz nomi, shahar, topshirish rasmi siyosati. Buni faqat administrator o‘zgartiradi; serverga saqlanadi.
- **Xavfsizlik** - profil, tizimdan chiqish va PWA o‘rnatish.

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

Ular bosh sahifa, qurilmalar jadvali, qurilma tafsiloti/tarixi, faollik, hisobotlar, xodimlar, profil va ochiq QR sahifasidagi tegishli matn/sanalarga qo‘llanadi. Excel ham tanlangan sana/soat formatidan foydalanadi; vaqt Toshkent vaqtida chiqadi. Offline sahifa matn sozlamalarini xavfsiz o‘qiydi. Sana/vaqt ko‘rinishini almashtirish bazadagi ISO/UTC qiymatlarini, saralashni yoki tarixni o‘zgartirmaydi. Vaqt mintaqasi - Toshkent, UTC+5.

### Lokal saqlash

Kalit: `localStorage['xolt.preferences.v1']`. Bu shaxsiy formatlar serverga yuborilmaydi, admin huquqini talab qilmaydi va boshqa xodimlarning qurilmasiga ta’sir qilmaydi. Bir brauzer profilidagi ochiq xolt tablari o‘zaro yangilanadi. Bir origin/brauzer profilida turli akkauntlar bir xil qurilma sozlamalaridan foydalanadi. Boshqa domen yoki brauzer - alohida xotira.

Oldingi `ustax-locale` kaliti moslik uchun o‘qiladi. Autentifikatsiya tokenlari localStorage’da saqlanmaydi. Rebrendingda sessiya cookie nomi `xolt_session` (production’da `__Host-xolt_session`) bo‘ldi; oldingi tab login so‘rasa qayta kiring. Bazadagi yozuvlar o‘chirilmaydi.

**Muhim:** brauzer yoki iframe lokal xotirani taqiqlasa yoki disk kvotasi to‘lsa, doimiy saqlashni ilova majburlay olmaydi. Bunda xolt ishlashda davom etadi, tanlovlar joriy seans xotirasida turadi va Sozlamalarda ogohlantirish chiqadi. Doimiy saqlash uchun alohida oynada oching va sayt xotirasiga ruxsat bering. Brauzer ma’lumotlarini o‘chirish sozlamalarni ham o‘chiradi.

## Sandbox bo‘yicha o‘zgartirishlar

Bu o‘zgarishlar foydalanuvchi duch kelgan har bir xatoning yagona sababi tasdiqlandi degani emas. Quyidagi buzilish yo‘llari tuzatildi va regressiya sinovlari qo‘shildi:

1. **Xotira xatolari butun interfeysni yiqitmaydi.** Avval locale o‘qish/yozish va sozlamalarni saqlashda himoyalanmagan localStorage murojaatlari bor edi. Endi SecurityError, kvota, buzilgan JSON va cookie cheklovlari ushlanadi.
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

File viewer’dagi tarmoqsiz `allow-scripts` preview Next.js serverining o‘rnini bosmaydi: to‘liq ilova uchun Live Preview yoki `npm run demo` kerak. Kamera, yuklab olish, popup va print ruxsatlari iframe/brauzer tomonidan alohida cheklanishi mumkin. Bunday apparat/platforma ruxsatlarini dastur yashirincha chetlab o‘tmaydi; QR uchun qo‘lda qidirish mavjud. Fizik printer sinovdan o‘tkazilmagan.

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
