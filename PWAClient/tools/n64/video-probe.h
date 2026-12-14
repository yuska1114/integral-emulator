/* SPDX-License-Identifier: GPL-2.0-or-later
 * Small host-side counters, not guest RAM. No allocations, clocks or JS calls.
 * Counters wrap modulo 2^32. One instance, single-threaded product runtime.
 */
#ifndef INTEGRAL_PWA_VIDEO_PROBE_H
#define INTEGRAL_PWA_VIDEO_PROBE_H
#include <stdint.h>
enum integral_video_stage {
 INTEGRAL_VIDEO_GFX_TASK, INTEGRAL_VIDEO_AUDIO_TASK,
 INTEGRAL_VIDEO_DLIST_DISPATCH, INTEGRAL_VIDEO_RDP_DISPATCH,
 INTEGRAL_VIDEO_DLIST_ENTER, INTEGRAL_VIDEO_DLIST_RETURN,
 INTEGRAL_VIDEO_RDP_ENTER, INTEGRAL_VIDEO_RDP_RETURN,
 INTEGRAL_VIDEO_VI_ENTER, INTEGRAL_VIDEO_VI_RETURN,
 INTEGRAL_VIDEO_DRAW_ENTER, INTEGRAL_VIDEO_DRAW_RETURN,
 INTEGRAL_VIDEO_SWAP_ENTER, INTEGRAL_VIDEO_SWAP_RETURN,
 INTEGRAL_VIDEO_FRONTEND_NEW, INTEGRAL_VIDEO_FRONTEND_DUPLICATE,
 INTEGRAL_VIDEO_STAGE_COUNT
};
#ifdef __cplusplus
extern "C" {
#endif
/* ABI, word count, enabled, sequence, last stage, then stage counters. */
extern volatile uint32_t integral_pwa_video_words[5 + INTEGRAL_VIDEO_STAGE_COUNT];
static inline void integral_pwa_video_note(unsigned stage)
{
 if (integral_pwa_video_words[2] && stage < INTEGRAL_VIDEO_STAGE_COUNT) {
  ++integral_pwa_video_words[3];
  integral_pwa_video_words[4] = stage;
  ++integral_pwa_video_words[5 + stage];
 }
}
#ifdef __cplusplus
}
/* Counts normal C++ returns, including early returns; WASM traps do not return. */
class IntegralVideoScope {
 unsigned returned;
public:
 IntegralVideoScope(unsigned entered, unsigned exited):returned(exited) { integral_pwa_video_note(entered); }
 ~IntegralVideoScope() { integral_pwa_video_note(returned); }
};
#endif
#ifdef INTEGRAL_VIDEO_PROBE_IMPLEMENTATION
#include <emscripten/emscripten.h>
volatile uint32_t integral_pwa_video_words[5 + INTEGRAL_VIDEO_STAGE_COUNT] = {1, 5 + INTEGRAL_VIDEO_STAGE_COUNT, 0, 0, UINT32_MAX};
EMSCRIPTEN_KEEPALIVE unsigned integral_n64_video_probe_abi(void) { return 1; }
EMSCRIPTEN_KEEPALIVE uintptr_t integral_n64_video_probe_ptr(void) { return (uintptr_t)integral_pwa_video_words; }
EMSCRIPTEN_KEEPALIVE void integral_n64_video_probe_enable(unsigned enabled) { integral_pwa_video_words[2] = !!enabled; }
#endif
#endif
