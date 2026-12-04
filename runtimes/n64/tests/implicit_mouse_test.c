/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <SDL.h>
#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

static Uint8 physical_keys[SDL_NUM_SCANCODES];
static int relative_mode = 1, mode_changes, pending_motion;
static const Uint8 *test_keyboard(int *n) { if (n) *n = SDL_NUM_SCANCODES; return physical_keys; }
static void test_pump(void) {}
static Uint32 test_mouse(int *x, int *y) { (void)x; (void)y; return SDL_BUTTON_LMASK; }
static SDL_bool test_relative(void) { return relative_mode ? SDL_TRUE : SDL_FALSE; }
static int test_set_relative(SDL_bool mode) { relative_mode = mode; ++mode_changes; return 0; }
static int test_cursor(int toggle) { (void)toggle; return 0; }
static SDL_Window *test_focus(void) { return (SDL_Window *)(uintptr_t)1; }
static void test_size(SDL_Window *w, int *x, int *y) { (void)w; *x = 320; *y = 240; }
static void test_warp(SDL_Window *w, int x, int y) { (void)w; (void)x; (void)y; }
static int test_events(SDL_Event *e, int n, SDL_eventaction action, Uint32 first, Uint32 last)
{
    (void)n; (void)action; (void)first; (void)last;
    if (!pending_motion) return 0;
    memset(e, 0, sizeof(*e)); e->motion.xrel = pending_motion; pending_motion = 0; return 1;
}

#define SDL_GetKeyboardState test_keyboard
#define SDL_PumpEvents test_pump
#define SDL_GetMouseState test_mouse
#define SDL_GetRelativeMouseMode test_relative
#define SDL_SetRelativeMouseMode test_set_relative
#define SDL_ShowCursor test_cursor
#define SDL_GetKeyboardFocus test_focus
#define SDL_GetWindowSize test_size
#define SDL_WarpMouseInWindow test_warp
#define SDL_PeepEvents test_events
/* Compile the production patched plugin, with only the OS mouse source replaced. */
#include "plugin.c"

void load_configuration(int preconfiguration) { (void)preconfiguration; }

static void setup(int disabled)
{
    memset(controller, 0, sizeof(controller));
    memset(myKeyState, 0, sizeof(myKeyState));
    memset(physical_keys, 0, sizeof(physical_keys));
    l_disableImplicitShortcuts = disabled;
    for (int c = 0; c < 4; ++c) {
        controller[c].device = -1;
        controller[c].control = temp_core_controlinfo + c;
        controller[c].control->Plugin = 4;
        for (int b = 0; b < 16; ++b) {
            SButtonMap empty = {-1, SDL_SCANCODE_UNKNOWN, -1, 0, -1, -1, 0, -1};
            controller[c].button[b] = empty;
        }
        controller[c].button[MEMPAK].mouse = 1;
        controller[c].button[RUMBLEPAK].mouse = 1;
        controller[c].button[A_BUTTON].key = SDL_SCANCODE_LCTRL;
        controller[c].button[B_BUTTON].key = SDL_SCANCODE_LALT;
        controller[c].button[START_BUTTON].key = SDL_SCANCODE_LGUI;
        controller[c].mouse_sens[0] = controller[c].mouse_sens[1] = 1.0f;
    }
    controller[0].mouse = 1;
    relative_mode = 0;
    BUTTONS keys; GetKeys(0, &keys);
    relative_mode = 1; mode_changes = 0;
}

int main(int argc, char **argv)
{
    (void)argc;
    (void)argv;
    for (int disabled = 1; disabled >= 0; --disabled) {
        for (int route = 0; route < 2; ++route) {
            setup(disabled);
            Uint8 *state = route ? myKeyState : physical_keys;
            state[SDL_SCANCODE_LCTRL] = state[SDL_SCANCODE_LALT] = 1;
            BUTTONS keys;
            for (int i = 0; i < 3; ++i) {
                GetKeys(0, &keys);
                assert(keys.A_BUTTON && keys.B_BUTTON);
                assert((keys.Value & 0xc000U) == (disabled ? 0 : 0xc000U));
            }
            if (disabled) assert(mode_changes == 0 && relative_mode == 1);
            else assert(mode_changes > 0);
        }
        setup(disabled);
        myKeyState[SDL_SCANCODE_LGUI] = 1;
        pending_motion = 32;
        BUTTONS first, next;
        GetKeys(0, &first); GetKeys(0, &next);
        assert(first.X_AXIS == 32 && first.START_BUTTON);
        assert(next.START_BUTTON && next.X_AXIS == (disabled ? 28 : 32));
    }
    puts("implicit mouse shortcuts: production GetKeys, capture/decay and normal key mappings PASS");
    return 0;
}
