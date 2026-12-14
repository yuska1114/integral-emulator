# SPDX-License-Identifier: GPL-3.0-or-later
"""Add low-cost stage counters without changing emulation or render settings."""
import os,shutil
from pathlib import Path

def apply(core, here, edit):
    header=core/'libretro/integral-video-probe.h'
    shutil.copyfile(here/'video-probe.h',header)
    def include(path):
        text='#include "'+os.path.relpath(header,path.parent)+'"\n'
        edit(path,path.read_text().splitlines(keepends=True)[0],text+path.read_text().splitlines(keepends=True)[0],text.strip())
    p=core/'libretro/libretro.c'
    edit(p,'#include "integral-pwa.h"','#include "integral-pwa.h"\n#define INTEGRAL_VIDEO_PROBE_IMPLEMENTATION\n#include "integral-video-probe.h"','INTEGRAL_VIDEO_PROBE_IMPLEMENTATION')
    edit(p,'          video_cb(RETRO_HW_FRAME_BUFFER_VALID, retro_screen_width, retro_screen_height, 0);','          integral_pwa_video_note(INTEGRAL_VIDEO_FRONTEND_NEW);\n          video_cb(RETRO_HW_FRAME_BUFFER_VALID, retro_screen_width, retro_screen_height, 0);','integral_pwa_video_note(INTEGRAL_VIDEO_FRONTEND_NEW)')
    edit(p,'        video_cb(NULL, retro_screen_width, retro_screen_height, screen_pitch);','        integral_pwa_video_note(INTEGRAL_VIDEO_FRONTEND_DUPLICATE);\n        video_cb(NULL, retro_screen_width, retro_screen_height, screen_pitch);','integral_pwa_video_note(INTEGRAL_VIDEO_FRONTEND_DUPLICATE)')
    p=core/'mupen64plus-core/src/device/rcp/rsp/rsp_core.c';include(p)
    for kind,stage in [(1,'GFX'),(2,'AUDIO')]:
        anchor=('    if' if kind==1 else '    else if')+f' (sp->mem[0xfc0/4] == {kind})\n    {{'
        edit(p,anchor,anchor+f'\n        integral_pwa_video_note(INTEGRAL_VIDEO_{stage}_TASK);',f'integral_pwa_video_note(INTEGRAL_VIDEO_{stage}_TASK)')
    p=core/'mupen64plus-core/src/plugin/plugin.c';include(p)
    wrappers='''/* Integral PWA: count HLE dispatch separately from GLideN64 execution. */
static void integral_video_dlist_dispatch(void) {
    integral_pwa_video_note(INTEGRAL_VIDEO_DLIST_DISPATCH);
    gfx.processDList();
}
static void integral_video_rdp_dispatch(void) {
    integral_pwa_video_note(INTEGRAL_VIDEO_RDP_DISPATCH);
    gfx.processRDPList();
}
'''
    edit(p,'static m64p_error plugin_start_rsp(void)',wrappers+'\nstatic m64p_error plugin_start_rsp(void)','Integral PWA: count HLE dispatch')
    edit(p,'rsp_info.ProcessDlistList = gfx.processDList;','rsp_info.ProcessDlistList = integral_video_dlist_dispatch;','rsp_info.ProcessDlistList = integral_video_dlist_dispatch;')
    edit(p,'rsp_info.ProcessRdpList = gfx.processRDPList;','rsp_info.ProcessRdpList = integral_video_rdp_dispatch;','rsp_info.ProcessRdpList = integral_video_rdp_dispatch;')
    p=core/'mupen64plus-core/src/device/rcp/rdp/rdp_core.c';include(p)
    edit(p,'        gfx.processRDPList();','        integral_pwa_video_note(INTEGRAL_VIDEO_RDP_DISPATCH);\n        gfx.processRDPList();','integral_pwa_video_note(INTEGRAL_VIDEO_RDP_DISPATCH)')
    for relative,function,stage in [('RSP.cpp','RSP_ProcessDList()','DLIST'),('RDP.cpp','RDP_ProcessRDPList()','RDP'),('VI.cpp','VI_UpdateScreen()','VI'),('DisplayWindow.cpp','DisplayWindow::swapBuffers()','SWAP')]:
        p=core/'GLideN64/src'/relative;include(p)
        anchor='void '+function+'\n{'
        hook=f'\n\tIntegralVideoScope integralVideoScope(INTEGRAL_VIDEO_{stage}_ENTER, INTEGRAL_VIDEO_{stage}_RETURN);'
        edit(p,anchor,anchor+hook,hook.strip())
    p=core/'GLideN64/src/Graphics/OpenGLContext/opengl_ContextImpl.cpp';include(p)
    for function in ['drawTriangles(const graphics::Context::DrawTriangleParameters & _params)','drawRects(const graphics::Context::DrawRectParameters & _params)','drawLine(f32 _width, SPVertex * _vertices)']:
        anchor='void ContextImpl::'+function+'\n{'
        hook='\n\tIntegralVideoScope integralVideoDraw(INTEGRAL_VIDEO_DRAW_ENTER, INTEGRAL_VIDEO_DRAW_RETURN);'
        edit(p,anchor,anchor+hook,anchor+hook)
