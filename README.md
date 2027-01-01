# Ustaxona: service center & equipment tracking

A Next.js 16 / React / TypeScript service application with an Uzbek Latin/Cyrillic interface and a dedicated React/Vite administrator feed. Built for a small, fast initial mobile experience, with heavier tools loaded on demand.

**This is tested application source, not a deployed production account.** The live workspace preview uses an explicitly labeled local demo. Production requires a Cloudflare **D1** database, a **KV** namespace, an HTTPS origin and an `AUTH_SECRET`. Since 1.5 photos go to a Cloudflare **R2** bucket (`npm run r2:setup`); if R2 is not configured, imgbb is used when `IMGBB_API_KEY` is set, and the D1 row is the last resort - an upload only fails when all three refuse. No PostgreSQL, no Hyperdrive, no Redis/Upstash, and nothing that needs a paid Workers plan. No Cloudflare resources or external image-storage account have been created on your behalf.

## Brand and compatibility

The application, public pages, exports, labels and installable app use the **Ustaxona** name and logo. User-owned service center names and logos remain unchanged. Existing `xolt.uz` production origins, Cloudflare resource names, authentication cookies, local preference keys and demo credentials are retained for compatibility; changing the brand does not rename a domain or cloud resource. PWA core assets are versioned so existing installations pick up the new identity.

## Equipment name suggestions

The shared D1 catalog is seeded from the 180 Uzbek, Russian and English entries in
`apparatlar_uz_ru_en.csv`, with source spelling variants retained as aliases. It is read
once on the initial signed-in page load, not by the recurring `/api/bootstrap` refresh.
Intake and edit use the in-memory index for optional name suggestions; custom names
are still allowed. For a fresh catalog snapshot, reload the app.

Apply `0012_equipment_catalog.sql` before enabling the catalog (`npm run d1:migrate`);
for local D1 use `npm run d1:migrate:local`. If code deploys first, the app still opens
but the catalog is empty until the migration is applied and the app is reloaded.
The demo mirrors the seeded dictionary.

## Voice-assisted equipment intake (on-device ASR, text-only Gemini)

**Qurilma qo‘shish** supports optional push-to-talk autofill. It is off by
default and can be enabled under **Sozlamalar → Servis markazi** by a workspace
administrator. Hold the microphone button while speaking (up to 30 seconds):
the transcript appears live and form fields fill in while you talk. Review the
result and use the normal **Qabul qilish** button. The voice endpoints never
save a record.

**Audio never leaves the device.** Speech is transcribed locally in Uzbek
(Latin script) and only the transcript *text* is sent to the server — text
tokens are far cheaper than audio tokens and the response streams back in
real time:

- **Web** (this app, repo root is the Next.js web app): `lib/client/voice-capture.ts`
  captures the microphone in an **AudioWorklet** (`public/voice/capture-worklet.js`,
  ~43 ms chunks, so a long render cannot punch holes in the audio) and streams
  16 kHz mono PCM to
  [`ahmadjon09/tinyasr`](https://github.com/ahmadjon09/tinyasr) — an INT4
  streaming recognizer (WebAssembly, in `public/voice/asr-worker.js`, a plain
  static worker the bundler cannot alter) with Silero VAD and an end-of-turn
  head built in. Recognition is *streaming*, not window-by-window:
  words appear every ~300 ms while the technician speaks, a finished word is
  committed once (and never re-written), and the end-of-turn signal says when a
  thought is over. The Uzbek model (`models/uz.tzf.gz`, ~33 MB) decodes into
  the script picked in Settings — **lotin** (`uz-Latn`), **kirill** (`uz-Cyrl`)
  or **aralash** (`uz-Latin-Russian`, Russian loanwords kept) — downloaded once
  through Settings, kept in the Cache API, and reused offline, together with the
  wasm engine and the VAD. Speech that happens during the one-time download is
  buffered, not lost. Audio never leaves the device: only the committed text
  goes to `POST /api/ai/fill`, and it is sent debounced plus once more when the
  model reports a finished thought, so the form fills live without half-words
  landing in a field.
  The intake mic is push-to-talk with a Telegram-style lock (tap or slide up
  to lock hands-free, slide left to discard; Enter/Space toggles from the
  keyboard, Escape cancels), the voice panel stays sticky while the modal
  scrolls, each AI-touched field pulses once, and hovering the mic warms the
  model up before the first word.
- **Licence note.** tinyasr (engine *and* model files) is **GPL-3.0-or-later**;
  Silero VAD is MIT. Shipping it in a distributed build therefore means
  releasing that build's source under GPL-3.0 (this repository is public; add a
  `LICENSE` file if the GPL route is the one you want). The previous
  MIT-licensed pipeline (Transformers.js + `whisper-tiny-uz-onnx`, served by
  `lib/asr-model.ts` through `/api/ai/model/...` and `/asr/<version>/...`) is
  still in the tree as the permissive fallback if GPL is not acceptable.
- **Mobile** (`mobile/`, Expo SDK 54 / RN 0.81): identical UI (same tokens as
  `app/globals.css`, see `mobile/src/theme.ts`). Primary engine is TinyASR
  (pure C99, ~7 MB RAM, `modules/usta-tinyasr`: AudioRecord → JNI → C ABI,
  320 ms chunks, VAD pause-cutting, bounded queue that drops the oldest chunk
  under backpressure); the Vosk Uzbek model is the automatic fallback when the
  C99 engine is not compiled in. Expo Go cannot run either engine — use a dev
  build (`npx expo run:android`) or the CI APK. ASR works in airplane mode;
  only the text → Gemini step needs network. See `mobile/README.md`.
- **Shared proxy**: `POST /api/ai/fill` (alias `/api/fill`) is authenticated,
  rate-limited, rechecks the workspace setting, rejects anything that looks
  like audio (`TEXT_ONLY`), trims the transcript to the last 120 words, and
  streams Gemini (`:streamGenerateContent?alt=sse`,
  `gemini-3.1-flash-lite`, overridable with `GEMINI_VOICE_MODEL`) field updates
  back as SSE while the user is still speaking. The legacy `/api/ai/voice`
  route returns the same extraction as one JSON document for text clients.
  `GEMINI_API_KEY` lives only in server env / Worker secrets — never in client
  code or the APK (see `mobile/README.md` for CI secrets).

