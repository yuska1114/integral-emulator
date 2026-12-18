/* SPDX-License-Identifier: GPL-3.0-or-later */
#include <SDL.h>
#include "media_relay_client.h"
#include <assert.h>
static int observe_queue(SDL_AudioDeviceID, const void *, Uint32);
static int observe_relay(IntegralMediaRelayConnection *, uint8_t, uint16_t, uint32_t,
                         const void *, uint32_t, char *, size_t);
#define SDL_QueueAudio observe_queue
#define integral_media_relay_send_media observe_relay
#include "n64_runtime_media_stream.c"
#include "../runtimes/gb/src/server/audio_player.c"
#undef SDL_QueueAudio
#undef integral_media_relay_send_media

static int16_t played[(INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES + 16u) * 2u];
static size_t played_count;
static uint8_t relayed[INTEGRAL_MEDIA_MAX_AUDIO_BYTES];
static uint32_t relayed_size;
static int observe_queue(SDL_AudioDeviceID device, const void *data, Uint32 bytes)
{
    assert(played_count + bytes/2u <= sizeof(played)/sizeof(*played));
    memcpy(played+played_count,data,bytes);played_count+=bytes/2u;
    return SDL_QueueAudio(device,data,bytes);
}
static int observe_relay(IntegralMediaRelayConnection *c,uint8_t type,uint16_t flags,
                         uint32_t sequence,const void *data,uint32_t size,char *error,size_t capacity)
{
    (void)c;(void)flags;(void)sequence;(void)error;(void)capacity;
    assert(type==INTEGRAL_MEDIA_MESSAGE_AUDIO_ADPCM && size<=sizeof(relayed));
    memcpy(relayed,data,size);relayed_size=size;return 1;
}
static void set_volume(unsigned percent)
{
    char text[8];snprintf(text,sizeof(text),"%u",percent);
#ifdef _WIN32
    assert(!_putenv_s(INTEGRAL_AUDIO_VOLUME_ENV,text));
    assert(SetEnvironmentVariableA(INTEGRAL_AUDIO_VOLUME_ENV,text));
#else
    assert(!setenv(INTEGRAL_AUDIO_VOLUME_ENV,text,1));
#endif
}
int main(int argc, char **argv)
{
    (void)argc; (void)argv;
    const unsigned levels[]={100,50,25,0};
    enum { FRAMES=INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES+16 };
    int16_t input[FRAMES*2];
    for (unsigned i=0;i<FRAMES*2;i++) input[i]=(i&1u)?INT16_MIN:INT16_MAX;
    for (unsigned level=0;level<4;level++) {
        set_volume(levels[level]);
        IntegralGBRuntimeAudioPlayer *p=NULL;
        assert(!integral_gb_runtime_audio_player_open(&p,120,true));
        set_volume(5); /* existing Runtime/player keeps its startup snapshot */
        played_count=0;
        integral_gb_runtime_audio_player_queue_samples(p,input,FRAMES);
        assert(played_count==FRAMES*2u && p->frames_queued==FRAMES && p->packets_queued==1);
        for (unsigned i=0;i<FRAMES*2;i++) {
            assert(played[i]==(int16_t)((int32_t)input[i]*(int32_t)levels[level]/100));
            assert(input[i]==((i&1u)?INT16_MIN:INT16_MAX));
        }
        played_count=0;
        integral_gb_runtime_audio_player_queue_samples(p,input,FRAMES);
        assert(p->frames_queued==FRAMES*2u && p->packets_queued==2);
        assert(!p->startup_queue_bytes);
        assert(SDL_GetAudioDeviceStatus(p->device)==SDL_AUDIO_PLAYING);
        integral_gb_runtime_audio_player_close(p);
    }
    set_volume(100);
    IntegralN64RuntimeMediaStream *s=integral_n64_runtime_media_stream_create(NULL,NULL);
    assert(s);char error[160];uint8_t reference[INTEGRAL_MEDIA_MAX_AUDIO_BYTES];uint32_t size=0;
    for (unsigned level=0;level<4;level++) {
        integral_n64_runtime_media_stream_set_audio_volume(s,levels[level]);
        assert(integral_n64_runtime_media_stream_send_host_pcm(s,(void*)1,input,32,48000,1,error,sizeof(error))==1);
        if (!level) {size=relayed_size;memcpy(reference,relayed,size);}
        else {assert(size==relayed_size);assert(!memcmp(reference+16,relayed+16,size-16));}
        int16_t decoded[64];
        assert(!integral_adpcm_decode_stereo(relayed+16,size-16,32,decoded,64));
        played_count=0;
        assert(!play_audio_payload(s,relayed,size,error,sizeof(error)));
        assert(played_count==64);
        for (unsigned i=0;i<64;i++) assert(played[i]==(int16_t)((int32_t)decoded[i]*(int32_t)levels[level]/100));
        assert(!memcmp(reference+16,relayed+16,size-16));
    }
    integral_n64_runtime_media_stream_destroy(s);SDL_Quit();
    puts("GB/Mobile playback gain, mute queue continuity, immutable input, Remote ADPCM gain and Host relay independence PASS");
    return 0;
}
