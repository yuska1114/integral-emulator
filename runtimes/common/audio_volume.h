/* SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114) */
/* SPDX-License-Identifier: MIT */
#ifndef INTEGRAL_AUDIO_VOLUME_H
#define INTEGRAL_AUDIO_VOLUME_H

#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define INTEGRAL_AUDIO_VOLUME_ENV "INTEGRAL_EMULATOR_AUDIO_VOLUME"

/* Missing or malformed settings retain the historical, unity-gain output. */
static inline unsigned integral_audio_volume_parse(const char *text)
{
    unsigned value = 0;
    if (!text || !*text) return 100;
    for (; *text; ++text) {
        if (*text < '0' || *text > '9') return 100;
        value = value * 10u + (unsigned)(*text - '0');
        if (value > 100u) return 100;
    }
    return value;
}

static inline unsigned integral_audio_volume_from_environment(void)
{
    return integral_audio_volume_parse(getenv(INTEGRAL_AUDIO_VOLUME_ENV));
}

/* Apply only to a local playback buffer, after any capture/relay copy.
 * Silence has exactly the same sample count and timing as audible output. */
static inline void integral_audio_volume_s16(int16_t *samples, size_t count, unsigned percent)
{
    if (!samples || percent >= 100u) return;
    if (!percent) { memset(samples, 0, count * sizeof(*samples)); return; }
    for (size_t i = 0; i < count; ++i)
        samples[i] = (int16_t)((int32_t)samples[i] * (int32_t)percent / 100);
}

#endif
