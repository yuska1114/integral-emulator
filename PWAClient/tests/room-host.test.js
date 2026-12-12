// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {encodeADPCM,decodeADPCM,h264Config,fixedHostDecoderConfig,RelayStream,frame,view,validateManifest,BUILD,PROTOCOL} from '../room-protocol.js';
import {encoderConfig,RoomHostEncoder} from '../room-host-media.js';
import {validateSnapshots,RoomHost} from '../room-host.js';
test('Host stream accepts only Remote controls and validates role, sizes and ordering',()=>{
 const hello=Buffer.from('N64RUNTIME1 AUTHENTICATED s host\nN64RUNTIME1 PAIRED s\n'),received=[];
 const parser=new RelayStream('s',()=>{},(...args)=>received.push(args),'host');
 const input=new Uint8Array(16);view(input).setBigUint64(0,16n);view(input).setBigUint64(8,123n);
 const all=Buffer.concat([hello,frame(5,1,input),frame(7,2,new Uint8Array(8))]);for(const b of all)parser.feed(new Uint8Array([b]));assert.equal(received.length,2);
 assert.throws(()=>parser.feed(frame(5,1,input)));
 for(const bad of [frame(3,3,new Uint8Array(9)),frame(6,3,new Uint8Array(24)),frame(5,3,new Uint8Array(15))]){const p=new RelayStream('s',()=>{},()=>{},'host');p.feed(hello);assert.throws(()=>p.feed(bad));}
 assert.throws(()=>new RelayStream('s',()=>{},()=>{},'admin'));
});
test('Host uses the same manifest digest and requires its own role and pinned build',async()=>{
 const manifest={session_id:'s',session_epoch:1,host_user_id:'h',remote_user_id:'r',host_save_id:'hs',remote_save_id:'rs',host_game_type:'gb_test',remote_game_type:'gb_test',host_platform:'gb',remote_platform:'gb',host_rom_header_title:'TEST',remote_rom_header_title:'TEST',host_base_revision:1,remote_base_revision:1,requested_mode:'trade',save_policy:'commit_pair',runtime_build_id:BUILD,protocol_id:PROTOCOL};
 const stable=Object.fromEntries(Object.entries({schema:'gb-runtime-fixed-host-manifest-v1',...manifest}).sort(([a],[b])=>a.localeCompare(b))),s={id:'s',role:'host',protocol_id:PROTOCOL,manifest,manifest_digest:createHash('sha256').update(JSON.stringify(stable)).digest('hex')};
 await validateManifest(s,'h','host');await assert.rejects(validateManifest(s,'r','host'));await assert.rejects(validateManifest(s,'h'));
 manifest.runtime_build_id='future';await assert.rejects(validateManifest(s,'h','host'));
});
test('Only a Relay RESUMED boundary starts a new peer sequence epoch',()=>{
 for(const [role,type,size] of [['host',5,16],['remote',8,8]]){
  const p=new RelayStream('s',()=>{},()=>{},role);p.feed(Buffer.from(`N64RUNTIME1 AUTHENTICATED s ${role}\nN64RUNTIME1 PAIRED s\n`));
  p.feed(frame(type,123,new Uint8Array(size)));assert.throws(()=>p.feed(frame(type,1,new Uint8Array(size))));
  const state=new Uint8Array(8);view(state).setUint32(0,2);p.feed(frame(9,0,state));p.feed(frame(type,1,new Uint8Array(size)));assert.throws(()=>p.feed(frame(type,1,new Uint8Array(size))));
 }
});
test('Host snapshot verifies policy/revision/type/hash and releases base64 even on failure',async()=>{
 const a=new Uint8Array([1,2,3]),sha=createHash('sha256').update(a).digest('hex'),session={manifest_digest:'digest',manifest:{save_policy:'discard',host_base_revision:1,remote_base_revision:2,host_game_type:'gb_a',remote_game_type:'gb_b'}};
 const make=()=>({manifest_digest:'digest',save_policy:'discard',host:{revision:1,game_type:'gb_a',sha256:sha,save_data:'AQID'},remote:{revision:2,game_type:'gb_b',sha256:sha,save_data:'AQID'}});
 const good=make(),saves=await validateSnapshots(good,session);assert.deepEqual(saves,[a,a]);assert.equal(good.remote.save_data,'');saves.forEach(s=>s.fill(0));
 for(const mutate of [s=>s.remote.revision++,s=>s.remote.game_type='wrong',s=>s.remote.sha256='0'.repeat(64),s=>s.save_policy='commit_pair',s=>s.manifest_digest='wrong']){const s=make();mutate(s);await assert.rejects(validateSnapshots(s,session));assert.equal(s.host.save_data,'');assert.equal(s.remote.save_data,'');}
});
test('ADPCM encoder matches the native C sample and packet-local reset rules',()=>{
 const pcm=new Int16Array([100,-100,100,-89,111,-119,109,-123]);const packet=encodeADPCM(pcm,48000,123n);
 assert.deepEqual([...packet.slice(16)],[0,100,0,0,255,156,0,0,0x70,0xf7,0x88]);assert.deepEqual(decodeADPCM(packet).pcm,pcm);
 assert.deepEqual(encodeADPCM(pcm,48000,123n),packet);assert.throws(()=>encodeADPCM(new Int16Array()));assert.throws(()=>encodeADPCM(new Int16Array(20000)));
});
test('WebCodecs avcC preserves native raw SPS/PPS wire and rejects incompatible formats',()=>{
 const wire=Uint8Array.from(Buffer.from('00a00090000a000427420015ab41827c23a028ce3c80','hex')),description=h264Config(wire).description;
 assert.deepEqual(encoderConfig(description,160,144),fixedHostDecoderConfig(wire));
 const high=description.slice();high[1]=100;assert.throws(()=>encoderConfig(high,160,144));const short=description.slice();short[4]=254;assert.throws(()=>encoderConfig(short,160,144));
 assert.throws(()=>encoderConfig(description.slice(0,-1),160,144));
});
test('Host acknowledges only after the step that actually consumes Remote input',async()=>{
 const host=Object.create(RoomHost.prototype),sent=[];let resolve,buttons;
 Object.assign(host,{server:{clock:{nowUS:()=>1800000000000000}},running:true,closed:false,encoder:{epoch:1,submit(){}},metrics:{maxStepMs:0,acks:0},runtime:{step(a,b){buttons=[a,b];return new Promise(r=>resolve=r);}},keys:()=>16,media:{canvas:{width:160,height:144},playPCM(){},metrics:{}},send(type,payload){sent.push({type,payload});return 1;},schedule(){},nextFrame:performance.now()});
 const previous=globalThis.document;globalThis.document={hidden:false};
 try{
  const input=new Uint8Array(16);view(input).setBigUint64(0,32n);view(input).setBigUint64(8,123n);host.receive(5,0,99,input);const running=host.step();assert.deepEqual(buttons,[16,32]);assert.deepEqual(sent,[]);
  resolve({frame:7,frameMs:16.7,sampleRate:48000,audio:[new Int16Array(),new Int16Array()],screens:[{suppressed:true}]});await running;
  assert.equal(sent.length,1);assert.equal(sent[0].type,6);assert.equal(view(sent[0].payload).getUint32(0),99);assert.equal(view(sent[0].payload).getBigUint64(16),7n);
  view(input).setBigUint64(0,256n);assert.throws(()=>host.receive(5,0,100,input));
 }finally{if(previous)globalThis.document=previous;else delete globalThis.document;}
});
test('Host discards stale encoder outputs and requires a new key after backpressure',()=>{
 const names=['VideoEncoder','OffscreenCanvas','ImageData','VideoFrame'],old=Object.fromEntries(names.map(k=>[k,globalThis[k]]));let callbacks,congested=true;const sent=[];
 globalThis.VideoEncoder=class {constructor(c){callbacks=c;this.state='configured';}configure(){}close(){this.state='closed';}};
 globalThis.OffscreenCanvas=class {getContext(){return {};}};
 try{
  const e=new RoomHostEncoder((type)=>{if(type===3&&congested)return false;sent.push(type);return 1;},error=>{throw error;});e.options={};e.reset();
  const wire=Uint8Array.from(Buffer.from('00a00090000a000427420015ab41827c23a028ce3c80','hex')),description=h264Config(wire).description;
  const chunk=type=>({type,timestamp:Math.round(performance.now()*1000),byteLength:5,copyTo(dest){dest.set([0,0,0,1,0x65]);}});
  callbacks.output(chunk('key'),{decoderConfig:{description}});assert.equal(e.waitKey,true);
  congested=false;const n=sent.length;callbacks.output(chunk('delta'),{});assert.equal(sent.length,n,'delta depending on a dropped frame cannot be sent');
  callbacks.output(chunk('key'),{});assert.deepEqual(sent.slice(-2),[2,3]);assert.equal(e.waitKey,false);
  e.close();const count=sent.length;callbacks.output(chunk('key'),{decoderConfig:{description}});assert.equal(sent.length,count,'closed generation ignores async output');
 }finally{for(const name of names)if(old[name]===undefined)delete globalThis[name];else globalThis[name]=old[name];}
});
test('Host splits bounded video into WS chunks and refuses backlog without extending it',()=>{
 const old=globalThis.WebSocket;globalThis.WebSocket={OPEN:1};
 try{
  const host=Object.create(RoomHost.prototype),chunks=[];Object.assign(host,{server:{clock:{nowUS:()=>1800000000000000}},running:true,closed:false,sequence:0,metrics:{sendDrops:0},ws:{readyState:1,bufferedAmount:0,send(b){chunks.push(b.slice());}}});
  const payload=new Uint8Array(70000);assert.equal(host.send(3,payload,1),1);assert.deepEqual(chunks.map(c=>c.length),[65536,4480]);
  host.ws.bufferedAmount=130000;assert.equal(host.send(4,new Uint8Array(2000)),false);assert.equal(chunks.length,2);assert.equal(host.videoSequence,1);assert.equal(host.sequence,0);
 }finally{if(old===undefined)delete globalThis.WebSocket;else globalThis.WebSocket=old;}
});
test('Host audio sequence stays contiguous across video and controls for the Desktop jitter buffer',()=>{
 const old=globalThis.WebSocket;globalThis.WebSocket={OPEN:1};
 try{
  const h=Object.create(RoomHost.prototype),sent=[];Object.assign(h,{running:true,closed:false,metrics:{sendDrops:0},ws:{readyState:1,bufferedAmount:0,send:p=>sent.push(p.slice())}});
  for(const type of [4,2,3,6,8,4,3,4])h.send(type,new Uint8Array(8));
  assert.deepEqual(sent.filter(b=>b[5]===4).map(b=>view(b).getUint32(8)),[1,2,3]);
  assert.deepEqual(sent.filter(b=>[2,3].includes(b[5])).map(b=>view(b).getUint32(8)),[1,2,3]);
 }finally{if(old===undefined)delete globalThis.WebSocket;else globalThis.WebSocket=old;}
});
test('Unsupported Host encoder fails before attempting to run or send frames',async()=>{
 const old=globalThis.VideoEncoder;delete globalThis.VideoEncoder;
 try{await assert.rejects(new RoomHostEncoder(()=>{},()=>{}).prepare(),/H.264送信/);}finally{if(old!==undefined)globalThis.VideoEncoder=old;}
});

test('Host waits for trusted UTC and discards a stale connection resume when the transport changes',async()=>{
 const oldDocument=globalThis.document;globalThis.document={hidden:false};
 let release,syncs=0;const started=[],failed=[];
 const host=Object.create(RoomHost.prototype),first={},second={};
 Object.assign(host,{ws:first,running:false,closed:false,coreReady:true,metrics:{frames:0},
  media:{clearAudio(){}},encoder:{close(){},reset(){}},onStatus(){},schedule(){started.push(this.ws);},fail:e=>failed.push(e),
  server:{async synchronizeClock(){syncs++;if(syncs===1)await new Promise(resolve=>release=resolve);}}});
 try{
  host.resume();assert.equal(host.running,false);assert.equal(syncs,1);
  host.ws=second;host.resume();assert.equal(host.running,false);
  release();for(let i=0;i<4;i++)await new Promise(resolve=>setImmediate(resolve));
  assert.equal(syncs,2);assert.deepEqual(started,[second]);assert.equal(host.running,true);assert.deepEqual(failed,[]);
 }finally{if(oldDocument===undefined)delete globalThis.document;else globalThis.document=oldDocument;}
});
