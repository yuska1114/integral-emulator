// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';
import {RoomHost} from '../room-host.js';
import {submitReceipt} from '../room-finalize.js';
import {view,TYPES} from '../room-protocol.js';
import {digest} from '../storage.js';
import {roomSession} from './room-fixture.js';
async function setup(mode='trade',saveSize=8){
 const session=await roomSession('host',mode),candidates=[new Uint8Array(saveSize).fill(90),new Uint8Array(saveSize).fill(165)],calls=[],messages=[];
 const report={frame:42,terminalDigest:'12'.repeat(32),saveSizes:[saveSize,saveSize],saveHashes:await Promise.all(candidates.map(c=>digest(c)))};
 const host=Object.create(RoomHost.prototype);
 Object.assign(host,{session,running:true,closed:false,userID:'host',coreReady:true,metrics:{frames:42},encoder:{close(){}},media:{clearAudio(){}},runtime:{async finish(){return {report,candidates};},async close(){}},lock:{game_session_id:'lock',fencing_token:7},onStatus:m=>messages.push(m),server:{clock:{nowUS:()=>1800000000000000},async request(method,path,body){calls.push({method,path,body:structuredClone(body)});return {gb_runtime_fixed_host_session:{...session,state:'FINISHED'}};}}});
 host.send=(type,payload)=>{assert.equal(type,TYPES.TERMINAL);host.sent=payload.slice();return 1;};
 return {host,candidates,calls,messages};
}
const wait=()=>new Promise(r=>setImmediate(r));
async function ready(host){for(let i=0;!host.sent&&i<1000;i++)await new Promise(r=>setTimeout(r,1));assert.ok(host.sent,'terminal sent');}
test('Host freezes before terminal; Trade uploads both candidates only after identical ACK and waits for authority',async()=>{
 const {host,candidates,calls,messages}=await setup();
 const finishing=host.finish();await ready(host);assert.equal(host.running,false);assert.equal(calls.length,0);assert.ok(host.sent);
 host.receive(TYPES.TERMINAL_ACK,0,1,host.sent);await finishing;
 assert.equal(calls.filter(c=>c.path.endsWith('/host-finish')).length,1);const body=calls[0].body;
 assert.equal(body.final_frame,42);assert.equal(body.fencing_token,7);assert.equal(body.game_session_id,'lock');assert.ok(body.host_candidate&&body.remote_candidate);
 assert.ok(messages.includes('Trade完了：両方のSAVが確定しました。'));assert.equal(host.closed,true);assert.ok(candidates.every(c=>c.every(v=>v===0)));assert.equal(host.finishResult,null);
});
test('Mismatched/missing terminal ACK never submits SAV and wipes candidates',async()=>{
 for(const mismatch of [true,false]){
  const {host,candidates,calls,messages}=await setup(),finishing=host.finish();await ready(host);
  if(mismatch){const wrong=host.sent.slice();wrong[8]^=1;assert.throws(()=>host.receive(TYPES.TERMINAL_ACK,0,1,wrong));}
  host.rejectTerminal(new Error('ACK failed'));await assert.rejects(finishing);await wait();
  assert.equal(calls.some(c=>c.path.endsWith('/host-finish')),false);assert.ok(candidates.every(c=>c.every(v=>v===0)));assert.equal(messages.some(m=>m.startsWith('Trade完了')),false);
 }
});
test('Battle confirms the wire terminal then stops its fenced game without posting candidates',async()=>{
 const {host,calls,candidates}=await setup('battle'),finish=host.finish();await ready(host);host.receive(TYPES.TERMINAL_ACK,0,1,host.sent);await finish;
 assert.deepEqual(calls.map(c=>c.path),['/game/stop']);assert.ok(candidates.every(c=>c.every(v=>v===0)));assert.equal(host.closed,true);
});
test('Battle can finish a ROM without battery RAM; Trade still requires both nonempty candidates',async()=>{
 const {host,calls}=await setup('battle',0),finished=host.finish();await ready(host);host.receive(TYPES.TERMINAL_ACK,0,1,host.sent);await finished;assert.deepEqual(calls.map(c=>c.path),['/game/stop']);
 const trade=await setup('trade',0);await assert.rejects(trade.host.finish());assert.equal(trade.calls.some(c=>c.path.endsWith('/host-finish')),false);
});
test('Lost finish response retries the identical claim, including fence and both candidates',async()=>{
 const {host,calls,messages, candidates}=await setup(),request=host.server.request;let lost=true;
 host.server.request=async(...args)=>{const response=await request(...args);if(args[1].endsWith('/host-finish')&&lost){lost=false;throw new TypeError('response lost after commit');}return response;};
 const finishing=host.finish();await ready(host);host.receive(TYPES.TERMINAL_ACK,0,1,host.sent);await finishing;
 const posts=calls.filter(c=>c.path.endsWith('/host-finish'));assert.equal(posts.length,2);assert.deepEqual(posts[0].body,posts[1].body);assert.equal(host.closed,true);assert.ok(messages.some(m=>m.startsWith('Trade完了')));assert.ok(candidates.every(c=>c.every(v=>v===0)));
});
test('Unknown pair commit cannot display success; candidates stay only in RAM for explicit result retry',async()=>{
 const {host,candidates,messages}=await setup();host.server.request=async()=>{throw new TypeError('response unknown');};
 const finishing=host.finish();await ready(host);host.receive(TYPES.TERMINAL_ACK,0,1,host.sent);await assert.rejects(finishing);
 assert.equal(messages.some(m=>m.startsWith('Trade完了')),false);assert.equal(host.closed,false);await assert.rejects(host.cancel());host.stopTransport();assert.ok(candidates.every(c=>c.every(v=>v===0)));
});
test('Definite validation rejection stops Host and wipes candidates instead of trapping EXIT behind retry',async()=>{
 const {host,candidates,messages}=await setup();host.server.request=async()=>{throw Object.assign(new Error('stale fence'),{status:400,code:'game_session_fence'});};
 const finishing=host.finish();await ready(host);host.receive(TYPES.TERMINAL_ACK,0,1,host.sent);await assert.rejects(finishing);
 assert.equal(host.closed,true);assert.ok(candidates.every(c=>c.every(v=>v===0)));assert.equal(messages.some(m=>m.startsWith('Trade完了')),false);
});
test('Receipt retries are bounded and FINISHED is the only accepted success state',async()=>{
 let posts=0,reads=0;const body={terminal_digest:'a'.repeat(64),final_frame:1},seen=[];
 await submitReceipt({async request(m,p,b){posts++;seen.push(b);if(posts===1)throw Object.assign(new Error('Pair-save journal was changed concurrently'),{status:400,code:'validation_failed'});}},'/receipt',body,async()=>{reads++;return {state:reads===1?'FINALIZING':'FINISHED'};},async()=>{});
 assert.equal(posts,2);assert.equal(seen[0],seen[1]);
 await assert.rejects(submitReceipt({request:async()=>{}},'/receipt',body,async()=>({state:'ABORTED'}),async()=>{}));
 let fails=0;await assert.rejects(submitReceipt({async request(){fails++;throw new TypeError('offline');}},'/receipt',body,async()=>({state:'FINISHED'}),async()=>{}));assert.equal(fails,4);
});
test('Host finish is single-flight and waits for an outstanding core step',async()=>{
 const {host,calls}=await setup();host.stepping=true;const a=host.finish(),b=host.finish();assert.equal(a,b);await wait();assert.equal(host.sent,undefined);host.stepping=false;
 await ready(host);host.receive(TYPES.TERMINAL_ACK,0,1,host.sent);await a;assert.equal(calls.filter(c=>c.path.endsWith('/host-finish')).length,1);
});
