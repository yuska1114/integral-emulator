/* SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114) */
/* SPDX-License-Identifier: MIT */
#ifndef INTEGRAL_RTC_CLOCK_H
#define INTEGRAL_RTC_CLOCK_H
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#elif defined(__APPLE__)
#include <mach/mach_time.h>
#endif

#define INTEGRAL_RTC_POLICY "utc-monotonic-v1"
#define INTEGRAL_RTC_MIN_UNIX 852076800ULL
#define INTEGRAL_RTC_MAX_UNIX 253402300799ULL

typedef struct IntegralRTCClock {
    uint64_t utc_us, monotonic_us, last_us, uncertainty_us;
    bool initialized, healthy;
} IntegralRTCClock;

/* These clocks include system suspend. Browser callers supply their own samples. */
static inline uint64_t integral_rtc_monotonic_us(void)
{
#ifdef _WIN32
    return (uint64_t)GetTickCount64() * 1000;
#elif defined(__APPLE__)
    mach_timebase_info_data_t info;
    if (mach_timebase_info(&info) != KERN_SUCCESS || !info.denom) return 0;
    uint64_t ticks = mach_continuous_time();
    return (ticks / info.denom * info.numer + ticks % info.denom * info.numer / info.denom) / 1000;
#else
    struct timespec ts;
#ifdef CLOCK_BOOTTIME
    if (clock_gettime(CLOCK_BOOTTIME, &ts) != 0) return 0;
#else
    if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0) return 0;
#endif
    return (uint64_t)ts.tv_sec * 1000000 + (uint64_t)ts.tv_nsec / 1000;
#endif
}

static inline uint64_t integral_rtc_clock_read(IntegralRTCClock *clock, uint64_t mono)
{
    if (!clock->initialized) return 0;
    if (mono < clock->monotonic_us) { clock->healthy = false; return clock->last_us; }
    uint64_t delta = mono - clock->monotonic_us;
    if (delta > INTEGRAL_RTC_MAX_UNIX * 1000000 - clock->utc_us) {
        clock->healthy = false; return clock->last_us;
    }
    uint64_t now = clock->utc_us + delta;
    if (now < clock->last_us) now = clock->last_us;
    return clock->last_us = now;
}

/* UTC sample corresponds to the server response; midpoint bounds network error.
   Large backwards adjustments require another trusted sample, never RTC rewind. */
static inline bool integral_rtc_clock_sample(IntegralRTCClock *clock, uint64_t utc_us,
                                            uint64_t sent_us, uint64_t received_us)
{
    if (utc_us < INTEGRAL_RTC_MIN_UNIX * 1000000 ||
        utc_us > INTEGRAL_RTC_MAX_UNIX * 1000000 || received_us < sent_us ||
        received_us - sent_us > 10000000) return false;
    uint64_t uncertainty = (received_us - sent_us) / 2;
    uint64_t target = utc_us + uncertainty;
    if (target > INTEGRAL_RTC_MAX_UNIX * 1000000) return false;
    uint64_t previous = integral_rtc_clock_read(clock, received_us);
    if (clock->initialized && target < previous && previous - target > uncertainty + 100000) {
        clock->healthy = false; return false;
    }
    if (target < previous) target = previous;
    *clock = (IntegralRTCClock){target, received_us, target, uncertainty, true, true};
    return true;
}

static inline uint64_t integral_rtc_device_utc_us(void)
{
#ifdef _WIN32
    FILETIME filetime; ULARGE_INTEGER ticks;
    GetSystemTimeAsFileTime(&filetime);
    ticks.LowPart = filetime.dwLowDateTime; ticks.HighPart = filetime.dwHighDateTime;
    return ticks.QuadPart < 116444736000000000ULL ? 0 : (ticks.QuadPart - 116444736000000000ULL) / 10;
#else
    struct timespec utc;
    if (clock_gettime(CLOCK_REALTIME, &utc) != 0 || utc.tv_sec < 0) return 0;
    return (uint64_t)utc.tv_sec * 1000000 + (uint64_t)utc.tv_nsec / 1000;
#endif
}

/* Process-local provider. Children receive an absolute UTC anchor, never an RTC offset. */
static inline IntegralRTCClock *integral_rtc_process_clock(void)
{
    static IntegralRTCClock clock;
    static char source[128];
    const char *text = getenv("INTEGRAL_RTC_CLOCK");
    const char *identity = text ? text : "local";
    if (!clock.initialized || strcmp(source, identity)) {
        memset(&clock, 0, sizeof(clock));
        snprintf(source, sizeof(source), "%s", identity);
        uint64_t mono = integral_rtc_monotonic_us();
        unsigned long long utc = 0, origin = 0;
        char extra;
        if (text && sscanf(text, "%llu:%llu%c", &utc, &origin, &extra) == 2 &&
            origin <= mono && integral_rtc_clock_sample(&clock, utc, origin, origin)) {
            integral_rtc_clock_read(&clock, mono);
        } else if (!text) {
            integral_rtc_clock_sample(&clock, integral_rtc_device_utc_us(), mono, mono);
        } else {
            clock.healthy = false; /* Invalid online anchor must never fall back to device UTC. */
        }
    }
    return &clock;
}
static inline bool integral_rtc_set_anchor_environment(const char *text)
{
    if (!text || !strcmp(text, "local")) {
#ifdef _WIN32
        return _putenv_s("INTEGRAL_RTC_CLOCK", "") == 0;
#else
        return unsetenv("INTEGRAL_RTC_CLOCK") == 0;
#endif
    }
    unsigned long long utc, mono;
    char extra;
    IntegralRTCClock check = {0};
    if (sscanf(text, "%llu:%llu%c", &utc, &mono, &extra) != 2 ||
        mono > integral_rtc_monotonic_us() ||
        !integral_rtc_clock_sample(&check, utc, mono, mono)) return false;
#ifdef _WIN32
    return _putenv_s("INTEGRAL_RTC_CLOCK", text) == 0;
#else
    return setenv("INTEGRAL_RTC_CLOCK", text, 1) == 0;
#endif
}
static inline bool integral_rtc_set_process_anchor(const char *text)
{
    if (!integral_rtc_set_anchor_environment(text)) return false;
    /* A subsequent game in the same client process must use its new anchor. */
    memset(integral_rtc_process_clock(), 0, sizeof(IntegralRTCClock));
    return true;
}
static inline uint64_t integral_rtc_now_seconds(void *context)
{
    IntegralRTCClock *clock = context ? context : integral_rtc_process_clock();
    uint64_t utc = integral_rtc_clock_read(clock, integral_rtc_monotonic_us());
    return clock->healthy ? utc / 1000000 : 0;
}
#endif
