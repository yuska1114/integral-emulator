// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomRemote} from '../room-remote.js';
import {BUILD,PROTOCOL} from '../room-protocol.js';
import {roomSession} from './room-fixture.js';

async function setup(t,{initial='PREFLIGHT',preflight='READY',polls=['READY','WAITING_PEER'],onPoll}={}){
 const session=await roomSession('remote'),calls=[],connections=[];let reads=0,waits=0;
 const oldLocation=globalThis.location;globalThis.location={href:'https://example.test/pwa/',origin:'https://example.test'};
 t.after(()=>{if(oldLocation===undefined)delete globalThis.location;else globalThis.location=oldLocation;});
 t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({relay_host:'relay.example.test',relay_port:25165,relay_transport:'tls'})}));
 t.mock.method(globalThis,'setTimeout',(callback,ms)=>{
  assert.equal(ms,1000);waits++;queueMicrotask(callback);return 1;
 });
 const server={async request(method,path,body){
  calls.push({method,path,body});
  if(method==='POST'){
   assert.ok(path.endsWith('/preflight'),'startup must not request any ticket before connect');
   assert.deepEqual(body,{manifest_digest:session.manifest_digest,protocol_id:PROTOCOL,runtime_build_id:BUILD,available_roms:[]});
   return {gb_runtime_fixed_host_session:{...session,state:preflight}};
  }
  const state=reads++===0?initial:polls[Math.min(reads-2,polls.length-1)];
  let next={...session,state};if(reads>1)next=await onPoll?.(next,reads-1,remote)??next;
  return {gb_runtime_fixed_host_session:next};
 }};
 const remote=new RoomRemote(server,'remote',{reset(){}},()=>0,()=>{});
 remote.connect=async resume=>connections.push({state:remote.session.state,resume});
 return {remote,session,calls,connections,waits:()=>waits,start:()=>remote.start('s','https://example.test/gateway')};
}

test('Remote leaves READY for Desktop Host, including several slow SAV preparation polls',async t=>{
 const h=await setup(t,{polls:['READY','READY','READY','WAITING_PEER']});
 await h.start();assert.equal(h.waits(),4);assert.deepEqual(h.connections,[{state:'WAITING_PEER',resume:false}]);
 assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
});
test('Remote starting at READY still submits preflight and waits for the Host ticket',async t=>{
 const h=await setup(t,{initial:'READY'});await h.start();assert.equal(h.waits(),2);assert.equal(h.calls[1].method,'POST');assert.deepEqual(h.connections,[{state:'WAITING_PEER',resume:false}]);
});
test('Remote does not wait when Host already issued the first ticket',async t=>{
 const h=await setup(t,{initial:'WAITING_PEER'});await h.start();assert.equal(h.waits(),0);assert.equal(h.calls.length,1);assert.deepEqual(h.connections,[{state:'WAITING_PEER',resume:false}]);
});
for(const state of ['RUNNING','PAUSED_REMOTE'])test(`Remote preserves resume tickets for ${state}`,async t=>{
 const h=await setup(t,{initial:state});await h.start();assert.equal(h.waits(),0);assert.equal(h.calls.length,1);assert.deepEqual(h.connections,[{state,resume:true}]);
});
for(const state of ['PREFLIGHT','READY'])test(`Remote times out safely at ${state} without taking a ticket`,async t=>{
 const h=await setup(t,{preflight:state,polls:[state]});await assert.rejects(h.start(),/時間内に完了/);assert.equal(h.waits(),45);assert.deepEqual(h.connections,[]);
});
for(const state of ['BLOCKED','ABORTED','FINISHED'])test(`Remote stops if Host enters ${state} while preparing`,async t=>{
 const h=await setup(t,{polls:[state]});await assert.rejects(h.start(),new RegExp(state));assert.equal(h.waits(),1);assert.deepEqual(h.connections,[]);
});
test('Cancellation during a manifest poll never connects or submits a Trade receipt',async t=>{
 const h=await setup(t,{polls:['WAITING_PEER'],onPoll(next,_index,remote){remote.stopTransport();return next;}});
 await h.start();assert.equal(h.remote.closed,true);assert.deepEqual(h.connections,[]);assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
});
test('Remote rejects a different valid manifest during Host preparation',async t=>{
 const changed=await roomSession('remote','battle');
 const h=await setup(t,{polls:['WAITING_PEER'],onPoll(next){return {...changed,state:next.state};}});
 await assert.rejects(h.start(),/manifestが変わりました/);assert.deepEqual(h.connections,[]);
});
test('Remote verifies the manifest returned by preflight before connecting',async t=>{
 const h=await setup(t,{preflight:'WAITING_PEER'});const request=h.remote.server.request;
 h.remote.server.request=async(...args)=>{const result=await request(...args);if(args[0]==='POST')result.gb_runtime_fixed_host_session.manifest_digest='0'.repeat(64);return result;};
 await assert.rejects(h.start(),/SHA-256/);assert.deepEqual(h.connections,[]);
});
