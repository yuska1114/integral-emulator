// SPDX-License-Identifier: GPL-3.0-or-later
// Host counters only. No guest memory, framebuffer reads or GPU synchronization.
export const VIDEO_STAGES=['gfxTasks','audioTasks','dlistDispatch','rdpDispatch','glideDlistEntered','glideDlistReturned','glideRdpEntered','glideRdpReturned','viEntered','viReturned','drawEntered','drawReturned','swapEntered','swapReturned','frontendNewFrames','frontendDuplicateFrames'];
export function readVideoProbe(module){
  if(module?._integral_n64_video_probe_abi?.()!==1)return {available:false,reason:'native video probe ABI unavailable'};
  try{
    const pointer=module._integral_n64_video_probe_ptr(),heap=module.HEAPU8,words=5+VIDEO_STAGES.length;
    if(!Number.isSafeInteger(pointer)||pointer<=0||pointer%4||pointer+words*4>heap.byteLength)throw new Error('native video probe bounds');
    const data=new DataView(heap.buffer,heap.byteOffset+pointer,words*4),word=id=>data.getUint32(id*4,true);
    if(word(0)!==1||word(1)!==words)throw new Error('native video probe layout');
    return {available:true,abi:1,enabled:!!word(2),sequence:word(3),lastStage:VIDEO_STAGES[word(4)]||null,counters:Object.fromEntries(VIDEO_STAGES.map((name,i)=>[name,word(i+5)])),pixelPresentationVerified:false};
  }catch(error){return {available:false,reason:error.message};}
}
const difference=(a,b)=>(a-b)>>>0;
export class VideoProgressTracker {
  update(video,now,{running=false}={}){
    const previous=this.previous;this.previous=video?.available&&video.enabled?{video,now,running}:null;
    if(!this.previous)return null;
    const counters=video.counters;
    const inFlight=Object.fromEntries(['glideDlist','glideRdp','vi','draw','swap'].map(name=>[name,difference(counters[name+'Entered'],counters[name+'Returned'])]));
    if(!previous)return {inFlight,interval:null};
    const seconds=(now-previous.now)/1000;if(!(seconds>0))return {inFlight,interval:null};
    const delta=Object.fromEntries(VIDEO_STAGES.map(name=>[name,difference(counters[name],previous.video.counters[name])]));
    return {inFlight,interval:{seconds,runningAtStart:previous.running,runningAtEnd:running,delta,perSecond:Object.fromEntries(VIDEO_STAGES.map(name=>[name,Math.round(delta[name]/seconds*100)/100]))}};
  }
}