Institution and district names are **matched locally**
(`lib/organization-directory.ts`) against the directory the app already loaded, so
the prompt carries the 14 district names but never the 260 institutions and the
request stays small. Staff can say an abbreviation - "Pop tumani 22 o.p.",
"Pop tuman 22 OP", "Поп тумани 22 о.п." - and the existing
**Pop tuman 22-son oilaviy poliklinika** is selected instead of a new duplicate
organization. Matching requires every spoken number, never adds a number that was
not said, and leaves at most two unspoken words unexplained; anything ambiguous or
unknown stays exactly as spoken, so `Qabul qilish` saves it as a new institution
under that name. If the spoken name does not resolve, or the speaker names only a
fault, the district already chosen in the form narrows the search. Latency is
held down with `temperature: 0`, minimal thinking, a 512-token output cap and a
12 s timeout.

Apply `0017_voice_assistant_enabled.sql` with `npm run d1:migrate` if not already
applied. Set `GEMINI_API_KEY` in the local server environment for development,
or as a Worker secret for deployment. Do not put it in client-side configuration.

```sh
npm run wr -- secret put GEMINI_API_KEY
```

### Android APK releases (CI)

`.github/workflows/build-android.yml` auto-builds the mobile APK: on a `v*`
tag it produces a **signed** release APK and a GitHub Release (every version
downloadable); on pull requests it uploads an APK artifact. Signing is
automatic for this beta app: if the `ANDROID_KEYSTORE_BASE64` (+ alias/password)
GitHub Secrets are set, the APK is signed with that keystore; otherwise CI
generates a beta keystore with `keytool` and caches it across runs, so every
build is signed with the same key and APK updates install over previous ones —
no manual secret setup needed. (`GEMINI_API_KEY` is backend-only and never
baked into the APK.) Set the `ANDROID_*` secrets later for a stable Play
Store release key.

## Customer status preview and Excel reports

Under **Sozlamalar → Servis markazi → QR holat sahifasi**, admins see a compact
customer-page preview next to the QR controls. The sample uses the same layout as
`/q/<token>`; the draft center name, theme, photo, repair timeline and accepting
staff section update immediately. The customer page itself changes only after
**Saqlash**. The sample does not read a real device or open customer links.

Excel reports include the saved district/city name and a clickable customer-page
link. **QR kodlarni qo‘shish** (on by default) embeds a scannable QR in a separate
column, independently of the device/handover photo option. QR images use the links
from the existing export pages and are generated entirely in the browser. Turn off
both kinds of images for a lighter workbook; the links and district names remain.

## Namangan district and institution directory

In **Qurilma qo‘shish** or **Tahrirlash**, choose **Tuman yoki shahar** first.
**Muassasa** then lists only that area's institutions. Select a suggestion or type
an unlisted name. Saving the device creates or reuses a workspace organization in
that district. **Boshqa hudud / tumansiz** keeps the name-only workflow for existing
organizations and those outside the directory; private intake needs neither field.

The D1 seed contains **14 districts/cities and 260 institutions** from
`namangan_viloyati_muassasalar.csv`, with the same data in demo mode. The authenticated
initial page loads the directory and saved names once (including names with no
active devices). The picker searches this snapshot in memory, with Latin/Cyrillic,
common facility abbreviations and typo-tolerant suggestions. Newly saved and edited
organizations update the snapshot immediately. Refreshing workshop data does not
reload the directory; reload the app to get changes from another session.

Run `npm run d1:migrate:local` for local D1, or `npm run d1:migrate` before deploying
to apply `0013_namangan_institutions.sql`. Until it is applied, intake still supports
existing name-only organizations. The seed adds no service orders or workspace
organizations by itself.

On **Tashkilotlar**, use the pencil button on a card to update its name or
choose its district/city. Open **Tashkilot nomi** to browse the selected area's
suggestions, or type to search the same local directory as in device intake.
Typing an unlisted name is allowed. Switching districts keeps the current
name until you change it. Linked devices keep the same organization ID and
move to the selected area in statistics. Choose **Boshqa hudud / tumansiz** to
clear the district. Names already used by a different organization in the area
aren't offered for rename; the server also rejects duplicates instead of merging
organizations. Migration `0014_organization_district_revision.sql` keeps the
workspace data revision current on district-only edits.

## Telegram forum → CRM

A separate, optional Telegram forum bot receives district-topic messages, uses
Gemini for text/photo/audio/video analysis, saves them as CRM records, and
replies with a session-protected `/crm/records/{id}` link. See the
[setup and Bot API topic limitations](docs/TELEGRAM_FORUM_CRM.md).

## Telegram intake notifications

