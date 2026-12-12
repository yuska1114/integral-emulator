/* SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114) */
/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <SDL.h>
#include <assert.h>
#include <string.h>
#include <stdio.h>

static void *l_CoreEventsConfig;
static int confirm_reset = 1, resets, stops, dialogs, choice, dialog_result;
static int ConfigGetParamBool(void *section, const char *name)
{ (void)section; assert(!strcmp(name, "Integral Confirm Reset")); return confirm_reset; }
static void main_reset(int hard) { assert(hard == 0); ++resets; }
static void main_stop(void) { ++stops; }
#define M64MSG_STATUS 3
static void DebugMessage(int level, const char *format, ...) { (void)level; (void)format; }
static void request_reset_confirmation(void);
static int fake_message_box(const SDL_MessageBoxData *message, int *button)
{
    assert(message->numbuttons == 2);
    assert(message->buttons[0].buttonid == 0 && !strcmp(message->buttons[0].text, "NO"));
    assert(message->buttons[0].flags & SDL_MESSAGEBOX_BUTTON_RETURNKEY_DEFAULT);
    assert(message->buttons[0].flags & SDL_MESSAGEBOX_BUTTON_ESCAPEKEY_DEFAULT);
    assert(message->buttons[1].buttonid == 1 && !strcmp(message->buttons[1].text, "YES"));
    assert(strstr(message->message, "Unsaved progress"));
    ++dialogs;
    int before = resets;
    request_reset_confirmation(); /* No nested reset, even when bypass is selected. */
    assert(resets == before);
    *button = choice;
    return dialog_result;
}
#define SDL_ShowMessageBox fake_message_box
/* Generated verbatim from the production patched core's eventloop.c. */
#include "reset_confirmation.inc"

int main(int argc, char **argv)
{
    (void)argc; (void)argv;
    for (choice = -1; choice <= 1; ++choice) {
        int before = resets;
        request_reset_confirmation(); request_reset_confirmation();
        assert(resets == before);
        event_process_stop_confirmation();
        assert(resets == before + (choice == 1));
        event_process_stop_confirmation();
    }
    assert(dialogs == 3 && resets == 1 && stops == 0);
    choice = 1; dialog_result = -1;
    request_reset_confirmation(); event_process_stop_confirmation();
    assert(resets == 1 && stops == 0);
    dialog_result = 0;
    confirm_reset = 0;
    request_reset_confirmation();
    assert(resets == 2 && dialogs == 4);
    request_stop_confirmation(); request_reset_confirmation();
    assert(resets == 2);
    event_process_stop_confirmation();
    assert(stops == 1 && resets == 2);
    confirm_reset = 1; choice = 0;
    request_reset_confirmation(); event_process_stop_confirmation();
    assert(resets == 2 && stops == 1);
    puts("N64 reset: deferred YES/NO/ESC, one reset, dialog failure, bypass, pending-stop exclusion PASS");
    return 0;
}
