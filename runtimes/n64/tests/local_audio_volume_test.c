/* SPDX-License-Identifier: GPL-2.0-or-later */
#if defined(__linux__) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE
#endif
#include <assert.h>
#include "sdl_backend.c" /* Test the patched production callback, not a duplicate mixer. */

ptr_ConfigGetParamInt ConfigGetParamInt;
ptr_ConfigGetParamBool ConfigGetParamBool;
ptr_ConfigGetParamString ConfigGetParamString;
void DebugMessage(int level, const char *text, ...) { (void)level; (void)text; }
void SetPlaybackVolume(void) {}
const struct resampler_interface *get_iresampler(const char *id, void **r)
{ (void)id; (void)r; return NULL; }
size_t ResampleAndMix(void *r, const struct resampler_interface *i, void *mix,
    const void *src, size_t available, unsigned old_rate, void *dst, size_t bytes, unsigned rate)
{
    (void)r;(void)i;(void)mix;(void)old_rate;(void)rate;
    assert(available>=bytes);memcpy(dst,src,bytes);return bytes;
}
static int16_t captured[32];
static unsigned captures;
#ifdef _WIN32
__declspec(dllexport)
#endif
void integral_n64_runtime_remote_media_audio_pcm(const void *pcm,size_t bytes,unsigned rate,unsigned channels)
{
    assert(bytes==sizeof(captured) && rate==48000 && channels==2);
    memcpy(captured,pcm,bytes);captures++;
}
int main(int argc,char **argv)
{
    (void)argc;(void)argv;
    int16_t input[32],output[32];
    for(unsigned i=0;i<32;i++)input[i]=(i&1u)?-30000:30000;
    unsigned levels[]={0,25,50,100};
    for(unsigned n=0;n<4;n++) {
        struct sdl_backend backend={0};
        backend.local_volume_percent=levels[n];
        backend.input_frequency=backend.output_frequency=48000;
        backend.speed_factor=100;backend.audio_sync=1;backend.core_pacing=1;
        assert(!init_cbuff(&backend.primary_buffer,256));
        size_t free_bytes;memcpy(cbuff_head(&backend.primary_buffer,&free_bytes),input,sizeof(input));
        produce_cbuff_data(&backend.primary_buffer,sizeof(input));
        unsigned before=captures;my_audio_callback(&backend,(unsigned char*)output,sizeof(output));
        assert(captures==before+1 && !memcmp(captured,input,sizeof(input)));
        for(unsigned i=0;i<32;i++)assert(output[i]==(int16_t)((int32_t)input[i]*(int32_t)levels[n]/100));
        size_t remaining;cbuff_tail(&backend.primary_buffer,&remaining);assert(!remaining);
        assert(!backend.underrun_count && backend.audio_sync==1 && backend.core_pacing==1);
        /* Underruns still report and consume the normal callback period at mute. */
        my_audio_callback(&backend,(unsigned char*)output,sizeof(output));
        assert(captures==before+2 && backend.underrun_count==1);
        for(unsigned i=0;i<32;i++)assert(!output[i] && !captured[i]);
        release_cbuff(&backend.primary_buffer);
    }
    puts("N64 production SDL callback: gain after capture; mute consumes the same PCM, preserves sync and relay PCM PASS");
    return 0;
}
