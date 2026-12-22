import ExpoModulesCore

/**
 * TinyASR module (iOS shell).
 *
 * The iOS build wraps the same pure-C99 engine as Android behind the same
 * `usta_*` C ABI (`../android/src/main/cpp/usta_tinyasr.h`): an
 * AVFoundation capture feeds 16 kHz mono PCM16 chunks (320–640 ms, VAD
 * pause-cutting, bounded queue with oldest-drop backpressure) to the C
 * engine and forwards partial/final *text* events to JS — audio never
 * crosses into JavaScript. Until the C99 sources + uz-latn weights are
 * fetched (scripts/fetch-asr-assets.sh), this shell reports
 * ENGINE_MISSING and the JS layer falls back to the Vosk engine, exactly
 * like Android's shim build.
 */
public class TinyAsrModule: Module {
  public func definition() -> ModuleDefinition {
    Name("UstaTinyAsr")

    Events("onPartial", "onFinal", "onError")

    AsyncFunction("loadModel") { (_: String, promise: Promise) in
      promise.reject(
        "TINYASR_ENGINE_MISSING",
        "TinyASR C99 engine not compiled into this iOS build yet; Vosk fallback will be used.")
    }

    AsyncFunction("start") { (promise: Promise) in
      promise.reject("TINYASR_ENGINE_MISSING", "TinyASR engine missing on iOS build.")
    }

    AsyncFunction("stop") { (promise: Promise) in
      promise.resolve("")
    }

    AsyncFunction("unload") { (_: Promise) in
      // No engine state to release in the shell build.
    }

    OnDestroy {
      // No capture session to tear down in the shell build.
    }
  }
}
