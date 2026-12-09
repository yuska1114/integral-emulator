/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <SDL.h>
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "m64p_common.h"
#include "m64p_config.h"
#include "m64p_frontend.h"
#include "m64p_plugin.h"

static ptr_ConfigOpenSection open_section;
static ptr_ConfigSetParameter set_parameter;
static ptr_ConfigGetParameter get_parameter;
static ptr_ConfigDeleteSection delete_section;
static ptr_GetKeys get_keys;
static ptr_InitiateControllers initiate;
static ptr_SDL_KeyDown key_down;
static ptr_SDL_KeyUp key_up;
static ptr_RomOpen rom_open;
static ptr_RomClosed rom_closed;
static CONTROL controls[4];
static SDL_Joystick *joystick;
static int virtual_device;
static int remote_active;
static uint64_t remote_mask;

#ifdef _WIN32
__declspec(dllexport)
#else
__attribute__((visibility("default")))
#endif
int integral_n64_runtime_remote_controller_state(uint64_t *buttons)
{
    *buttons = remote_mask;
    return remote_active;
}

static void symbol(void *library, const char *name, void *out, size_t size)
{
    void *p = SDL_LoadFunction(library, name);
    assert(p != NULL && size == sizeof(p));
    memcpy(out, &p, size);
}
#define LOAD(lib, name, variable) symbol(lib, name, &(variable), sizeof(variable))

static void debug(void *context, int level, const char *message)
{
    (void)context;
    if (level == M64MSG_ERROR) fprintf(stderr, "%s\n", message);
}

static void parameter(m64p_handle section, const char *name, m64p_type type, const void *value)
{
    assert(set_parameter(section, name, type, value) == M64ERR_SUCCESS);
}

static void configure(int policy, int device, int automatic)
{
    int yes = 1, no = 0, pak = 4;
    float version = 2.0f;
    m64p_handle section;
    (void)delete_section("IntegralRuntime");
    if (policy >= 0) {
        assert(open_section("IntegralRuntime", &section) == M64ERR_SUCCESS);
        parameter(section, "DisableImplicitShortcuts", M64TYPE_BOOL, &policy);
        parameter(section, "LocalFourPorts", M64TYPE_BOOL, &yes);
    }
    const char *buttons[] = {"DPad R", "DPad L", "DPad D", "DPad U", "Start", "Z Trig",
        "B Button", "A Button", "C Button R", "C Button L", "C Button D", "C Button U", "R Trig", "L Trig"};
    const int scans[] = {SDL_SCANCODE_RIGHT, SDL_SCANCODE_LEFT, SDL_SCANCODE_DOWN,
        SDL_SCANCODE_UP, SDL_SCANCODE_RSHIFT, SDL_SCANCODE_RCTRL, SDL_SCANCODE_COMMA,
        SDL_SCANCODE_PERIOD, SDL_SCANCODE_LGUI, SDL_SCANCODE_J, SDL_SCANCODE_K,
        SDL_SCANCODE_I, SDL_SCANCODE_LALT, SDL_SCANCODE_LCTRL};
    for (int c = 0; c < 4; ++c) {
        char name[40], mapping[160];
        snprintf(name, sizeof(name), "Input-SDL-Control%d", c + 1);
        (void)delete_section(name);
        assert(open_section(name, &section) == M64ERR_SUCCESS);
        parameter(section, "version", M64TYPE_FLOAT, &version);
        parameter(section, "mode", M64TYPE_INT, &automatic);
        parameter(section, "device", M64TYPE_INT, &device);
        parameter(section, "name", M64TYPE_STRING, automatic ? "Keyboard" : "Test Controller");
        parameter(section, "plugged", M64TYPE_BOOL, &yes);
        parameter(section, "plugin", M64TYPE_INT, &pak);
        parameter(section, "mouse", M64TYPE_BOOL, &no);
        parameter(section, "AnalogDeadzone", M64TYPE_STRING, "0,0");
        parameter(section, "AnalogPeak", M64TYPE_STRING, "32767,32767");
        for (int b = 0; b < 14; ++b) {
            snprintf(mapping, sizeof(mapping), "scancode(%d)", scans[b]);
            parameter(section, buttons[b], M64TYPE_STRING, mapping);
        }
        parameter(section, "X Axis", M64TYPE_STRING, device < 0 ? "scancode(80,79)" : "axis(0-,0+)");
        parameter(section, "Y Axis", M64TYPE_STRING, device < 0 ? "scancode(81,82)" : "hat(0 Up Down)");
        /* Old settings deliberately combine keyboard, button, axis, hat and mouse. */
        parameter(section, "Mempak switch", M64TYPE_STRING,
                  "scancode(54) button(0) axis(0+,1) hat(0 Up) mouse(1)");
        parameter(section, "Rumblepak switch", M64TYPE_STRING,
                  "scancode(55) button(1) axis(0+,1) hat(0 Up) mouse(1)");
    }
}

