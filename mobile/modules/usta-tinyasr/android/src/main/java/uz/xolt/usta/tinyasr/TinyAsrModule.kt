package uz.xolt.usta.tinyasr

import android.Manifest
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.sqrt

/**
 * TinyASR native module (Android).
 *
 * AudioRecord captures 16 kHz mono PCM16. A capture thread cuts fixed
 * 320 ms chunks with an energy VAD (700 ms of silence closes an utterance);
 * chunks go through a bounded queue — under backpressure the *oldest* chunk
 * is dropped so a weak CPU degrades partial rate instead of growing memory
 * or lagging behind real time. The C99 engine (NDK, `libusta_tinyasr.so`)
 * consumes samples and returns JSON text events; only text crosses to JS.
 * Nothing here records whole utterances for later re-transcription.
 */
class TinyAsrModule : Module() {
  init {
    System.loadLibrary("usta_tinyasr")
  }

  private external fun nativeLoad(path: String): Int
  private external fun nativePush(pcm: ShortArray): String
  private external fun nativeFinish(): String
  private external fun nativeReset()
  private external fun nativeUnload()
  private external fun nativeLastError(): String

  private val recording = AtomicBoolean(false)
  @Volatile private var captureThread: Thread? = null
  @Volatile private var recorder: AudioRecord? = null
  private val committed = StringBuilder()

  override fun definition() = ModuleDefinition {
    Name("UstaTinyAsr")

    Events("onPartial", "onFinal", "onError")

    AsyncFunction("loadModel") { path: String, promise: Promise ->
      val status = nativeLoad(path)
      if (status == 0) {
        committed.setLength(0)
        promise.resolve(null)
      } else {
        promise.reject(
          "TINYASR_LOAD_FAILED",
          if (status == -2) "TINYASR_ENGINE_MISSING: ${nativeLastError()}" else nativeLastError(),
          null,
        )
      }
    }

    AsyncFunction("start") { promise: Promise ->
      val context = appContext.reactContext
        ?: return@AsyncFunction promise.reject("NO_CONTEXT", "Android context unavailable", null)
      if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) !=
        PackageManager.PERMISSION_GRANTED
      ) {
        return@AsyncFunction promise.reject("PERMISSION_DENIED", "Microphone permission denied", null)
      }
      if (recording.get()) return@AsyncFunction promise.resolve(null)
      nativeReset()
      committed.setLength(0)
      try {
        startCapture()
        promise.resolve(null)
      } catch (error: Exception) {
        promise.reject("TINYASR_START_FAILED", error.message ?: "capture failed", null)
      }
    }

    AsyncFunction("stop") { promise: Promise ->
      val finalText = stopCapture()
      promise.resolve(finalText)
    }

    AsyncFunction("unload") { _: Promise ->
      stopCapture()
      nativeUnload()
    }

    OnDestroy {
      stopCapture()
      nativeUnload()
    }
  }

  private fun startCapture() {
    val bufferSize = AudioRecord.getMinBufferSize(
      SAMPLE_RATE,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
    ).coerceAtLeast(CHUNK_SAMPLES * 2)
    val record = AudioRecord(
      MediaRecorder.AudioSource.MIC,
      SAMPLE_RATE,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
      bufferSize,
    )
    check(record.state == AudioRecord.STATE_INITIALIZED) { "AudioRecord init failed" }
    recorder = record
    recording.set(true)
    record.startRecording()

    // Bounded queue: dropping the oldest chunk under backpressure keeps RAM
    // flat on 2 GB devices and bounds transcription lag. The capture thread
    // drains it synchronously — the C99 engine runs ~7x real-time, so a
    // second worker thread would only add races.
    val queue = ArrayBlockingQueue<ShortArray>(QUEUE_CAPACITY)
    captureThread = Thread({
      var silentMs = 0
      var spoke = false
      while (recording.get()) {
        val chunk = ShortArray(CHUNK_SAMPLES)
        val read = record.read(chunk, 0, chunk.size)
        if (read <= 0) continue
        val slice = if (read == chunk.size) chunk else chunk.copyOf(read)
        if (isSpeech(slice)) {
          spoke = true
          silentMs = 0
        } else {
          silentMs += (read * 1000) / SAMPLE_RATE
        }
        if (!queue.offer(slice)) {
          queue.poll()
          queue.offer(slice)
        }
        drain(queue, finish = false)
        if (spoke && silentMs >= SILENCE_MS) {
          // Utterance boundary: finish events commit this segment natively.
          handleEvents(nativeFinish())
          spoke = false
          silentMs = 0
        }
      }
      drain(queue, finish = true)
      try {
        record.stop()
      } catch (_: Exception) {
        // Already stopped.
      }
    }, "usta-tinyasr-capture").apply { start() }
  }

  private fun drain(queue: ArrayBlockingQueue<ShortArray>, finish: Boolean) {
    while (true) {
      val chunk = queue.poll() ?: break
      handleEvents(nativePush(chunk))
    }
    if (finish) handleEvents(nativeFinish())
  }

  private fun stopCapture(): String {
    if (!recording.getAndSet(false)) {
      // Already stopped: return whatever the engine committed. Our JS layer
      // merges this with its live partials.
      return committed.toString()
    }
    captureThread?.join(1_500)
    captureThread = null
    recorder?.release()
    recorder = null
    handleEvents(nativeFinish())
    return committed.toString()
  }

  private fun handleEvents(json: String) {
    if (json.isBlank()) return
    val events = try {
      JSONArray(json)
    } catch (_: Exception) {
      return
    }
    for (index in 0 until events.length()) {
      val event = events.optJSONObject(index) ?: continue
      val text = event.optString("text").trim()
      when (event.optString("type")) {
        "partial" -> if (text.isNotEmpty()) {
          sendEvent("onPartial", mapOf("text" to text))
        }
        "final" -> if (text.isNotEmpty()) {
          if (committed.isNotEmpty()) committed.append(' ')
          committed.append(text)
          sendEvent("onFinal", mapOf("text" to text))
        }
        "error" -> sendEvent(
          "onError",
          mapOf("code" to "TINYASR_ERROR", "message" to text.ifEmpty { nativeLastError() }),
        )
      }
    }
  }

  private fun isSpeech(samples: ShortArray): Boolean {
    var sum = 0.0
    for (sample in samples) {
      val normalized = sample / 32768.0
      sum += normalized * normalized
    }
    val rms = if (samples.isEmpty()) 0.0 else sqrt(sum / samples.size)
    return rms >= SILENCE_RMS
  }

  private companion object {
    const val SAMPLE_RATE = 16_000
    /** 320 ms chunks: small enough to keep partials timely on weak CPUs. */
    const val CHUNK_SAMPLES = 5_120
    const val QUEUE_CAPACITY = 12
    const val SILENCE_MS = 700
    const val SILENCE_RMS = 0.012
  }
}
