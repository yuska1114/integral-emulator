// SPDX-License-Identifier: GPL-3.0-or-later
import {TYPES,view,h264Config,fixedHostDecoderConfig} from './room-protocol.js';
let encoderProbe;

// Convert WebCodecs avcC to the deployed raw SPS/PPS CONFIG; never change wire ABI.
export function encoderConfig(description,width,height){
  const b=ArrayBuffer.isView(description)?new Uint8Array(description.buffer,description.byteOffset,description.byteLength):new Uint8Array(description),v=view(b);let pos=6;
  if(b.length<7||b[0]!==1||b[1]!==66||(b[4]&3)!==3||(b[5]&31)!==1)throw new Error('ROOMには4-byte AVCCのBaseline H.264が必要です。');
  const take=()=>{if(pos+2>b.length)throw new Error('avcCが途中で切れています。');const n=v.getUint16(pos);pos+=2;if(!n||pos+n>b.length)throw new Error('avcC NALが不正です。');const nal=b.slice(pos,pos+n);pos+=n;return nal;};
  const sps=take();if(pos>=b.length||b[pos++]!==1)throw new Error('ROOMには単一PPSが必要です。');const pps=take();
  if(pos!==b.length||8+sps.length+pps.length>65536)throw new Error('avcCのサイズが不正です。');
  const payload=new Uint8Array(8+sps.length+pps.length),header=view(payload);header.setUint16(0,width);header.setUint16(2,height);header.setUint16(4,sps.length);header.setUint16(6,pps.length);payload.set(sps,8);payload.set(pps,8+sps.length);h264Config(payload);return fixedHostDecoderConfig(payload);
}

export class RoomHostEncoder {
  constructor(send,onError){this.send=send;this.onError=onError;this.metrics={encoded:0,sent:0,dropped:0,queuePeak:0};}
  async prepare(){
    if(!globalThis.VideoEncoder||!globalThis.VideoFrame)throw new Error('このブラウザーはROOM HostのH.264送信に対応していません。');
    this.options={codec:'avc1.42E01E',width:160,height:144,framerate:30,bitrate:600000,latencyMode:'realtime',avc:{format:'avc'}};
    if(!(await VideoEncoder.isConfigSupported(this.options)).supported)throw new Error('低遅延Baseline H.264を利用できません。');
    // Capability flags alone are insufficient. Probe one public black frame before
    // ROM/SAV transfer or core progress; cache only this capability in page RAM.
    encoderProbe??=this.probe().catch(error=>{encoderProbe=null;throw error;});await encoderProbe;
  }
  async probe(){
    const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(160,144):Object.assign(document.createElement('canvas'),{width:160,height:144});
    canvas.getContext('2d').fillRect(0,0,160,144);let output=false,failure,timer;
    const encoder=new VideoEncoder({output:(chunk,meta)=>{try{if(chunk.type!=='key'||!chunk.byteLength||!meta.decoderConfig?.description)throw new Error('H.264検証フレームが不正です。');encoderConfig(meta.decoderConfig.description,160,144);output=true;}catch(error){failure=error;}},error:error=>{failure=error;}});
    try{
      encoder.configure(this.options);const frame=new VideoFrame(canvas,{timestamp:1});try{encoder.encode(frame,{keyFrame:true});}finally{frame.close();}
      await Promise.race([encoder.flush(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('H.264初期化の期限を超えました。')),8000);})]);
      if(failure)throw failure;if(!output)throw new Error('H.264の実出力を確認できません。');
    }finally{clearTimeout(timer);if(encoder.state!=='closed')encoder.close();}
  }
  reset(){
    this.close();this.waitKey=true;this.forceKey=true;this.config=null;
    this.canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(160,144):Object.assign(document.createElement('canvas'),{width:160,height:144});
    this.context=this.canvas.getContext('2d',{alpha:false});const epoch=this.epoch;
    this.encoder=new VideoEncoder({output:(chunk,metadata)=>{
      if(epoch!==this.epoch)return;
      try{
        this.metrics.encoded++;
        if(metadata.decoderConfig?.description){const next=encoderConfig(metadata.decoderConfig.description,160,144);if(!this.config||next.length!==this.config.length||next.some((v,i)=>v!==this.config[i])){this.config=next;this.configDirty=true;this.waitKey=true;}}
        if((this.waitKey&&chunk.type!=='key')||performance.now()*1000-chunk.timestamp>180000){this.drop();return;}
        if(chunk.type==='key'&&(this.waitKey||this.configDirty)){if(!this.config||!this.send(TYPES.CONFIG,this.config)){this.drop();return;}this.configDirty=false;}
        const payload=new Uint8Array(8+chunk.byteLength);view(payload).setBigUint64(0,BigInt(chunk.timestamp));chunk.copyTo(payload.subarray(8));
        if(!this.send(TYPES.VIDEO,payload,chunk.type==='key'?1:0)){this.drop();return;}
        this.waitKey=false;this.metrics.sent++;
      }catch(error){this.onError(error);}
    },error:error=>{if(epoch===this.epoch)this.onError(new Error('H.264送信を継続できません：'+error.message));}});
    this.encoder.configure(this.options);
  }
  drop(){this.metrics.dropped++;this.forceKey=true;this.waitKey=true;}
  submit(screen,timestamp){
    if(!this.encoder||screen.suppressed)return;
    this.metrics.queuePeak=Math.max(this.metrics.queuePeak,this.encoder.encodeQueueSize);
    if(this.encoder.encodeQueueSize>1){this.drop();return;}
    if(screen.width!==160||screen.height!==144)throw new Error('Host映像サイズが契約と一致しません。');
    this.context.putImageData(new ImageData(new Uint8ClampedArray(screen.pixels.buffer,screen.pixels.byteOffset,screen.pixels.byteLength),160,144),0,0);
    const frame=new VideoFrame(this.canvas,{timestamp:Number(timestamp)});
    try{const key=this.forceKey||!this.lastKey||Number(timestamp)-this.lastKey>=2000000;this.encoder.encode(frame,{keyFrame:key});if(key)this.lastKey=Number(timestamp);this.forceKey=false;}finally{frame.close();}
  }
  close(){this.epoch=(this.epoch||0)+1;if(this.encoder&&this.encoder.state!=='closed')this.encoder.close();this.encoder=null;this.config=null;this.canvas=null;this.context=null;this.lastKey=0;}
}
