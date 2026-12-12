/* SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114) */
/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "gb.h"
#include "timing.h"
#include "../../../common/rtc_clock.h"
#include <assert.h>
#include <stdlib.h>
#include <string.h>

static uint64_t now = 1800000000;
static uint64_t clock_read(void *unused) { (void)unused; return now; }
static GB_gameboy_t *game(void)
{
    uint8_t rom[32768] = {0};
    rom[0x147] = 0x10; rom[0x149] = 3;
    GB_gameboy_t *gb = GB_init(GB_alloc(), GB_MODEL_CGB_E);
    GB_set_rtc_clock_callback(gb, clock_read, NULL);
    GB_load_rom_from_buffer(gb, rom, sizeof(rom));
    return gb;
}
int main(void)
{
    IntegralRTCClock provider = {0};
    assert(integral_rtc_clock_sample(&provider, now * 1000000, 1000, 3000));
    assert(integral_rtc_clock_read(&provider, 1003000) == now * 1000000 + 1001000);
    assert(!integral_rtc_clock_sample(&provider, (now - 10) * 1000000, 1003000, 1003000));
    assert(!provider.healthy);
    assert(!integral_rtc_clock_sample(&provider, UINT64_MAX, 0, 1));

    GB_gameboy_t *gb = game();
    size_t size = GB_save_battery_size(gb);
    uint8_t *save = malloc(size), *copy = malloc(size);
    assert(save && copy);
    /* Saving at a fraction of a second never discards a whole second on reload. */
    for (unsigned i = 0; i < 100; i++) {
        now++;
        assert(GB_save_battery_to_buffer(gb, save, size) == 0);
        GB_load_battery_from_buffer(gb, save, size);
        assert(!gb->rtc_clock_error);
    }
    assert(gb->rtc_real.minutes == 1 && gb->rtc_real.seconds == 40);
    now += 10; GB_reset(gb);
    assert(gb->rtc_real.minutes == 1 && gb->rtc_real.seconds == 50);
    gb->rtc_real.high |= 0x40;
    now += 100000; GB_rtc_sync(gb);
    assert(gb->rtc_real.minutes == 1 && gb->rtc_real.seconds == 50);
    gb->rtc_real.high &= ~0x40;
    now++; GB_rtc_sync(gb);
    assert(gb->rtc_real.seconds == 51);
    gb->rtc_real.seconds = 59; gb->rtc_real.minutes = 59;
    gb->rtc_real.hours = 23; gb->rtc_real.days = 255; gb->rtc_real.high = 1;
    now++; GB_rtc_sync(gb);
    assert(gb->rtc_real.days == 0 && gb->rtc_real.high == 0x80);
    assert(GB_save_battery_to_buffer(gb, save, size) == 0);
    GB_gameboy_t *other = game();
    now += 86400 * 30;
    GB_load_battery_from_buffer(other, save, size);
    assert(other->rtc_real.days == 30);
    assert(GB_save_battery_to_buffer(other, copy, size) == 0);
    GB_load_battery_from_buffer(gb, copy, size);
    assert(gb->rtc_real.days == 30); /* Cross-runtime handoff: no double catch-up. */
    GB_write_memory(gb, 0x0000, 0x0a);
    GB_write_memory(gb, 0x4000, 0x08);
    GB_clear_battery_dirty(gb);
    GB_write_memory(gb, 0xa000, gb->rtc_real.seconds);
    assert(GB_get_battery_dirty(gb)); /* RTC-only changes must reach autosave. */
    memset(copy + size - 8, 0xff, 8);
    GB_load_battery_from_buffer(gb, copy, size);
    assert(gb->rtc_clock_error);
    assert(GB_save_battery_to_buffer(gb, save, size) != 0);
    GB_dealloc(gb); GB_dealloc(other); free(save); free(copy);
    return 0;
}
