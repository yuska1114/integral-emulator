/* SPDX-License-Identifier: GPL-2.0-or-later
 * PWA product ABI: native cartridge/Transfer Pak batteries. Optional video
 * counters are implemented separately in integral-video-probe.h.
 * Included by the pinned libretro.c. N64 native .sav bytes keep Mupen byte order.
 */
#include <emscripten/emscripten.h>
#include "device/device.h"
#include "backends/api/storage_backend.h"
#include "backends/api/clock_backend.h"
#include "device/gb/gb_cart.h"
#include "device/gb/mbc3_rtc.h"
#include "libretro_memory.h"
static unsigned char integral_pwa_rtc_bytes[48];
static char* integral_pwa_path(unsigned id, const char* extension)
{
 char path[64]; if(id>=4)return NULL;
 snprintf(path,sizeof(path),"/transfer/slot%u.%s",id+1,extension);
 FILE* file=fopen(path,"rb");if(!file)return NULL;fclose(file);return strdup(path);
}
char* integral_pwa_transfer_rom(unsigned id) { return integral_pwa_path(id,"gb"); }
char* integral_pwa_transfer_ram(unsigned id) { return integral_pwa_path(id,"sav"); }
static void integral_pwa_read_prefix(const char* path, unsigned char* target, size_t size)
{
 FILE* file=fopen(path,"rb");if(file){(void)fread(target,1,size,file);fclose(file);}
}
static void integral_pwa_seed_battery(void)
{
 integral_pwa_read_prefix("/saves/cartridge.sav",saved_memory.eeprom,sizeof(saved_memory.eeprom));
 integral_pwa_read_prefix("/saves/cartridge.sav",saved_memory.sram,sizeof(saved_memory.sram));
 integral_pwa_read_prefix("/saves/cartridge.sav",saved_memory.flashram,sizeof(saved_memory.flashram));
 integral_pwa_read_prefix("/saves/mempak.bin",saved_memory.mempack,sizeof(saved_memory.mempack));
}
static void integral_pwa_enable_transfer(void)
{
 for(unsigned i=0;i<4;i++){char* name=integral_pwa_transfer_rom(i);if(name){ROM_SETTINGS.transferpak=1;free(name);}}
}
void integral_pwa_poweron_rtc(struct gb_cart* cart)
{
 struct mbc3_rtc* rtc=&cart->rtc;
 /* The battery clock survives powering a Transfer Pak off and back on. */
 if(rtc->last_time){rtc->latch=0;return;}
 poweron_mbc3_rtc(rtc);
 unsigned id=(unsigned)(cart-g_dev.gb_carts);char* path=integral_pwa_path(id,"rtc");
 unsigned char bytes[48]={0};if(path){integral_pwa_read_prefix(path,bytes,sizeof(bytes));free(path);}
 for(unsigned i=0;i<5;i++){rtc->regs[i]=bytes[i*4];rtc->latched_regs[i]=bytes[20+i*4];}
 uint64_t last=0;for(unsigned i=0;i<8;i++)last|=(uint64_t)bytes[40+i]<<(i*8);
 rtc->last_time=last?(time_t)last:rtc->iclock->get_time(rtc->clock);
}
EMSCRIPTEN_KEEPALIVE unsigned integral_n64_abi(void) { return 1; }
EMSCRIPTEN_KEEPALIVE unsigned integral_n64_cart_type(void) { return ROM_SETTINGS.savetype; }
EMSCRIPTEN_KEEPALIVE unsigned integral_n64_cart_size(void)
{
 switch(ROM_SETTINGS.savetype){case 0:return 512;case 1:return 2048;case 2:return SRAM_SIZE;case 3:return FLASHRAM_SIZE;default:return 0;}
}
EMSCRIPTEN_KEEPALIVE uintptr_t integral_n64_cart_ptr(void)
{
 switch(ROM_SETTINGS.savetype){case 0:case 1:return (uintptr_t)saved_memory.eeprom;case 2:return (uintptr_t)saved_memory.sram;case 3:return (uintptr_t)saved_memory.flashram;default:return 0;}
}
EMSCRIPTEN_KEEPALIVE uintptr_t integral_n64_mempak_ptr(void) { return (uintptr_t)saved_memory.mempack; }
EMSCRIPTEN_KEEPALIVE unsigned integral_n64_tp_ready(unsigned id)
{
 return id<4 && g_dev.gb_carts[id].read_gb_cart && g_dev.transferpaks[id].gb_cart==&g_dev.gb_carts[id];
}
EMSCRIPTEN_KEEPALIVE unsigned integral_n64_tp_size(unsigned id)
{
 if(id>=4)return 0;struct gb_cart* c=&g_dev.gb_carts[id];return c->iram_storage?c->iram_storage->size(c->ram_storage):0;
}
EMSCRIPTEN_KEEPALIVE uintptr_t integral_n64_tp_ptr(unsigned id)
{
 if(id>=4)return 0;struct gb_cart* c=&g_dev.gb_carts[id];return c->iram_storage?(uintptr_t)c->iram_storage->data(c->ram_storage):0;
}
EMSCRIPTEN_KEEPALIVE uintptr_t integral_n64_tp_rtc(unsigned id)
{
 if(id>=4)return 0;struct mbc3_rtc* rtc=&g_dev.gb_carts[id].rtc;
 if(!rtc->iclock)return 0;
 /* Update without changing the game's latch state. */
 unsigned latch=rtc->latch;rtc->latch=0;(void)read_mbc3_rtc_regs(rtc,0);rtc->latch=latch;
 memset(integral_pwa_rtc_bytes,0,48);
 for(unsigned i=0;i<5;i++){integral_pwa_rtc_bytes[i*4]=rtc->regs[i];integral_pwa_rtc_bytes[20+i*4]=rtc->latched_regs[i];}
 uint64_t last=(uint64_t)rtc->last_time;for(unsigned i=0;i<8;i++)integral_pwa_rtc_bytes[40+i]=(unsigned char)(last>>(8*i));
 return (uintptr_t)integral_pwa_rtc_bytes;
}
EMSCRIPTEN_KEEPALIVE void integral_n64_clear_audio(void)
{
 EM_ASM({if(typeof RWA!=="undefined")RWA.endTime=0;});
}
