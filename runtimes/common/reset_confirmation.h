/* SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114) */
/* SPDX-License-Identifier: GPL-2.0-or-later */
#ifndef INTEGRAL_RESET_CONFIRMATION_H
#define INTEGRAL_RESET_CONFIRMATION_H
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

#define INTEGRAL_RESET_CONFIRM_ENV "INTEGRAL_EMULATOR_CONFIRM_RESET"
/* A client passes its active .conf policy to each newly launched process. */
static inline bool integral_reset_confirmation_enabled(void)
{
    const char *value = getenv(INTEGRAL_RESET_CONFIRM_ENV);
    return !value || strcmp(value, "0") != 0;
}
#endif