An optional Telegram bot posts successfully registered devices as native Rich
Messages to one channel for an explicitly configured workspace. The post has a
heading, monospace order number, and a separate device block. It does not contain
customer contact details, serials, photos, repair notes, or QR tokens. Editing
an existing device does not post to the intake channel.
See [setup in Cloudflare](docs/DEPLOYMENT.md#telegram-channel-for-new-devices).
Register a test order in the configured workspace to verify delivery. Demo mode never posts to Telegram.

## Tumanlar lentasi — the administrator feed

Administrators can open **Vositalar → Tumanlar lentasi** or visit **`/topics/`** on the main app. The feed API also enforces the administrator role.
The [dedicated `tel.xolt.uz` deployment](docs/DEPLOYMENT.md#dedicated-staff-feed-at-telxoltuz)
serves the same Vite build with the existing `xolt.uz` staff session. Desktop
shows districts, organizations and devices at once. On phones the panes slide
across the full screen, with Back returning to the previous level.

Tap a device or handover photo to view it full-screen at its stored resolution
with zoom and pan. Open **Tafsilotlar** separately to see the lifecycle and
24-hour detailed history, update the status or notes, and attach handover proof.
In the feed only, check **Shartnoma berildi**, optionally enter a contract note,
and save. The server records the issue date; note edits keep that date, and
unchecking and saving clears it along with the note. Issued devices stand out
with a badge, date and muted styling. Search and filter by repair status and
contract status within each organization or under **Tumandagi barcha qurilmalar**.
**Barchasini o‘qish** marks the current versions across the whole organization,
including pages outside the search. Unread state is private to each administrator;
a subsequent device revision is unread again.

Direct links keep their target through the existing login. The browser calls
the API directly and never copies the session into browser-readable storage.
The installable PWA caches only the **public** shell; already loaded private
pages are retained in bounded tab memory, not on disk. A fresh offline launch
shows a connection prompt. `npm run demo` and `npm run build` build the shell
as well. Demo photos are illustrations. The optional [Telegram audit](docs/DEPLOYMENT.md#telegram-staff-feed-audit)
notifies on intentional detail opens and saves, not read-all actions.

## Administrator statistics

**Boshqaruv → Statistika** groups non-deleted devices by their linked
organization's district or city, with an explicit **Tuman ko‘rsatilmagan** group.
Filter by all time, this month or this year (Tashkent intake dates), then select
a district to see the status breakdown and a paginated list of recorded models
and names. Different spellings count separately. The app's general categories
are not a medical equipment taxonomy. Before migration `0013`, devices still
count but appear under **Tuman ko‘rsatilmagan**.

Statistics is admin-only and refreshes in place. On a phone, open the menu at the top left.

## Remote MCP server (ChatGPT Connectors)

The Worker also answers the **Model Context Protocol** at `/mcp`, so ChatGPT
(Settings → Connectors → Add custom connector) can work the registry with the
same permissions as the web app: search by name, serial number, customer phone
or order number, accept a device, record a repair, move a status, attach the
photos the user attached in ChatGPT, archive, and — with a confirmed two-step
preview — delete. Every write goes through the same `CrmService` layer as the
web router, so the role matrix is identical and every change is attributed to
the OAuth account and audited with `source=mcp`. OAuth 2.1 with mandatory PKCE
S256 is built into the same Worker: `/.well-known/oauth-protected-resource`,
`/.well-known/oauth-authorization-server`, `/register` (dynamic client
registration), the white `/authorize` sign-in page and `/token`. Tokens live
hashed in the existing `CACHE` KV namespace; `/mcp` answers `401` with a
`resource_metadata` pointer without one.

**Prompts and responses.** All 47 tool prompts are written in strict English,
and every tool that changes data demands the user's explicit confirmation in
its description — the destructive ones enforce a `confirm=false` preview before
`confirm=true` deletes anything. Each response carries the payload twice: as
JSON (plus `structuredContent`, described by the tool's `outputSchema`) and as
a `markdown` field in GitHub Flavored Markdown, whose tables are built so a
stray pipe or a line break can never break the layout. The contract, the tool
matrix and the tests that enforce it are in
[docs/MCP-PROMPTS.md](docs/MCP-PROMPTS.md); the migration and the ChatGPT setup
steps are in [docs/MCP-SERVER.md](docs/MCP-SERVER.md).

## 1.8 update - "Tuzatilmadi": a device the workshop cannot repair

**The repair stage now has two exits.** The update drawer (**Holatni
yangilash**) offers **"Tuzatilmadi"** next to "Tuzatildi" and "Egasiga
topshirildi". The technician marks a device as unfixable and writes the reason
in the same note field, relabelled **"Ta’mirlanmaganining sababi"** ("Plata kuygan,
ehtiyot qism topilmadi"). The two outcomes are mutually exclusive, and the
handover checkbox sits on top of either one - a device that could not be
repaired is still collected by its owner, so the flow is
`repairing -> unrepaired -> returned`. Unchecking both outcomes reopens the
device (`repairing`) and clears its stage dates.

**Visible everywhere the status is.** Status badge, the table's filter tab and
count, the dashboard donut (its own segment, legend row and aria-label),
notifications ("3 ta qurilma ta'mirlanmadi"), the Excel export (a new
**Tuzatilmadi sanasi** column plus the status filter), the customer QR page
("Afsuski, qurilmangizni ta'mirlab bo'lmadi...") and the device history: stage
three reads **"Ta'mirlash yakunlandi: tuzatilmadi"** with the date, the reason
and the staff member who decided it. Both scripts are covered, Latin and
Cyrillic.

**One date column per outcome.** `repaired_at` for a fixed device, the new
`unrepaired_at` for an unfixable one, `returned_at` for the handover; the
database enforces that combination with a CHECK constraint, so a report can
never claim a device was both fixed and unfixable. The date survives the
24-hour audit purge, and "Tuzatilgan sana" is never shown for a device that was
not repaired. Both repositories derive the dates from one shared helper
(`repairStageDates` in `lib/utils.ts`).

**Migration.** SQLite cannot edit a CHECK constraint in place, so
`db/d1/migrations/0011_unrepaired_status.sql` rebuilds `equipment` and
`repair_logs` (rename -> create the new shape -> copy every row -> drop the old
copy -> recreate indexes and triggers); `equipment_images` is rebuilt for the
same reason, because `ALTER TABLE ... RENAME` moves the child foreign keys to
the temporary name. Rowids, history payloads, indexes, triggers and foreign
keys all survive. D1 runs a migration inside one transaction and ignores
`PRAGMA foreign_keys=OFF`, so the order keeps every foreign key satisfiable at
every step, with `PRAGMA defer_foreign_keys` as a safety net.

Apply `db/d1/migrations/0011_unrepaired_status.sql` before deploying:
`npm run d1:migrate`.

Verified in this change: `npm test` (**188 unit/integration tests**, including
the migration applied to a populated pre-0011 database, the shared stage-date
rules, the full `unrepaired -> returned -> repairing -> ready` flow against real
SQLite and the rendered drawer/history in both scripts), `npx tsc --noEmit` and
`next build` all pass. The Playwright specs were not re-run in this sandbox
because the browser download is blocked; the new option is covered by
server-render tests (`tests/equipment-history.test.ts`) and the spec in
`tests/e2e/requested-features.spec.ts` is ready for a machine with browsers.

## 1.7 update - own spare parts in the suggestions, mobile-first speed and a native PWA shell

**"Tavsiya etilganlar" now remembers your own parts.** The intake form keeps its
built-in suggestion table: type `EKG` as the device name and the accessory list
offers `220V kabel`, `EKG kabeli`, `EKG qog'ozi`, `Elektrodlar`. On top of that,
a part typed in the form (or added in **Sozlamalar → Servis markazi → Ehtiyot
qismlar**) is stored once for the workspace and appears in the same suggestion
row next time, one tap to add - no retyping, no per-keystroke request. The
suggestions are ordinary buttons: tap one to add it, the chip list above shows
what is already attached, and tapping the chip's × removes it. The intake form
itself is unchanged otherwise; there is no extra "Qurilma turi" step.

**Server-backed, one request, cached like organizations.** The new
`spare_parts` table stores workspace-scoped names, and `/api/bootstrap` returns
the whole list together with the organizations, equipment page, summary and
workers. `components/providers.tsx` keeps it in memory, so the suggestions never
ask the Worker while the technician types; `GET/POST /api/spare-parts` and
`DELETE /api/spare-parts/:id` are the fallback and write paths. A save sends at
most one batched request, only for names that are not in the cache yet, and
deleting a suggestion never rewrites a saved order (`equipment.accessories`
keeps its own copy).

**Phones first.** A native-style bottom bar (Umumiy, Qurilmalar, raised
**Qo'shish**, Tashkilotlar, Sozlamalar) puts the frequent actions in thumb
reach while the sidebar keeps team/reports. On phones controls are at least
40-46 px, form fields use 16 px text (iOS no longer zooms on focus), the modal
footer stays visible above the keyboard, and small labels were enlarged for
older eyes. Low-memory/slow-network devices are detected once
(`html[data-perf="low"]`) and lose blur, shadows and animation without losing
data; **Sozlamalar → Ko'rinish** also has an explicit **Harakatni kamaytirish** switch.
The settings view is now a lazily loaded chunk, so the first screen ships less
JavaScript.

**Installed = app.** The manifest uses `display_override` (`standalone` then
`minimal-ui`), a `launch_handler`, an equipment shortcut and the existing
maskable icons; `viewport-fit=cover` plus safe-area padding keeps the header
and bottom bar clear of the notch/home indicator, the marketing footer is
hidden in standalone mode, and pull-to-refresh overscroll is disabled. The service worker (v4) still never caches
authenticated HTML, API responses or photos.

Apply `db/d1/migrations/0009_spare_parts.sql` before deploying:
`npm run d1:migrate`.

Verified in this change: `npm test` (**181 unit/integration tests**, including
the spare-parts list and the bootstrap payload against the real SQLite
migrations), `npx tsc --noEmit` and `next build` all pass. The Playwright specs
were not re-run in this sandbox because the browser download is blocked; the
form and settings panels are covered by server-render tests
(`tests/forms-render.test.ts`).

## 1.6 update - filtered Excel export, cached organizations, accessories and background refresh

**Excel export is now a filter dialog, not a single button.** The report can be
limited by status (**Barchasi / Ta'mirlanmoqda / Tayyor / Topshirilgan**) and by
intake period (**Shu oy / Shu yil / Tanlangan muddat / Barcha vaqt**). The custom
period uses `from_date` / `to_date` inputs; the server resolves both into one
half-open Asia/Tashkent window and applies it to every keyset page, so a
multi-page workbook can never mix slices. An empty selection keeps the dialog
open instead of downloading a blank sheet. The sheet gained an **Aksessuarlar**
column (18th) - the photo columns keep their indexes.

**Organizations are cached in memory.** The intake picker uses the
[startup directory](#namangan-district-and-institution-directory), not a search
request per keystroke. `/api/organizations` remains available for workspace management.

**Accessories on intake.** New devices record which cables/parts arrived with
them. Suggestions follow the device name (_EKG_ → `EKG kabeli`, `EKG qog'ozi`,
…), `220V kabel` is always offered, and any custom accessory can be typed in.
Matching is alphabet-insensitive: `ЭКГ` and `EKG` produce the same suggestions.
Accessories are searchable, shown in the device drawer and exported to Excel.

**Refresh without a reload.** Every main page has a **"Ma'lumotlarni yangilash"**
button. It re-fetches the bootstrap payload and revalidates every cached
`/api/*` read in place (scroll position, filters and open dialogs survive). A
background timer repeats the same invalidation every two minutes, and returning
to the tab refreshes when the data is older than that interval.

Apply the new migration before deploying: `npm run d1:migrate`
(`0008_accessories.sql`).

## Latest update - 24-hour activity, safe deletion, date filters and photo galleries

- Dashboard and notification activity is limited to the **last 24 hours** and includes the actor's current avatar. Full per-device audit history is not truncated.
- Administrators can delete team members; staff can delete devices from the detail drawer. Deletion is soft at the database layer so append-only audit rows and foreign keys remain intact, while deleted records disappear from lists, summaries, exports and public QR pages. Worker sessions are revoked immediately and the last-active-administrator/self-delete protections remain enforced.
- Equipment search can be combined with **Bugun / Kecha / Shu oy** intake-date filters. Calendar boundaries use Asia/Tashkent (UTC+5).
- Intake and handover each accept **up to 10 photos**. Previews open only the full-screen viewer (never the file picker), and photos can be removed individually. The first photo remains the primary image for legacy clients and the public QR page.
- Apply `db/d1/migrations/0004_multi_images_and_safe_delete.sql` with `npm run d1:migrate` before deploying. Existing primary photos are migrated into the new ordered gallery table automatically; old single-photo API payloads remain supported.

## 1.5 update - customer sees the photo, clean Excel cells, R2 instead of imgbb

**The customer finally sees the device photo.** The public tracking page
(`/q/<token>`) now shows the picture taken at intake instead of only the generic
device artwork. The image is served from a token-scoped route,
`/api/public/<token>/photo`: the upload id never reaches the browser, so one
customer's link cannot read another device's photo (an unknown token is a plain
`404`). Only the device photo is public; the handover/receipt photo stays behind
authentication.

**Excel.** The two photo columns no longer contain `/api/images/<id>` text - the
cell is empty and holds only the picture, fitted with its aspect ratio and
centered both horizontally and vertically inside a 208 × 128 px box. Previously
the id/URL string was written into the cell next to the image.

**R2 replaces imgbb as the primary store.** `POST /api/uploads` now tries
**R2 → imgbb → D1 row**. A third-party outage (the imgbb `server error`) no
longer blocks device registration, and a deployment without `IMGBB_API_KEY`
still accepts photos. To enable R2:

```bash
npm run r2:setup       # creates the "xolt-uploads" bucket and activates the binding
npm run d1:migrate     # applies 0003_upload_r2.sql
npm run cf:deploy
```

`npm run r2:check` reports the current state. The `[[r2_buckets]]` block in
`wrangler.toml` is commented out on purpose: `wrangler deploy` fails when a
binding points at a bucket that does not exist, so the bucket is created first
and the block is then uncommented automatically. Migration `0003` adds
`uploads.storage` (`r2` / `imgbb` / `d1`, `NULL` on legacy rows) so the reader
never has to guess. Existing imgbb and D1 images keep working unchanged; only
new uploads go to R2. The full Uzbek notes are in
[docs/YANGILANISH.md](docs/YANGILANISH.md).

## 1.3 update - image uploads that work without imgbb, self-service passwords, real phone inputs

**Image uploads.** Photos no longer depend on imgbb being configured. `/api/uploads`
still prefers imgbb when `IMGBB_API_KEY` is set, but a missing key, an imgbb
rejection or a network failure now falls back to storing the compressed image in
D1 and serving it from the authenticated `/api/images/<id>` proxy. Migration
`0002_upload_storage.sql` adds the two nullable columns this needs (`path`, `data`)
without rebuilding `uploads`, because `equipment` references that table with
`ON DELETE RESTRICT`. Images are compressed in the browser to fit the D1 row
limit (2 MB) and the 5 MB API limit: dimensions are capped at 1600 px (512 px for
avatars), quality is reduced iteratively, EXIF orientation is honoured, and
files that the browser cannot decode now produce a precise message instead of
a silent failure. Validation is based on the decoded bytes, so photos that
arrive with an empty MIME type or `image/heic` no longer bounce, and any
`image/*` (plus `.heic`/`.heif`) can be selected or dropped. Upload errors are
shown inline under the field as well as in a toast. **Run `npm run d1:migrate`
after pulling this version.**

**Self-service passwords.** Every signed-in user - administrator or worker -
can change their own password in **Sozlamalar → Xavfsizlik → Parolni
o‘zgartirish**, or from **Profil → Parolni o‘zgartirish**. The server verifies
the current password with the same PBKDF2 path as login, rate-limits the attempt
per account, rejects a new password that is shorter than 6 characters or equal
to the old one, and revokes every other session while keeping the current device
signed in. Administrators can also reset a worker’s password from the team view;
the reset revokes that worker’s sessions. Password fields provide show/hide controls.

**Phone inputs.** All phone fields (login, intake, edit, profile, new worker) now
use [`react-phone-number-input`](https://www.npmjs.com/package/react-phone-number-input)
with Uzbekistan as the default country: a country selector, the `+998` prefix,
and formatting while typing. The value sent to the API is always E.164
(`+998901234567`). Numbers typed or pasted with their own international prefix
are accepted, pasting a full number works, previously used numbers from intake
history are still offered for the customer field, and the form blocks an
invalid number with a field-level message before the request is sent. Country
flags are rendered as a small ISO badge instead of remote images, so the strict
CSP stays closed and the PWA keeps working offline.

The full suite passes: **70 unit/integration tests** (14 of them against the
real D1 migrations on SQLite), **21 Playwright workflows** (three new ones cover
password change, phone validation and an upload with an empty MIME type),
`npm run typecheck`, `next build`, and `npm run d1:migrate:local` applies both
migrations.

## 1.2 update - Cloudflare Free plan: D1 + KV, no PostgreSQL, no Redis

The whole data layer now runs on the Workers **Free** plan, without any external database or cache account:

| Before                             | Now                                                            |
| ---------------------------------- | -------------------------------------------------------------- |
| PostgreSQL 17 + Hyperdrive (`pg`)  | **D1** (SQLite) binding `DB`; `db/d1/migrations/0001_init.sql` |
| bcryptjs (60-250 ms CPU per login) | **PBKDF2-SHA256** via WebCrypto (`lib/server/password.ts`)     |
| Upstash Redis summary cache        | **KV** namespace `CACHE`, 30 s TTL, revision key               |
| Upstash Redis rate limiter         | Workers rate-limit bindings (free, no account)                 |
| `db:migrate` / `db:admin` (psql)   | `d1:setup` / `d1:migrate` / `d1:admin` (wrangler)              |

What did not change: multi-tenant isolation, append-only repair history, optimistic locking, the last-active-administrator rule and the handover-photo rule. They moved from PostgreSQL trigger functions to SQLite triggers (`db/d1/migrations/0001_init.sql`), and multi-statement writes use D1 `db.batch()` - a single atomic transaction - instead of `BEGIN`/`COMMIT`.

**Free-plan reality check.** Workers Free allows 10 ms of CPU per request and does not allow raising it. D1 Free allows 5M rows read / 100k rows written per day, 50 queries per invocation and 500 MB per database. PBKDF2 keeps login in the few-milliseconds range instead of the hundreds, but no Next.js SSR route is _guaranteed_ to stay under 10 ms; if Cloudflare returns error 1102 on a heavy page, the fix is the $5 Workers Paid plan, not a code change. This is documented, not hidden.

## 1.1 update - device-local settings and sandbox resilience

Open **Sozlamalar** in the main sidebar, or the gear button in the top bar (also on mobile). **Ko‘rinish** configures all-page date formats, 12/24-hour time, optional seconds, relative activity timestamps, font family, text size/weight, spacing, and Latin/Cyrillic. Changes apply immediately, persist in `xolt.preferences.v1`, and synchronize between tabs. Date/time formats also apply to public QR and Excel; database timestamps remain UTC, presentation uses Tashkent UTC+5.

Every staff member can use the local appearance settings. **Servis markazi** contains the administrator-only, server-persisted workspace form and the workspace spare-parts list; **Xavfsizlik** contains account settings. The label-printing card (`Yorliq chop etish sozlamalari`) is hidden from this page on request; its code and the stored orientation remain, and printing a label from a device is unchanged. The live preview and reset/save controls are implemented, not placeholders.

Storage/cookie denial, corrupt settings, quota errors, and denied History APIs no longer tear down the app. When persistence is blocked, settings work for this session and show an explicit warning. Navigation has a direct URL-state subscription; normal Back/Forward still works. Development removes stale app service workers, uses a preview-compatible CSP, and retains strict production protections. API requests have a finite timeout and understandable proxy/network errors.

**Verification boundary:** 18 browser workflows passed, including a locally served cross-origin sandboxed iframe and deliberately blocked storage/history. The unauthenticated external e2b gateway returned a platform-token 403, so those local tests are not represented as a complete authenticated Arena-proxy test. Open the app through Arena **Live Preview**, not the network-isolated file viewer. See the [Uzbek update and sandbox notes](docs/YANGILANISH.md) for exact behavior and limitations.

### Visual polish: Settings and sticky header

Settings now owns a scoped [`settings-view.module.css`](components/settings-view.module.css), loaded by the view itself instead of relying on appended global rules. Separate date/time and typography cards, legible controls, explicit selected states, a live sample and local-storage notice share the same responsive design. Mobile tabs use a responsive grid so all three sections remain visible at large text sizes. Font and size button groups use accessible groups rather than multi-control labels; tabs support Arrow/Home/End keys.

The application header now uses `position: sticky; top: 0` with an opaque background. Its stacking order stays below dialogs and the mobile navigation backdrop. New desktop/mobile tests assert actual scroll coordinates, successful stylesheet loading, no overflow and correct overlay ordering. The 18 browser scenarios were rerun after these visual changes; the earlier full Next/OpenNext/Wrangler validations were from the 1.1 baseline.

## Run the demo

```bash
nvm use                    # Node 22.12 or newer
npm ci
npm run demo               # http://localhost:3000, bound to 0.0.0.0
```

Sign in to the demo as an administrator using the demo-credentials button or:

- Phone: `+998 90 123 45 67`
- Password: `XoltDemo2026!`

Demo changes persist in `.data/demo.json`, which is never used in production. Delete that file to reset the demo. `isDemo()` explicitly requires `NODE_ENV !== 'production'`; missing production credentials never fall back to a demo administrator.

## Implemented workflows

| Feature              | Implementation                                                                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Equipment intake     | Required fields, optional problem/photo, automatic order number, short ID, and QR; photos are compressed client-side and stored in R2, imgbb or D1                                       |
| Organizations        | Debounced, keyboard-accessible suggestions; new names saved in the same transaction as intake                                                                                            |
| Equipment management | Search, status filters, sorting, pagination, version-checked edits                                                                                                                       |
| Repair / return      | Two checkboxes, timestamps, optional/required handover photo, permanent append-only audit history                                                                                        |
| QR access            | Public privacy-safe status page with the device photo, addressed by token; authenticated same-workspace scans open the staff detail drawer                                               |
| Authentication       | Phone/password, PBKDF2-SHA256 (WebCrypto), signed JWT in an httpOnly cookie, six calendar months, revocable database sessions, self-service password change that signs out other devices |
| Permissions          | Server-enforced tenant scoping and administrator checks; both staff roles can export, per requirement 6                                                                                  |
| Profiles             | Own name/phone/avatar editing, lazy React Cropper, client-side resize and metadata stripping, password change shortcut                                                                   |
| Workers              | Administrator creation, active/inactive management, immediate session revocation on deactivation                                                                                         |
| Display preferences  | Device-local all-page date/time, fonts, sizes/weight, spacing, live preview, reset and cross-tab sync                                                                                    |
| Localization         | Instant Latin/Cyrillic switch, persistent locale, deterministic dates on older browsers                                                                                                  |
| Exports              | Genuine `.xlsx`, all pages, with or without embedded equipment and handover photos, centered in empty cells                                                                              |
| Printing             | Downloadable QR, browser/system printing of single or batch 58 × 40 mm labels, and device-local label settings                                                                           |
| PWA                  | Installable manifest, local icons/fonts, versioned static-asset cache, safe offline fallback                                                                                             |
| Interface            | Responsive dashboard, mobile equipment cards, custom SVG/CSS charts, URL-driven dialogs                                                                                                  |

## 1. Project directory structure

```text
app/
├── layout.tsx                  # local fonts, locale provider, PWA registration
├── page.tsx                    # authenticated, dynamic server bootstrap
├── globals.css                 # Tailwind + compact responsive design system
├── api/[...path]/route.ts       # Next route handler → typed server router
├── login/                      # phone/password sign-in
└── q/[token]/                  # lightweight public equipment status
components/
├── service-app.tsx             # application shell and views
├── dashboard-charts.tsx        # zero chart-library dependency
├── equipment-table.tsx
├── equipment-details.tsx
├── url-modal.tsx               # URL state subscription + Back/Forward
├── app-modals.tsx              # lazy-loaded dialogs
├── avatar-cropper.tsx           # lazy react-cropper
├── qr-label.tsx
├── settings-view.tsx
├── forms/                      # intake, organization autocomplete, scan, export, profile
└── ui/                         # reusable primitives
lib/
├── types.ts, validation.ts, i18n.ts, utils.ts
├── display-preferences.ts      # shared validated format/typography schema
├── client/                     # API client, image compression, Excel, printer helpers
└── server/
    ├── router.ts               # authentication, authorization, validation, HTTP
    ├── auth.ts, security.ts    # sessions, CSRF, bounded requests, rate limiting
    ├── d1-repository.ts        # parameterized D1/SQLite SQL, db.batch() writes
    ├── password.ts             # PBKDF2-SHA256 (WebCrypto) hashing and verification
    ├── demo-repository.ts      # development-only persistent demo
    ├── cache.ts                # optional revision-keyed KV aggregate cache
    └── imgbb.ts                # server-only upload key (optional, D1 fallback)
public/                        # manifest, SW, offline shell, icons, _headers
middleware.ts                  # edge-compatible CSP nonce and security headers
wrangler.toml                  # OpenNext Worker + assets + D1/KV + rate-limit bindings
wrangler.pages.toml            # optional Pages + service-bound Worker frontend
open-next.config.ts
next.config.ts
/db/d1/migrations              # SQLite (D1) schema migrations
/scripts                       # migrations, workspace/admin bootstrap, demo, Pages artifact
/deploy                        # Pages proxy, safe cache-rule template, Docker alternative
/tests                         # unit, real-SQLite integration, browser workflows
/docs                          # deployment and verification notes
```

## 2. Cloudflare & PWA configurations

### Recommended: Next.js on Workers + Static Assets

The provided `wrangler.toml` and OpenNext configuration preserve the real Next.js App Router and route handlers. Full-stack Next routes cannot be deployed as a Pages-only static export. Cloudflare documents Workers for full-stack applications and Pages for static exports; the supported OpenNext adapter is used here. [4](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/) [5](https://developers.cloudflare.com/pages/framework-guides/nextjs/)

Files:

- [`wrangler.toml`](wrangler.toml): Node compatibility, static assets, self binding, CPU budget, observability, login/upload/public rate limiters.
- [`open-next.config.ts`](open-next.config.ts): dynamic business routes, no shared private ISR cache.
- [`next.config.ts`](next.config.ts): security headers, dev preview hosts, correct tracing of `pg-cloudflare`'s Worker implementation.
- [`public/_headers`](public/_headers): immutable hashed assets, versioned icons, uncached service worker.
- [`deploy/cache-rules.json`](deploy/cache-rules.json): bypass all private HTML/RSC/API/status, cache only hashed scripts aggressively. Replace `__APP_HOST__` with your real hostname. Merge into an existing zone ruleset rather than overwriting unrelated rules.
- [`public/manifest.json`](public/manifest.json), [`public/sw.js`](public/sw.js), [`public/offline.html`](public/offline.html): installability and offline shell.

**PWA privacy:** authenticated HTML, API responses, RSC payloads, customer details, equipment/receipt images, and mutations are never stored in the service-worker cache. Offline mode provides a fast shell and a reconnect screen, not stale customer records or queued repair updates.

### Optional: Pages frontend + Worker backend

This option is included, not merely described:

1. Deploy the OpenNext Worker first.
2. `npm run pages:prepare` copies its static assets and the Pages Advanced Mode proxy into `pages-artifact/`.
3. Deploy with `wrangler pages deploy --config wrangler.pages.toml`.
4. Leave `APP_ORIGIN` as `https://xolt.uz,https://www.xolt.uz`. Production ignores any wider list.

Static assets are served on Pages; dynamic documents, QR routes, and APIs are forwarded over the `APP` service binding to the Worker. All browser URLs stay same-origin. Pages does not execute the Next server itself.

See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for the complete setup and operational checklist.

## 3. Database schema

The complete runnable DDL is in:

- [`db/001_schema.sql`](db/001_schema.sql): `users`, `organizations`, `equipment`, `repair_logs`, plus required `workspaces`, `workspace_counters`, `sessions`, and `uploads`.
- [`db/002_last_admin.sql`](db/002_last_admin.sql): prevents concurrent deactivation of the last administrator.

Key properties:

- Every tenant-owned record is workspace-scoped. Composite foreign keys prevent cross-workspace organization, user, or image references.
- Login phones are globally unique because login uses phone + password without a workspace selector.
- A locked, per-workspace counter allocates `000001`, `000002`, etc. Formatting does not truncate after `999999`.
- The short ID is for staff lookup. Public QR URLs use a separate random **192-bit token**, not a sequential order number.
- SQL triggers in D1 append an audit record for each equipment insert/update. Updates/deletes of audit rows are blocked, the last active administrator cannot be deactivated, and the handover-photo rule is enforced even if application code regresses.
- Equipment version checks return HTTP `409` for stale edits rather than silently losing another worker's changes.
- A maintained lower-cased `search_text` column plus workspace/status/order/phone/date indexes support search and frequently used queries (SQLite has no trigram operator).
- Phone suggestions are derived from current records. The intake directory retains saved organization names that can be reused, even when they have no active devices.

```bash
npm run d1:check      # what exists already? changes nothing
npm run d1:setup      # create/reuse xolt-db + xolt-cache, activate the bindings
npm run d1:migrate    # apply the SQLite schema to the remote database
npm run d1:admin      # first workspace + administrator
npm run wr -- secret put AUTH_SECRET
npm run cf:deploy     # build + deploy
```

`d1:setup` is idempotent and safe to re-run: it reuses ids already present in
`wrangler.toml` (including a commented-out example block left by a manual edit),
then falls back to the account (`d1 list` / `kv namespace list`), and only then
creates anything. "A database with that name already exists" is treated as
success, not as an error. PowerShell users can set the admin values with
`$env:ADMIN_NAME="…"`; if `ADMIN_PASSWORD` is missing the script prompts for it
without echoing. `npm run d1:admin` also accepts `--name`, `--phone`,
`--workspace`, `--city` and `--local`.

`npm run d1:setup` is idempotent: it reuses an existing `xolt-db` database or `xolt-cache` namespace and rewrites only the binding blocks it owns. Everything stays inside the Workers Free plan quotas.

Every script runs the installed CLI directly (`node node_modules/wrangler/bin/wrangler.js`, `node node_modules/@opennextjs/cloudflare/dist/cli/index.js`) instead of an `npx`/`.cmd` shim, so `d1:*`, `cf:*` and `npm run wr -- …` behave the same in **PowerShell**, cmd.exe, Git Bash, macOS and Linux - Node ≥ 20 rejects spawning `npx.cmd` with `EINVAL`, and the OpenNext shim is what caused `"opennextjs-cloudflare" is not recognized`. The first line of the setup scripts (`Using Wrangler via: …`) confirms the resolved path; run `npm ci` if it is missing.

## 4. Core components & code snippets

### Smart organization autocomplete

[`OrganizationInput`](components/forms/organization-input.tsx) filters the
selected district's in-memory choices and supports keyboard selection and free text.
The [directory provider](components/organization-directory-provider.tsx) receives
its snapshot at signed-in startup. On equipment writes the server reuses names within
the workspace and district; old orders and clients can still omit the district.

### QR generation and thermal printing

[`components/qr-label.tsx`](components/qr-label.tsx) lazy-loads QR generation:

```ts
const qr = await import('qrcode');
await qr.toCanvas(canvas, `${location.origin}/q/${record.publicToken}`, {
  width: 256,
  margin: 2,
  errorCorrectionLevel: 'M',
});
```

[`lib/client/print.ts`](lib/client/print.ts) handles browser printing for single labels, batch labels, and the calibration sticker. Its stylesheet is [`app/print.css`](app/print.css).

`printBrowserLabel` (single device) and `printBrowserLabelSheet` (batch) share the same card builder. Each device gets one 58 × 40 mm page with a QR code and device summary in a 54 × 36 mm content area. The printer driver supplies the physical inset. The device-local orientation defaults to horizontal; a 180° flip is available if the driver needs it. Open **Sozlamalar → Servis markazi** for label orientation and the test sticker; these local controls are available to all staff.

Printing uses the browser or operating system's print dialog. Test the driver, label dimensions and QR readability on the actual printer before use.

### URL-driven modal wrapper

[`components/url-modal.tsx`](components/url-modal.tsx) delegates to [`lib/client/navigation.ts`](lib/client/navigation.ts). `useSyncExternalStore` observes a custom location-change event and native `popstate`; Next's search params provide the server snapshot. View changes and modal opens do not need server roundtrips.

```ts
import { openUrlModal, closeUrlModal } from '@/lib/client/navigation';
openUrlModal('equipment', equipmentId); // URL: ?modal=equipment&id=…
closeUrlModal(); // immediate close + Back for app-created entries
```

Do not copy Next's private `__NA` state into a native history call. App-created entries carry their parent URL; Close uses Back with a bounded replacement fallback. Deep links replace only the modal parameters. If the browser denies History APIs, this tab remains interactive via virtual search state, but cannot override the browser's URL/Back restrictions. Escape, focus trapping, focus restoration, and scroll locking are implemented.

### Image upload, storage fallback and avatar cropping

- [`lib/client/images.ts`](lib/client/images.ts): decode-based validation (any browser-readable format, empty MIME included), EXIF-aware canvas downscaling, iterative JPEG compression to ~850 KB, bounded dimensions.
- [`components/forms/upload-field.tsx`](components/forms/upload-field.tsx): selection, drag-and-drop, progress, inline error, replace and remove.
- [`components/avatar-cropper.tsx`](components/avatar-cropper.tsx): lazy `react-cropper`, square avatar crop, 512 px output.
- [`lib/server/imgbb.ts`](lib/server/imgbb.ts): server-only key, bounded upload, timeout, response URL allowlist.
- [`lib/server/router.ts`](lib/server/router.ts): session checks, tenant-owned upload IDs, magic-byte validation, size limits, the protected export-image proxy, and the D1 fallback used when imgbb is not configured or fails.
- [`db/d1/migrations/0002_upload_storage.sql`](db/d1/migrations/0002_upload_storage.sql): nullable `path`/`data` columns for locally stored images.

```ts
const form = new FormData();
form.set('image', optimizedImage, 'equipment.jpg');
form.set('kind', 'equipment');
const upload = await api<{ id: string; url: string }>('/api/uploads', {
  method: 'POST',
  body: form,
});
```

imgbb images are public-by-URL third-party objects, **not private storage**. Authentication controls app records/proxy access, not the underlying imgbb URL. Obtain consent and never upload sensitive identity documents. If you leave `IMGBB_API_KEY` unset, images stay inside D1 and are only reachable through the authenticated `/api/images/<id>` proxy - closer to private, but they count against the Free-plan 500 MB database and the 2 MB row limit (each stored photo is under 1 MB). Access-controlled object storage is still the right answer for regulated receipts.

## 5. API / server actions

Next.js route handlers are used; a duplicate Server Actions layer is intentionally avoided.

| Endpoint                  | Method    | Permission / behavior                                       |
| ------------------------- | --------- | ----------------------------------------------------------- |
| `/api/auth/login`         | POST      | Phone/password, IP + account rate limits, six-month cookie  |
| `/api/auth/logout`        | POST      | Revoke current database session, clear cookie               |
| `/api/me`                 | GET/PATCH | Own profile only                                            |
| `/api/bootstrap`          | GET       | Private workspace dashboard, permission-filtered workers    |
| `/api/equipment`          | GET/POST  | Staff; validated search/filter/paging or atomic intake      |
| `/api/equipment/:id`      | GET/PATCH | Same-workspace staff; mandatory update version              |
| `/api/organizations`      | GET       | Fresh current organization suggestions                      |
| `/api/organizations/:id`  | PATCH     | Same-workspace staff; update joined names immediately       |
| `/api/suggestions/phones` | GET       | Fresh current phone suggestions                             |
| `/api/workers`            | GET/POST  | Administrator only                                          |
| `/api/workers/:id`        | PATCH     | Administrator active/inactive control, revoke sessions      |
| `/api/workers/:id/password` | PATCH   | Administrator resets a worker password and revokes sessions |
| `/api/settings`           | PATCH     | Workspace only, administrator only                          |
| `/api/qr/resolve`         | GET       | Staff lookup by public token, short ID, or order number     |
| `/api/public/:token`      | GET       | Rate-limited, minimal public projection, never customer PII |
| `/api/uploads`            | POST      | Staff, bounded multipart upload and file signature checks   |
| `/api/images/:id`         | GET       | Same-workspace image retrieval for safe Excel embedding     |
| `/api/export`             | GET       | Both staff roles; 250-row keyset batches                    |

Auth is implemented in [`lib/server/auth.ts`](lib/server/auth.ts). Production uses `__Host-xolt_session_v2` with `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no Domain, a clamped six-calendar-month expiry, and a signed HS256 JWT. Its `jti` must still exist in the D1 `sessions` table, and the user must remain active. No token is stored in browser localStorage.

The cookie name carries a version (`SESSION_COOKIE_VERSION` in [`lib/security-policy.ts`](lib/security-policy.ts)). Bumping it is the supported way to sign every browser out on deploy: the previous names are no longer read, so old sessions are anonymous, and the middleware plus the login/logout responses expire them. Users land on `/login` once, sign in again, and continue normally. Sessions in D1 are untouched, so no data or credentials are lost.

All business APIs return `private, no-store` and explicit Cloudflare/CDN no-store headers. Writes require an exact trusted Origin. SQL uses parameters; React escapes rendered input; schemas reject unknown fields and controls. API error responses do not disclose SQL or credentials. A nonce-based CSP protects Next scripts.

### Pooling and caching

- D1 is the only database: an HTTP-based SQLite binding with no connection pool to size and no idle cost. Multi-statement writes use `db.batch()` (atomic) instead of interactive transactions.
- KV caches **aggregate counts only**, for 30 seconds, keyed by a trigger-bumped workspace revision. Edits move subsequent requests to a new key immediately, and a KV outage or quota exhaustion falls back to D1.
- Rate limiting uses the Workers rate-limit bindings, which are free and need no external account.
- Static hashed assets receive one-year immutable caching. Private data is not aggressively shared-cached to chase an unsafe performance target.

**Sub-millisecond end-to-end responses cannot be honestly guaranteed.** Network distance, authentication, D1 round-trips, image storage, and cold starts introduce latency. Measure p50/p95 on the actual deployment; only a local memory/cache lookup may be sub-millisecond.

Export pagination fixes a creation watermark so new rows do not disrupt the export, but is not a database-wide repeatable-read snapshot of concurrent edits. For strict point-in-time or very large image exports, use an asynchronous Node job and private temporary download storage. Large image workbooks should be generated on a desktop, not an old low-memory smartphone.

## Verification

- **TypeScript:** `npm run typecheck` passed.
- **Unit tests:** 29 passed, including all display formats, saved-value validation, blocked/full storage and proxy/network error handling.
- **Real SQLite (D1 dialect) integration tests:** 12 passed against the deployed migration file, covering order allocation, audit immutability, optimistic locking, the handover-photo trigger, last-admin protection, tenant isolation, search/pagination, Tashkent-local summaries, keyset exports and concurrent intake.
- **Browser workflows:** 18 passed. Covers all six views, settings tabs, actual workspace Save, worker-local settings, cross-tab persistence, public dates, mobile largest-text layout, Back/Forward, iframe navigation, blocked storage/history, intake/status changes, locale persistence, QR fallback, RBAC/CSRF/cookies and genuine Excel downloads with images and custom formats.
- **Additional baseline avatar smoke check:** React Cropper → upload → saved profile previously passed; the cropping workflow was not rewritten in 1.1.
- **Next production build:** passed.
- **OpenNext Cloudflare build:** passed.
- **Wrangler deployment dry run:** passed; no upload/deployment was performed.
- **Pages artifact preparation:** passed.

```bash
npm test                       # unit + real-SQLite (D1 dialect) tests, no database server needed
npx playwright install chromium
npx playwright install-deps chromium  # Linux CI, if required
npm run test:e2e                # use a disposable demo, never a live customer workspace
npm run build                   # Next build + OpenNext Worker bundle (npm run build:next for Next only)
```

Not verified against external credentials or hardware: live imgbb API, a live D1/KV deployment in your Cloudflare account, a physical label printer, and an actual Redmi 5 Plus. CPU headroom on the Workers Free plan (10 ms per request) must be measured on the deployed Worker. Mobile viewport behavior was browser-tested; no claim of a hardware-specific benchmark is made.

For a detailed production checklist, see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). For the complete requested SQL/config reference in one document, see [`IMPLEMENTATION.md`](IMPLEMENTATION.md).