static BUTTONS poll(int port)
{
    BUTTONS keys;
    memset(&keys, 0, sizeof(keys));
    get_keys(port, &keys);
    return keys;
}

static void verify_stored_bindings(void)
{
    for (int c = 0; c < 4; ++c) {
        char name[40], mapping[160];
        m64p_handle section;
        snprintf(name, sizeof(name), "Input-SDL-Control%d", c + 1);
        assert(open_section(name, &section) == M64ERR_SUCCESS);
        assert(get_parameter(section, "Mempak switch", M64TYPE_STRING,
                             mapping, sizeof(mapping)) == M64ERR_SUCCESS);
        assert(strcmp(mapping, "scancode(54) button(0) axis(0+,1) hat(0 Up) mouse(1)") == 0);
        assert(get_parameter(section, "A Button", M64TYPE_STRING,
                             mapping, sizeof(mapping)) == M64ERR_SUCCESS);
        assert(strcmp(mapping, "scancode(55)") == 0);
    }
}

static void clear_input(void)
{
    Uint8 *physical = (Uint8 *)SDL_GetKeyboardState(NULL);
    memset(physical, 0, SDL_NUM_SCANCODES);
    for (int k = 0; k < SDL_NUM_SCANCODES; ++k) key_up(0, k);
    SDL_JoystickSetVirtualButton(joystick, 0, 0);
    SDL_JoystickSetVirtualButton(joystick, 1, 0);
    SDL_JoystickSetVirtualAxis(joystick, 0, 0);
    SDL_JoystickSetVirtualHat(joystick, 0, SDL_HAT_CENTERED);
    for (int i = 0; i < 2; ++i)
        for (int c = 0; c < 4; ++c) (void)poll(c);
}

static void keyboard_test(int disabled)
{
    const int scans[] = {SDL_SCANCODE_PERIOD, SDL_SCANCODE_COMMA, SDL_SCANCODE_RCTRL,
        SDL_SCANCODE_RSHIFT, SDL_SCANCODE_LCTRL, SDL_SCANCODE_LALT, SDL_SCANCODE_LGUI};
    const unsigned bits[] = {0x80, 0x40, 0x20, 0x10, 0x2000, 0x1000, 0x100};
    for (int route = 0; route < 2; ++route) {
        for (unsigned k = 0; k < sizeof(scans) / sizeof(scans[0]); ++k) {
            clear_input();
            if (route) key_down(0, scans[k]);
            else ((Uint8 *)SDL_GetKeyboardState(NULL))[scans[k]] = 1;
            for (int repeat = 0; repeat < 3; ++repeat) {
                for (int c = 0; c < 4; ++c) {
                    BUTTONS keys = poll(c);
                    assert((keys.Value & bits[k]) == bits[k]);
                    if (disabled) assert((keys.Value & 0xc000U) == 0);
                    else if (k < 2) assert((keys.Value & 0xc000U) != 0);
                    assert(controls[c].Plugin == 4);
                }
            }
            clear_input();
            for (int c = 0; c < 4; ++c) assert((poll(c).Value & (bits[k] | 0xc000U)) == 0);
        }
        for (int modifiers = 0; modifiers < 4; ++modifiers) {
            clear_input();
            const int held[] = {SDL_SCANCODE_RIGHT, SDL_SCANCODE_RCTRL, SDL_SCANCODE_RSHIFT};
            for (int k = 0; k < 3; ++k) if (k == 0 || (modifiers & (1 << (k - 1)))) {
                if (route) key_down(0, held[k]);
                else ((Uint8 *)SDL_GetKeyboardState(NULL))[held[k]] = 1;
            }
            for (int c = 0; c < 4; ++c) {
                BUTTONS keys = poll(c);
                int expected = disabled ? 80 : 80 - ((modifiers & 1) ? 40 : 0) - ((modifiers & 2) ? 25 : 0);
                assert(keys.X_AXIS == expected);
            }
        }
    }
    clear_input();
}

