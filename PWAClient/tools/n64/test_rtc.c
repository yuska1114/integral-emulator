/* SPDX-License-Identifier: GPL-3.0-or-later */
#include <assert.h>
#include <string.h>
#include "device/gb/mbc3_rtc.h"
#include "backends/api/clock_backend.h"
static time_t now=1800000000;
static time_t get_time(void* unused){(void)unused;return now;}
int main(void)
{
 struct clock_backend_interface clock={get_time};struct mbc3_rtc rtc;
 memset(&rtc,0,sizeof(rtc));init_mbc3_rtc(&rtc,NULL,&clock);poweron_mbc3_rtc(&rtc);rtc.last_time=now;
 rtc.regs[0]=59;rtc.regs[1]=59;rtc.regs[2]=23;rtc.regs[3]=255;
 ++now;assert(read_mbc3_rtc_regs(&rtc,0)==0);assert(rtc.regs[3]==0&&rtc.regs[4]==1);
 rtc.regs[0]=59;rtc.regs[1]=59;rtc.regs[2]=23;rtc.regs[3]=255;rtc.regs[4]=1;
 ++now;assert(read_mbc3_rtc_regs(&rtc,0)==0);assert(rtc.regs[3]==0&&rtc.regs[4]==0x80);
 write_mbc3_rtc_regs(&rtc,4,0x40);now+=1000;assert(read_mbc3_rtc_regs(&rtc,0)==0);assert(rtc.regs[4]==0x40);
 write_mbc3_rtc_regs(&rtc,4,0);now+=2;assert(read_mbc3_rtc_regs(&rtc,0)==2);
 latch_mbc3_rtc_regs(&rtc,1);now+=30;assert(read_mbc3_rtc_regs(&rtc,0)==2);
 latch_mbc3_rtc_regs(&rtc,0);assert(read_mbc3_rtc_regs(&rtc,0)==32);
 return 0;
}
