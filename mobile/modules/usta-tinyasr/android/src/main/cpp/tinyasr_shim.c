#include "usta_tinyasr.h"
#include <stddef.h>

/*
 * Placeholder engine used when the inspirebek C99 sources have not been
 * fetched (local builds). It compiles cleanly and makes the failure mode
 * explicit: load() reports ENGINE_MISSING and the JS layer falls back to
 * the Vosk engine. CI replaces this file's role by compiling the real
 * engine (see CMakeLists.txt and cpp/tinyasr/README.md).
 */
static const char *g_error = "tinyasr engine missing: run scripts/fetch-asr-assets.sh";

int usta_asr_load(const char *model_path) {
  (void)model_path;
  return USTA_ASR_ERR_ENGINE_MISSING;
}

int usta_asr_push_pcm16(const int16_t *pcm, int sample_count, char *out, int out_capacity) {
  (void)pcm;
  (void)sample_count;
  if (out && out_capacity > 1) {
    out[0] = '[';
    out[1] = ']';
    out[2] = '\0';
    return 2;
  }
  return 0;
}

int usta_asr_finish(char *out, int out_capacity) {
  return usta_asr_push_pcm16(NULL, 0, out, out_capacity);
}

void usta_asr_reset(void) {}

void usta_asr_unload(void) {}

const char *usta_asr_last_error(void) {
  return g_error;
}
