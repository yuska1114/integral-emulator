// SPDX-License-Identifier: GPL-3.0-or-later
// Fixed Host core facade. Network/media pacing is owned by RoomHost.
// start() takes ownership of four dedicated Uint8Array buffers (they detach).
import {validateInputs,wipeInputs} from './host-core-input.js';
export class RoomHostRuntime {
  constructor(){
    this.worker=new Worker(new URL('./host-worker.js',import.meta.url),{type:'module'});this.pending=new Map();this.id=0;
    this.worker.onmessage=({data})=>{const pending=this.pending.get(data.id);if(!pending)return;this.pending.delete(data.id);if(data.error)pending.reject(Object.assign(new Error(data.error.message),{code:data.error.code}));else pending.resolve(data.result);};
    this.worker.onerror=()=>this.abort(new Error('Host Workerが停止しました。'));
  }
  request(command,input,transfer=[]){
    if(!this.worker)return Promise.reject(new Error('Host Workerは終了済みです。'));
    return new Promise((resolve,reject)=>{const id=++this.id;this.pending.set(id,{resolve,reject});try{this.worker.postMessage({id,command,input},transfer);}catch(error){this.pending.delete(id);reject(error);}});
  }
  async start(input){
    try{await this.stop();validateInputs(input);return await this.request('start',input,[...input.roms,...input.saves].map(a=>a.buffer));}
    catch(error){wipeInputs(input);throw error;}
  }
  step(hostButtons=0,remoteButtons=0,rtcUnix){return this.request('step',{hostButtons,remoteButtons,rtcUnix});}
  checkpoint(rtcUnix){return this.request('checkpoint',{rtcUnix});}
  finish(rtcUnix){return this.request('finish',{rtcUnix});}
  stop(){return this.request('stop');}
  abort(error){this.worker?.terminate();this.worker=null;for(const pending of this.pending.values())pending.reject(error);this.pending.clear();}
  async close(){if(!this.worker)return;let timer;try{await Promise.race([this.stop(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Host停止の期限を超えました。')),5000);})]);}finally{clearTimeout(timer);this.abort(new Error('Host Workerを終了しました。'));}}
}
