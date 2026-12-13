/* SPDX-License-Identifier: GPL-2.0-or-later */
#include "device/gb/mbc3_rtc.h"
#include "backends/api/clock_backend.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static time_t utc = 1800000000;
static time_t sample(void *context) { (void)context; return utc; }
int main(void)
{
    struct mbc3_rtc rtc;
    memset(&rtc, 0, sizeof(rtc));
    struct clock_backend_interface clock = {sample};
    init_mbc3_rtc(&rtc, NULL, &clock); poweron_mbc3_rtc(&rtc);
    rtc.last_time = utc;
    rtc.regs[0] = 59; rtc.regs[1] = 59; rtc.regs[2] = 23; rtc.regs[3] = 255;
    ++utc; update_mbc3_rtc(&rtc);
    assert(rtc.regs[3] == 0 && rtc.regs[4] == 1);
    rtc.regs[0] = 59; rtc.regs[1] = 59; rtc.regs[2] = 23; rtc.regs[3] = 255;
    ++utc; update_mbc3_rtc(&rtc);
    assert(rtc.regs[3] == 0 && rtc.regs[4] == 0x80);
    write_mbc3_rtc_regs(&rtc, 4, 0x40);
    utc += 86400; update_mbc3_rtc(&rtc);
    assert(rtc.regs[0] == 0 && rtc.last_time == utc);
    write_mbc3_rtc_regs(&rtc, 4, 0);
    utc += 2; latch_mbc3_rtc_regs(&rtc, 1);
    assert(read_mbc3_rtc_regs(&rtc, 0) == 2);
    utc += 30; latch_mbc3_rtc_regs(&rtc, 0);
    assert(read_mbc3_rtc_regs(&rtc, 0) == 2); /* 0 only rearms the latch edge. */
    latch_mbc3_rtc_regs(&rtc, 1);
    assert(read_mbc3_rtc_regs(&rtc, 0) == 32);
    utc -= 10; update_mbc3_rtc(&rtc);
    assert(rtc.last_time == utc + 10 && rtc.regs[0] == 32);
    puts("N64 MBC3 RTC: UTC, day bit, overflow, HALT, latch and backward sample PASS");
    return 0;
}
