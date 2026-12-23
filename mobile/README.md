# Ustaxona mobile (Expo SDK 54 / RN 0.81)

Mobile twin of the web intake form: identical layout, colors, spacing,
push-to-talk button and fields (tokens in `src/theme.ts`, mirrored from the
web `app/globals.css`). Hold the mic button, speak Uzbek — transcription runs
**fully on-device** and only transcript text is streamed to the shared backend
proxy (`POST /api/ai/fill`, alias `/api/fill`) which forwards it to Gemini and
streams field updates back, so inputs fill live. No audio ever leaves the
device; ASR works in airplane mode.

## On-device ASR engines

| Engine | Role | Model | RAM | Notes |
| --- | --- | --- | --- | --- |
| **TinyASR (pure C99)** | Primary | `uz-latn` 28.5 MB (`inspirebek/tinyasr-uz-c99-model`) | ~7 MB | `modules/usta-tinyasr`: AudioRecord → bounded queue (drops oldest chunk under backpressure) → JNI → `usta_*` C ABI → engine session events (text only). Built with the NDK from the `inspirebek/tinyasr-uz-c99` sources. Designed for 2–4 GB budget phones (Snapdragon 4xx/6xx): small 320 ms chunks, cuts at speech pauses (VAD), never re-transcribes the whole recording. |
| **Vosk** (`react-native-vosk` 2.2.0) | Fallback | `vosk-model-small-uz-0.22`, 49 MB | ~300 MB | Used automatically when the TinyASR native engine is not compiled into the build. Model folder `assets/model-uz-0.22/` (name must start with `model-`), wired via the Expo config plugin in `app.json`. |

Engine selection lives in `src/asr/index.ts`; both engines expose the same
`load / start(onPartial) / onFinal / stop / unload` surface (`src/asr/types.ts`),
mirroring the web Worker. Only text crosses the JS bridge — never audio/base64.

> **Expo Go will NOT work** (native modules). Use a dev build
> (`npx expo run:android`) or the signed CI APK.

## Setup

```sh
cd mobile
npm ci
npm run fetch-asr        # downloads Vosk model (+ TinyASR engine/weights if reachable)
npx expo prebuild --platform android   # generates android/ (git-ignored)
npx expo run:android     # dev build on a connected phone/emulator
npm run typecheck
```

`scripts/fetch-asr-assets.sh` is idempotent. If Hugging Face is unreachable it
warns and the build continues with the TinyASR shim + Vosk fallback (see
`modules/usta-tinyasr/android/src/main/cpp/tinyasr/README.md`).

The app talks to the deployed web origin (`extra.apiBaseUrl` in `app.json`,
default `https://xolt.uz`): login uses the same phone/password + session
cookie as web (`src/api.ts`), then `/api/bootstrap` loads districts once, and
saving posts to the same `/api/equipment`. The voice endpoints never save a
record by themselves.

## Releases (GitHub Actions)

`.github/workflows/build-android.yml` (repo root):

- `v*` tag → signed release APK + GitHub Release (every version downloadable)
- pull request touching `mobile/**` → APK artifact
- manual `workflow_dispatch` → build on demand

Signing is automatic (beta) — no secret setup is required. If the `ANDROID_*`
GitHub Secrets are set, that keystore signs the APK; otherwise CI generates a
beta keystore with `keytool` on first run and caches it (`actions/cache`, key
`usta-beta-keystore-v1`) together with its generated passwords, so every build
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
- Vosk fallback costs ~300 MB RAM — acceptable on mid-range phones, avoid
  shipping Vosk-only builds to the weakest devices.
- Keep the screen's work on the native capture/engine threads; JS only
  receives partial/final strings and debounced (700 ms) text calls to Gemini,
  so the form UI stays responsive while transcribing.
