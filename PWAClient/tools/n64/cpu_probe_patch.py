# SPDX-License-Identifier: GPL-3.0-or-later
"""Observe CPU/interrupt boundaries without altering their ordering or values."""
import os,shutil

def apply(core,here,edit):
    header=core/'libretro/integral-cpu-probe.h';shutil.copyfile(here/'cpu-probe.h',header)
    shutil.copyfile(here/'first-tlb-fault.h',core/'libretro/integral-first-tlb-fault.h')
    def include(p):
        text='#include "'+os.path.relpath(header,p.parent)+'"\n'
        first=p.read_text().splitlines(keepends=True)[0];edit(p,first,text+first,text.strip())
    p=core/'libretro/libretro.c'
    edit(p,'#include "integral-video-probe.h"','#include "integral-video-probe.h"\n#define INTEGRAL_CPU_PROBE_IMPLEMENTATION\n#include "integral-cpu-probe.h"','INTEGRAL_CPU_PROBE_IMPLEMENTATION')
    p=core/'mupen64plus-core/src/device/rcp/rsp/rsp_core.c';include(p)
    edit(p,'        integral_pwa_video_note(INTEGRAL_VIDEO_GFX_TASK);','        integral_pwa_video_note(INTEGRAL_VIDEO_GFX_TASK);\n        integral_pwa_cpu_note(INTEGRAL_CPU_GFX_START,0);','integral_pwa_cpu_note(INTEGRAL_CPU_GFX_START')
    old='        rsp.doRspCycles(0xffffffff);\n#if defined(PROFILE)\n        timed_section_end(TIMED_SECTION_GFX);'
    edit(p,old,'        rsp.doRspCycles(0xffffffff);\n        integral_pwa_cpu_note(INTEGRAL_CPU_GFX_RETURN,0);\n#if defined(PROFILE)\n        timed_section_end(TIMED_SECTION_GFX);','integral_pwa_cpu_note(INTEGRAL_CPU_GFX_RETURN')
    p=core/'mupen64plus-core/src/device/r4300/interrupt.c';include(p)
    old='    *cp0_cycle_count = cp0_regs[CP0_COUNT_REG] - cp0->q.first->data.count;\n}\n\nvoid remove_interrupt_event'
    edit(p,old,'    *cp0_cycle_count = cp0_regs[CP0_COUNT_REG] - cp0->q.first->data.count;\n    integral_pwa_cpu_schedule(type,count);\n}\n\nvoid remove_interrupt_event','integral_pwa_cpu_schedule(type,count)')
    old='        DebugMessage(M64MSG_ERROR, "Failed to allocate node for new interrupt event");'
    edit(p,old,'        integral_pwa_cpu_note(INTEGRAL_CPU_QUEUE_FAILED,(uint32_t)type);\n'+old,'integral_pwa_cpu_note(INTEGRAL_CPU_QUEUE_FAILED,(uint32_t)type)')
    old='            DebugMessage(M64MSG_ERROR, "Failed to allocate node for new interrupt event");'
    edit(p,old,'            integral_pwa_cpu_note(INTEGRAL_CPU_QUEUE_FAILED,CHECK_INT);\n'+old,'integral_pwa_cpu_note(INTEGRAL_CPU_QUEUE_FAILED,CHECK_INT)')
    for name in ['SP','DP']:
        anchor=f'        case {name}_INT:\n'
        edit(p,anchor,anchor+f'            integral_pwa_cpu_note(INTEGRAL_CPU_{name}_DELIVERED,0);\n',f'integral_pwa_cpu_note(INTEGRAL_CPU_{name}_DELIVERED')
    p=core/'mupen64plus-core/src/device/rcp/mi/mi_controller.c';include(p)
    anchor='        update_mi_intr_mask(&mi->regs[MI_INTR_MASK_REG], value & mask);'
    edit(p,anchor,anchor+'\n        integral_pwa_cpu_note(INTEGRAL_CPU_MI_MASK,value & mask);','integral_pwa_cpu_note(INTEGRAL_CPU_MI_MASK')
    # Distinct function-local contexts, preserve the original write/check order.
    for name,action,op in [('raise_rcp_interrupt',0,'|='),('signal_rcp_interrupt',1,'|='),('clear_rcp_interrupt',2,'&= ~')]:
        s=p.read_text();start=s.index('void '+name+'(');end=s.find('\n}\n',start)+3;part=s[start:end]
        marker=f'integral_pwa_cpu_mi({action},mi_intr);'
        if marker not in part:
            anchor='    mi->regs[MI_INTR_REG] '+op+'mi_intr;' if action==2 else '    mi->regs[MI_INTR_REG] |= mi_intr;'
            if anchor not in part:raise RuntimeError('Missing MI probe context: '+name)
            p.write_text(s[:start]+part.replace(anchor,anchor+'\n    '+marker,1)+s[end:])
    p=core/'mupen64plus-core/src/device/rcp/vi/vi_controller.c';include(p)
    anchor='void vi_vertical_interrupt_event(void* opaque)\n{'
    edit(p,anchor,anchor+'\n    integral_pwa_cpu_note(INTEGRAL_CPU_VI,0);','integral_pwa_cpu_note(INTEGRAL_CPU_VI')
    p=core/'mupen64plus-core/src/device/r4300/cp0.c';include(p)
    # Match the function, not a shared vector-jump line in TLB_refill_exception.
    s=p.read_text().replace('        integral_pwa_cpu_exception();\n    generic_jump_to','        generic_jump_to')
    start=s.index('void exception_general(');part=s[start:]
    anchor='    generic_jump_to(r4300, UINT32_C(0x80000180));'
    if '    integral_pwa_cpu_exception();' not in part:
        if anchor not in part:raise RuntimeError('Missing general exception probe context')
        part=part.replace(anchor,'    integral_pwa_cpu_exception();\n'+anchor,1)
    if 'integral_pwa_cpu_exception();' in s[:start]:raise RuntimeError('Exception probe outside general exception handler')
    if p.read_text()!=s[:start]+part:p.write_text(s[:start]+part)
    anchor='    cp0_regs[CP0_BADVADDR_REG] = address;'
    edit(p,anchor,anchor+'\n    integral_pwa_cpu_note(INTEGRAL_CPU_TLB,address);','integral_pwa_cpu_note(INTEGRAL_CPU_TLB')
    # Scope both hooks to the TLB handler. Entry is before Cause/EPC/Count edits;
    # exit is after the original EPC adjustment, before exception_epilog.
    s=p.read_text();start=s.index('void TLB_refill_exception(');end=s.index('\nvoid exception_general(',start);part=s[start:end]
    for anchor,hook in [('    int usual_handler = 0, i;','\n    integral_pwa_first_tlb_begin(address,(unsigned)w);'),('    exception_epilog(r4300);','    integral_pwa_first_tlb_finish();\n')]:
        marker=hook.strip()
        if marker not in part:
            if part.count(anchor)!=1:raise RuntimeError('Ambiguous TLB first-fault context')
            part=part.replace(anchor,anchor+hook if 'usual_handler' in anchor else hook+anchor,1)
    if 'integral_pwa_first_tlb_begin' in s[:start]+s[end:]:raise RuntimeError('First TLB hook outside handler')
    if p.read_text()!=s[:start]+part+s[end:]:p.write_text(s[:start]+part+s[end:])
