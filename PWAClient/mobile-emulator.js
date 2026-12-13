// SPDX-License-Identifier: GPL-3.0-or-later
import {Emulator} from './emulator.js';
export class MobileEmulator extends Emulator {
  async initialize(){if(!this.initializing)this.initializing=import('./runtime/mobile.js').then(({default:createMobile})=>createMobile()).then(module=>{this.module=module;});await this.initializing;}
  loadMobile(rom,save,contract){
    this.close({keepAudio:true});
    try{
      super.load(rom,save);const fs=this.module.FS;fs.mkdir('/mobile');
      const lines=['schema=2',`adapter=${contract.adapter_id}`,`package=${contract.package_id}`,`release=${contract.release_id}`,`package_digest=${contract.package_digest}`,`runtime_capability=${contract.runtime_capability_version}`,`artifact_count=${contract.artifacts.length}`];
      contract.artifacts.forEach((a,i)=>{const path=`/mobile/a${i}.bin`;fs.writeFile(path,a.bytes);lines.push(`artifact.${i}.role=${a.role}`,`artifact.${i}.content_id=${a.content_id}`,`artifact.${i}.path=${path}`,`artifact.${i}.size=${a.size}`,`artifact.${i}.sha256=${a.sha256}`);a.bytes.fill(0);});
      fs.writeFile('/mobile/session.manifest',lines.join('\n')+'\n');
      const result=this.withBuffer(new TextEncoder().encode('/mobile/session.manifest\0'),p=>this.module._integral_mobile_configure(p));
      if(result!==0)throw new Error('Mobile配信契約を読み込めません。'+this.module.UTF8ToString(this.module._integral_mobile_error()));
      this.assertHealthy();return this.save();
    }catch(error){this.close();throw error;}
  }
  assertHealthy(){if(this.module?._integral_mobile_errors()){const error=new Error('モバイルアダプタの処理でエラーが発生しました。SAVは反映せず終了してください。');error.mobileRuntimeError=true;throw error;}}
  step(mask){try{const ms=this.module._integral_mobile_frame(mask);this.assertHealthy();return ms;}catch(error){error.mobileRuntimeError=true;throw error;}}
  stats(){return JSON.parse(this.module.UTF8ToString(this.module._integral_mobile_stats()));}
  reset(){this.pause();this.updateClock();this.assertHealthy();if(this.module._integral_mobile_reset()!==0)throw new Error('Mobileをリセットできません。');this.audioPhase=0;this.lastSpeed=undefined;this.updateGeometry();this.context.clearRect(0,0,this.canvas.width,this.canvas.height);}
  close({keepAudio=false}={}){
    this.pause();if(!keepAudio)this.destroyAudio();this.module?._integral_mobile_close();
    const fs=this.module?.FS;if(fs){try{for(const n of fs.readdir('/mobile'))if(n!=='.'&&n!=='..'){const p='/mobile/'+n,size=fs.stat(p).size;fs.writeFile(p,new Uint8Array(size));fs.unlink(p);}fs.rmdir('/mobile');}catch{}}
    this.ready=false;this.slotCount=1;this.selectedPlayer=0;
  }
}
