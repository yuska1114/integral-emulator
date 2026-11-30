// SPDX-License-Identifier: GPL-3.0-or-later
import {decodeADPCM,h264Config,fixedHostDecoderConfig,view} from './room-protocol.js';
export class RoomMedia {
  constructor(canvas,onError,onGeometry=()=>{}) {this.canvas=canvas;this.context=canvas.getContext('2d',{alpha:false});this.onError=onError;this.onGeometry=onGeometry;this.sources=new Set();this.metrics={received:0,drawn:0,dropped:0,audioResets:0,audioQueueMs:0};}
  async prepare(volume=0.7,{decode=true}={}) {
    if(decode&&(!globalThis.VideoDecoder || !globalThis.EncodedVideoChunk))throw new Error('このブラウザーはROOMのH.264映像を再生できません。');
    if(!this.audio || this.audio.state==='closed'){
      this.audio=new AudioContext({latencyHint:'interactive'});this.gain=this.audio.createGain();this.gain.connect(this.audio.destination);
    }
    // resume is called directly from a user action, before codec/network awaits.
    const unlocked=this.audio.resume();this.gain.gain.value=volume;
    const support=decode?await VideoDecoder.isConfigSupported({codec:'avc1.42E01E',codedWidth:160,codedHeight:144,optimizeForLatency:true}):{supported:true};
    await unlocked;
    if(!support.supported || this.audio.state!=='running')throw new Error('H.264または音声を開始できません。再接続を押してください。');
  }
  configure(payload) {
    this.config=h264Config(fixedHostDecoderConfig(payload));this.restartDecoder();
    this.canvas.width=this.config.codedWidth;this.canvas.height=this.config.codedHeight;this.onGeometry();
  }
  restartDecoder() {
    if(this.decoder && this.decoder.state!=='closed')this.decoder.close();this.latest?.close();this.latest=null;this.waitKey=true;this.anchor=null;this.timestampBase=null;
    const epoch=this.epoch=(this.epoch||0)+1;
    this.decoder=new VideoDecoder({output:frame=>{
      if(epoch!==this.epoch){frame.close();return;}
      this.metrics.decoded=(this.metrics.decoded||0)+1;this.metrics.lastOutputTimestamp=frame.timestamp;
      this.metrics.decodeAgeMs=performance.now()-(frame.timestamp/1000+this.anchor);
      if(this.anchor!==null && performance.now()-(frame.timestamp/1000+this.anchor)>180){frame.close();this.metrics.dropped++;return;}
      this.latest?.close();this.latest=frame;
      if(!this.paint)this.paint=requestAnimationFrame(()=>{
        this.paint=0;const latest=this.latest;this.latest=null;if(!latest)return;
        try{this.context.drawImage(latest,0,0,this.canvas.width,this.canvas.height);this.metrics.drawn++;}finally{latest.close();}
      });
    },error:()=>{if(epoch===this.epoch){this.waitKey=true;this.onError(new Error('ROOM映像のデコードが中断されました。再接続してください。'));}}});
    this.decoder.configure(this.config);
  }
  video(payload,key) {
    this.metrics.received++;
    if(payload.length<=8)throw new Error('H.264フレームが不正です。');
    if(!this.decoder){this.metrics.dropped++;return;}
    const data=payload.subarray(8),v=view(data);let pos=0;
    while(pos<data.length){if(data.length-pos<4)throw new Error('AVCC長が不正です。');const size=v.getUint32(pos);pos+=4;if(!size||size>data.length-pos)throw new Error('AVCC NALが不正です。');pos+=size;}
    const timestamp=Number(view(payload).getBigUint64(0));if(!Number.isSafeInteger(timestamp)||timestamp<=0)throw new Error('映像時刻が不正です。');
    this.metrics.lastInputTimestamp=timestamp;this.metrics.queuePeak=Math.max(this.metrics.queuePeak||0,this.decoder.decodeQueueSize);
    if(this.decoder.decodeQueueSize>3 || (this.anchor!==null&&performance.now()-((timestamp-this.timestampBase)/1000+this.anchor)>180)){
      this.metrics.dropped+=this.decoder.decodeQueueSize;this.restartDecoder();
    }
    if(this.waitKey&&!key){this.metrics.dropped++;return;}
    if(this.waitKey){this.timestampBase=timestamp;this.anchor=performance.now();this.waitKey=false;}
    this.decoder.decode(new EncodedVideoChunk({type:key?'key':'delta',timestamp:timestamp-this.timestampBase,data}));
  }
  audioPacket(payload) {
    const {pcm,rate}=decodeADPCM(payload);this.playPCM(pcm,rate);
  }
  playPCM(pcm,rate) {
    if(!pcm.length||this.audio?.state!=='running')return;
    const now=this.audio.currentTime,count=Math.min(pcm.length/2,Math.floor(rate*.08)),offset=pcm.length/2-count;
    if(Math.max(0,(this.nextAudio||0)-now)+count/rate>0.15){this.clearAudio();this.metrics.audioResets++;}
    if(this.nextAudio&&this.nextAudio<now)this.metrics.audioScheduleGaps=(this.metrics.audioScheduleGaps||0)+1;
    if(!this.nextAudio||this.nextAudio<now)this.nextAudio=now+0.035;
    const buffer=this.audio.createBuffer(2,count,rate);
    for(let ch=0;ch<2;ch++){const channel=buffer.getChannelData(ch);for(let i=0;i<channel.length;i++)channel[i]=pcm[(i+offset)*2+ch]/32768;}
    const source=this.audio.createBufferSource();source.buffer=buffer;source.connect(this.gain);source.onended=()=>{this.sources.delete(source);source.disconnect();};this.sources.add(source);source.start(this.nextAudio);this.nextAudio+=buffer.duration;this.metrics.audioQueueMs=(this.nextAudio-now)*1000;
    this.metrics.audioQueuePeakMs=Math.max(this.metrics.audioQueuePeakMs||0,this.metrics.audioQueueMs);
  }
  clearAudio(){for(const source of this.sources){source.onended=null;source.stop();source.disconnect();}this.sources.clear();this.nextAudio=0;}
  reset(){this.clearAudio();this.epoch=(this.epoch||0)+1;if(this.decoder&&this.decoder.state!=='closed')this.decoder.close();this.decoder=null;this.latest?.close();this.latest=null;cancelAnimationFrame(this.paint);this.paint=0;this.config=null;}
  close(){this.reset();void this.audio?.close();}
}
