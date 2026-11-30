/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Test oracle linked against the Desktop SameBoy library and Link Engine. */
#include "room-host-report.h"
#include <stdlib.h>
#include <string.h>

static uint8_t *read_save(const char *path,size_t *size)
{
    FILE *f=fopen(path,"rb");if(!f)return NULL;
    fseek(f,0,SEEK_END);long n=ftell(f);rewind(f);
    if(n<0||n>0x200000){fclose(f);return NULL;}
    uint8_t *p=malloc(n?n:1);if(!p){fclose(f);return NULL;}
    *size=(size_t)n;if(fread(p,1,*size,f)!=*size){free(p);p=NULL;}
    fclose(f);return p;
}
int main(int argc,char **argv)
{
    if(argc!=8)return 2; /* ROM A/B, SAV A/B, RTC target, frames, SGB disabled */
    IntegralGBRuntimeFixedHostRuntime runtime={0};
    IntegralGBRuntimeFixedHostRuntimeConfig c={.host_rom_path=argv[1],.remote_rom_path=argv[2],
        .rtc_target_unix=strtoull(argv[5],NULL,10),.ir_off_delay_ticks=32,
        .preserve_both_audio=true,.sgb_disabled=atoi(argv[7])!=0};
    c.host_save=read_save(argv[3],&c.host_save_size);c.remote_save=read_save(argv[4],&c.remote_save_size);
    if(!c.host_save||!c.remote_save)return 3;
    int result=integral_gb_runtime_fixed_host_runtime_init(&runtime,&c);
    free(c.host_save);free(c.remote_save);if(result)return 4;
    IntegralGBRuntimeContentSha256 audio_hash[2];
    for(unsigned i=0;i<2;i++)integral_gb_runtime_content_sha256_init(&audio_hash[i]);
    for(unsigned frame=0;frame<(unsigned)atoi(argv[6]);frame++){
        if(integral_gb_runtime_fixed_host_runtime_run_frame(&runtime,frame%7==0?16:0,frame%11==0?32:0))return 5;
        for(unsigned i=0;i<2;i++){
            int16_t pcm[INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES*2];
            size_t frames=integral_gb_runtime_slot_drain_audio(i?&runtime.engine.b:&runtime.engine.a,pcm,INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES);
            integral_gb_runtime_content_sha256_update(&audio_hash[i],pcm,frames*4);
            integral_gb_runtime_secure_zero(pcm,sizeof(pcm));
        }
    }
    IntegralGBRuntimeLinkSnapshot snapshot={0};char report[2048];
    if(integral_gb_runtime_link_engine_snapshot(&runtime.engine,&snapshot)||room_host_report(&runtime,&snapshot,audio_hash,report,sizeof(report)))return 6;
    puts(report);integral_gb_runtime_link_snapshot_free(&snapshot);integral_gb_runtime_fixed_host_runtime_free(&runtime);return 0;
}
