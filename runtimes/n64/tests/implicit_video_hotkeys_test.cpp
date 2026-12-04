/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <cassert>
#include <chrono>
#include <cstdio>
#include <cstring>
#include "Config.h"
#include "m64p_config.h"

using Milliseconds = std::chrono::milliseconds;
Config config;
static int policy_value = -1;
static m64p_error fake_open(const char *name, m64p_handle *section)
{
    assert(std::strcmp(name, "IntegralRuntime") == 0);
    *section = &policy_value;
    return M64ERR_SUCCESS;
}
static m64p_error fake_get(m64p_handle section, const char *name, m64p_type type,
                           void *value, int size)
{
    assert(section == &policy_value && std::strcmp(name, "DisableImplicitShortcuts") == 0);
    assert(type == M64TYPE_BOOL && size == sizeof(int));
    if (policy_value < 0) return M64ERR_INPUT_NOT_FOUND;
    *static_cast<int *>(value) = policy_value;
    return M64ERR_SUCCESS;
}
static ptr_ConfigOpenSection ConfigOpenSection = fake_open;
static ptr_ConfigGetParameter ConfigGetParameter = fake_get;
static int updates, reads, effects, pressed;
constexpr int KEY_G = 10;
static void osal_keys_update_state() { ++updates; }
static int osal_is_key_pressed(int key, int) { ++reads; return key == pressed; }
static void SwitchDump(unsigned) { ++effects; }
struct Drawer { void showMessage(const char *, Milliseconds) { ++effects; } };
struct Window {
    Drawer drawer;
    Drawer &getDrawer() { return drawer; }
    void stop() { ++effects; }
    void start() { ++effects; }
};
static Window &dwnd() { static Window window; return window; }
struct Cache {
    void clear() { ++effects; }
    void toggleDumpTex() { ++effects; }
};
static Cache &textureCache() { static Cache cache; return cache; }
static int txfilter_reloadhirestex() { ++effects; return 1; }

// This include is generated from the production VI.cpp function verbatim.
// The OS key monitor is deterministic so the same cases run on all three OSes.
#include "gliden64_check_hotkeys.inc"

int main()
{
    assert(!integralDisableImplicitShortcuts());
    policy_value = 1;
    assert(integralDisableImplicitShortcuts());
    policy_value = 0;
    assert(!integralDisableImplicitShortcuts());
    policy_value = 1;
    assert(integralDisableImplicitShortcuts());
    for (int k = 0; k < Config::hkTotal; ++k)
        config.hotkeys.enabledKeys[k] = static_cast<u8>(100 + k);
    config.textureFilter.txHiresEnable = 1;
    config.frameBufferEmulation.enable = 1;
    config.video.verticalSync = 1;
    const auto before = config;
    config.disableImplicitShortcuts = true;
    for (int k = -1; k < Config::hkTotal; ++k) {
        pressed = k < 0 ? KEY_G : config.hotkeys.enabledKeys[k];
        checkHotkeys();
    }
    assert(updates == 0 && reads == 0 && effects == 0);
    assert(config.video.verticalSync == before.video.verticalSync);
    assert(config.frameBufferEmulation.enable == before.frameBufferEmulation.enable);
    assert(config.textureFilter.txHiresEnable == before.textureFilter.txHiresEnable);
    assert(std::memcmp(config.hotkeys.enabledKeys, before.hotkeys.enabledKeys,
                       sizeof(config.hotkeys.enabledKeys)) == 0);
    config.disableImplicitShortcuts = false;
    pressed = config.hotkeys.enabledKeys[Config::hkVsync];
    checkHotkeys();
    assert(updates == 1 && reads > 0 && effects > 0);
    assert(config.video.verticalSync == 0);
    config.disableImplicitShortcuts = true;
    const int old_reads = reads;
    checkHotkeys();
    assert(updates == 1 && reads == old_reads);
    std::puts("implicit video shortcuts: legacy mapping, zero OS polling/effects with policy, re-enable and re-disable PASS");
}
