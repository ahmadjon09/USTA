#pragma once
#include <stdint.h>

/*
 * Stable C ABI between the Android/iOS bridge and the TinyASR C99 engine.
 * The engine itself (inspirebek/tinyasr-uz-c99, pure C99, ~7 MB RAM) is
 * fetched into ./tinyasr by scripts/fetch-asr-assets.sh during CI; when it
 * is absent, tinyasr_shim.c provides these symbols and reports
 * USTA_ASR_ERR_ENGINE_MISSING so the app can fall back to Vosk.
 *
 * Event protocol: push/finish write a JSON array of events into `out`:
 *   [{"type":"partial","text":"..."},{"type":"final","text":"..."}]
 * Only text crosses this boundary — never raw audio.
 */
#ifdef __cplusplus
extern "C" {
#endif

#define USTA_ASR_OK 0
#define USTA_ASR_ERR_ENGINE_MISSING (-2)
#define USTA_ASR_ERR_MODEL (-3)
#define USTA_ASR_ERR_STATE (-4)

int usta_asr_load(const char *model_path);
int usta_asr_push_pcm16(const int16_t *pcm, int sample_count, char *out, int out_capacity);
int usta_asr_finish(char *out, int out_capacity);
void usta_asr_reset(void);
void usta_asr_unload(void);
const char *usta_asr_last_error(void);

#ifdef __cplusplus
}
#endif
