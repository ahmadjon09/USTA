# TinyASR C99 engine (fetched in CI, not vendored)

This directory is populated by `mobile/scripts/fetch-asr-assets.sh` when the
GitHub Actions workflow (or a developer) runs it:

- `tinyasr.c` / `tinyasr.h` — the pure-C99 TinyASR engine from
  https://huggingface.co/inspirebek/tinyasr-uz-c99
- the Uzbek Latin weights (`uz-latn`, 28.5 MB, or `uz_q4g16.tzf`, 36.4 MB)
  from https://huggingface.co/inspirebek/tinyasr-uz-c99-model land in
  `mobile/assets/tinyasr/`

`engine_adapter.c` (next to `CMakeLists.txt`) implements the stable
`usta_*` C ABI declared in `usta_tinyasr.h` on top of the engine's session
API: load model once, create/reset the session per hold, push 16 kHz PCM16
chunks of 320–640 ms, and map the engine's streaming events to the JSON
event arrays the Kotlin bridge forwards to JS (`partial` / `final` text
only — audio never crosses into JavaScript).

Until the sources are fetched, CMake compiles `tinyasr_shim.c` instead and
`loadModel` reports `ENGINE_MISSING`; the app then uses the Vosk fallback
engine automatically. Keeping the (large, frequently updated) engine and
weights out of git keeps the repo small and lets CI pin exact revisions.
