// SPDX-License-Identifier: GPL-3.0-or-later
import {fitGameCanvas} from './screen.js';
export class N64Emulator {
  constructor(surface,onError) {
    this.surface=surface;this.onError=onError;this.platform='n64';this.ready=false;this.running=false;this.selectedPlayer=0;this.slotCount=1;
    this.resizeObserver=new ResizeObserver(()=>this.fitDisplay());this.resizeObserver.observe(surface);
  }
  async prepareAudio(volume) {
    if(!this.audio || this.audio.state==='closed'){
      this.audio=new AudioContext({latencyHint:'interactive'});this.gain=this.audio.createGain();this.gain.connect(this.audio.destination);
      this.audio.onstatechange=()=>{if(this.running && this.audio.state!=='running'){this.pause();this.onError(new Error('N64の音声出力が中断されました。タップして再開してください。'));}};
    }
    this.volume=volume;this.gain.gain.value=volume;
    await this.audio.resume();
    if(this.audio.state!=='running')throw new Error('音声を有効にするため、もう一度STARTを押してください。');
  }
  async load(rom,save,transfer=[],mempak=null) {
    this.destroyRuntime();
    const frame=document.createElement('iframe');frame.className='n64-runtime';frame.title='N64画面';frame.width='640';frame.height='480';frame.allow='autoplay';frame.src=new URL('./n64-frame.html',import.meta.url).href;
    this.canvas=frame;this.surface.prepend(frame);
    try {
      await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error('N64 Runtimeの読み込みがタイムアウトしました。')),45000);frame.onload=()=>{clearTimeout(timeout);frame.contentWindow.n64Runtime?resolve():reject(new Error('N64 Runtimeを読み込めません。'));};frame.onerror=()=>{clearTimeout(timeout);reject(new Error('N64 Runtimeの通信に失敗しました。'));};});
      this.api=frame.contentWindow.n64Runtime;
      this.api.display(this.display||'pixelated');
      await this.api.load({rom,save,transfer,mempak,clock:this.clock,context:this.audio,gain:this.gain,error:error=>{this.pause();this.onError(new Error(error.message||String(error)));}});
      this.loaded={rom,transfer};this.slotCount=1+transfer.filter(Boolean).length;this.ready=true;this.fitDisplay();this.onStateChange?.();
    } catch(error){this.destroyRuntime();throw error;}
  }
  input(player,id,value){if(this.ready)this.api.input(player,id,value);}
  setDisplay(mode){this.display=mode;this.api?.display(mode);}
  status(){return this.api?.status();}
  save(index=0){if(!this.ready)throw new Error('N64の実行が開始されていません。');return this.api.save(index);}
  mempak(){return this.api.mempak();}
  async screenshot(){if(!this.ready)throw new Error('N64の画面がありません。');return this.api.screenshot();}
  async reset(){
    const {rom,transfer}=this.loaded,saves=Array.from({length:this.slotCount},(_,index)=>this.save(index)),mempak=this.mempak();let index=1;
    const attached=transfer.map(entry=>entry?{...entry,save:saves[index++]}:null);
    await this.load(rom,saves[0],attached,mempak);
  }
  pause(){this.running=false;this.api?.pause();if(this.gain)this.gain.gain.value=0;this.onStateChange?.();}
  resume(){if(!this.ready||this.running)return;this.gain.gain.value=this.volume;this.api.resume();this.running=true;this.onStateChange?.();}
  fitDisplay(){if(this.canvas){fitGameCanvas(this.canvas);const frame=this.surface.parentElement.getBoundingClientRect(),display=this.canvas.getBoundingClientRect();this.surface.parentElement.style.setProperty('--n64-controls-top',`${display.bottom-frame.top+4}px`);this.onGeometry?.();}}
  destroyRuntime(){this.pause();this.api?.close();this.api=null;this.canvas?.remove();this.canvas=null;this.loaded=null;this.ready=false;}
  close(){this.destroyRuntime();this.audio?.close().catch(()=>{});this.audio=null;}
}
