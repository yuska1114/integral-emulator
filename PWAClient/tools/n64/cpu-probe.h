/* SPDX-License-Identifier: GPL-2.0-or-later
 * Read-only CPU/interrupt observations. Host-side fixed rings, no guest writes,
 * allocations, wall clocks, JS calls or per-instruction tracing.
 */
#ifndef INTEGRAL_PWA_CPU_PROBE_H
#define INTEGRAL_PWA_CPU_PROBE_H
#include <stdint.h>
enum integral_cpu_event {
 INTEGRAL_CPU_GFX_START, INTEGRAL_CPU_GFX_RETURN,
 INTEGRAL_CPU_SP_SCHEDULED, INTEGRAL_CPU_DP_SCHEDULED,
 INTEGRAL_CPU_SP_DELIVERED, INTEGRAL_CPU_DP_DELIVERED,
 INTEGRAL_CPU_SP_RAISED, INTEGRAL_CPU_DP_RAISED,
 INTEGRAL_CPU_SP_CLEARED, INTEGRAL_CPU_DP_CLEARED,
 INTEGRAL_CPU_MI_MASK, INTEGRAL_CPU_IRQ, INTEGRAL_CPU_EXCEPTION,
 INTEGRAL_CPU_TLB, INTEGRAL_CPU_QUEUE_FAILED, INTEGRAL_CPU_VI,
 INTEGRAL_CPU_SP_SIGNALLED, INTEGRAL_CPU_DP_SIGNALLED,
 INTEGRAL_CPU_EVENT_COUNT
};
enum { INTEGRAL_CPU_HEADER=14, INTEGRAL_CPU_STATE=40, INTEGRAL_CPU_RECORD=16,
 INTEGRAL_CPU_GFX_CAP=64, INTEGRAL_CPU_IRQ_CAP=64, INTEGRAL_CPU_SAMPLE_CAP=32 };
enum integral_cpu_state {
 ICS_VALID, ICS_PC, ICS_STATUS, ICS_CAUSE, ICS_EPC, ICS_BADVADDR,
 ICS_COUNT, ICS_COMPARE, ICS_MI_INTR, ICS_MI_MASK, ICS_SP_STATUS,
 ICS_SP_PC, ICS_TASK_TYPE, ICS_RSP_LOCKED, ICS_DP_STATUS, ICS_DP_START,
 ICS_DP_END, ICS_DP_CURRENT, ICS_DP_DEFERRED, ICS_VI_ORIGIN, ICS_VI_CURRENT,
 ICS_VI_STATUS, ICS_NEXT_INTERRUPT, ICS_CYCLE_COUNT, ICS_QUEUE_HEAD_TYPE,
 ICS_QUEUE_HEAD_COUNT, ICS_SP_PENDING, ICS_SP_DUE, ICS_DP_PENDING, ICS_DP_DUE,
 ICS_QUEUE_DEPTH, ICS_QUEUE_INVALID, ICS_LAST_ADDR, ICS_DELAY_SLOT,
 ICS_SP_LO, ICS_RA_LO, ICS_GP_LO, ICS_SP_HI, ICS_RA_HI, ICS_GP_HI
};
extern void integral_pwa_cpu_note(unsigned event, uint32_t argument);
extern void integral_pwa_cpu_schedule(unsigned type, uint32_t count);
extern void integral_pwa_cpu_mi(unsigned action, uint32_t mask);
extern void integral_pwa_cpu_exception(void);
extern void integral_pwa_first_tlb_begin(uint32_t address,unsigned access);
extern void integral_pwa_first_tlb_finish(void);

