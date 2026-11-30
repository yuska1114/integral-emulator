// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RelayStream,frame,decodeADPCM,h264Config,view,validateManifest,BUILD,PROTOCOL} from '../room-protocol.js';
import {RoomRemote} from '../room-remote.js';
import {Controller} from '../controller.js';
import {roomSession} from './room-fixture.js';

test('relay stream handles arbitrary TCP/WS fragmentation and coalesced authentication/media',()=>{
 const payload=new Uint8Array(8);view(payload).setBigUint64(0,123n);
 const bytes=Buffer.concat([Buffer.from('N64RUNTIME1 AUTHENTICATED test remote\nN64RUNTIME1 PAIRED test\n'),frame(8,1,payload),frame(8,2,payload)]);
 for(const size of [1,3,16,65536]){let paired=0;const received=[],parser=new RelayStream('test',()=>paired++,(...args)=>received.push(args));for(let i=0;i<bytes.length;i+=size)parser.feed(bytes.subarray(i,i+size));assert.equal(paired,1);assert.equal(received.length,2);assert.deepEqual(received[0][3],payload);}
});
test('relay parser rejects wrong identity, direction, version, replay and oversized frames',()=>{
 const hello=Buffer.from('N64RUNTIME1 AUTHENTICATED test remote\nN64RUNTIME1 PAIRED test\n');
 const parser=()=>{const p=new RelayStream('test',()=>{},()=>{});p.feed(hello);return p;};
 assert.throws(()=>new RelayStream('other',()=>{},()=>{}).feed(hello));
 for(const invalid of [frame(5,1,new Uint8Array(16)),frame(8,1,new Uint8Array(7)),frame(4,1,new Uint8Array(8193)),frame(8,1,new Uint8Array(8),1)])assert.throws(()=>parser().feed(invalid));
 const p=parser(),pong=frame(8,1,new Uint8Array(8));p.feed(pong);assert.throws(()=>p.feed(pong));
 const bad=frame(8,1,new Uint8Array(8));bad[4]=1;assert.throws(()=>parser().feed(bad));
});
test('stereo ADPCM follows C predictor/index/nibble rules and validates headers',()=>{
 const payload=new Uint8Array(27),v=view(payload);v.setUint32(0,48000);v.setUint16(4,2);v.setUint16(6,4);v.setInt16(16,100);v.setInt16(20,-100);payload.set([0x70,0xf7,0x88],24);
 assert.deepEqual([...decodeADPCM(payload).pcm],[100,-100,100,-89,111,-119,109,-123]);
 const bad=payload.slice();bad[18]=89;assert.throws(()=>decodeADPCM(bad));assert.throws(()=>decodeADPCM(payload.slice(1)));
});
test('H264 config constructs avcC from existing raw SPS/PPS contract',()=>{
 const p=new Uint8Array([0,160,0,144,0,4,0,2,0x67,0x42,0xe0,0x1e,0x68,0]);const c=h264Config(p);assert.equal(c.codec,'avc1.42e01e');assert.deepEqual([...c.description],[1,0x42,0xe0,0x1e,255,225,0,4,0x67,0x42,0xe0,0x1e,1,0,2,0x68,0]);assert.throws(()=>h264Config(p.slice(1)));
});
test('unknown build, wrong role or policy fails preflight rather than echoing build ID',async()=>{
 const session={id:'session',role:'remote',protocol_id:PROTOCOL,manifest:{session_id:'session',remote_user_id:'remote',host_user_id:'host',protocol_id:PROTOCOL,runtime_build_id:BUILD,session_epoch:1,requested_mode:'trade',save_policy:'discard'}};
 await assert.rejects(validateManifest(session,'remote'));
 session.manifest.save_policy='commit_pair';session.manifest.runtime_build_id='future';await assert.rejects(validateManifest(session,'remote'));
});
test('Trade receipt echoes terminal bytes, uses only existing receipt API and awaits pair FINISHED',async()=>{
 const session=await roomSession('remote');
 const calls=[],media={reset(){}};
 const server={async request(method,path,body){calls.push({method,path,body});return {gb_runtime_fixed_host_session:{...session,state:'FINISHED'}};}};
 const remote=new RoomRemote(server,'remote',media,()=>0,()=>{});remote.session=session;let ack;
 remote.send=(type,bytes)=>{ack={type,bytes:bytes.slice()};return 1;};const data=new Uint8Array(40);view(data).setBigUint64(0,123n);data.fill(0xab,8);
 await remote.finish(data);assert.equal(ack.type,13);assert.deepEqual(ack.bytes,data);assert.equal(calls[0].path,'/gb-runtime-fixed-host-sessions/s/terminal-receipt');assert.equal(calls[0].body.final_frame,123);assert.equal(calls.filter(c=>c.method==='PUT').length,0);assert.equal(remote.closed,true);
});
test('Battle acknowledges terminal without submitting SAV or Trade receipt; cancellation cannot confirm Trade',async()=>{
 const calls=[],server={async request(...args){calls.push(args);}};
 const remote=new RoomRemote(server,'remote',{reset(){}},()=>0,()=>{});remote.session={id:'s',manifest:{save_policy:'discard'}};remote.send=()=>1;
  remote.ws={readyState:3,close(){}};const previous=globalThis.WebSocket;globalThis.WebSocket={CLOSED:3};
 const data=new Uint8Array(40);view(data).setBigUint64(0,1n);data[8]=1;await remote.finish(data);assert.equal(calls.length,0);
  if(previous)globalThis.WebSocket=previous;else delete globalThis.WebSocket;
 const trade=new RoomRemote(server,'remote',{reset(){}},()=>0,()=>{});trade.session={id:'trade',manifest:{save_policy:'commit_pair'}};await trade.cancel();assert.equal(calls.length,1);assert.equal(calls[0][1],'/gb-runtime-fixed-host-sessions/trade/cancel');
});
test('ROOM rejects fast/turbo keyboard and touch presses',()=>{
 const c=Object.create(Controller.prototype);Object.assign(c,{roomMode:true,twoSlot:false,speed:1,turboButtons:0,turboCapturing:false,latched:0});c.press(8);c.press(9);c.press(4);assert.equal(c.speed,1);assert.equal(c.turboCapturing,false);assert.equal(c.latched,16);
});

