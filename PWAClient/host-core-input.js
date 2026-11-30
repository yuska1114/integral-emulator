// SPDX-License-Identifier: GPL-3.0-or-later
export function wipeInputs(input){
  for(const group of [input?.roms,input?.saves])if(Array.isArray(group))for(const data of group){
    if(data instanceof Uint8Array && data.buffer instanceof ArrayBuffer)try{data.fill(0);}catch{}
  }
}
export function validateInputs(input){
  if(!input||!Array.isArray(input.roms)||!Array.isArray(input.saves)||input.roms.length!==2||input.saves.length!==2)throw new Error('HostにはROMとSAVがそれぞれ2件必要です。');
  const arrays=[...input.roms,...input.saves];
  for(const [i,data] of arrays.entries()){
    if(!(data instanceof Uint8Array)||!(data.buffer instanceof ArrayBuffer)||data.byteOffset!==0||data.byteLength!==data.buffer.byteLength||data.length>(i<2?0x800000:0x200000)||(i<2&&data.length<0x150))throw new Error('Hostの入力はサイズ制限内の専用Uint8Arrayにしてください。');
  }
  if(new Set(arrays.map(a=>a.buffer)).size!==4)throw new Error('各ROM/SAVには別々のバッファが必要です。');
  if(!Number.isSafeInteger(input.rtcTargetUnix)||input.rtcTargetUnix<1||input.rtcTargetUnix>0xffffffff)throw new Error('RTC targetが不正です。');
  if(input.irOffDelayTicks!==undefined&&(!Number.isInteger(input.irOffDelayTicks)||input.irOffDelayTicks<0||input.irOffDelayTicks>256))throw new Error('IRの遅延値が不正です。');
  if(input.sgbDisabled!==undefined&&typeof input.sgbDisabled!=='boolean')throw new Error('SGB設定が不正です。');
}