#ifdef INTEGRAL_CPU_PROBE_IMPLEMENTATION
#include <string.h>
#include <emscripten/emscripten.h>
#include "device/device.h"
#include "device/r4300/r4300_core.h"
#include "device/r4300/interrupt.h"
#include "integral-video-probe.h"
struct integral_cpu_probe {
 uint32_t header[INTEGRAL_CPU_HEADER];
 uint32_t counters[INTEGRAL_CPU_EVENT_COUNT];
 uint32_t state[INTEGRAL_CPU_STATE];
 uint32_t graphics[INTEGRAL_CPU_GFX_CAP][INTEGRAL_CPU_RECORD];
 uint32_t irq[INTEGRAL_CPU_IRQ_CAP][INTEGRAL_CPU_RECORD];
 uint32_t samples[INTEGRAL_CPU_SAMPLE_CAP][INTEGRAL_CPU_RECORD];
};
static struct integral_cpu_probe integral_cpu_data = {
 {1, sizeof(struct integral_cpu_probe)/4, 0, 0, 0, 0, 0,
 INTEGRAL_CPU_RECORD, INTEGRAL_CPU_GFX_CAP, INTEGRAL_CPU_IRQ_CAP,
 INTEGRAL_CPU_SAMPLE_CAP, INTEGRAL_CPU_EVENT_COUNT, INTEGRAL_CPU_STATE, INTEGRAL_CPU_HEADER}
};
static uint8_t integral_cpu_budget[INTEGRAL_CPU_EVENT_COUNT];
static void integral_cpu_state_read(uint32_t* out)
{
 struct r4300_core* cpu=&g_dev.r4300;struct cp0* cp0=&cpu->cp0;
 const uint32_t* regs=r4300_cp0_regs(cp0);
 memset(out,0,INTEGRAL_CPU_STATE*4);
 if (*r4300_pc_struct(cpu)==NULL) return;
 out[ICS_VALID]=1;out[ICS_PC]=*r4300_pc(cpu);
 out[ICS_STATUS]=regs[CP0_STATUS_REG];out[ICS_CAUSE]=regs[CP0_CAUSE_REG];
 out[ICS_EPC]=regs[CP0_EPC_REG];out[ICS_BADVADDR]=regs[CP0_BADVADDR_REG];
 out[ICS_COUNT]=regs[CP0_COUNT_REG];out[ICS_COMPARE]=regs[CP0_COMPARE_REG];
 out[ICS_MI_INTR]=g_dev.mi.regs[MI_INTR_REG];out[ICS_MI_MASK]=g_dev.mi.regs[MI_INTR_MASK_REG];
 out[ICS_SP_STATUS]=g_dev.sp.regs[SP_STATUS_REG];out[ICS_SP_PC]=g_dev.sp.regs2[SP_PC_REG];
 out[ICS_TASK_TYPE]=g_dev.sp.mem?g_dev.sp.mem[0xfc0/4]:0;out[ICS_RSP_LOCKED]=g_dev.sp.rsp_task_locked;
 out[ICS_DP_STATUS]=g_dev.dp.dpc_regs[DPC_STATUS_REG];out[ICS_DP_START]=g_dev.dp.dpc_regs[DPC_START_REG];
 out[ICS_DP_END]=g_dev.dp.dpc_regs[DPC_END_REG];out[ICS_DP_CURRENT]=g_dev.dp.dpc_regs[DPC_CURRENT_REG];
 out[ICS_DP_DEFERRED]=g_dev.dp.do_on_unfreeze;
 out[ICS_VI_ORIGIN]=g_dev.vi.regs[VI_ORIGIN_REG];out[ICS_VI_CURRENT]=g_dev.vi.regs[VI_CURRENT_REG];out[ICS_VI_STATUS]=g_dev.vi.regs[VI_STATUS_REG];
 out[ICS_NEXT_INTERRUPT]=*r4300_cp0_next_interrupt(cp0);out[ICS_CYCLE_COUNT]=(uint32_t)*r4300_cp0_cycle_count(cp0);
 out[ICS_LAST_ADDR]=cp0->last_addr;out[ICS_DELAY_SLOT]=cpu->delay_slot;
 const int64_t* gpr=r4300_regs(cpu);
 out[ICS_SP_LO]=(uint32_t)gpr[29];out[ICS_SP_HI]=(uint32_t)((uint64_t)gpr[29]>>32);
 out[ICS_RA_LO]=(uint32_t)gpr[31];out[ICS_RA_HI]=(uint32_t)((uint64_t)gpr[31]>>32);
 out[ICS_GP_LO]=(uint32_t)gpr[28];out[ICS_GP_HI]=(uint32_t)((uint64_t)gpr[28]>>32);
 /* Never follow an unvalidated/cyclic queue node while observing a failure. */
 struct node* node=cp0->q.first;uint32_t seen=0;
 for (unsigned i=0;node && i<INTERRUPT_NODES_POOL_CAPACITY;i++) {
  uintptr_t address=(uintptr_t)node,base=(uintptr_t)cp0->q.pool.nodes;
  if (address<base || address>=base+sizeof(cp0->q.pool.nodes) || (address-base)%sizeof(*node)) {out[ICS_QUEUE_INVALID]=1;break;}
  unsigned index=(unsigned)((address-base)/sizeof(*node));
  if (seen&(1u<<index)) {out[ICS_QUEUE_INVALID]=1;break;}seen|=1u<<index;
  if (i==0) {out[ICS_QUEUE_HEAD_TYPE]=node->data.type;out[ICS_QUEUE_HEAD_COUNT]=node->data.count;}
  if (node->data.type==SP_INT) {out[ICS_SP_PENDING]=1;out[ICS_SP_DUE]=node->data.count;}
  if (node->data.type==DP_INT) {out[ICS_DP_PENDING]=1;out[ICS_DP_DUE]=node->data.count;}
  ++out[ICS_QUEUE_DEPTH];node=node->next;
 }
 if(node)out[ICS_QUEUE_INVALID]=1;
}
void integral_pwa_cpu_note(unsigned event, uint32_t argument)
{
 struct integral_cpu_probe* p=&integral_cpu_data;
 if (!p->header[2] || event>=INTEGRAL_CPU_EVENT_COUNT) return;
 ++p->counters[event];
 if(event==INTEGRAL_CPU_VI) {
  memset(integral_cpu_budget,0,sizeof(integral_cpu_budget));
  if(p->counters[event]%60) return; /* One coarse PC sample per 60 emulated VIs. */
 }
 if(event==INTEGRAL_CPU_IRQ || event==INTEGRAL_CPU_EXCEPTION || event==INTEGRAL_CPU_TLB || event==INTEGRAL_CPU_MI_MASK || event==INTEGRAL_CPU_QUEUE_FAILED) {
  if(integral_cpu_budget[event]>=4) return;
  ++integral_cpu_budget[event];
 }
 uint32_t s[INTEGRAL_CPU_STATE];integral_cpu_state_read(s);
 unsigned ring=1;
 if(event==INTEGRAL_CPU_VI) ring=2;
 else if(event==INTEGRAL_CPU_GFX_START || event==INTEGRAL_CPU_GFX_RETURN || event==INTEGRAL_CPU_DP_SCHEDULED || event==INTEGRAL_CPU_DP_DELIVERED || event==INTEGRAL_CPU_DP_RAISED || event==INTEGRAL_CPU_DP_SIGNALLED || event==INTEGRAL_CPU_DP_CLEARED || (event==INTEGRAL_CPU_SP_SCHEDULED && s[ICS_TASK_TYPE]==1) || (event==INTEGRAL_CPU_IRQ && (s[ICS_MI_INTR]&s[ICS_MI_MASK]&MI_INTR_DP) && (s[ICS_CAUSE]&CP0_CAUSE_IP2))) ring=0;
 else if(event==INTEGRAL_CPU_IRQ && !(s[ICS_MI_INTR]&(MI_INTR_SP|MI_INTR_DP))) return;
 uint32_t* dst;
 if(ring==0) dst=p->graphics[(p->header[4]++)%INTEGRAL_CPU_GFX_CAP];
 else if(ring==1) dst=p->irq[(p->header[5]++)%INTEGRAL_CPU_IRQ_CAP];
 else dst=p->samples[(p->header[6]++)%INTEGRAL_CPU_SAMPLE_CAP];
 dst[0]=++p->header[3];dst[1]=event;dst[2]=argument;
 dst[3]=integral_pwa_video_words[5+INTEGRAL_VIDEO_GFX_TASK];dst[4]=integral_pwa_video_words[5+INTEGRAL_VIDEO_VI_ENTER];
 dst[5]=s[ICS_PC];dst[6]=s[ICS_STATUS];dst[7]=s[ICS_CAUSE];dst[8]=s[ICS_EPC];
 dst[9]=s[ICS_MI_INTR];dst[10]=s[ICS_MI_MASK];dst[11]=s[ICS_SP_STATUS];dst[12]=s[ICS_DP_STATUS];
 dst[13]=s[ICS_SP_DUE];dst[14]=s[ICS_DP_DUE];dst[15]=s[ICS_COUNT];
}
void integral_pwa_cpu_schedule(unsigned type, uint32_t count)
{
 if(type==SP_INT)integral_pwa_cpu_note(INTEGRAL_CPU_SP_SCHEDULED,count);
 else if(type==DP_INT)integral_pwa_cpu_note(INTEGRAL_CPU_DP_SCHEDULED,count);
}
/* action 0 = raised, 1 = signalled, 2 = cleared; called after MI bit update. */
void integral_pwa_cpu_mi(unsigned action, uint32_t mask)
{
 if(mask&MI_INTR_SP)integral_pwa_cpu_note(action==0?INTEGRAL_CPU_SP_RAISED:action==1?INTEGRAL_CPU_SP_SIGNALLED:INTEGRAL_CPU_SP_CLEARED,mask);
 if(mask&MI_INTR_DP)integral_pwa_cpu_note(action==0?INTEGRAL_CPU_DP_RAISED:action==1?INTEGRAL_CPU_DP_SIGNALLED:INTEGRAL_CPU_DP_CLEARED,mask);
}
void integral_pwa_cpu_exception(void)
{
 if (!integral_cpu_data.header[2])return;
 uint32_t cause=r4300_cp0_regs(&g_dev.r4300.cp0)[CP0_CAUSE_REG];
 integral_pwa_cpu_note((cause&CP0_CAUSE_EXCCODE_MASK)?INTEGRAL_CPU_EXCEPTION:INTEGRAL_CPU_IRQ,cause);
}
EMSCRIPTEN_KEEPALIVE unsigned integral_n64_cpu_probe_abi(void) {return 1;}
EMSCRIPTEN_KEEPALIVE void integral_n64_cpu_probe_enable(unsigned enabled) {integral_cpu_data.header[2]=!!enabled;}
EMSCRIPTEN_KEEPALIVE uintptr_t integral_n64_cpu_probe_ptr(void)
{
 if(integral_cpu_data.header[2])integral_cpu_state_read(integral_cpu_data.state);
 return (uintptr_t)&integral_cpu_data;
}
#include "integral-first-tlb-fault.h"
#endif
#endif
