#!/usr/bin/env bash
# Fetch on-device ASR assets for the mobile build (run in CI and locally).
#
# 1) Vosk fallback model (always): vosk-model-small-uz-0.22 (49 MB) from
#    alphacephei.com -> assets/model-uz-0.22/ (folder must start with `model-`).
# 2) TinyASR primary engine + Uzbek Latin weights (best effort): the pure-C99
#    sources from inspirebek/tinyasr-uz-c99 -> modules/usta-tinyasr/android/src/main/cpp/tinyasr/
#    and uz-latn weights (28.5 MB) from inspirebek/tinyasr-uz-c99-model.
#    If Hugging Face is unreachable the script warns and the build continues
#    with the shim engine + Vosk fallback (see cpp/tinyasr/README.md).
set -uo pipefail

cd "$(dirname "$0")/.."
mkdir -p assets modules/usta-tinyasr/android/src/main/cpp/tinyasr

echo "==> Vosk Uzbek model (fallback engine)"
if [ ! -d assets/model-uz-0.22 ]; then
  TMP="$(mktemp -d)"
  if curl -fsSL -o "$TMP/vosk.zip" "https://alphacephei.com/vosk/models/vosk-model-small-uz-0.22.zip"; then
    unzip -q -o "$TMP/vosk.zip" -d "$TMP/unzip"
    # The zip contains a top-level vosk-model-small-uz-0.22/ directory.
    if [ -d "$TMP/unzip/vosk-model-small-uz-0.22" ]; then
      mv "$TMP/unzip/vosk-model-small-uz-0.22" assets/model-uz-0.22
    else
      mkdir -p assets/model-uz-0.22
      cp -R "$TMP/unzip/." assets/model-uz-0.22/
    fi
    echo "    installed assets/model-uz-0.22"
  else
    echo "    WARNING: Vosk model download failed (offline?) — Android build will lack the fallback model."
  fi
  rm -rf "$TMP"
else
  echo "    already present"
fi

echo "==> TinyASR C99 engine + uz-latn weights (primary engine, best effort)"
HF_TINYASR="https://huggingface.co/inspirebek/tinyasr-uz-c99/resolve/main"
HF_MODEL="https://huggingface.co/inspirebek/tinyasr-uz-c99-model/resolve/main"
ENGINE_OK=0
for file in tinyasr.c tinyasr.h; do
  if curl -fsSL -o "modules/usta-tinyasr/android/src/main/cpp/tinyasr/$file" "$HF_TINYASR/$file" 2>/dev/null; then
    ENGINE_OK=1
  else
    rm -f "modules/usta-tinyasr/android/src/main/cpp/tinyasr/$file"
  fi
done
mkdir -p assets/tinyasr
for name in uz-latn.tzf uz_q4g16.tzf; do
  if curl -fsSL -o "assets/tinyasr/$name" "$HF_MODEL/$name" 2>/dev/null; then
    echo "    installed assets/tinyasr/$name"
    break
  else
    rm -f "assets/tinyasr/$name"
  fi
done
if [ "$ENGINE_OK" = "1" ]; then
  echo "    TinyASR C99 engine present — CMake will build the real engine."
else
  echo "    WARNING: TinyASR engine sources unavailable — building shim; app uses Vosk fallback."
fi

echo "Done."
