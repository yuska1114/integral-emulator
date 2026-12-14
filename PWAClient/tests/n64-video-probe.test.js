// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {readVideoProbe,VIDEO_STAGES,VideoProgressTracker} from '../n64-video-probe.js';
function fixture(){
  const HEAPU8=new Uint8Array(256),data=new DataView(HEAPU8.buffer),ptr=32;
  [1,21,1,100,15,...VIDEO_STAGES.map((_,i)=>i+1)].forEach((n,i)=>data.setUint32(ptr+i*4,n,true));
  return {HEAPU8,_integral_n64_video_probe_abi:()=>1,_integral_n64_video_probe_ptr:()=>ptr};
}
test('reads the bounded native ABI and separates graphics supply, processing and frame handoff',()=>{
  const out=readVideoProbe(fixture());assert.equal(out.available,true);assert.equal(out.enabled,true);
  assert.equal(out.counters.gfxTasks,1);assert.equal(out.counters.glideDlistEntered,5);assert.equal(out.counters.frontendNewFrames,15);assert.equal(out.counters.frontendDuplicateFrames,16);
  assert.equal(out.lastStage,'frontendDuplicateFrames');assert.equal(out.pixelPresentationVerified,false);
});
test('rejects missing exports, mismatched layouts and invalid pointers without reading guest memory',()=>{
  assert.equal(readVideoProbe({}).available,false);
  for(const ptr of [0,1,-4,252,2**32]){const f=fixture();f._integral_n64_video_probe_ptr=()=>ptr;assert.equal(readVideoProbe(f).available,false);}
  const f=fixture();new DataView(f.HEAPU8.buffer).setUint32(36,22,true);assert.equal(readVideoProbe(f).available,false);
});
test('reports stopped graphics supply independently of a continuing VI, and tracks unmatched processing',()=>{
  const tracker=new VideoProgressTracker(),a={available:true,enabled:true,counters:Object.fromEntries(VIDEO_STAGES.map(name=>[name,100]))};
  assert.equal(tracker.update(a,1000,{running:true}).interval,null);
  const b={...a,counters:{...a.counters,viEntered:400,viReturned:400,drawEntered:101}};
  const out=tracker.update(b,6000,{running:true});assert.equal(out.interval.delta.gfxTasks,0);assert.equal(out.interval.perSecond.viEntered,60);assert.equal(out.inFlight.draw,1);
  assert.equal(out.interval.delta.frontendNewFrames,0);assert.equal(out.interval.runningAtEnd,true);
});
test('counter wrap, pause intervals, unavailable probes and zero sample intervals remain explicit',()=>{
  const tracker=new VideoProgressTracker(),a={available:true,enabled:true,counters:Object.fromEntries(VIDEO_STAGES.map(name=>[name,0xfffffffe]))};
  tracker.update(a,0,{running:true});const b={...a,counters:Object.fromEntries(VIDEO_STAGES.map(name=>[name,2]))};
  const out=tracker.update(b,1000,{running:false});assert.equal(out.interval.delta.frontendNewFrames,4);assert.equal(out.interval.runningAtStart,true);assert.equal(out.interval.runningAtEnd,false);
  assert.equal(tracker.update(b,1000).interval,null);assert.equal(tracker.update({available:false},2000),null);assert.equal(tracker.update(b,3000).interval,null);assert.equal(tracker.update({...b,enabled:false},4000),null);
});
