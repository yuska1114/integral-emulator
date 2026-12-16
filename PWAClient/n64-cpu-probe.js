// SPDX-License-Identifier: GPL-3.0-or-later
export const CPU_EVENTS=['gfxStart','gfxReturn','spScheduled','dpScheduled','spDelivered','dpDelivered','spRaised','dpRaised','spCleared','dpCleared','miMaskWrites','cpuInterruptAccepted','cpuOtherException','tlbException','queueAllocationFailed','viTicks','spSignalled','dpSignalled'];
export const CPU_STATE=['valid','pc','status','cause','epc','badVAddr','count','compare','miIntr','miMask','spStatus','spPC','taskType','rspLocked','dpStatus','dpStart','dpEnd','dpCurrent','dpDeferred','viOrigin','viCurrent','viStatus','nextInterrupt','cycleCount','queueHeadType','queueHeadCount','spPending','spDue','dpPending','dpDue','queueDepth','queueInvalid','lastAddr','delaySlot','spLo','raLo','gpLo','spHi','raHi','gpHi'];
export const CPU_RECORD=['seq','kind','argument','gfxTask','vi','pc','status','cause','epc','miIntr','miMask','spStatus','dpStatus','spDue','dpDue','count'];
const HEADER=14,CAPACITIES=[64,64,32],WORDS=HEADER+CPU_EVENTS.length+CPU_STATE.length+CAPACITIES.reduce((a,b)=>a+b)*CPU_RECORD.length;
const GPR_NAMES=['zero','at','v0','v1','a0','a1','a2','a3','t0','t1','t2','t3','t4','t5','t6','t7','s0','s1','s2','s3','s4','s5','s6','s7','t8','t9','k0','k1','gp','sp','s8','ra'];
export function readFirstTlbFault(module){
  if(module?._integral_n64_first_tlb_abi?.()!==1)return {available:false,reason:'native first TLB fault ABI unavailable'};
  try{
    const pointer=module._integral_n64_first_tlb_ptr(),heap=module.HEAPU8,words=210;
    if(!Number.isSafeInteger(pointer)||pointer<=0||pointer%4||pointer+words*4>heap.byteLength)throw new Error('native first TLB fault bounds');
    const view=new DataView(heap.buffer,heap.byteOffset+pointer,words*4),word=i=>view.getUint32(i*4,true);
    if(word(0)!==1||word(1)!==words||word(11)!==9)throw new Error('native first TLB fault layout');
    if(!word(3))return {available:true,abi:1,captured:false,claimed:!!word(2)};
    const state=base=>Object.fromEntries(CPU_STATE.map((name,i)=>[name,name==='cycleCount'?view.getInt32((base+i)*4,true):word(base+i)]));
    const gpr=GPR_NAMES.map((name,index)=>({name,index,lo:word(92+index*2),hi:word(93+index*2)}));
    const instructionWindows=['entryPC','adjustedEPC'].map((role,j)=>({role,words:Array.from({length:9},(_,i)=>{const base=156+j*27+i*3;return {address:word(base),available:!!word(base+1),word:word(base+1)?word(base+2):null};})}));
    return {available:true,abi:1,captured:true,complete:!!word(4),accessMode:word(5),access:['read','write','instruction-fetch'][word(5)]||'unknown',address:word(6),gfxTask:word(7),vi:word(8),traceSequenceBefore:word(9),ordinal:word(10),incoming:state(12),vectorEntry:state(52),gpr,instructionWindows,writeOnce:true};
  }catch(error){return {available:false,reason:error.message};}
}
export function readCpuProbe(module){
  if(module?._integral_n64_cpu_probe_abi?.()!==1)return {available:false,reason:'native CPU probe ABI unavailable'};
  try{
    const pointer=module._integral_n64_cpu_probe_ptr(),heap=module.HEAPU8;
    if(!Number.isSafeInteger(pointer)||pointer<=0||pointer%4||pointer+WORDS*4>heap.byteLength)throw new Error('native CPU probe bounds');
    const view=new DataView(heap.buffer,heap.byteOffset+pointer,WORDS*4),word=i=>view.getUint32(i*4,true);
    for(const [i,expected] of [[0,1],[1,WORDS],[7,CPU_RECORD.length],[8,64],[9,64],[10,32],[11,CPU_EVENTS.length],[12,CPU_STATE.length],[13,HEADER]])if(word(i)!==expected)throw new Error('native CPU probe layout');
    const counters=Object.fromEntries(CPU_EVENTS.map((name,i)=>[name,word(HEADER+i)]));
    const stateBase=HEADER+CPU_EVENTS.length;
    const state=Object.fromEntries(CPU_STATE.map((name,i)=>[name,name==='cycleCount'?view.getInt32((stateBase+i)*4,true):word(stateBase+i)]));
    const history={};let base=stateBase+CPU_STATE.length;
    for(const [i,name] of ['graphics','irq','samples'].entries()){
      const capacity=CAPACITIES[i],written=word(4+i),length=Math.min(written,capacity),start=written<capacity?0:written%capacity;
      const events=Array.from({length},(_,j)=>{
        const address=base+((start+j)%capacity)*CPU_RECORD.length;
        return Object.fromEntries(CPU_RECORD.map((key,k)=>[key,key==='kind'?(CPU_EVENTS[word(address+k)]||'unknown'):word(address+k)]));
      });
      history[name]={written,capacity,events};base+=capacity*CPU_RECORD.length;
    }
    return {available:true,abi:1,enabled:!!word(2),sequence:word(3),counters,state,history,firstTlbFault:readFirstTlbFault(module),pcSampleIntervalVIs:60,guestRAMDumpIncluded:false,historyPolicy:{selectedEventBudgetPerKindPerVI:4,irqHistory:'SP/DP pending only; accepted IRQ with enabled DP pending is retained in graphics',taskAssociation:'taskType is current DMEM, not a completion-to-task identifier'}};
  }catch(error){return {available:false,reason:error.message};}
}
// Bounded supervisor view: no histories, instruction windows, or guest memory reads.
export function readCpuHealth(module){
 try{
  if(module?._integral_n64_cpu_probe_abi?.()!==1)return {available:false};
  const pointer=module._integral_n64_cpu_probe_ptr(),heap=module.HEAPU8;
  if(!Number.isSafeInteger(pointer)||pointer<=0||pointer%4||pointer+WORDS*4>heap.byteLength)throw Error('CPU health bounds');
  const view=new DataView(heap.buffer,heap.byteOffset+pointer,WORDS*4),word=i=>view.getUint32(i*4,true);
  for(const [i,v] of [[0,1],[1,WORDS],[11,CPU_EVENTS.length],[12,CPU_STATE.length],[13,HEADER]])if(word(i)!==v)throw Error('CPU health layout');
  const counter=name=>word(HEADER+CPU_EVENTS.indexOf(name)),state=name=>word(HEADER+CPU_EVENTS.length+CPU_STATE.indexOf(name));
  return {available:true,enabled:!!word(2),tlbExceptions:counter('tlbException'),otherExceptions:counter('cpuOtherException'),viTicks:counter('viTicks'),pc:state('pc'),badVAddr:state('badVAddr'),queueInvalid:state('queueInvalid')};
 }catch(error){return {available:false,reason:error.message};}
}
export class CpuHistoryTracker {
  constructor(){this.written={};}
  update(cpu,{fullHistory=false}={}){
    if(!cpu?.available)return cpu;
    const history={};
    for(const [name,ring] of Object.entries(cpu.history)){
      const last=this.written[name],count=last===undefined?ring.written:(ring.written-last)>>>0;
      const events=fullHistory?ring.events:count?ring.events.slice(-Math.min(count,ring.events.length)):[];
      history[name]={written:ring.written,capacity:ring.capacity,overwrittenSinceLast:Math.max(0,count-ring.capacity),fullRetainedHistory:fullHistory,events};
      this.written[name]=ring.written;
    }
    return {...cpu,history};
  }
}