static void joystick_test(int disabled)
{
    for (int modifiers = 0; modifiers < 4; ++modifiers) {
        clear_input();
        SDL_JoystickSetVirtualButton(joystick, 0, 1);
        SDL_JoystickSetVirtualButton(joystick, 1, 1);
        SDL_JoystickSetVirtualAxis(joystick, 0, 32767);
        SDL_JoystickSetVirtualHat(joystick, 0, SDL_HAT_UP);
        if (modifiers & 1) key_down(0, SDL_SCANCODE_RCTRL);
        if (modifiers & 2) key_down(0, SDL_SCANCODE_RSHIFT);
        for (int c = 0; c < 4; ++c) {
            BUTTONS keys = poll(c);
            int maximum = disabled ? 80 : 80 - ((modifiers & 1) ? 40 : 0) - ((modifiers & 2) ? 25 : 0);
            int expected = maximum;
            if (keys.X_AXIS != expected || keys.Y_AXIS != expected)
                fprintf(stderr, "joystick policy=%d modifiers=%d port=%d actual=%d,%d expected=%d device=%d axis=%d hat=%d\n",
                        disabled, modifiers, c, keys.X_AXIS, keys.Y_AXIS, expected,
                        virtual_device, SDL_JoystickGetAxis(joystick, 0), SDL_JoystickGetHat(joystick, 0));
            assert(keys.X_AXIS == expected && keys.Y_AXIS == expected);
            assert((keys.Value & 0xc000U) == (disabled ? 0 : 0xc000U));
        }
    }
    clear_input();
}

int main(int argc, char **argv)
{
    assert(argc == 5);
    assert(SDL_Init(SDL_INIT_VIDEO | SDL_INIT_JOYSTICK | SDL_INIT_EVENTS) == 0);
    SDL_SetHint(SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS, "1");
    virtual_device = SDL_JoystickAttachVirtual(SDL_JOYSTICK_TYPE_GAMECONTROLLER, 1, 2, 1);
    assert(virtual_device >= 0);
    joystick = SDL_JoystickOpen(virtual_device);
    assert(joystick);
    void *core = SDL_LoadObject(argv[1]);
    void *plugin = SDL_LoadObject(argv[2]);
    assert(core && plugin);
    ptr_CoreStartup startup; ptr_CoreShutdown shutdown;
    ptr_PluginStartup plugin_startup; ptr_PluginShutdown plugin_shutdown;
    LOAD(core, "CoreStartup", startup); LOAD(core, "CoreShutdown", shutdown);
    LOAD(core, "ConfigOpenSection", open_section); LOAD(core, "ConfigSetParameter", set_parameter);
    LOAD(core, "ConfigGetParameter", get_parameter); LOAD(core, "ConfigDeleteSection", delete_section);
    LOAD(plugin, "PluginStartup", plugin_startup); LOAD(plugin, "PluginShutdown", plugin_shutdown);
    LOAD(plugin, "GetKeys", get_keys); LOAD(plugin, "InitiateControllers", initiate);
    LOAD(plugin, "SDL_KeyDown", key_down); LOAD(plugin, "SDL_KeyUp", key_up);
    LOAD(plugin, "RomOpen", rom_open); LOAD(plugin, "RomClosed", rom_closed);
    assert(startup(0x020001, argv[4], argv[3], NULL, debug, NULL, NULL) == M64ERR_SUCCESS);
    CONTROL_INFO info;
    memset(&info, 0, sizeof(info)); info.Controls = controls;
    /* Reuse the very same plugin across frontends/policies to expose stale state. */
    const int policies[] = {-1, 1, 0, 1};
    for (unsigned pass = 0; pass < sizeof(policies) / sizeof(policies[0]); ++pass) {
        int disabled = policies[pass] == 1;
        configure(policies[pass], -1, 0);
        assert(plugin_startup(core, NULL, debug) == M64ERR_SUCCESS);
        initiate(info); assert(rom_open()); keyboard_test(disabled); verify_stored_bindings(); rom_closed();
        configure(policies[pass], virtual_device, 0);
        initiate(info); assert(rom_open()); joystick_test(disabled); verify_stored_bindings(); rom_closed();
        if (disabled) {
            remote_active = 1;
            for (int bit = 14; bit <= 17; ++bit) {
                remote_mask = 1ULL << bit;
                BUTTONS keys = poll(1);
                assert((keys.Value & 0xc000U) == 0);
                assert((bit < 16 ? keys.X_AXIS : keys.Y_AXIS) == ((bit & 1) ? -80 : 80));
            }
            remote_active = 0;
            /* AUTO reload must not restore the keyboard's default Pak bindings. */
            configure(1, -1, 1); initiate(info); assert(rom_open());
            key_down(0, SDL_SCANCODE_COMMA); key_down(0, SDL_SCANCODE_PERIOD);
            for (int c = 0; c < 4; ++c) assert((poll(c).Value & 0xc000U) == 0);
            clear_input(); rom_closed();
        }
        assert(plugin_shutdown() == M64ERR_SUCCESS);
    }
    assert(shutdown() == M64ERR_SUCCESS);
    SDL_UnloadObject(plugin); SDL_UnloadObject(core);
    SDL_JoystickClose(joystick); SDL_JoystickDetachVirtual(virtual_device); SDL_Quit();
    puts("implicit shortcuts: real plugin, SDL/core keyboard, virtual joystick, four ports, reload, legacy and remote axes PASS");
    return 0;
}
