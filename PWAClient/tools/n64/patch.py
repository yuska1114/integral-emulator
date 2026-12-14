#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Idempotent PWA-only integration patches for the pinned Mupen and frontend."""
import shutil
from pathlib import Path
from setup import WORK
HERE=Path(__file__).resolve().parent
core=WORK/'vendor/ejs-mupen64plus-next';frontend=WORK/'vendor/ejs-retroarch'
def edit(path,old,new,marker):
 text=path.read_text()
 if marker in text:return
 if old not in text:raise RuntimeError('Patch context missing: '+str(path))
 path.write_text(text.replace(old,new,1))
shutil.copyfile(HERE/'bridge.h',core/'libretro/integral-pwa.h')
p=core/'libretro/libretro.c'
edit(p,'static void format_saved_memory(void)','/* Integral PWA battery bridge */\n#include "integral-pwa.h"\n\nstatic void format_saved_memory(void)','Integral PWA battery bridge')
edit(p,'    format_saved_memory();','    format_saved_memory();\n    integral_pwa_seed_battery();','integral_pwa_seed_battery();')
edit(p,'    if (!emu_step_load_data())\n        return false;','    if (!emu_step_load_data())\n        return false;\n    integral_pwa_enable_transfer();','integral_pwa_enable_transfer();')
p=core/'mupen64plus-core/src/main/main.c'
edit(p,'static void init_gb_rom(void* opaque','extern char* integral_pwa_transfer_rom(unsigned id);\nextern char* integral_pwa_transfer_ram(unsigned id);\n\nstatic void init_gb_rom(void* opaque','extern char* integral_pwa_transfer_rom')
edit(p,'? (retro_transferpak_rom_path ? strdup(retro_transferpak_rom_path) : NULL)','? integral_pwa_transfer_rom(data->control_id)','? integral_pwa_transfer_rom(data->control_id)')
edit(p,'? (retro_transferpak_ram_path ? strdup(retro_transferpak_ram_path) : NULL)','? integral_pwa_transfer_ram(data->control_id)','? integral_pwa_transfer_ram(data->control_id)')
p=core/'mupen64plus-core/src/device/gb/gb_cart.c'
edit(p,'        poweron_mbc3_rtc(&gb_cart->rtc);','        extern void integral_pwa_poweron_rtc(struct gb_cart* cart);\n        integral_pwa_poweron_rtc(gb_cart);','integral_pwa_poweron_rtc(gb_cart)')
p=core/'mupen64plus-core/src/device/gb/mbc3_rtc.c'
s=p.read_text()
if 'Integral PWA: preserve halt/carry' not in s:
 start=s.index('static void update_rtc_regs(');end=s.index('\nvoid init_mbc3_rtc',start)
 s=s[:start]+'''/* Integral PWA: preserve halt/carry and the ninth day bit. */
static void update_rtc_regs(struct mbc3_rtc* rtc)
{
    time_t now=rtc->iclock->get_time(rtc->clock), diff=now-rtc->last_time;
    rtc->last_time=now;
    if(diff<=0 || (rtc->regs[4]&0x40))return;
    uint64_t days=((rtc->regs[4]&1)<<8)|rtc->regs[3];
    uint64_t total=days*86400+rtc->regs[2]*3600+rtc->regs[1]*60+rtc->regs[0]+(uint64_t)diff;
    days=total/86400;rtc->regs[0]=total%60;rtc->regs[1]=(total/60)%60;rtc->regs[2]=(total/3600)%24;
    rtc->regs[3]=days&255;rtc->regs[4]=(rtc->regs[4]&0xc0)|((days>>8)&1)|(days>511?0x80:0);
}
''' + s[end:]
if '    update_rtc_regs(rtc);\n    rtc->regs[reg] = value;' not in s:
 s=s.replace('    rtc->regs[reg] = value;','    update_rtc_regs(rtc);\n    rtc->regs[reg] = value;')
if p.read_text()!=s:p.write_text(s)
p=core/'GLideN64/src/Graphics/OpenGLContext/opengl_ContextImpl.cpp'
edit(p,'graphics::ColorBufferReader * ContextImpl::createColorBufferReader(CachedTexture * _pTexture)\n{','graphics::ColorBufferReader * ContextImpl::createColorBufferReader(CachedTexture * _pTexture)\n{\n#ifdef EMSCRIPTEN\n\t// WebGL2 cannot map buffers for reading (same tested fallback as the lab).\n\treturn new ColorBufferReaderWithReadPixels(_pTexture);\n#else','WebGL2 cannot map buffers for reading')
if 'return new ColorBufferReaderWithReadPixels(_pTexture);\n#endif\n}' not in p.read_text():
 text=p.read_text();old='return new ColorBufferReaderWithReadPixels(_pTexture);\n}'
 if old not in text:raise RuntimeError('Missing readback context')
 p.write_text(text.replace(old,'return new ColorBufferReaderWithReadPixels(_pTexture);\n#endif\n}',1))
p=frontend/'emscripten/library_platform_emscripten.js'
s=p.read_text().replace('RPE.sentinelPromise = navigator.wakeLock.request("screen");','RPE.sentinelPromise = navigator.wakeLock.request("screen").catch(function(){ return null; });');p.write_text(s)
p=frontend/'Makefile.emulatorjs';p.write_text(p.read_text().replace('ERROR_ON_UNDEFINED_SYMBOLS=0','ERROR_ON_UNDEFINED_SYMBOLS=1'))
# Expose only linker memory settings; existing defaults and non-memory flags stay fixed.
p=frontend/'Makefile.emulatorjs'
edit(p,'INITIAL_HEAP ?= 134217728','INITIAL_HEAP ?= 134217728\nALLOW_MEMORY_GROWTH ?= 1','ALLOW_MEMORY_GROWTH ?= 1')
text=p.read_text().replace('-s ALLOW_MEMORY_GROWTH=1','-s ALLOW_MEMORY_GROWTH=$(ALLOW_MEMORY_GROWTH)')
if text!=p.read_text():p.write_text(text)
from gliden64_backports import apply_series
apply_series(stage=2)
from video_probe_patch import apply as apply_video_probe
apply_video_probe(core,HERE,edit)
from cpu_probe_patch import apply as apply_cpu_probe
apply_cpu_probe(core,HERE,edit)
from checkpoint_patch import apply as apply_checkpoint
apply_checkpoint(core,frontend,edit)
