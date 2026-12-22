#!/usr/bin/env python3
"""react-native-vosk 2.2.0 compatibility patch for Expo SDK 54 CI builds.

The library resolves compileSdk/minSdk/targetSdk from `rootProject.ext`
(Expo version catalog) and falls back to `project.properties['_compileSdkVersion']`
— its own gradle.properties keys are `Vosk_*`, so the fallback key never
exists and AGP 8.7 rejects the project ("does not specify compileSdk").
Hard-code the Expo SDK 54 values instead. Idempotent.
"""
import re
import sys
from pathlib import Path

target = Path("node_modules/react-native-vosk/android/build.gradle")
if not target.exists():
    print("patch-vosk-gradle: react-native-vosk not installed, skipping", file=sys.stderr)
    sys.exit(0)

text = target.read_text()
replacements = [
    ('compileSdkVersion getExtOrIntegerDefault("compileSdkVersion")', "compileSdkVersion 35"),
    ('minSdkVersion getExtOrIntegerDefault("minSdkVersion")', "minSdkVersion 24"),
    ('targetSdkVersion getExtOrIntegerDefault("targetSdkVersion")', "targetSdkVersion 35"),
]
changed = False
for old, new in replacements:
    if old in text:
        text = text.replace(old, new)
        changed = True

# The react plugin (RN 0.81) also requires versionName on libraries that
# apply it; Vosk 2.2.0 predates that requirement.
if "versionName" not in text:
    text = re.sub(
        r"(minSdkVersion 24\s*\n\s*targetSdkVersion 35)",
        r"\1\n    versionCode 1\n    versionName '2.2.0'",
        text,
        count=1,
    )
    changed = True

if changed:
    target.write_text(text)
    print("patch-vosk-gradle: patched compileSdk/minSdk/targetSdk/versionName")
else:
    print("patch-vosk-gradle: already patched")
