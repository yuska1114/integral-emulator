# SPDX-License-Identifier: GPL-3.0-or-later
"""Observe completed VI boundaries and report state load completion."""
def apply(core,frontend,edit):
    p=core/'libretro/libretro.c'
    globals='''/* Integral PWA checkpoint/replay ABI. Replay is disabled in ordinary play. */
static unsigned integral_replay_enabled;
EMSCRIPTEN_KEEPALIVE unsigned integral_n64_checkpoint_abi(void) {return 1;}
EMSCRIPTEN_KEEPALIVE void integral_n64_replay_enable(unsigned enabled) {integral_replay_enabled=!!enabled;}
'''
    edit(p,'void retro_run (void)',globals+'\nvoid retro_run (void)','Integral PWA checkpoint/replay ABI')
    s=p.read_text();start=s.index('void retro_run (void)');end=s.index('\nvoid retro_reset',start);part=s[start:end]
    if 'Module.integralReplayBeforeFrame' not in part:
        pos=part.index('{')+1;part=part[:pos]+'\n    if(integral_replay_enabled)EM_ASM({if(Module.integralReplayBeforeFrame)Module.integralReplayBeforeFrame();});'+part[pos:]
    hook='''
    /* Integral PWA: checkpoint at the end of a completed 60-VI interval. */
    static uint32_t integral_checkpoint_last_vi;
    uint32_t integral_checkpoint_vi=integral_cpu_data.counters[INTEGRAL_CPU_VI];
    if(integral_checkpoint_vi && integral_checkpoint_vi%60==0 && integral_checkpoint_vi!=integral_checkpoint_last_vi) {
       integral_checkpoint_last_vi=integral_checkpoint_vi;
       EM_ASM({if(Module.integralCheckpointFrame)Module.integralCheckpointFrame($0);},integral_checkpoint_vi);
    }
'''
    if 'Integral PWA: checkpoint' not in part:
        pos=part.rfind('\n}');part=part[:pos]+hook+part[pos:]
    part=part.replace('integral_checkpoint_vi=integral_pwa_video_words[5+INTEGRAL_VIDEO_VI_ENTER]','integral_checkpoint_vi=integral_cpu_data.counters[INTEGRAL_CPU_VI]')
    if s[start:end]!=part:p.write_text(s[:start]+part+s[end:])
    p=frontend/'tasks/task_save.c'
    edit(p,'#ifdef EMSCRIPTEN','#ifdef EMSCRIPTEN\n#include <emscripten/emscripten.h>','include <emscripten/emscripten.h>')
    anchor='   ret = content_deserialize_state(buf, _len);'
    edit(p,anchor,anchor+'\n#ifdef EMSCRIPTEN\n   EM_ASM({if(Module.integralStateLoaded)Module.integralStateLoaded($0);},ret);\n#endif','if(Module.integralStateLoaded)')
