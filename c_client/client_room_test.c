/* SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114) */
/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "client_room_common.h"
#include "client_app.h"
#include "client_runtime_support.h"
#include "client_local.h"
#include "client_save_outbox.h"
#include "client_file_io.h"
#include "../runtimes/n64/src/remote_media_ipc.h"
#include "../runtimes/gb/src/common/key_config.h"
/* Inspect the received-frame fixture and notice without a production test API. */
#include "n64_runtime_media_stream.c"
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <sys/stat.h>
#ifdef _WIN32
#include <process.h>
#include <direct.h>
#else
#include <sys/wait.h>
#include <unistd.h>
#include <signal.h>
#include <errno.h>
#endif

static void write_preset_rom(const char *path)
{
    unsigned char bytes[0x40] = {0x80, 0x37, 0x12, 0x40};
    memcpy(bytes + 0x20, "GENERIC N64", 11);
    bytes[0x3e] = 'E';
    assert(write_binary_file(path, bytes, sizeof(bytes)) == 0);
}

static void write_gb_preset_rom(const char *path)
{
    unsigned char bytes[0x150] = {0};
    memcpy(bytes + 0x134, "GENERIC GB", 10);
    for (unsigned i = 0x134; i <= 0x14c; i++) bytes[0x14d] = (unsigned char)(bytes[0x14d] - bytes[i] - 1);
    assert(write_binary_file(path, bytes, sizeof(bytes)) == 0);
}

static int n64_rom_preset_test(const char *self, const char *directory)
{
#ifdef _WIN32
    assert(_chdir(directory) == 0);
#else
    assert(chdir(directory) == 0);
#endif
    assert(SDL_Init(SDL_INIT_VIDEO) == 0);
    assert(ensure_directory("roms") == 0 && ensure_directory("roms/nested") == 0);
    write_preset_rom("roms/sample-a.z64");
    write_preset_rom("roms/nested/sample-b.z64");
    IntegralConfigRomSlot slots[INTEGRAL_CONFIG_ROM_SLOTS] = {0};
    strcpy(slots[0].rom_path, "roms/sample-a.z64");
    strcpy(slots[0].rom_id, "rom-a"); strcpy(slots[0].save_id, "save-a");
    strcpy(slots[3].rom_path, "roms/nested/sample-b.z64");
    strcpy(slots[3].rom_id, "rom-b"); strcpy(slots[3].save_id, "save-b");
    slots[5] = slots[3]; strcpy(slots[5].save_id, "save-b-other");
    const int transfer_indices[] = {1, 2, 4, 6};
    const char *transfer_paths[] = {"a.gb", "nested/b.gbc", "c.gb", "d.gbc"};
    const char *transfer_saves[] = {"roms/a.sav", "roms/nested/b.sav", "roms/c.sav", "roms/d.sav"};
    IntegralConfigLaunchPresets presets = {.n64 = slots[3]};
    for (unsigned i = 0; i < 4; i++) {
        IntegralConfigRomSlot *slot = &slots[transfer_indices[i]];
        snprintf(slot->rom_path, sizeof(slot->rom_path), "roms/%s", transfer_paths[i]);
        snprintf(slot->rom_id, sizeof(slot->rom_id), "transfer-rom-%u", i);
        snprintf(slot->save_id, sizeof(slot->save_id), "transfer-save-%u", i);
        write_gb_preset_rom(slot->rom_path);
        const unsigned char save[] = {0xff};
        assert(write_binary_file(transfer_saves[i], save, sizeof(save)) == 0);
        presets.n64_transfer[i] = *slot;
    }
    presets.gb[0] = slots[6];
    assert(integral_config_save_rom_slots("user-a.conf", slots, INTEGRAL_CONFIG_ROM_SLOTS) == 0);
    assert(integral_config_save_launch_presets("user-a.conf", &presets) == 0);
    IntegralConfigKeys keys;
    integral_keys_defaults(&keys);
    strcpy(keys.fast, "G");
    IntegralConfigLogin login = {.remember = 1};
    strcpy(login.server, "https://example.invalid"); strcpy(login.username, "user-a");
    IntegralConfigLocal local = {.slot1_index = -1, .slot2_index = -1, .ir_off_delay_ticks = 17};
    IntegralConfigWindow window = {.width = 720, .height = 480};
    assert(integral_config_save_keys("user-a.conf", &keys) == 0);
    assert(integral_config_save_login("user-a.conf", &login) == 0);
    assert(integral_config_save_local("user-a.conf", &local) == 0);
    assert(integral_config_save_window("user-a.conf", &window) == 0);
    assert(integral_config_save_sgb("user-a.conf", 0) == 0);
    assert(integral_config_save_rom_slots("user-a.conf", slots, INTEGRAL_CONFIG_ROM_SLOTS) == 0);
    IntegralConfigRomSlot previous;
    assert(integral_config_load_n64_rom("user-a.conf", &previous) == 0);
    assert(memcmp(&previous, &slots[3], sizeof(previous)) == 0);
    assert(integral_config_save_n64_rom("user-a.conf", &previous) == 0);
    AppState app;
    app_state_init(&app, "user-a.conf");
    load_active_user_config(&app);
    assert(app.local.integral_n64_runtime_n64_slot_index == 3);
    assert(!strcmp(app.keys.fast, "G") && app.ui.window_width == 720 && app.ui.window_height == 480);
    assert(integral_config_ir_off_delay(app.config_path) == 17 && !integral_config_sgb_enabled(app.config_path));
    IntegralConfigLogin stored_login;
    assert(integral_config_load_login(app.config_path, &stored_login) == 0);
    assert(stored_login.remember && !strcmp(stored_login.username, "user-a"));
    SDL_KeyboardEvent enter = {0}; enter.keysym.sym = SDLK_RETURN;
    app.local.play_game_mode_selected = 2;
    app.local.integral_n64_runtime_n64_slot_index = 0;
    handle_play_game_mode_key(&app, &enter);
    assert(app.ui.screen == SCREEN_N64_RUNTIME && app.local.integral_n64_runtime_n64_slot_index == 3);
    assert(!memcmp(app.local.integral_n64_runtime_transfer_slot_indices, transfer_indices, sizeof(transfer_indices)));
    /* Identity follows a moved slot and distinguishes multiple SAVs of one ROM. */
    app.catalog.rom_slots[7] = app.catalog.rom_slots[3];
    memset(&app.catalog.rom_slots[3], 0, sizeof(slots[3]));
    init_n64_runtime_selection(&app);
    assert(app.local.integral_n64_runtime_n64_slot_index == 7);
    app.catalog.rom_slots[7].save_id[0] = '\0';
    app.catalog.rom_slots[3] = app.catalog.rom_slots[6];
    memset(&app.catalog.rom_slots[6], 0, sizeof(slots[6]));
    strcpy(app.catalog.rom_slots[1].save_id, "different-transfer-save");
    init_n64_runtime_selection(&app);
    assert(app.local.integral_n64_runtime_n64_slot_index == 0);
    const int moved_transfer_indices[] = {-1, 2, 4, 3};
    assert(!memcmp(app.local.integral_n64_runtime_transfer_slot_indices, moved_transfer_indices,
                   sizeof(moved_transfer_indices)));
    strcpy(app.config_path, "user-b.conf");
    init_n64_runtime_selection(&app);
    assert(app.local.integral_n64_runtime_n64_slot_index == 0);
    for (unsigned i = 0; i < 4; i++) assert(app.local.integral_n64_runtime_transfer_slot_indices[i] == -1);
    assert(integral_config_load_n64_rom("user-b.conf", &previous) == 1 && !previous.rom_path[0]);
    /* LOCAL MODE restores a relative path independently of account settings. */
    presets = (IntegralConfigLaunchPresets){0};
    strcpy(presets.n64.rom_path, "nested/sample-b.z64");
    for (unsigned i = 0; i < 4; i++) strcpy(presets.n64_transfer[i].rom_path, transfer_paths[i]);
    assert(integral_config_save_launch_presets("client_local.conf", &presets) == 0);
    FILE *reset_config = fopen("client_local.conf", "a");
    assert(reset_config); fputs("reset.confirm=0\naudio.volume=35\n", reset_config); assert(fclose(reset_config) == 0);
    assert(SDL_setenv("INTEGRAL_PRESET_EXPECT_CONFIRM", "0", 1) == 0);
    app_state_init(&app, "client.conf");
    app.login.selected = FIELD_LOCAL_MODE;
    handle_login_key(&app, &enter);
    app.local.play_game_mode_selected = 2;
    handle_play_game_mode_key(&app, &enter);
    assert(app.ui.offline_local_mode && !strcmp(app.config_path, "client_local.conf"));
    assert(!strcmp(app.local.offline_n64_rom_path, "nested/sample-b.z64"));
    for (unsigned i = 0; i < 4; i++) assert(!strcmp(app.local.offline_transfer_paths[i], transfer_paths[i]));
    app.local.integral_n64_runtime_selected = 1;
    SDL_KeyboardEvent right = {0}; right.keysym.sym = SDLK_RIGHT;
    handle_n64_runtime_key(&app, &right);
    assert(!strcmp(app.local.offline_n64_rom_path, "sample-a.z64"));
    app.local.integral_n64_runtime_selected = 4;
    SDL_KeyboardEvent clear = {0}; clear.keysym.sym = SDLK_BACKSPACE;
    handle_n64_runtime_key(&app, &clear);
    assert(!app.local.offline_transfer_paths[2][0]);
    IntegralConfigLaunchPresets stored;
    assert(integral_config_load_launch_presets(app.config_path, &stored) == 0);
    assert(!memcmp(&stored, &presets, sizeof(stored)));
    /* A disposable copy of this test binary stands in for an accepted launch. */
    assert(ensure_directory("fixture-runtime") == 0 && ensure_directory("fixture-runtime/build") == 0);
#ifdef _WIN32
    const char *frontend = "fixture-runtime/build/integral_n64_runtime_frontend.exe";
#else
    const char *frontend = "fixture-runtime/build/integral_n64_runtime_frontend";
#endif
    assert(copy_binary_file_limited(self, frontend, 32u * 1024u * 1024u) == 0);
#ifndef _WIN32
    assert(chmod(frontend, 0700) == 0);
#endif
    assert(SDL_setenv("INTEGRAL_EMULATOR_N64_RUNTIME_HOME", "fixture-runtime", 1) == 0);
    assert(SDL_setenv("INTEGRAL_N64_PRESET_TEST_CHILD", "1", 1) == 0);
    assert(SDL_setenv("INTEGRAL_PRESET_EXPECT_TRANSFER_PAK", "1", 1) == 0);
    app.local.integral_n64_runtime_selected = 0;
    handle_n64_runtime_key(&app, &enter);
    assert(app.local.local_monitor);
    int status;
    assert(waitpid(app.local.local_monitor, &status, 0) == app.local.local_monitor);
    assert(child_process_exit_code(status) == 0);
    app.local.local_monitor = 0;
    assert(integral_config_load_n64_rom(app.config_path, &previous) == 0);
    assert(!strcmp(previous.rom_path, "sample-a.z64"));
    assert(!previous.rom_id[0] && !previous.save_id[0]);
    assert(SDL_setenv("INTEGRAL_EMULATOR_N64_RUNTIME_HOME", "missing-runtime", 1) == 0);
    strcpy(app.local.offline_n64_rom_path, "nested/sample-b.z64");
    strcpy(app.local.offline_transfer_paths[2], transfer_paths[2]);
    handle_n64_runtime_key(&app, &enter);
    assert(!app.local.local_monitor && !strcmp(app.login.status, "N64_RUNTIME NOT FOUND"));
    init_n64_runtime_selection(&app);
    assert(!strcmp(app.local.offline_n64_rom_path, "sample-a.z64"));
    app_state_init(&app, "client.conf");
    app.login.selected = FIELD_LOCAL_MODE;
    handle_login_key(&app, &enter);
    app.local.play_game_mode_selected = 2;
    handle_play_game_mode_key(&app, &enter);
    assert(!strcmp(app.local.offline_n64_rom_path, "sample-a.z64"));
    for (unsigned i = 0; i < 4; i++) {
        assert(!strcmp(app.local.offline_transfer_paths[i], i == 2 ? "" : transfer_paths[i]));
    }
    assert(remove("roms/nested/b.gbc") == 0);
    assert(remove("roms/sample-a.z64") == 0);
    init_n64_runtime_selection(&app);
    assert(!app.local.offline_n64_rom_path[0]);
    assert(!app.local.offline_transfer_paths[1][0] && !app.local.offline_transfer_paths[2][0]);
    assert(!strcmp(app.local.offline_transfer_paths[0], "a.gb"));
    assert(!strcmp(app.local.offline_transfer_paths[3], "d.gbc"));
    strcpy(previous.rom_path, "../outside.z64");
    assert(integral_config_save_n64_rom(app.config_path, &previous) == 0);
    init_n64_runtime_selection(&app);
    assert(!app.local.offline_n64_rom_path[0]);
    assert(integral_config_load_n64_rom("user-a.conf", &previous) == 0);
    assert(!strcmp(previous.save_id, "save-b"));
    assert(integral_config_save_n64_rom("roms/nested/sample-b.z64/blocked.conf", &previous) != 0);
    SDL_Quit();
    puts("N64 presets: cartridge and Transfer Pak identity, settings preservation, LOCAL restart, accepted/failed launch and missing ROM PASS");
    return 0;
}

