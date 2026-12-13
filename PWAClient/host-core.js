// SPDX-License-Identifier: GPL-3.0-or-later
// Stage 1 core API. No Server, storage, Relay or UI dependencies.
import createRoomHost from './runtime/room-host.js';
export const HOST_CORE_ABI='integral-pwa-fixed-host-core-v1';
export const HOST_RUNTIME_BUILD='integral-gb-runtime-fixed-host-utc-v1';
import {validateInputs,wipeInputs} from './host-core-input.js';
export class HostCore {
  constructor(module){this.module=module;}
  static async create(options={}){return new HostCore(await createRoomHost(options));}
  start(input){
    this.stop();const m=this.module,pointers=[];
    try{
      validateInputs(input);
      for(const data of [...input.roms,...input.saves]){const p=m._malloc(Math.max(1,data.length));if(!p)throw new Error('Hostメモリーを確保できません。');pointers.push(p);m.HEAPU8.set(data,p);}
      const [a,b,sa,sb]=pointers;
      const code=m._room_host_start(a,input.roms[0].length,b,input.roms[1].length,sa,input.saves[0].length,sb,input.saves[1].length,input.rtcTargetUnix,input.irOffDelayTicks??32,Number(input.sgbDisabled??false));
      if(code!==0)throw Object.assign(new Error(code===-11?'RTCを含むSAVが必要です。':code===-12?'RTC SAV形式に対応していません。':'Fixed Host coreを初期化できません。'),{code});
      this.rtcUnix=input.rtcTargetUnix;
      return this.checkpoint();
    }catch(error){this.stop();throw error;}
    finally{
      for(const [i,p] of pointers.entries()){const data=[...input.roms,...input.saves][i];m.HEAPU8.fill(0,p,p+data.length);m._free(p);}
      wipeInputs(input);
    }
  }
  updateClock(utc=this.rtcUnix){
    if(!Number.isSafeInteger(utc)||this.module._room_host_set_time(utc)!==0)throw new Error('HostのRTC時刻入力が不正です。');
    this.rtcUnix=utc;
  }
  step(hostButtons=0,remoteButtons=0,utc=this.rtcUnix){
    this.updateClock(utc);
    const m=this.module;
    try{
      if(!Number.isInteger(hostButtons)||hostButtons<0||hostButtons>255||!Number.isInteger(remoteButtons)||remoteButtons<0||remoteButtons>255||m._room_host_step(hostButtons,remoteButtons)!==0)throw new Error('Host coreのフレーム実行に失敗しました。');
      const screens=[],audio=[];
      for(let role=0;role<2;role++){
        const width=m._room_host_width(role),height=m._room_host_height(role),p=m._room_host_pixels(role);
        screens.push({width,height,suppressed:Boolean(m._room_host_suppressed(role)),pixels:m.HEAPU8.slice(p,p+width*height*4)});
        const count=m._room_host_audio_frames(role),start=m._room_host_audio(role)>>1;
        audio.push(m.HEAP16.slice(start,start+count*2));
      }
      return {frame:m._room_host_frame(),frameMs:m._room_host_frame_ms(),sampleRate:48000,screens,audio};
    }catch(error){this.stop();throw error;}
  }
  checkpoint(utc=this.rtcUnix){
    this.updateClock(utc);
    if(this.module._room_host_checkpoint(0)!==0)throw new Error('Host状態を取得できません。');
    return JSON.parse(this.module.UTF8ToString(this.module._room_host_report_json()));
  }
  finish(utc=this.rtcUnix){
    this.updateClock(utc);
    const m=this.module;
    try{
      if(m._room_host_checkpoint(1)!==0)throw new Error('Host終了候補を作成できません。');
      const report=JSON.parse(m.UTF8ToString(m._room_host_report_json()));
      const candidates=[0,1].map(role=>{const size=m._room_host_candidate_size(role),p=m._room_host_candidate(role);if(size>0x200000||(size&&!p))throw new Error('終了SAVのサイズが不正です。');return m.HEAPU8.slice(p,p+size);});
      return {report,candidates};
    }finally{this.stop();}
  }
  stop(){this.module._room_host_stop();}
}
