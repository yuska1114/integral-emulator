/* SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114) */
/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "audio_player.h"
#include "../../../common/audio_volume.h"

#include <SDL.h>
#include <stdio.h>
#include <stdlib.h>

#include "protocol.h"

struct IntegralGBRuntimeAudioPlayer {
    SDL_AudioDeviceID device;
    unsigned max_queue_bytes;
    unsigned startup_queue_bytes;
    unsigned packets_queued;
    unsigned frames_queued;
    unsigned queue_resets;
    unsigned queue_timeouts;
    unsigned volume;
    int16_t local_samples[INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES * INTEGRAL_GB_RUNTIME_AUDIO_CHANNELS];
};

int integral_gb_runtime_audio_player_open(IntegralGBRuntimeAudioPlayer **player_out, unsigned max_queue_ms,
                                          bool buffered_start)
{
    if (max_queue_ms == 0) {
        max_queue_ms = 120;
    }

    if (SDL_InitSubSystem(SDL_INIT_AUDIO) != 0) {
        fprintf(stderr, "SDL audio init failed: %s\n", SDL_GetError());
        return -1;
    }

    IntegralGBRuntimeAudioPlayer *player = calloc(1, sizeof(*player));
    if (!player) {
        fprintf(stderr, "Failed to allocate audio player\n");
        SDL_QuitSubSystem(SDL_INIT_AUDIO);
        return -1;
    }

    SDL_AudioSpec want;
    SDL_zero(want);
    want.freq = INTEGRAL_GB_RUNTIME_AUDIO_SAMPLE_RATE;
    want.format = AUDIO_S16SYS;
    want.channels = INTEGRAL_GB_RUNTIME_AUDIO_CHANNELS;
    want.samples = 1024;

    player->device = SDL_OpenAudioDevice(NULL, 0, &want, NULL, 0);
    if (player->device == 0) {
        fprintf(stderr, "SDL_OpenAudioDevice failed: %s\n", SDL_GetError());
        integral_gb_runtime_audio_player_close(player);
        return -1;
    }

    player->volume = integral_audio_volume_from_environment();
    player->max_queue_bytes = (uint64_t)max_queue_ms *
                              INTEGRAL_GB_RUNTIME_AUDIO_SAMPLE_RATE *
                              INTEGRAL_GB_RUNTIME_AUDIO_BYTES_PER_FRAME / 1000u;
    if (buffered_start) {
        const unsigned two_periods = 2u * want.samples * INTEGRAL_GB_RUNTIME_AUDIO_BYTES_PER_FRAME;
        player->startup_queue_bytes = SDL_min(two_periods, player->max_queue_bytes);
    }
    else {
        SDL_PauseAudioDevice(player->device, 0);
    }
    *player_out = player;
    return 0;
}

static void queue_samples(IntegralGBRuntimeAudioPlayer *player, const int16_t *samples,
                          unsigned frames, bool wait_for_space)
{
    if (!player || !samples || frames == 0 || player->device == 0) {
        return;
    }

    const unsigned bytes = frames * INTEGRAL_GB_RUNTIME_AUDIO_BYTES_PER_FRAME;
    unsigned queued = SDL_GetQueuedAudioSize(player->device);
    if (queued > player->max_queue_bytes) {
        if (wait_for_space) {
            /* Keep playing queued audio, with a deadline in case the device stops draining. */
            const Uint64 deadline = SDL_GetTicks64() + 40u;
            do {
                SDL_Delay(1u);
                queued = SDL_GetQueuedAudioSize(player->device);
            } while (queued > player->max_queue_bytes && SDL_GetTicks64() < deadline);
            if (queued > player->max_queue_bytes) {
                player->queue_timeouts++;
                return;
            }
        }
        else {
            SDL_ClearQueuedAudio(player->device);
            player->queue_resets++;
        }
    }

    if (player->volume == 100u) {
        if (SDL_QueueAudio(player->device, samples, bytes) != 0) {
            fprintf(stderr, "SDL_QueueAudio failed: %s\n", SDL_GetError());
            return;
        }
    }
    else {
        unsigned remaining = frames;
        const int16_t *source = samples;
        while (remaining) {
            unsigned chunk = remaining > INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES ?
                             INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES : remaining;
            unsigned count = chunk * INTEGRAL_GB_RUNTIME_AUDIO_CHANNELS;
            memcpy(player->local_samples, source, count * sizeof(*source));
            integral_audio_volume_s16(player->local_samples, count, player->volume);
            if (SDL_QueueAudio(player->device, player->local_samples,
                               count * sizeof(*source)) != 0) {
                fprintf(stderr, "SDL_QueueAudio failed: %s\n", SDL_GetError());
                return;
            }
            source += count;
            remaining -= chunk;
        }
    }
    player->packets_queued++;
    player->frames_queued += frames;

    if (player->startup_queue_bytes && queued + bytes >= player->startup_queue_bytes) {
        SDL_PauseAudioDevice(player->device, 0);
        player->startup_queue_bytes = 0;
    }
}

void integral_gb_runtime_audio_player_queue_slot(IntegralGBRuntimeAudioPlayer *player, IntegralGBRuntimeSlot *slot,
                                                 bool wait_for_space)
{
    if (!player || !slot || player->device == 0) {
        return;
    }

    int16_t samples[INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES * INTEGRAL_GB_RUNTIME_AUDIO_CHANNELS];
    unsigned frames = integral_gb_runtime_slot_drain_audio(slot, samples, INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES);
    queue_samples(player, samples, frames, wait_for_space);
}

void integral_gb_runtime_audio_player_queue_samples(IntegralGBRuntimeAudioPlayer *player, const int16_t *samples, unsigned frames)
{
    queue_samples(player, samples, frames, false);
}

void integral_gb_runtime_audio_player_print_stats(const IntegralGBRuntimeAudioPlayer *player)
{
    if (!player) {
        return;
    }
    printf("  local audio packets queued: %u\n", player->packets_queued);
    printf("  local audio frames queued: %u\n", player->frames_queued);
    printf("  local audio queue resets: %u\n", player->queue_resets);
    printf("  local audio queue timeouts: %u\n", player->queue_timeouts);
}

void integral_gb_runtime_audio_player_close(IntegralGBRuntimeAudioPlayer *player)
{
    if (!player) {
        return;
    }
    if (player->device != 0) {
        SDL_CloseAudioDevice(player->device);
    }
    free(player);
    SDL_QuitSubSystem(SDL_INIT_AUDIO);
}
