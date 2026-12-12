/* SPDX-License-Identifier: GPL-3.0-or-later */
#include "gb_runtime_fixed_host_runtime.h"
#include "room-host-report.h"
#include "room-host-boot.h"
#include <emscripten.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>
#include <unistd.h>

static IntegralGBRuntimeFixedHostRuntime runtime;
static IntegralGBRuntimeLinkSnapshot snapshot;
static IntegralGBRuntimeContentSha256 audio_hash[2];
static uint8_t rgba[2][256*224*4];
static int16_t pcm[2][INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES*2];
static unsigned audio_frames[2];
static char report[2048];
static int phase;
static const char *rom_paths[]={"/room-host-a.gb","/room-host-b.gb"};

/* The only platform shim: used for presentation bookkeeping, not GB/RTC sync. */
uint64_t integral_gb_runtime_now_us(void) { return (uint64_t)(emscripten_get_now()*1000.0); }

static void clear_snapshot(void)
{
    uint8_t *buffers[]={snapshot.state_a,snapshot.state_b,snapshot.battery_a,snapshot.battery_b};
    size_t sizes[]={snapshot.state_a_size,snapshot.state_b_size,snapshot.battery_a_size,snapshot.battery_b_size};
    for(unsigned i=0;i<4;i++)if(buffers[i])integral_gb_runtime_secure_zero(buffers[i],sizes[i]);
    integral_gb_runtime_link_snapshot_free(&snapshot);
}
static void remove_rom(const char *path)
{
    FILE *f=fopen(path,"r+b");
    if(f) { uint8_t zero[4096]={0};fseek(f,0,SEEK_END);long left=ftell(f);rewind(f);
        while(left>0){size_t n=left>4096?4096:(size_t)left;if(fwrite(zero,1,n,f)!=n)break;left-=(long)n;}fclose(f); }
    unlink(path);
}
void room_host_stop(void)
{
    clear_snapshot();integral_gb_runtime_fixed_host_runtime_free(&runtime);
    integral_gb_runtime_secure_zero(pcm,sizeof(pcm));integral_gb_runtime_secure_zero(rgba,sizeof(rgba));
    integral_gb_runtime_secure_zero(audio_hash,sizeof(audio_hash));memset(audio_frames,0,sizeof(audio_frames));
    integral_gb_runtime_secure_zero(report,sizeof(report));phase=0;
    for(unsigned i=0;i<2;i++)remove_rom(rom_paths[i]);
}
static int write_bytes(const char *path,const uint8_t *data,size_t size)
{
    FILE *f=fopen(path,"wb");if(!f)return -1;
    int result=fwrite(data,1,size,f)==size?0:-1;if(fclose(f))result=-1;return result;
}
int room_host_start(const uint8_t *a,unsigned na,const uint8_t *b,unsigned nb,
    uint8_t *sa,unsigned nsa,uint8_t *sb,unsigned nsb,double target,unsigned ir,unsigned disable_sgb)
{
    room_host_stop();int result=-1;
    if(!a||!b||na<0x150||nb<0x150||na>0x800000||nb>0x800000||nsa>0x200000||nsb>0x200000||
        (nsa&&!sa)||(nsb&&!sb)||!(target>=1&&target<=4294967295.0)||target!=(double)(uint64_t)target||ir>256||disable_sgb>1)goto done;
    if(write_bytes(rom_paths[0],a,na)||write_bytes(rom_paths[1],b,nb))goto done;
    if(write_bytes("/room-host-boot.bin",sgb2_boot,sizeof(sgb2_boot)) ||
       setenv("INTEGRAL_EMULATOR_GB_RUNTIME_SGB2_BOOT_ROM","/room-host-boot.bin",1))goto done;
    for(unsigned i=0;i<2;i++) {
        int status=integral_gb_runtime_link_save_preflight(rom_paths[i],i?nsb:nsa);
        if(status!=INTEGRAL_GB_RUNTIME_LINK_SAVE_PREFLIGHT_OK){result=-10-status;goto done;}
    }
    IntegralGBRuntimeFixedHostRuntimeConfig config={.host_rom_path=rom_paths[0],.remote_rom_path=rom_paths[1],
        .host_save=sa,.host_save_size=nsa,.remote_save=sb,.remote_save_size=nsb,
        .rtc_target_unix=(uint64_t)target,.ir_off_delay_ticks=ir,.sgb_disabled=disable_sgb,.preserve_both_audio=true};
    if(integral_gb_runtime_fixed_host_runtime_init(&runtime,&config))goto done;
    integral_gb_runtime_content_sha256_init(&audio_hash[0]);integral_gb_runtime_content_sha256_init(&audio_hash[1]);
    runtime.clock.initialized=false;
    phase=1;result=0;
 done:
    if(sa&&nsa)integral_gb_runtime_secure_zero(sa,nsa);if(sb&&nsb)integral_gb_runtime_secure_zero(sb,nsb);
    for(unsigned i=0;i<2;i++)remove_rom(rom_paths[i]);
    if(result)room_host_stop();return result;
}
int room_host_set_time(double utc)
{
    if (phase!=1 || !isfinite(utc) || utc<852076800.0 || utc>9007199254740991.0/1000000.0) return -1;
    return integral_gb_runtime_link_engine_set_time(&runtime.engine,(uint64_t)utc);
}
int room_host_step(unsigned host,unsigned remote)
{
    if(phase!=1||host>255||remote>255)return -1;
    if(integral_gb_runtime_fixed_host_runtime_run_frame(&runtime,(uint8_t)host,(uint8_t)remote)){room_host_stop();return -1;}
    IntegralGBRuntimeSlot *slots[]={&runtime.engine.a,&runtime.engine.b};
    for(unsigned i=0;i<2;i++) {
        room_host_rgba(slots[i],rgba[i]);
        audio_frames[i]=integral_gb_runtime_slot_drain_audio(slots[i],pcm[i],INTEGRAL_GB_RUNTIME_AUDIO_MAX_FRAMES);
        integral_gb_runtime_content_sha256_update(&audio_hash[i],pcm[i],audio_frames[i]*4);
    }
    return 0;
}
unsigned room_host_phase(void){return phase;}
double room_host_frame(void){return (double)runtime.engine.logical_frame;}
double room_host_frame_ms(void){return runtime.initialized?1000.0/GB_get_usual_frame_rate(runtime.engine.a.gb):0;}
unsigned room_host_width(unsigned role){return runtime.initialized&&role<2?integral_gb_runtime_slot_screen_width(role?&runtime.engine.b:&runtime.engine.a):0;}
unsigned room_host_height(unsigned role){return runtime.initialized&&role<2?integral_gb_runtime_slot_screen_height(role?&runtime.engine.b:&runtime.engine.a):0;}
unsigned room_host_suppressed(unsigned role){return !runtime.initialized||role>1||integral_gb_runtime_slot_presentation_suppressed(role?&runtime.engine.b:&runtime.engine.a);}
const uint8_t *room_host_pixels(unsigned role){return role<2?rgba[role]:NULL;}
const int16_t *room_host_audio(unsigned role){return role<2?pcm[role]:NULL;}
unsigned room_host_audio_frames(unsigned role){return role<2?audio_frames[role]:0;}
int room_host_checkpoint(unsigned finish)
{
    if(phase!=1||finish>1||(finish&&runtime.engine.logical_frame==0))return -1;
    clear_snapshot();if(integral_gb_runtime_link_engine_snapshot(&runtime.engine,&snapshot))return -1;
    if(room_host_report(&runtime,&snapshot,audio_hash,report,sizeof(report))){clear_snapshot();return -1;}
    if(finish)phase=2;else clear_snapshot();return 0;
}
const char *room_host_report_json(void){return report;}
const uint8_t *room_host_candidate(unsigned role){return phase==2&&role<2?(role?snapshot.battery_b:snapshot.battery_a):NULL;}
unsigned room_host_candidate_size(unsigned role){return phase==2&&role<2?(role?snapshot.battery_b_size:snapshot.battery_a_size):0;}
