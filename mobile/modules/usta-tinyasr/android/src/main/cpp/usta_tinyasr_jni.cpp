#include <jni.h>
#include <string>
#include "usta_tinyasr.h"

/*
 * JNI bridge for TinyAsrModule.kt. PCM arrives as int16 chunks of
 * 320–640 ms (5 120–10 240 samples at 16 kHz); the engine returns a JSON
 * event array as a Java string. No audio is ever copied into JS.
 */

namespace {

std::string LastError(JNIEnv *env) {
  const char *message = usta_asr_last_error();
  return message ? std::string(message) : std::string("tinyasr error");
}

jstring EventsToJString(JNIEnv *env, int status, const char *buffer) {
  if (status == USTA_ASR_ERR_ENGINE_MISSING) {
    const std::string json =
        "[{\"type\":\"error\",\"text\":\"" + LastError(env) + "\"}]";
    return env->NewStringUTF(json.c_str());
  }
  if (status != USTA_ASR_OK) {
    const std::string json =
        "[{\"type\":\"error\",\"text\":\"" + LastError(env) + "\"}]";
    return env->NewStringUTF(json.c_str());
  }
  return env->NewStringUTF(buffer && buffer[0] ? buffer : "[]");
}

}  // namespace

extern "C" {

JNIEXPORT jint JNICALL
Java_uz_xolt_usta_tinyasr_TinyAsrModule_nativeLoad(JNIEnv *env, jobject thiz, jstring path) {
  (void)thiz;
  const char *chars = env->GetStringUTFChars(path, nullptr);
  const int status = usta_asr_load(chars ? chars : "");
  if (chars) env->ReleaseStringUTFChars(path, chars);
  return status;
}

JNIEXPORT jstring JNICALL
Java_uz_xolt_usta_tinyasr_TinyAsrModule_nativePush(JNIEnv *env, jobject thiz, jshortArray pcm) {
  (void)thiz;
  static thread_local char buffer[16 * 1024];
  buffer[0] = '\0';
  const jsize length = pcm ? env->GetArrayLength(pcm) : 0;
  if (length == 0) return env->NewStringUTF("[]");
  jshort *samples = env->GetShortArrayElements(pcm, nullptr);
  if (!samples) return env->NewStringUTF("[]");
  const int status =
      usta_asr_push_pcm16(reinterpret_cast<const int16_t *>(samples), length, buffer,
                          static_cast<int>(sizeof(buffer)));
  env->ReleaseShortArrayElements(pcm, samples, JNI_ABORT);
  return EventsToJString(env, status, buffer);
}

JNIEXPORT jstring JNICALL
Java_uz_xolt_usta_tinyasr_TinyAsrModule_nativeFinish(JNIEnv *env, jobject thiz) {
  (void)thiz;
  static thread_local char buffer[16 * 1024];
  buffer[0] = '\0';
  const int status = usta_asr_finish(buffer, static_cast<int>(sizeof(buffer)));
  return EventsToJString(env, status, buffer);
}

JNIEXPORT void JNICALL
Java_uz_xolt_usta_tinyasr_TinyAsrModule_nativeReset(JNIEnv *env, jobject thiz) {
  (void)env;
  (void)thiz;
  usta_asr_reset();
}

JNIEXPORT void JNICALL
Java_uz_xolt_usta_tinyasr_TinyAsrModule_nativeUnload(JNIEnv *env, jobject thiz) {
  (void)env;
  (void)thiz;
  usta_asr_unload();
}

JNIEXPORT jstring JNICALL
Java_uz_xolt_usta_tinyasr_TinyAsrModule_nativeLastError(JNIEnv *env, jobject thiz) {
  (void)thiz;
  const char *message = usta_asr_last_error();
  return env->NewStringUTF(message ? message : "");
}

}  // extern "C"