static void reap_preset_child(AppState *app)
{
    assert(app->local.local_monitor);
    int status;
    assert(waitpid(app->local.local_monitor, &status, 0) == app->local.local_monitor);
    assert(child_process_exit_code(status) == 0);
    app->local.local_monitor = 0;
}

static int game_rom_preset_test(const char *self, const char *directory)
{
#ifdef _WIN32
    assert(_chdir(directory) == 0);
#else
    assert(chdir(directory) == 0);
#endif
    assert(SDL_Init(SDL_INIT_VIDEO) == 0);
    assert(ensure_directory("roms") == 0 && ensure_directory("roms/nested") == 0);
    const char *paths[] = {"roms/a.gbc", "roms/nested/b.gbc", "roms/c.gbc", "roms/d.gbc"};
    IntegralConfigRomSlot slots[INTEGRAL_CONFIG_ROM_SLOTS] = {0};
    for (unsigned i = 0; i < 4; i++) {
        write_gb_preset_rom(paths[i]);
        strcpy(slots[i].rom_path, paths[i]);
        snprintf(slots[i].rom_id, sizeof(slots[i].rom_id), "rom-%u", i);
        snprintf(slots[i].save_id, sizeof(slots[i].save_id), "save-%u", i);
    }
    slots[5] = slots[1]; strcpy(slots[5].save_id, "save-other");
    IntegralConfigLaunchPresets presets = {.gb = {slots[1], slots[2]}, .mobile = slots[3]};
    strcpy(presets.n64.rom_path, "roms/sample.z64");
    strcpy(presets.n64.rom_id, "n64-id"); strcpy(presets.n64.save_id, "n64-save");
    assert(integral_config_save_rom_slots("user-a.conf", slots, INTEGRAL_CONFIG_ROM_SLOTS) == 0);
    assert(integral_config_save_launch_presets("user-a.conf", &presets) == 0);
    IntegralConfigLocal legacy = {.slot1_index = 0, .slot2_index = 1, .ir_off_delay_ticks = 17};
    assert(integral_config_save_local("user-a.conf", &legacy) == 0);
    IntegralConfigKeys keys; integral_keys_defaults(&keys);
    assert(integral_config_save_keys("user-a.conf", &keys) == 0);
    assert(integral_config_save_sgb("user-a.conf", 0) == 0);
    IntegralConfigWindow window = {.width = 720, .height = 480};
    assert(integral_config_save_window("user-a.conf", &window) == 0);
    assert(integral_config_save_n64_rom("user-a.conf", &presets.n64) == 0);
    IntegralConfigLaunchPresets actual;
    assert(integral_config_load_launch_presets("user-a.conf", &actual) == 0);
    assert(!memcmp(&actual, &presets, sizeof(actual)));
    AppState app;
    app_state_init(&app, "user-a.conf"); load_active_user_config(&app);
    assert(app.local.local_slot_indices[0] == 1 && app.local.local_slot_indices[1] == 2);
    assert(app.local.mobile_slot_index == 3);
    for (unsigned i = 0; i < 4; i++) assert(app.local.integral_n64_runtime_transfer_slot_indices[i] == -1);
    SDL_KeyboardEvent enter = {0}; enter.keysym.sym = SDLK_RETURN;
    SDL_KeyboardEvent right = {0}; right.keysym.sym = SDLK_RIGHT;
    SDL_KeyboardEvent clear = {0}; clear.keysym.sym = SDLK_BACKSPACE;
    app.local.play_game_mode_selected = 0;
    handle_play_game_mode_key(&app, &enter);
    app.local.gb_screen_selected = 1; handle_gb_mode_key(&app, &right);
    app.local.gb_screen_selected = 2; handle_gb_mode_key(&app, &clear);
    assert(app.local.local_slot_indices[0] == 3 && app.local.local_slot_indices[1] == -1);
    app.local.play_game_mode_selected = 1; handle_play_game_mode_key(&app, &enter);
    assert(app.local.mobile_slot_index == 3 && registered_gb_slot_for_screen(&app, 0) == &app.catalog.rom_slots[3]);
    app.local.gb_screen_selected = 1; handle_gb_mode_key(&app, &right);
    assert(app.local.mobile_slot_index == 5);
    app.local.play_game_mode_selected = 0; handle_play_game_mode_key(&app, &enter);
    assert(app.local.local_slot_indices[0] == 1 && app.local.local_slot_indices[1] == 2);
    app.local.play_game_mode_selected = 1; handle_play_game_mode_key(&app, &enter);
    assert(app.local.mobile_slot_index == 3);
    app.local.gb_screen_selected = 0; handle_gb_mode_key(&app, &enter);
    assert(!app.local.local_monitor && !strcmp(app.login.status, "REGISTER SLOT1 AND LOGIN FIRST"));
    assert(!strcmp(getenv("INTEGRAL_EMULATOR_CONFIRM_RESET"), "1"));
    assert(integral_config_load_launch_presets("user-a.conf", &actual) == 0);
    assert(!memcmp(&actual, &presets, sizeof(actual)));
    app.catalog.rom_slots[7] = app.catalog.rom_slots[1];
    memset(&app.catalog.rom_slots[1], 0, sizeof(slots[1]));
    init_gb_runtime_selection(&app, false);
    assert(app.local.local_slot_indices[0] == 7);
    app.catalog.rom_slots[7].save_id[0] = '\0';
    init_gb_runtime_selection(&app, false);
    assert(app.local.local_slot_indices[0] == -1); /* Same ROM with another SAV does not substitute. */
    strcpy(app.config_path, "user-b.conf");
    init_gb_runtime_selection(&app, false); init_gb_runtime_selection(&app, true);
    assert(app.local.local_slot_indices[0] == -1 && app.local.local_slot_indices[1] == -1 && app.local.mobile_slot_index == -1);
    /* LOCAL MODE: a real disposable child accepts 2SLOT, then 1SLOT. */
    IntegralConfigLaunchPresets offline = {0};
    strcpy(offline.gb[0].rom_path, "nested/b.gbc"); strcpy(offline.gb[1].rom_path, "c.gbc");
    offline.n64 = presets.n64;
    assert(integral_config_save_launch_presets("client_local.conf", &offline) == 0);
    FILE *reset_config = fopen("client_local.conf", "a");
    assert(reset_config); fputs("reset.confirm=0\naudio.volume=35\n", reset_config); assert(fclose(reset_config) == 0);
    assert(SDL_setenv("INTEGRAL_PRESET_EXPECT_CONFIRM", "0", 1) == 0);
    app_state_init(&app, "client.conf"); app.login.selected = FIELD_LOCAL_MODE;
    handle_login_key(&app, &enter); app.local.play_game_mode_selected = 0;
    handle_play_game_mode_key(&app, &enter);
    assert(!strcmp(app.local.offline_rom_paths[0], "nested/b.gbc") && !strcmp(app.local.offline_rom_paths[1], "c.gbc"));
#ifdef _WIN32
    const char *runtime = "fixture-gb-runtime.exe";
#else
    const char *runtime = "./fixture-gb-runtime";
#endif
    assert(copy_binary_file_limited(self, runtime, 32u * 1024u * 1024u) == 0);
#ifndef _WIN32
    assert(chmod(runtime, 0700) == 0);
#endif
    assert(SDL_setenv("INTEGRAL_EMULATOR_GB_RUNTIME_DUAL_SERVER", runtime, 1) == 0);
    assert(SDL_setenv("INTEGRAL_N64_PRESET_TEST_CHILD", "1", 1) == 0);
    strcpy(app.local.offline_rom_paths[0], "a.gbc");
    app.local.gb_screen_selected = 0; handle_gb_mode_key(&app, &enter); reap_preset_child(&app);
    assert(integral_config_load_launch_presets(app.config_path, &actual) == 0);
    assert(!strcmp(actual.gb[0].rom_path, "a.gbc") && !strcmp(actual.gb[1].rom_path, "c.gbc"));
    assert(!strcmp(actual.n64.save_id, "n64-save"));
    app.local.gb_screen_selected = 2; handle_gb_mode_key(&app, &clear);
    assert(integral_config_load_launch_presets(app.config_path, &actual) == 0 && actual.gb[1].rom_path[0]);
    app.local.gb_screen_selected = 0; handle_gb_mode_key(&app, &enter); reap_preset_child(&app);
    assert(integral_config_load_launch_presets(app.config_path, &actual) == 0 && !actual.gb[1].rom_path[0]);
    assert(SDL_setenv("INTEGRAL_EMULATOR_GB_RUNTIME_DUAL_SERVER", "missing-runtime", 1) == 0);
    strcpy(app.local.offline_rom_paths[0], "nested/b.gbc");
    handle_gb_mode_key(&app, &enter);
    assert(!app.local.local_monitor && !strcmp(app.login.status, "GB_RUNTIME SERVER NOT FOUND"));
    app_state_init(&app, "client.conf"); app.login.selected = FIELD_LOCAL_MODE;
    handle_login_key(&app, &enter); app.local.play_game_mode_selected = 0;
    handle_play_game_mode_key(&app, &enter);
    assert(!strcmp(app.local.offline_rom_paths[0], "a.gbc") && !app.local.offline_rom_paths[1][0]);
    assert(remove("roms/a.gbc") == 0); init_gb_runtime_selection(&app, false);
    assert(!app.local.offline_rom_paths[0][0]);
    SDL_Quit();
    puts("Game presets: independent GB/Mobile histories, browsing/clear/failure preservation, account IDs, LOCAL 2SLOT/1SLOT restart PASS");
    return 0;
}

