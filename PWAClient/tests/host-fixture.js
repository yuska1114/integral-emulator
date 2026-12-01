// SPDX-License-Identifier: GPL-3.0-or-later
import {syntheticROM} from './fixture.js';
export const RTC_ORIGIN=1700000000;
export function hostInput({cgb=false,sgb=false,rtc=false,halted=false,overflow=false,ir=false}={}){
  const saves=[0,1].map(()=>{
    const sav=new Uint8Array(8192+(rtc?48:0)).fill(255);
    if(rtc){sav.fill(0,8192);sav[8192+16]=(halted?64:0)|(overflow?128:0);new DataView(sav.buffer).setBigUint64(8192+40,BigInt(RTC_ORIGIN),true);}
    return sav;
  });
  return {roms:[syntheticROM({cgb,sgb,rtc,ir,link:{byte:0xa5,internal:true,pattern:0xaa}}),syntheticROM({cgb,sgb,rtc,ir,link:{byte:0x5a,internal:false,pattern:0x55}})],saves,rtcTargetUnix:RTC_ORIGIN+90061,sgbDisabled:!sgb};
}
