#!/usr/bin/env bash
# Fetch the TinyASR C99 engine sources for the Android build (best effort).
#
# No ASR model weights are bundled into the APK: the app downloads the
# Uzbek TinyASR weights on first voice use (see src/asr/tinyasr.ts) and is
# fully usable without them. If Hugging Face is unreachable the script
# warns and the build continues with the shim engine — voice input then
# reports itself unavailable on-device, manual entry is unaffected.
set -uo pipefail

cd "$(dirname "$0")/.."
mkdir -p modules/usta-tinyasr/android/src/main/cpp/tinyasr

echo "==> TinyASR C99 engine sources (best effort)"
HF_TINYASR="https://huggingface.co/inspirebek/tinyasr-uz-c99/resolve/main"
ENGINE_OK=0
for file in tinyasr.c tinyasr.h; do
  if curl -fsSL -o "modules/usta-tinyasr/android/src/main/cpp/tinyasr/$file" "$HF_TINYASR/$file" 2>/dev/null; then
    ENGINE_OK=1
  else
    rm -f "modules/usta-tinyasr/android/src/main/cpp/tinyasr/$file"
  fi
done
if [ "$ENGINE_OK" = "1" ]; then
  echo "    TinyASR C99 engine present — CMake will build the real engine."
else
  echo "    WARNING: TinyASR engine sources unavailable — building shim; voice input unavailable in this build."
fi

echo "Done. (Model weights download on first voice use; nothing ASR-sized is bundled.)"
