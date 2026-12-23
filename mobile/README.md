# Ustaxona mobile (Expo SDK 54 / RN 0.81)

Full mobile twin of the web workspace — same design tokens (`src/theme.ts`,
mirrored from web `app/globals.css`), same API and session cookie:

- **Umumiy** — greeting, status counts, latest devices, quick actions
  (add device, QR/code lookup).
- **Qurilmalar** — debounced search, status filters, pagination,
  pull-to-refresh; detail view with status changes, repair note, handover
  receipt photo, call and customer-page shortcuts, edit/delete.
- **＋** centre button and the equipment form (create + edit) — the mobile
  twin of the web intake modal: identical fields, section order and the
  hold-to-talk voice card (shown only when the workspace enables it).
- **Tashkilotlar** — searchable directory; tap a row to list its devices
  (admins can fix name/district inline).
- **Sozlamalar** — profile, password, workspace toggles (handover photo,
  voice assistant), spare parts and team management for admins.

No AI model is bundled into the APK and none is required: every screen and
the manual form work with zero ASR assets. Voice input is optional — speak
Uzbek and transcription runs **fully on-device** (TinyASR); the weights
(28.5 MB) download once on first use into app documents and are reused
afterwards. Only transcript text is streamed to the shared backend proxy
(`POST /api/ai/fill`); no audio ever leaves the device. If the weights
cannot be downloaded or the engine is not compiled into a build, the mic
button says so in one short line and manual entry continues unaffected.

## On-device ASR

Single engine: **TinyASR (pure C99)** via `modules/usta-tinyasr`
(AudioRecord → bounded queue with oldest-drop backpressure → JNI →
`usta_*` C ABI → text-only events), ~7 MB RAM, built for 2–4 GB budget
phones (Snapdragon 4xx/6xx): 320 ms chunks, VAD pause cuts, never
re-transcribes the whole recording. `src/asr/tinyasr.ts` owns the on-demand
weights download (`ensureTinyAsrModelPath`) and the
`load / start / stop / unload` surface mirrors the web Worker. The C99
sources are fetched in CI by `scripts/fetch-asr-assets.sh` (best effort;
without them the shim engine reports unavailable and the UI degrades to
manual entry).

> **Expo Go will NOT work** (native module). Use a dev build
> (`npx expo run:android`) or the signed CI APK.

## Setup

```sh
cd mobile
npm ci
npx expo prebuild --platform android   # generates android/ (git-ignored)
npx expo run:android     # dev build on a connected phone/emulator
npm run typecheck
```

`npm run fetch-asr` optionally pulls the TinyASR C99 sources for local
native builds. The app talks to the deployed web origin
(`extra.apiBaseUrl` in `app.json`, default `https://xolt.uz`): login uses
the same phone/password + session cookie as web (`src/api.ts`), then
`/api/bootstrap` loads user, workspace settings, districts and summary in
one request. Voice endpoints never save a record by themselves.

## Releases (GitHub Actions)

`.github/workflows/build-android.yml` (repo root):

- `v*` tag → signed release APK + GitHub Release (every version downloadable)
- pull request touching `mobile/**` → APK artifact
- manual `workflow_dispatch` → build on demand

Signing is automatic (beta) — no secret setup is required. If the `ANDROID_*`
GitHub Secrets are set, that keystore signs the APK; otherwise CI generates a
beta keystore with `keytool` on first run and caches it (`actions/cache`, key
`usta-beta-keystore-v2`) together with its generated passwords, so every build
carries the same signature and updates install over previous APKs. Set the
secrets later for a stable Play Store release key — a configured secret
keystore always wins.

Optional secrets (Settings → Secrets and variables → Actions), never hardcoded:

- `ANDROID_KEYSTORE_BASE64` — base64 upload/release keystore
- `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `ANDROID_STORE_PASSWORD`
- `GEMINI_API_KEY` — backend env only; **never baked into the APK**

Either way, `scripts/patch-signing.py` injects the release signing config
after `expo prebuild` and `gradlew assembleRelease` produces the signed APK.

## Low-end device notes

- TinyASR is the default path specifically so 2 GB phones stay smooth: ~7 MB
  engine RAM, 320–640 ms PCM chunks, VAD utterance cuts, bounded queue with
  oldest-drop, and text-only bridge traffic.
- Weights download once on first voice use, with a progress percentage in
  the mic status line; manual entry never waits on the network or model.
- Keep the screen's work on the native capture/engine threads; JS only
  receives partial/final strings and debounced (700 ms) text calls to Gemini,
  so the form UI stays responsive while transcribing.
