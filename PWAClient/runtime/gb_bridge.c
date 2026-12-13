/* SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114) */
/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "gb.h"
#include "rom_profile.h"
#include "sgb2_boot.h"
#include <stdlib.h>
#include <math.h>
#include <string.h>

/* JS supplies a sampled UTC value at each execution/save boundary. */
static uint64_t rtc_utc;
static uint64_t rtc_clock(void *unused) { (void)unused; return rtc_utc; }
int integral_set_rtc_time(double utc_us)
{
    if (!isfinite(utc_us) || utc_us < 852076800000000.0 || utc_us > 9007199254740991.0) return -1;
    uint64_t seconds = (uint64_t)(utc_us / 1000000.0);
    if (seconds < rtc_utc) return -1;
    rtc_utc = seconds;
    return 0;
}
typedef struct {
    GB_gameboy_t *game;
    uint32_t pixels[256 * 224];
    uint32_t cropped[160 * 144];
    GB_sample_t samples[8192];
    unsigned sample_count, boot_frames;
    bool game_border_ready, vblank, serial_bit;
} Slot;
static Slot slots[2];
static unsigned selected;
static bool sgb_enabled = true;
static unsigned ir_off_delay_ticks = 32;
int integral_configure(unsigned sgb, unsigned ir)
{
    if (sgb > 1 || ir > 256) return -1;
    sgb_enabled = sgb != 0;
    ir_off_delay_ticks = ir;
    return 0;
}
int integral_ir_off_delay(unsigned index)
{
    return index < 2 && slots[index].game ? (int)slots[index].game->ir_off_delay_ticks : -1;
}
static Slot *context(GB_gameboy_t *gb) { return GB_get_user_data(gb); }
static Slot *shown(void) { return &slots[selected]; }
static void load_boot_rom(GB_gameboy_t *gb, GB_boot_rom_t type)
{
    if (type == GB_BOOT_ROM_SGB2) GB_load_boot_rom_from_buffer(gb, sgb2_boot, sizeof(sgb2_boot));
}
static void frame_ready(GB_gameboy_t *gb, GB_vblank_type_t type)
{
    (void)type;
    Slot *slot = context(gb);
    slot->vblank = true;
    if (slot->boot_frames) slot->boot_frames--;
    if (!slot->game_border_ready && GB_sgb_has_game_border(gb)) slot->game_border_ready = true;
}
static uint32_t encode_rgb(GB_gameboy_t *gb, uint8_t r, uint8_t g, uint8_t b)
{
    (void)gb;
    return r | (uint32_t)g << 8 | (uint32_t)b << 16 | 0xff000000;
}
static void sample_ready(GB_gameboy_t *gb, GB_sample_t *sample)
{
    Slot *slot = context(gb);
    /* Keep 1P audio continuous when only the presented screen changes. */
    if (slot == &slots[0] && !slot->boot_frames && slot->sample_count < sizeof(slot->samples) / sizeof(slot->samples[0])) {
        slot->samples[slot->sample_count++] = *sample;
    }
}
static void serial_start(GB_gameboy_t *gb, bool bit) { context(gb)->serial_bit = bit; }
static bool serial_end(GB_gameboy_t *gb)
{
    Slot *slot = context(gb), *peer = slot == &slots[0] ? &slots[1] : &slots[0];
    if (!peer->game) return true;
    bool incoming = GB_serial_get_data_bit(peer->game);
    GB_serial_set_data_bit(peer->game, slot->serial_bit);
    return incoming;
}
static void infrared(GB_gameboy_t *gb, bool output)
{
    Slot *peer = context(gb) == &slots[0] ? &slots[1] : &slots[0];
    if (peer->game) GB_set_infrared_input(peer->game, output);
}
static void close_slot(Slot *slot)
{
    if (slot->game) GB_dealloc(slot->game);
    memset(slot, 0, sizeof(*slot));
}
void integral_close(void)
{
    close_slot(&slots[0]); close_slot(&slots[1]); selected = 0; rtc_utc = 0;
}
static void initialize_after_boot(GB_gameboy_t *game)
{
    /* Match the desktop runtime's manual post-boot initialization. */
    GB_registers_t *r = GB_get_registers(game);
    r->pc = 0x100; r->sp = 0xfffe;
    r->af = GB_is_cgb(game) ? 0x1180 : 0x01b0;
    r->bc = GB_is_cgb(game) ? 0 : 0x0013;
    r->de = GB_is_cgb(game) ? 0xff56 : 0x00d8;
    r->hl = GB_is_cgb(game) ? 0x000d : 0x014d;
    GB_write_memory(game, 0xff26, 0x80); GB_write_memory(game, 0xff25, 0xf3);
    GB_write_memory(game, 0xff24, 0x77); GB_write_memory(game, 0xff47, 0xfc);
    GB_write_memory(game, 0xff48, 0xff); GB_write_memory(game, 0xff49, 0xff);
    GB_write_memory(game, 0xff40, 0x91); GB_write_memory(game, 0xff50, 1);
}
static int load_slot(Slot *slot, const uint8_t *rom, unsigned size, unsigned rate)
{
    if (rtc_utc < 852076800 || size < 0x150 || size > 0x800000 || rate < 8000 || rate > 192000) return -1;
    IntegralGBRuntimeRomProfile profile = {.cgb_flag = rom[0x143], .sgb_flag = rom[0x146], .old_licensee = rom[0x14b]};
    GB_model_t model; IntegralGBRuntimeRomModelReason reason;
    if (integral_gb_runtime_rom_profile_select_model(&profile, &model, &reason, NULL, 0) != 0) return -1;
    if (!sgb_enabled && model == GB_MODEL_SGB2) model = GB_MODEL_DMG_B;
    close_slot(slot); slot->game = GB_alloc();
    if (!slot->game) return -1;
    GB_gameboy_t *game = slot->game;
    GB_init(game, model); GB_set_user_data(game, slot);
    GB_set_rtc_clock_callback(game, rtc_clock, NULL);
    GB_set_infrared_off_delay(game, ir_off_delay_ticks);
    GB_set_pixels_output(game, slot->pixels); GB_set_rgb_encode_callback(game, encode_rgb);
    GB_set_border_mode(game, GB_is_sgb(game) ? GB_BORDER_SGB : GB_BORDER_NEVER);
    GB_set_vblank_callback(game, frame_ready);
    if (GB_is_sgb(game)) { slot->boot_frames = 210; GB_set_boot_rom_load_callback(game, load_boot_rom); }
    GB_set_sample_rate(game, rate); GB_apu_set_sample_callback(game, sample_ready);
    GB_load_rom_from_buffer(game, rom, size);
    if (!GB_is_sgb(game)) initialize_after_boot(game);
    return GB_save_battery_size(game);
}
int integral_load(const uint8_t *rom, unsigned size, unsigned rate)
{
    close_slot(&slots[0]); close_slot(&slots[1]); selected = 0;
    return load_slot(&slots[0], rom, size, rate);
}
int integral_load_second(const uint8_t *rom, unsigned size, unsigned rate)
{
    if (!slots[0].game) return -1;
    int size_save = load_slot(&slots[1], rom, size, rate);
    if (size_save < 0) return size_save;
    for (unsigned i = 0; i < 2; i++) {
        GB_set_serial_transfer_bit_start_callback(slots[i].game, serial_start);
        GB_set_serial_transfer_bit_end_callback(slots[i].game, serial_end);
        GB_set_infrared_callback(slots[i].game, infrared);
        GB_set_turbo_mode(slots[i].game, true, true);
    }
    return size_save;
}
int integral_select(unsigned index)
{
    if (index > 1 || !slots[index].game) return -1;
    selected = index; return 0;
}
int integral_reset(void)
{
    if (!slots[0].game) return -1;
    for (unsigned i = 0; i < 2; i++) {
        Slot *slot = &slots[i]; if (!slot->game) continue;
        slot->sample_count = 0; slot->game_border_ready = false; slot->vblank = false; slot->serial_bit = true;
        slot->boot_frames = GB_is_sgb(slot->game) ? 210 : 0;
        memset(slot->pixels, 0, sizeof(slot->pixels)); memset(slot->cropped, 0, sizeof(slot->cropped));
        GB_reset(slot->game); GB_set_key_mask(slot->game, 0);
        GB_set_infrared_off_delay(slot->game, ir_off_delay_ticks);
        if (!GB_is_sgb(slot->game)) initialize_after_boot(slot->game);
    }
    return 0;
}
double integral_frame(unsigned keys)
{
    if (!slots[0].game) return 0;
    slots[0].sample_count = 0; GB_set_key_mask(slots[0].game, keys & 0xff);
    return (double)GB_run_frame(slots[0].game) / 1000000.0;
}
double integral_pair_frame(unsigned keys_a, unsigned keys_b)
{
    if (!slots[0].game || !slots[1].game) return 0;
    slots[0].sample_count = 0;
    slots[0].vblank = slots[1].vblank = false;
    GB_set_key_mask(slots[0].game, keys_a & 0xff); GB_set_key_mask(slots[1].game, keys_b & 0xff);
    signed delta = 0; uint64_t cycles_a = 0;
    /* Same instruction/cycle interleave as the native local-link scheduler. */
    for (unsigned calls = 0; !slots[0].vblank || !slots[1].vblank; calls++) {
        if (calls >= 1000000) return 0;
        if (delta >= 0) { unsigned cycles = GB_run(slots[0].game); delta -= (signed)cycles; cycles_a += cycles; }
        else delta += (signed)GB_run(slots[1].game);
    }
    return (double)cycles_a * 1000.0 / 2.0 / GB_get_clock_rate(slots[0].game);
}
unsigned integral_width(void) { return !shown()->boot_frames && shown()->game_border_ready ? 256 : 160; }
unsigned integral_height(void) { return !shown()->boot_frames && shown()->game_border_ready ? 224 : 144; }
unsigned integral_model(void) { return shown()->game ? GB_get_model(shown()->game) : 0; }
unsigned integral_booting(void) { return shown()->boot_frames != 0; }
uint32_t *integral_pixels(void)
{
    Slot *slot = shown();
    if (slot->boot_frames) { memset(slot->cropped, 0, sizeof(slot->cropped)); return slot->cropped; }
    if (slot->game && GB_is_sgb(slot->game) && !slot->game_border_ready) {
        for (unsigned y = 0; y < 144; y++) memcpy(slot->cropped + y * 160, slot->pixels + (y + 40) * 256 + 48, 160 * sizeof(*slot->pixels));
        return slot->cropped;
    }
    return slot->pixels;
}
GB_sample_t *integral_samples(void) { return slots[0].samples; }
unsigned integral_sample_count(void) { return slots[0].sample_count; }
int integral_save_size_for(unsigned index) { return index < 2 && slots[index].game ? GB_save_battery_size(slots[index].game) : -1; }
int integral_save_for(unsigned index, uint8_t *out, unsigned size) { return index < 2 && slots[index].game ? GB_save_battery_to_buffer(slots[index].game, out, size) : -1; }
int integral_restore_for(unsigned index, const uint8_t *data, unsigned size)
{
    if (index > 1 || !slots[index].game || size != (unsigned)GB_save_battery_size(slots[index].game)) return -1;
    GB_load_battery_from_buffer(slots[index].game, data, size);
    return slots[index].game->rtc_clock_error ? -2 : 0;
}
int integral_save_size(void) { return integral_save_size_for(0); }
int integral_save(uint8_t *out, unsigned size) { return integral_save_for(0, out, size); }
int integral_restore(const uint8_t *data, unsigned size) { return integral_restore_for(0, data, size); }
