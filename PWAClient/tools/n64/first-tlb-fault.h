/* SPDX-License-Identifier: GPL-2.0-or-later
 * Included after cpu-probe.h implementation. First fault only, never a ring.
 * Reads code words only from direct RDRAM aliases; never invokes MMIO or TLB.
 */
#ifndef INTEGRAL_FIRST_TLB_FAULT_H
#define INTEGRAL_FIRST_TLB_FAULT_H
enum { INTEGRAL_TLB_HEADER=12, INTEGRAL_TLB_CODE_WORDS=9 };
struct integral_first_tlb_fault {
 uint32_t header[INTEGRAL_TLB_HEADER];
 uint32_t incoming[INTEGRAL_CPU_STATE];
 uint32_t vector_entry[INTEGRAL_CPU_STATE];
 uint32_t gpr[32][2];
 uint32_t entry_code[INTEGRAL_TLB_CODE_WORDS][3];
 uint32_t epc_code[INTEGRAL_TLB_CODE_WORDS][3];
};
/* ABI, words, claimed, incoming complete, vector complete, access mode,
 * address, gfx task, VI, trace sequence before fault, ordinal, code words. */
static struct integral_first_tlb_fault integral_first_tlb = {
 {1,sizeof(struct integral_first_tlb_fault)/4,0,0,0,0,0,0,0,0,0,INTEGRAL_TLB_CODE_WORDS}
};
static void integral_tlb_code_window(uint32_t center,uint32_t out[INTEGRAL_TLB_CODE_WORDS][3])
{
 uint32_t base=(center&~3u)-4*4;
 for(unsigned i=0;i<INTEGRAL_TLB_CODE_WORDS;i++) {
  uint32_t address=base+i*4,physical=address&0x1fffffff;
  out[i][0]=address;
  if(address>=0x80000000u && address<0xc0000000u && g_dev.rdram.dram && g_dev.rdram.dram_size>=4 && physical<=g_dev.rdram.dram_size-4) {
   out[i][1]=1;
   /* Mupen keeps RDRAM words in host word order. No guest memory helper. */
   memcpy(&out[i][2],(const uint8_t*)g_dev.rdram.dram+physical,4);
  }
 }
}
void integral_pwa_first_tlb_begin(uint32_t address,unsigned access)
{
 struct integral_first_tlb_fault* p=&integral_first_tlb;
 if(!integral_cpu_data.header[2] || p->header[2])return;
 p->header[2]=1; /* Claim before reads; later exceptions cannot replace it. */
 p->header[5]=access;p->header[6]=address;
 p->header[7]=integral_pwa_video_words[5+INTEGRAL_VIDEO_GFX_TASK];
 p->header[8]=integral_pwa_video_words[5+INTEGRAL_VIDEO_VI_ENTER];
 p->header[9]=integral_cpu_data.header[3];
 p->header[10]=integral_cpu_data.counters[INTEGRAL_CPU_TLB]+1;
 integral_cpu_state_read(p->incoming);
 const int64_t* regs=r4300_regs(&g_dev.r4300);
 for(unsigned i=0;i<32;i++) {p->gpr[i][0]=(uint32_t)regs[i];p->gpr[i][1]=(uint32_t)((uint64_t)regs[i]>>32);}
 integral_tlb_code_window(p->incoming[ICS_PC],p->entry_code);
 p->header[3]=1;
}
void integral_pwa_first_tlb_finish(void)
{
 struct integral_first_tlb_fault* p=&integral_first_tlb;
 if(!p->header[3] || p->header[4])return;
 integral_cpu_state_read(p->vector_entry);
 integral_tlb_code_window(p->vector_entry[ICS_EPC],p->epc_code);
 p->header[4]=1;
}
EMSCRIPTEN_KEEPALIVE unsigned integral_n64_first_tlb_abi(void) {return 1;}
EMSCRIPTEN_KEEPALIVE uintptr_t integral_n64_first_tlb_ptr(void) {return (uintptr_t)&integral_first_tlb;}
#endif