/* Real ROOM functions and disposable child; no server or user SAV. */
int main(int argc, char **argv)
{
    if (argc > 2 && (!strcmp(argv[1], "--rom") || !strcmp(argv[1], "--rom1")) && getenv("INTEGRAL_N64_PRESET_TEST_CHILD")) {
        const char *expected = getenv("INTEGRAL_PRESET_EXPECT_CONFIRM");
        if (expected) assert(getenv("INTEGRAL_EMULATOR_CONFIRM_RESET") &&
                             !strcmp(getenv("INTEGRAL_EMULATOR_CONFIRM_RESET"), expected));
        assert(getenv("INTEGRAL_EMULATOR_AUDIO_VOLUME") &&
               !strcmp(getenv("INTEGRAL_EMULATOR_AUDIO_VOLUME"), "35"));
        if (getenv("INTEGRAL_PRESET_EXPECT_TRANSFER_PAK")) {
            const char *expected_paths[] = {"roms/a.gb", "roms/nested/b.gbc", NULL, "roms/d.gbc"};
            for (unsigned slot = 0; slot < 4; slot++) {
                char flag[24];
                snprintf(flag, sizeof(flag), "--transfer-rom%u", slot + 1);
                const char *path = NULL;
                for (int i = 1; i + 1 < argc; i++) {
                    if (!strcmp(argv[i], flag)) path = argv[i + 1];
                }
                if (expected_paths[slot]) assert(path && !strcmp(path, expected_paths[slot]));
                else assert(!path);
            }
        }
        return 0;
    }
    if (argc == 3 && !strcmp(argv[1], "--n64-rom-preset")) return n64_rom_preset_test(argv[0], argv[2]);
    if (argc == 3 && !strcmp(argv[1], "--game-rom-preset")) return game_rom_preset_test(argv[0], argv[2]);
    (void)argc;
    (void)argv;
    LoginState login = {0};
    IntegralConfigKeys keys = {0};
    IntegralConfigRomSlot slots[INTEGRAL_CONFIG_ROM_SLOTS] = {0};
    IntegralApiRomSlot server_slots[INTEGRAL_CONFIG_ROM_SLOTS] = {0};
    int local_slots[2] = {-1, -1};
    AppScreen screen = SCREEN_ROOM;
    bool quit = false;
    IntegralRoomContext room = {
        .login = &login, .keys = &keys, .rom_slots = slots,
        .server_rom_slots = server_slots, .local_slot_indices = local_slots,
        .screen = &screen, .quit = &quit,
    };
    integral_keys_defaults(&keys);
    if (argc == 2 && !strcmp(argv[1], "--focus-return")) {
        assert(SDL_Init(SDL_INIT_VIDEO) == 0);
        AppState app={0};bind_room_context(&app);
        snprintf(app.config_path,sizeof(app.config_path),"build/client_options_test.conf");
        FILE *option_config=fopen(app.config_path,"w");
        assert(option_config);
        fputs("gb.ir_off_delay_ticks=12\nsgb=disable\n",option_config);
        fclose(option_config);
        SDL_Window *main=SDL_CreateWindow("Main focus regression",0,0,360,360,SDL_WINDOW_SHOWN);
        assert(main);
        assert(integral_room_create_media(&app.room,main,NULL));
        IntegralN64RuntimeMediaStream *stream=app.room.n64.n64_runtime_media_stream;
        stream->video_window=SDL_CreateWindow("Remote focus regression",30,30,360,360,SDL_WINDOW_SHOWN);
        assert(stream->video_window);
        integral_focus_new_game_window(stream->video_window);
        app.ui.screen=SCREEN_N64_ROOM;app.room.common.room_number=65;
        strcpy(app.room.n64.n64_runtime_media_role,"remote");
        finish_n64_room_locally(&app.room);
        SDL_PumpEvents();
        assert(!stream->video_window && app.ui.screen==SCREEN_MAIN_MENU);
        if (strcmp(SDL_GetCurrentVideoDriver(),"dummy")) assert(SDL_GetKeyboardFocus()==main);
        SDL_KeyboardEvent key={0};key.keysym.sym=SDLK_DOWN;
        handle_main_key(&app,&key);assert(app.ui.main_selected==1);
        key.keysym.sym=SDLK_TAB;handle_main_key(&app,&key);assert(app.ui.main_selected==2);
        key.keysym.sym=SDLK_UP;handle_main_key(&app,&key);assert(app.ui.main_selected==1);
        key.keysym.sym=SDLK_RETURN;handle_main_key(&app,&key);assert(app.ui.screen==SCREEN_ROOM_MODE);
        app.ui.screen=SCREEN_MAIN_MENU;app.ui.main_selected=4;
        handle_main_key(&app,&key);assert(app.ui.screen==SCREEN_SETTINGS);
        app.ui.settings_selected=3;handle_settings_key(&app,&key);
        assert(app.ui.screen==SCREEN_OPTIONS && app.ui.options_selected==0);
        assert(app.ui.options_ir_off_delay_ticks==12 && !app.ui.options_sgb_enabled);
        key.keysym.sym=SDLK_RIGHT;handle_options_key(&app,&key);
        assert(app.ui.options_ir_off_delay_ticks==13);
        app.ui.options_selected=1;key.keysym.sym=SDLK_RETURN;handle_options_key(&app,&key);
        assert(app.ui.options_sgb_enabled);
        app.ui.options_selected=2;
        assert(app.ui.options_audio_volume==100 && integral_config_audio_volume(app.config_path)==100);
        key.keysym.sym=SDLK_LEFT;
        for (unsigned i=0;i<25;i++) handle_options_key(&app,&key);
        assert(app.ui.options_audio_volume==0 && integral_config_audio_volume(app.config_path)==0);
        key.keysym.sym=SDLK_RIGHT;
        for (unsigned i=0;i<25;i++) handle_options_key(&app,&key);
        assert(app.ui.options_audio_volume==100 && integral_config_audio_volume(app.config_path)==100);
        key.keysym.sym=SDLK_LEFT;key.repeat=1;handle_options_key(&app,&key);
        assert(app.ui.options_audio_volume==100);key.repeat=0;handle_options_key(&app,&key);
        assert(app.ui.options_audio_volume==95);
        key.keysym.sym=SDLK_ESCAPE;handle_options_key(&app,&key);
        assert(app.ui.screen==SCREEN_SETTINGS && app.ui.settings_selected==3);
        key.keysym.sym=SDLK_RETURN;handle_settings_key(&app,&key);
        assert(app.ui.options_ir_off_delay_ticks==13 && app.ui.options_sgb_enabled);
        assert(app.ui.options_audio_volume==95 && integral_config_audio_volume(app.config_path)==95);
        key.keysym.sym=SDLK_ESCAPE;handle_options_key(&app,&key);
        key.keysym.sym=SDLK_RETURN;
        app.ui.settings_selected=0;handle_settings_key(&app,&key);
        assert(app.ui.screen==SCREEN_GB_KEY_CONFIG && app.key_editor.page==KEY_CONFIG_PAGE_GB);
        key.keysym.sym=SDLK_ESCAPE;handle_key_config_key(&app,&key);
        assert(app.ui.screen==SCREEN_SETTINGS && app.ui.settings_selected==0);
        app.ui.settings_selected=4;key.keysym.sym=SDLK_RETURN;handle_settings_key(&app,&key);
        assert(app.ui.screen==SCREEN_MAIN_MENU);
        remove(app.config_path);
        integral_room_destroy_resources(&app.room);SDL_DestroyWindow(main);SDL_Quit();
        puts("Remote window destroyed, MAIN focus restored, arrows/Tab/Enter PASS");
        return 0;
    }
    if (argc == 3 && (!strcmp(argv[1], "--capture-unit") ||
                      !strcmp(argv[1], "--capture-runtime"))) {
        bool live = !strcmp(argv[1], "--capture-runtime");
        assert(SDL_Init(SDL_INIT_JOYSTICK | SDL_INIT_GAMECONTROLLER) == 0);
        int device = SDL_JoystickAttachVirtual(SDL_JOYSTICK_TYPE_GAMECONTROLLER, 2, 16, 1);
        assert(device >= 0 && integral_gb_runtime_key_config_open_game_controllers() >= 1);
        screen = SCREEN_N64_ROOM;
        room.n64.n64_runtime_media_host_pid = 1; /* Never polled/stopped by this test. */
        strcpy(room.n64.n64_runtime_media_role, "host");
        assert((live ? integral_n64_runtime_remote_media_open_reader(argv[2]) :
                       integral_n64_runtime_remote_media_open_writer(argv[2])) == 0);
        for (int pad = 0; pad < 2; ++pad) {
            SDL_Event event = {0};
            if (pad) {
                event.type = SDL_JOYBUTTONDOWN;
                event.jbutton.which = SDL_JoystickGetDeviceInstanceID(device);
                event.jbutton.button = 8;
                event.jbutton.state = SDL_PRESSED;
                SDL_Keycode code = integral_gb_runtime_key_config_code_from_event(&event);
                snprintf(keys.screenshot, sizeof(keys.screenshot), "%s",
                         integral_gb_runtime_key_config_key_name(code));
            } else {
                strcpy(keys.screenshot, "F12");
                event.type = SDL_KEYDOWN;
                event.key.keysym.sym = SDLK_F12;
            }
            assert(handle_n64_room_util_event(&room, &event));
            assert(!strcmp(login.status, "SCREENSHOT REQUESTED"));
            assert(!handle_n64_room_util_event(&room, &event)); /* Held: no duplicate. */
            if (!live) {
                assert(integral_n64_runtime_remote_media_take_screenshot_request());
                assert(!integral_n64_runtime_remote_media_take_screenshot_request());
                integral_n64_runtime_remote_media_finish_screenshot(1);
            }
            int result = 0;
            for (int i = 0; i < 400 && !result; ++i) {
                result = integral_n64_runtime_remote_media_screenshot_result();
                if (!result) SDL_Delay(25);
            }
            assert(result == 1 && !integral_n64_runtime_remote_media_screenshot_result());
            event.type = pad ? SDL_JOYBUTTONUP : SDL_KEYUP;
            if (pad) event.jbutton.state = SDL_RELEASED;
            assert(!handle_n64_room_util_event(&room, &event));
        }
        integral_n64_runtime_remote_media_close();
        SDL_Event press = {0}; press.type = SDL_KEYDOWN; press.key.keysym.sym = SDLK_F12;
        strcpy(keys.screenshot, "F12");
        assert(handle_n64_room_util_event(&room, &press));
        assert(!strcmp(login.status, "SCREENSHOT FAILED"));
        if (!live) {
            IntegralN64RuntimeMediaStream remote = {0};
            unsigned char pixels[160 * 144 * 3];
            memset(pixels, 90, sizeof(pixels));
            remote.decode_mutex = SDL_CreateMutex();
            assert(remote.decode_mutex);
            remote.rgb = pixels;
            remote.decoded_frame_sequence = 1;
            remote.decoded_width = 160;
            remote.decoded_height = 144;
            room.n64.n64_runtime_media_stream = &remote;
            room.n64.n64_runtime_media_host_pid = 0;
            room.n64.n64_runtime_media_paired = true;
            strcpy(room.n64.n64_runtime_media_role, "remote");
            room.n64.util_screenshot_held = false;
            for (int pad = 0; pad < 2; ++pad) {
                SDL_Event event = {0};
                if (pad) {
                    event.type = SDL_JOYBUTTONDOWN;
                    event.jbutton.which = SDL_JoystickGetDeviceInstanceID(device);
                    event.jbutton.button = 8;
                    event.jbutton.state = SDL_PRESSED;
                    snprintf(keys.screenshot, sizeof(keys.screenshot), "%s",
                        integral_gb_runtime_key_config_key_name(
                            integral_gb_runtime_key_config_code_from_event(&event)));
                } else {
                    event.type = SDL_KEYDOWN; event.key.keysym.sym = SDLK_F12;
                    strcpy(keys.screenshot, "F12");
                }
                assert(handle_n64_room_util_event(&room, &event));
                assert(!handle_n64_room_util_event(&room, &event));
                assert(!strcmp(remote.screenshot_notice, "SCREENSHOT SAVED"));
                assert(remote.screenshot_notice_until > SDL_GetTicks64());
                event.type = pad ? SDL_JOYBUTTONUP : SDL_KEYUP;
                if (pad) event.jbutton.state = SDL_RELEASED;
                assert(!handle_n64_room_util_event(&room, &event));
            }
            SDL_DestroyMutex(remote.decode_mutex);
            room.n64.n64_runtime_media_stream = NULL;
        }
        integral_gb_runtime_key_config_close_game_controllers();
        assert(SDL_JoystickDetachVirtual(device) == 0);
        SDL_Quit();
        if (!live) assert(remove(argv[2]) == 0);
        puts("Host keyboard/controller capture: one request per press, completion and failure PASS");
        return 0;
    }
#ifndef _WIN32
    if (argc == 3 && !strcmp(argv[1], "--preflight-http")) {
        snprintf(login.server, sizeof(login.server), "%s", argv[2]);
        strcpy(login.token,"test-token");screen=SCREEN_N64_ROOM;
        room.common.room_number=65;
        room.common.room_ready_self=room.common.room_ready_peer=true;
        strcpy(room.n64.n64_runtime_media_session_id,"invalid-save-session");
        IntegralApiHeartbeatStatus notice={0};
        strcpy(notice.lifecycle_kind,"media");
        strcpy(notice.lifecycle_session_id,"invalid-save-session");
        strcpy(notice.lifecycle_status,"CANCELLED");
        strcpy(notice.termination_reason,"preflight_failed");
        handle_room_heartbeat_result(&room,&notice,true,NULL);
        assert(screen==SCREEN_N64_ROOM && room.common.room_number==65);
        assert(room.n64.preflight_failed && !room.n64.terminal_pending);
        assert(!room.common.room_ready_self && !room.common.room_ready_peer);
        for (Uint32 now=5000;now<60000;now+=5000) assert(poll_n64_runtime_media_transport(&room,now));
        SDL_KeyboardEvent key={0};key.keysym.sym=SDLK_DOWN;handle_n64_room_key(&room,&key);
        assert(room.common.room_selected==1);
        key.keysym.sym=SDLK_TAB;handle_n64_room_key(&room,&key);assert(room.common.room_selected==2);
        key.keysym.sym=SDLK_ESCAPE;handle_n64_room_key(&room,&key);
        assert(screen==SCREEN_MAIN_MENU && !room.common.room_number);
        puts("Preflight terminal stops retries, ROOM keyboard and Esc remain operational PASS");
        return 0;
    }
    if (argc == 3 && !strcmp(argv[1], "--round7-http")) {
        snprintf(login.server, sizeof(login.server), "%s", argv[2]);
        strcpy(login.token, "disposable-test-token");
        room.common.room_number = 1;
        strcpy(room.link.room_link_session_id, "link-test");
        strcpy(room.link.room_game_session_id, "run-test");
        room.link.room_fencing_token = 1;
        room.link.room_client_started = true;
        pid_t child = fork();
        assert(child >= 0);
        if (!child) { signal(SIGTERM, SIG_DFL); for (;;) pause(); }
        room.link.room_client_pid = child;
        SDL_KeyboardEvent esc = {0};
        esc.keysym.sym = SDLK_ESCAPE;
        handle_room_key(&room, &esc);
        assert(screen == SCREEN_ROOM && room.common.room_number == 1);
        assert(!room.link.room_client_pid && room.link.room_link_session_id[0]);
        handle_room_key(&room, &esc);
        assert(screen == SCREEN_MAIN_MENU && !room.common.room_number);
        assert(!room.link.room_client_pid && !room.link.room_link_session_id[0]);
        int status;
        assert(waitpid(child, &status, WNOHANG) == -1 && errno == ECHILD);
        screen = SCREEN_N64_ROOM;
        room.common.room_number = 65;
        room.n64.terminal_pending = true;
        strcpy(room.n64.lifecycle_session_id, "media-test");
        strcpy(room.n64.lifecycle_room_code, "12345");
        handle_n64_room_key(&room, &esc); /* HTTP failure must retain ownership. */
        assert(screen == SCREEN_N64_ROOM && room.n64.terminal_pending);
        assert(!strcmp(room.n64.lifecycle_session_id, "media-test"));
        handle_n64_room_key(&room, &esc); /* Confirmed terminal permits MAIN. */
        assert(screen == SCREEN_MAIN_MENU && !room.common.room_number);
        assert(!room.n64.lifecycle_session_id[0] && !room.n64.terminal_pending);
        /* Authoritative ROOM disappearance must reap before returning MAIN,
         * independently of whether a Relay terminal frame was received. */
        for (int role = 0; role < 2; role++) for (int repeat = 0; repeat < 3; repeat++) {
            screen = SCREEN_ROOM;
            room.common.room_number = 1;
            strcpy(room.link.room_link_session_id, "link-current");
            strcpy(room.link.room_gb_runtime_fixed_host_role, role ? "remote" : "host");
            room.common.room_ready_self = room.common.room_ready_peer = true;
            child = fork();
            assert(child >= 0);
            if (!child) { signal(SIGTERM, SIG_DFL); for (;;) pause(); }
            room.link.room_client_pid = child;
            room.link.room_client_started = true;
            refresh_room(&room); /* API unavailable is not authoritative exit. */
            assert(screen == SCREEN_ROOM && room.link.room_client_pid == child);
            assert(kill(child, 0) == 0);
            refresh_room(&room);
            assert(screen == SCREEN_MAIN_MENU && !room.common.room_number);
            assert(!room.link.room_client_pid && !room.link.room_link_session_id[0]);
            assert(!room.common.room_ready_self && !room.common.room_ready_peer);
            assert(waitpid(child, &status, WNOHANG) == -1 && errno == ECHILD);
        }
        puts("Round7 HTTP ordering, pending retention, confirmed cleanup and reap PASS");
        return 0;
    }
#endif
    /* Both UI entry points must refuse rapid Enter presses before any API
     * call, during launch and while a disposable monitor is still alive. */
    AppState *app = calloc(1, sizeof(*app));
    assert(app);
    SDL_KeyboardEvent enter = {0};
    enter.type = SDL_KEYDOWN;
    enter.keysym.sym = SDLK_RETURN;
    app->ui.screen = SCREEN_GB_MOBILE;
    app->local.local_starting = true;
    for (unsigned i = 0; i < 2; i++) {
        handle_gb_mode_key(app, &enter);
        assert(!strcmp(app->login.status, "GAME ALREADY RUNNING"));
        handle_n64_runtime_key(app, &enter);
        assert(!strcmp(app->login.status, "GAME ALREADY RUNNING"));
    }
    app->local.local_starting = false;
#ifdef _WIN32
    app->local.local_monitor = _spawnl(_P_NOWAIT, "C:/Windows/System32/cmd.exe", "cmd.exe", "/c", "ping -n 2 127.0.0.1 >NUL", NULL);
    assert(app->local.local_monitor != -1);
#else
    app->local.local_monitor = fork();
    assert(app->local.local_monitor >= 0);
    if (!app->local.local_monitor) { sleep(1); _exit(0); }
#endif
    for (unsigned i = 0; i < 2; i++) {
        handle_gb_mode_key(app, &enter);
        assert(!strcmp(app->login.status, "GAME ALREADY RUNNING"));
        handle_n64_runtime_key(app, &enter);
        assert(!strcmp(app->login.status, "GAME ALREADY RUNNING"));
    }
    int monitor_status = 0;
    waitpid(app->local.local_monitor, &monitor_status, 0);
    handle_gb_mode_key(app, &enter);
    assert(!app->local.local_monitor && !strcmp(app->login.status, "SLOT1 ROM REQUIRED"));
    handle_n64_runtime_key(app, &enter);
    assert(!strcmp(app->login.status, "LOGIN TOKEN REQUIRED"));
#ifndef _WIN32
    char original_cwd[4096], notice_dir[] = "/tmp/integral-save-notice-XXXXXX";
    assert(getcwd(original_cwd, sizeof(original_cwd)) && mkdtemp(notice_dir));
    assert(chdir(notice_dir) == 0);
    LocalSyncSlot notice_slot = {0};
    strcpy(notice_slot.account, "notice-owner");
    strcpy(notice_slot.save_id, "notice-save");
    const unsigned char synthetic_sav[] = {1,2,3,4};
    assert(write_save_upload_outbox("notice-server", &notice_slot, synthetic_sav, 4,
        "test-hash", "DNS resolution failed", "test-game", 1, "test-request"));
    strcpy(app->login.server, "notice-server");
    strcpy(app->login.username, "notice-owner");
    strcpy(app->login.token, "synthetic-token");
    strcpy(app->catalog.server_rom_slots[0].save_id, "notice-save");
    const AppScreen notice_screens[] = {SCREEN_GB_MODE, SCREEN_GB_MODE, SCREEN_GB_MOBILE, SCREEN_N64_RUNTIME};
    for (unsigned i = 0; i < 4; ++i) {
        app->ui.screen = notice_screens[i];
        app->local.outbox_checked_ticks = 0;
        poll_local_save_notice(app);
        assert(!strcmp(app->local.save_sync_notice, "SAV UNSENT - RETRY ON NEXT START"));
        assert(!strcmp(app->local.save_sync_error, "DNS resolution failed"));
        assert(strcmp(app->local.save_sync_notice, "SAV SYNC RECOVERED"));
    }
    strcpy(app->login.username, "different-owner");
    poll_local_save_notice(app);
    assert(!app->local.save_sync_notice[0] && !app->local.save_sync_error[0]);
    assert(chdir(original_cwd) == 0);
#endif
    free(app);
    char hotkeys[640];
    for (unsigned local = 0; local < 2; ++local) {
        assert(make_n64_runtime_util_hotkeys(&keys, local != 0, hotkeys, sizeof(hotkeys)));
        const char *cursor = hotkeys;
        for (unsigned i = 0; i < 27; ++i) {
            int kind, index, direction, device, consumed;
            assert(sscanf(cursor, "%d:%d:%d:%d%n", &kind, &index, &direction, &device, &consumed) == 4);
            bool active = i == 0 || i == 8 || (local && i == 5);
            assert(kind == (active ? 1 : 0));
            assert(direction == 0 && device == -1);
            assert(active ? index > 0 : index == 0);
            cursor += consumed;
            if (i != 26) assert(*cursor++ == ',');
            else assert(*cursor == 0);
        }
    }
    assert(!make_n64_runtime_util_hotkeys(&keys, true, hotkeys, 3));
    strcpy(login.username, "host");
    IntegralApiRoom match = {0};
    match.room_number = 1;
    strcpy(match.link_mode, "trade");
    activate_matched_room(&room, &match);
    assert(screen == SCREEN_ROOM && room.common.room_number == 1);
    assert(room.link.room_link_mode == INTEGRAL_ROOM_MODE_TRADE);
    assert(room.link.room_slot_index == -1 && !room.link.room_game_ended);

    set_room_link_session_id(&room, "link_first");
    room.link.room_fencing_token = 27;
    room.link.room_gb_runtime_save_preflight_blocked = true;
    set_room_link_session_id(&room, "link_first");
    assert(room.link.room_fencing_token == 27);
    assert(room.link.room_gb_runtime_save_preflight_blocked);
    set_room_link_session_id(&room, "link_second");
    assert(room.link.room_fencing_token == 0);
    assert(!room.link.room_gb_runtime_save_preflight_blocked);
    assert(room.link.room_gb_runtime_fixed_host_result_read == -1);
    assert(room.common.room_remaining_seconds == -1);
    assert(gb_runtime_fixed_host_may_start_for_control_state("host", "READY"));
    assert(!gb_runtime_fixed_host_may_start_for_control_state("host", "WAITING_PEER"));
    assert(gb_runtime_fixed_host_may_start_for_control_state("remote", "WAITING_PEER"));
    assert(!gb_runtime_fixed_host_may_start_for_control_state("host", "ENDED"));

    IntegralApiHeartbeatStatus heartbeat = {0};
    strcpy(heartbeat.lifecycle_kind, "link");
    strcpy(heartbeat.lifecycle_session_id, "link_first");
    strcpy(heartbeat.lifecycle_status, "EXPIRED");
    handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
    assert(!room.link.room_game_ended && !room.common.room_lifecycle_status[0]);
    strcpy(heartbeat.lifecycle_session_id, "link_second");
    handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
    assert(room.link.room_game_ended);
    clear_room_link_session_id(&room);
    assert(!room.link.room_link_session_id[0] && !room.link.room_game_ended);
    assert(!room.link.room_start_requested && room.link.room_client_pid == 0);
#ifndef _WIN32
    for (unsigned ignore_term = 0; ignore_term < 2; ++ignore_term) {
        int ready_pipe[2];
        assert(pipe(ready_pipe) == 0);
        pid_t owned = fork();
        assert(owned >= 0);
        if (!owned) {
            close(ready_pipe[0]);
            signal(SIGTERM, ignore_term ? SIG_IGN : SIG_DFL);
            assert(write(ready_pipe[1], "r", 1) == 1);
            for (;;) pause();
        }
        close(ready_pipe[1]);
        char ready;
        assert(read(ready_pipe[0], &ready, 1) == 1);
        close(ready_pipe[0]);
        strcpy(room.link.room_link_session_id, "owned-child");
        room.link.room_client_pid = owned;
        room.link.room_client_started = true;
        clear_room_link_session_id(&room);
        assert(!room.link.room_client_pid && !room.link.room_client_started);
        assert(waitpid(owned, NULL, WNOHANG) == -1 && errno == ECHILD);
    }
#endif

    handle_room_heartbeat_result(&room, NULL, false, "network unavailable");
    handle_room_heartbeat_result(&room, NULL, false, "network unavailable");
    assert(!room.link.room_game_ended && room.common.room_heartbeat_failures == 2);
    handle_room_heartbeat_result(&room, NULL, false, "network unavailable");
    assert(room.link.room_game_ended && room.common.room_heartbeat_failures == 3);
    activate_matched_room(&room, &match);
    assert(!room.link.room_game_ended && room.common.room_heartbeat_failures == 0);
    handle_room_heartbeat_result(&room, NULL, false, "403 fenced");
    assert(room.link.room_game_ended && room.common.room_heartbeat_failures == 3);

    activate_matched_room(&room, &match);
    strcpy(heartbeat.lifecycle_kind, "room");
    strcpy(heartbeat.lifecycle_status, "EXPIRED");
    room.common.room_ready_self = room.common.room_ready_peer = true;
    handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
    assert(screen == SCREEN_MAIN_MENU && room.common.room_number == 0);
    assert(!room.common.room_ready_self && !room.common.room_ready_peer);

    screen = SCREEN_N64_ROOM;
    strcpy(room.n64.n64_runtime_media_session_id, "media_current");
    strcpy(heartbeat.lifecycle_kind, "media");
    strcpy(heartbeat.lifecycle_session_id, "media_old");
    room.link.room_game_ended = false;
    handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
    assert(!room.link.room_game_ended);
    room.common.room_ready_self = room.common.room_ready_peer = true;
    room.n64.n64_runtime_media_retry_after_ticks = 1000;
    assert(poll_n64_runtime_media_transport(&room, 999));
    assert(!room.n64.n64_runtime_media_connection);
    room.n64.n64_runtime_media_retry_after_ticks = 10;
    assert(poll_n64_runtime_media_transport(&room, UINT32_MAX - 1));
    assert(!room.n64.n64_runtime_media_connection);
    request_runtime_exit_confirmation(&room, true);
    assert(room.n64.runtime_exit_confirming && !room.n64.runtime_exit_confirm_yes);
    SDL_Event event = {0};
    event.type = SDL_QUIT;
    assert(handle_runtime_exit_confirmation_event(&room, &event));
    assert(!quit && room.n64.runtime_exit_confirming);
    event.type = SDL_KEYDOWN;
    event.key.keysym.sym = SDLK_ESCAPE;
    assert(handle_runtime_exit_confirmation_event(&room, &event));
    assert(!quit && !room.n64.runtime_exit_confirming);
    assert(!room.n64.runtime_exit_quit_client);
    /* Authoritative end wins over transport recovery; no stale READY/retry. */
    room.common.room_number = 65;
    room.n64.n64_runtime_media_reconnect_deadline = 25000;
    room.n64.n64_room_ready = true;
    unsigned previous_epoch = room.common.room_poll_epoch;
    strcpy(heartbeat.lifecycle_session_id, "media_current");
    handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
    assert(screen == SCREEN_MAIN_MENU && room.common.room_number == 0);
    assert(!room.common.room_ready_self && !room.common.room_ready_peer);
    assert(!room.n64.n64_room_ready && !room.n64.n64_runtime_media_reconnect_deadline);
    assert(room.common.room_poll_epoch != previous_epoch);
    /* A creator's authoritative ROOM closure is not a recovery timeout.
     * Exercise short and >30-minute local uptime, including cleared media ID. */
    const Uint32 uptimes[] = {1000u, 2220000u};
    for (unsigned i = 0; i < 2; i++) {
        screen = SCREEN_N64_ROOM;
        room.common.room_number = 65;
        room.common.room_ready_self = room.common.room_ready_peer = true;
        room.n64.n64_room_ready = true;
        room.n64.n64_runtime_media_reconnect_deadline = uptimes[i] + 25000u;
        strcpy(room.common.current_room.user1, "HOST");
        strcpy(heartbeat.lifecycle_kind, "room");
        strcpy(heartbeat.lifecycle_status, "CLOSED");
        strcpy(heartbeat.termination_reason, i ? "participant_left" : "host_finished");
        previous_epoch = room.common.room_poll_epoch;
        handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
        assert(screen == SCREEN_MAIN_MENU && !room.common.room_number);
        assert(!room.common.room_ready_self && !room.common.room_ready_peer);
        assert(!room.common.current_room.user1[0] && !room.n64.n64_room_ready);
        assert(!room.n64.n64_runtime_media_reconnect_deadline);
        assert(room.common.room_poll_epoch != previous_epoch);
        assert(!strcmp(login.status, "N64 GAME ENDED"));
    }
    /* Explicit participant exit is normal for both ROOM and media notices. */
    screen = SCREEN_N64_ROOM;
    room.common.room_number = 65;
    strcpy(room.n64.n64_runtime_media_session_id, "exit-current");
    strcpy(heartbeat.lifecycle_kind, "media");
    strcpy(heartbeat.lifecycle_session_id, "exit-current");
    strcpy(heartbeat.lifecycle_status, "CANCELLED");
    strcpy(heartbeat.termination_reason, "participant_left");
    handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
    assert(screen == SCREEN_MAIN_MENU && !strcmp(login.status, "N64 GAME ENDED"));
    /* Local time alone cannot end a server-owned recovery interval. */
    screen = SCREEN_N64_ROOM;
    room.n64.n64_runtime_media_reconnect_deadline = 50;
    assert(poll_n64_runtime_media_transport(&room, UINT32_MAX - 20));
    assert(screen == SCREEN_N64_ROOM);
    assert(poll_n64_runtime_media_transport(&room, 50));
    assert(screen == SCREEN_N64_ROOM);
    reset_n64_runtime_media_connection(&room);
    assert(!room.n64.n64_runtime_media_session_id[0]);
    assert(!room.n64.n64_runtime_media_connection);
    assert(!room.n64.n64_runtime_media_paired && !room.n64.n64_runtime_media_host_pid);
#ifdef _WIN32
    room.n64.n64_runtime_media_host_pid = _spawnl(_P_NOWAIT, "C:/Windows/System32/cmd.exe", "cmd.exe", "/c", "exit 0", NULL);
    assert(room.n64.n64_runtime_media_host_pid != -1);
#else
    pid_t child = fork();
    assert(child >= 0);
    if (child == 0) _exit(0);
    room.n64.n64_runtime_media_host_pid = child;
#endif
    screen = SCREEN_N64_ROOM;
    room.common.room_ready_self = room.common.room_ready_peer = false;
    strcpy(login.status, "N64 HOST STARTED");
    strcpy(room.n64.n64_runtime_media_launched_session_id, "previous-child");
    for (unsigned tries = 0; tries < 200 && room.n64.n64_runtime_media_host_pid; tries++) {
        poll_n64_runtime_media_transport(&room, SDL_GetTicks());
        SDL_Delay(10);
    }
    /* No API in this unit: a lost finish acknowledgement must retain the
     * transport/session rather than claim success or relaunch the Runtime. */
    assert(screen == SCREEN_N64_ROOM && !room.n64.n64_runtime_media_host_pid);
    assert(room.n64.host_finish_pending);
    assert(!room.n64.n64_runtime_media_launched_session_id[0]);
    assert(strcmp(login.status, "N64 FINISH PENDING - RETRYING") == 0);
    strcpy(room.n64.n64_runtime_media_session_id, "finish-current");
    /* A 20-second outage crossing the heartbeat failure threshold must not
     * discard the finish intent or permit another media authentication. */
    for (unsigned i = 0; i < 4; ++i)
        handle_room_heartbeat_result(&room, NULL, false, "network unavailable");
    assert(room.n64.host_finish_pending && room.n64.terminal_pending);
    assert(!strcmp(room.n64.n64_runtime_media_session_id, "finish-current"));
    room.n64.n64_runtime_media_retry_after_ticks = SDL_GetTicks() + 20000u;
    assert(poll_n64_runtime_media_transport(&room, SDL_GetTicks()));
    assert(room.n64.host_finish_pending && !room.n64.n64_runtime_media_host_pid);
    strcpy(heartbeat.lifecycle_kind, "room");
    strcpy(heartbeat.lifecycle_status, "CLOSED");
    strcpy(heartbeat.termination_reason, "host_finished");
    handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
    assert(screen == SCREEN_MAIN_MENU && !room.n64.host_finish_pending);
    assert(strcmp(login.status, "N64 GAME ENDED") == 0);
    for (unsigned role = 0; role < 2; ++role) {
        screen = SCREEN_N64_ROOM;
        room.common.room_number = 65;
        room.common.room_ready_self = room.common.room_ready_peer = true;
        strcpy(room.n64.n64_runtime_media_session_id, "expired-current");
        strcpy(room.n64.n64_runtime_media_role, role ? "remote" : "host");
        for (unsigned i = 0; i < 3; ++i)
            handle_room_heartbeat_result(&room, NULL, false, "API disconnected");
        assert(room.n64.terminal_pending);
        assert(!strcmp(room.n64.n64_runtime_media_session_id, "expired-current"));
        room.n64.n64_runtime_media_session_id[0] = '\0'; /* authorization output no longer owns lifecycle */
        strcpy(heartbeat.lifecycle_kind, "media");
        strcpy(heartbeat.lifecycle_session_id, "past-room-session");
        strcpy(heartbeat.lifecycle_status, "EXPIRED");
        strcpy(heartbeat.termination_reason, "session_expired");
        handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
        assert(screen == SCREEN_N64_ROOM);
        strcpy(heartbeat.lifecycle_session_id, "expired-current");
        handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
        assert(screen == SCREEN_MAIN_MENU && !room.common.room_number);
        assert(!room.n64.terminal_pending && !room.n64.host_finish_pending);
        assert(!room.common.room_ready_self && !room.common.room_ready_peer);
        previous_epoch = room.common.room_poll_epoch;
        handle_room_heartbeat_result(&room, &heartbeat, true, NULL);
        assert(room.common.room_poll_epoch == previous_epoch);
    }
    screen = SCREEN_N64_ROOM;
    room.common.room_number = 65;
    room.n64.terminal_pending = true;
    strcpy(room.n64.lifecycle_session_id, "offline-expired");
    SDL_KeyboardEvent escape = {0};
    escape.keysym.sym = SDLK_ESCAPE;
    handle_n64_room_key(&room, &escape);
    assert(screen == SCREEN_N64_ROOM && room.common.room_number == 65);
    assert(room.n64.terminal_pending && !strcmp(room.n64.lifecycle_session_id, "offline-expired"));
    assert(!strcmp(login.status, "ROOM EXIT UNCONFIRMED - ESC RETRY"));
    puts("ROOM state: stop/reap, offline exit, entry/reentry, session reset, launch controls, stale lifecycle, heartbeat failure/expiry, retry wrap, exit cancel, media reset PASS");
    return 0;
}
