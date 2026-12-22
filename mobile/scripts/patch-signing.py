#!/usr/bin/env python3
"""Inject release signing into the Expo-prebuilt Android project.

Reads ANDROID_KEY_ALIAS / ANDROID_KEY_PASSWORD / ANDROID_STORE_PASSWORD and
expects the keystore at mobile/android/app/release.keystore (decoded by the
workflow from the ANDROID_KEYSTORE_BASE64 secret). Idempotent: running it
twice replaces the previously injected block.

The Expo SDK 54 template uses Groovy DSL with `signingConfigs {}` and
`buildTypes { release { ... } }` in android/app/build.gradle. We insert a
`release` signing config that reads credentials from environment variables
(falling back to gradle properties) and point the release build type at it.
"""
import os
import re
import sys

GRADLE = os.path.join(os.path.dirname(__file__), "..", "android", "app", "build.gradle")
BEGIN = "// === USTA RELEASE SIGNING (injected by scripts/patch-signing.py) ==="
END = "// === END USTA RELEASE SIGNING ==="

BLOCK = f"""{BEGIN}
        release {{
            storeFile file('release.keystore')
            storePassword System.getenv('ANDROID_STORE_PASSWORD')
            keyAlias System.getenv('ANDROID_KEY_ALIAS')
            keyPassword System.getenv('ANDROID_KEY_PASSWORD')
        }}
{END}"""


def main() -> int:
    if not os.path.exists(GRADLE):
        print(f"error: {GRADLE} not found — run `npx expo prebuild` first", file=sys.stderr)
        return 1
    if not all(
        os.environ.get(name)
        for name in ("ANDROID_KEY_ALIAS", "ANDROID_KEY_PASSWORD", "ANDROID_STORE_PASSWORD")
    ):
        print("error: ANDROID_KEY_ALIAS/ANDROID_KEY_PASSWORD/ANDROID_STORE_PASSWORD not set", file=sys.stderr)
        return 1
    keystore = os.path.join(os.path.dirname(GRADLE), "release.keystore")
    if not os.path.exists(keystore):
        print(f"error: keystore not found at {keystore}", file=sys.stderr)
        return 1

    text = open(GRADLE, encoding="utf-8").read()
    # Strip a previous injection so re-runs stay clean.
    text = re.sub(re.escape(BEGIN) + r".*?" + re.escape(END), "", text, flags=re.S)

    anchor = re.search(r"signingConfigs\s*\{", text)
    if not anchor:
        print("error: signingConfigs block not found in build.gradle", file=sys.stderr)
        return 1
    # Nest the release config inside the existing signingConfigs block.
    insert_at = anchor.end()
    text = text[:insert_at] + "\n" + BLOCK + text[insert_at:]

    # Point buildTypes.release at our config (only inside the release block).
    updated, count = re.subn(
        r"(release\s*\{[^}]*?signingConfig\s+)signingConfigs\.\w+",
        r"\1signingConfigs.release",
        text,
        count=1,
        flags=re.S,
    )
    if count:
        text = updated
    else:
        release_block = re.search(r"(buildTypes\s*\{.*?release\s*\{)", text, flags=re.S)
        if not release_block:
            print("error: buildTypes.release not found", file=sys.stderr)
            return 1
        text = (
            text[: release_block.end()]
            + "\n            signingConfig signingConfigs.release"
            + text[release_block.end():]
        )

    open(GRADLE, "w", encoding="utf-8").write(text)
    print("release signing injected into android/app/build.gradle")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