test('Trade reconciliation CAS conflict is re-read; failed validation is never accepted as commit',async()=>{
 const session=await roomSession('remote');
 const calls=[];let reads=0;
 const server={async request(method,path,body){calls.push({method,path,body});
  if(method==='GET'&&++reads===1)throw Object.assign(new Error('Pair-save journal was changed concurrently'),{status:400,code:'validation_failed'});
  return {gb_runtime_fixed_host_session:{...session,state:'FINISHED'}};
 }};
 const remote=new RoomRemote(server,'remote',{reset(){}},()=>0,()=>{});remote.session=session;remote.send=()=>1;
 const data=new Uint8Array(40);view(data).setBigUint64(0,123n);data[8]=1;await remote.finish(data);assert.equal(reads,2);assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.equal(remote.closed,true);
 const invalid=new RoomRemote({request(){throw new Error('must not be called');}},'r',{reset(){}},()=>0,()=>{});invalid.session=remote.session;await assert.rejects(invalid.finish(new Uint8Array(40)));assert.equal(invalid.closed,false);
});

test('pinned no-reorder ABI fills absent Baseline VUI only, preserving picture parameters and PPS',async()=>{
 const {fixedHostDecoderConfig}=await import('../room-protocol.js');
 const native=Uint8Array.from(Buffer.from('00a00090000a000427420015ab41827c23a028ce3c80','hex')),original=native.slice();
 const patched=fixedHostDecoderConfig(native);
 assert.equal(Buffer.from(patched).toString('hex'),'00a00090000f000427420015ab41827c23c03682211a8028ce3c80');
 assert.deepEqual(native,original);assert.deepEqual(patched.slice(-4),native.slice(-4));assert.equal(fixedHostDecoderConfig(patched),patched,'preserve existing VUI');
 const high=native.slice();high[9]=100;assert.equal(fixedHostDecoderConfig(high),high,'do not rewrite other profiles');
 const broken=native.slice();broken.fill(0,12,18);assert.throws(()=>fixedHostDecoderConfig(broken));
});
test('WebKit Host VUI retains its color/timing fields while adding only an absent no-reorder restriction',async()=>{
 const {fixedHostDecoderConfig}=await import('../room-protocol.js');
 const source=Uint8Array.from(Buffer.from('00a00090000f00042742001eab41827c23cdc04340408028ce3c80','hex')),before=source.slice();
 const patched=fixedHostDecoderConfig(source);
 assert.equal(Buffer.from(patched).toString('hex'),'00a00090001200042742001eab41827c23cdc0434041b41108d428ce3c80');
 assert.deepEqual(source,before);assert.equal(fixedHostDecoderConfig(patched),patched);assert.deepEqual(patched.slice(-4),source.slice(-4));
});

test('remote audio bounds even oversized-duration valid packets to a short fresh queue',async()=>{
 const {RoomMedia}=await import('../room-media.js');const m=new RoomMedia({getContext(){return {}; }},()=>{});m.gain={};
 const sources=[];m.audio={currentTime:1,createBuffer(ch,count,rate){return {duration:count/rate,getChannelData(){return new Float32Array(count);}};},createBufferSource(){const s={connect(){},disconnect(){},start(){},stop(){this.stopped=true;}};sources.push(s);return s;}};
 const packet=new Uint8Array(8023),v=view(packet);v.setUint32(0,8000);v.setUint16(4,2);v.setUint16(6,8000);m.audio.state='running';
 for(let i=0;i<10;i++)m.audioPacket(packet);
 assert.ok(m.metrics.audioQueueMs<=150);assert.ok(m.metrics.audioResets>0);assert.ok(sources.slice(0,-1).every(s=>s.stopped));assert.ok(m.sources.size<=2);m.clearAudio();
});

test('expired authentication stops media and hands the original error back to the existing login flow',()=>{
 let auth=0,status=0,reset=0;const remote=new RoomRemote({},'remote',{reset(){reset++;}},()=>0,()=>status++);
 const error=Object.assign(new Error('expired'),{status:401});remote.onAuthError=received=>{assert.equal(received,error);auth++;};remote.fail(error);
 assert.equal(remote.running,false);assert.equal(remote.closed,true);assert.equal(auth,1);assert.equal(status,0);assert.equal(reset,1);
});
