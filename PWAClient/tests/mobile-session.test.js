// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from 'node:test';import assert from 'node:assert/strict';
import {MobileSessions,validateMobileContract} from '../mobile-session.js';import {SaveJournal,digest,decode} from '../storage.js';import {mobileContract} from './mobile-fixture.js';
class Memory {
  rows=new Map();async get(s,k){return structuredClone(this.rows.get(k));}async put(s,v){this.rows.set(v.key,structuredClone(v));}async remove(s,k){this.rows.delete(k);}async list(s,scope){return [...this.rows.values()].filter(r=>r.scope===scope).map(r=>structuredClone(r));}
}
const session={id:'mobile1',game_session_id:'game1',fencing_token:2,save_id:'save1',rom_id:'rom1',scenario_id:'default',package_id:'synthetic',release_id:'1',package_digest:'a'.repeat(64),status:'RUNNING'};
async function fixture(){
  const storage=new Memory(),journal=new SaveJournal(storage,'scope'),data=new Uint8Array([255,255]);let save={revision:1,sha256:await digest(data)},bytes=data.slice(),state={...session};const calls=[];
  const server={async request(method,path,body){calls.push({method,path,body});if(method==='GET'||path.endsWith('/heartbeat'))return {mobile_session:{...state}};if(path.endsWith('/complete')){state.status='COMPLETED';return {mobile_session:{...state}};}if(path.endsWith('/cancel')){state.status='CANCELLED';return {};}throw new Error('unexpected API '+path);},async downloadSave(){return {save:{...save},data:bytes.slice()};},async uploadSave(id,body){calls.push({method:'PUT',body});assert.equal(body.game_session_id,'game1');assert.equal(body.fencing_token,2);assert.equal(body.expected_revision,save.revision);bytes=decode(body.save_data);save={revision:save.revision+1,sha256:await digest(bytes)};return {save:{...save}};}};
  const api=new MobileSessions(server,storage,'scope'),record=await journal.begin({save_id:'save1',sha256:'romhash',filename:'mobile.gb'},save,data,api.fence(session),{...session,cleanExit:false,runtimeFailed:false});await journal.checkpoint(record,new Uint8Array([1,2]));
  return {storage,journal,api,record,server,state,calls};
}
test('Mobile contracts enforce binding, hashes, size, capability and required roles',async()=>{
  for(const mutate of [c=>c.package_digest='b'.repeat(64),c=>c.runtime_capability_version=4,c=>c.artifacts[0].sha256='0'.repeat(64),c=>c.artifacts[0].size=1,c=>c.artifacts.splice(1,1),c=>c.artifacts[0].role='../eeprom']){
    const c=await mobileContract();mutate(c);await assert.rejects(validateMobileContract(c,session));
  }
  const c=await mobileContract(),checked=await validateMobileContract(c,session);assert.equal(checked.artifacts[0].bytes.length,512);assert.equal(c.artifacts[0].data,'');
});
test('lost Mobile creation response retries the durable request ID and never starts LOCAL_CLIENT',async()=>{
  const storage=new Memory();let first,attempts=0;const api=new MobileSessions({async request(m,path,body){assert.equal(path,'/mobile-sessions');if(!attempts++){first=structuredClone(body);throw new Error('lost ACK');}assert.deepEqual(body,first);return {mobile_session:session,runtime_contract:await mobileContract()};}},storage,'scope');
  const slot={save_id:'save1',rom_id:'rom1'};await assert.rejects(api.create(slot,'default'),/lost ACK/);await api.create(slot,'default');assert.equal(storage.rows.size,0);
  let rejectedID;api.server.request=async(m,p,b)=>{rejectedID=b.request_id;throw Object.assign(new Error('auth session conflict'),{status:409});};await assert.rejects(api.create(slot,'default'),/conflict/);assert.equal(storage.rows.size,0);
  api.server.request=async(m,p,b)=>{assert.notEqual(b.request_id,rejectedID);return {mobile_session:session,runtime_contract:await mobileContract()};};await api.create(slot,'default');
});
test('unclean or runtime failed exit cannot upload Mobile SAV and recovery discards only its draft',async()=>{
  for(const failed of [false,true]){const f=await fixture();f.record.mobile.runtimeFailed=failed;await assert.rejects(f.api.finish(f.record,f.journal),/正常終了/);assert.equal(await f.api.recover(f.record,f.journal),'discarded');assert.equal(f.calls.some(c=>c.method==='PUT'),false);assert.equal((await f.journal.list()).length,0);assert.equal(f.state.status,'CANCELLED');}
});
test('clean EXIT commits using the original fence then completes and removes the draft',async()=>{
  const f=await fixture();f.record.mobile.cleanExit=true;await f.journal.store(f.record);await f.api.finish(f.record,f.journal);assert.equal(f.calls.filter(c=>c.method==='PUT').length,1);assert.equal(f.state.status,'COMPLETED');assert.equal((await f.journal.list()).length,0);
});
test('lost complete ACK recovers by final hash without duplicate upload or a new lock',async()=>{
  const f=await fixture();f.record.mobile.cleanExit=true;await f.journal.store(f.record);const request=f.server.request;f.server.request=async(m,p,b)=>{const r=await request(m,p,b);if(p.endsWith('/complete'))throw new Error('lost complete ACK');return r;};await assert.rejects(f.api.finish(f.record,f.journal),/lost complete/);assert.equal(f.state.status,'COMPLETED');assert.equal((await f.journal.list()).length,1);await f.api.finish(f.record,f.journal);assert.equal(f.calls.filter(c=>c.method==='PUT').length,1);assert.equal((await f.journal.list()).length,0);
});
test('expired lease, changed fence and auth failures retain a clean final SAV without PUT',async()=>{
  for(const mode of ['expired','fence','auth']){const f=await fixture();f.record.mobile.cleanExit=true;await f.journal.store(f.record);if(mode==='expired')f.state.status='EXPIRED';if(mode==='fence')f.state.fencing_token++;if(mode==='auth')f.server.request=async()=>{throw Object.assign(new Error('login required'),{status:401});};await assert.rejects(f.api.finish(f.record,f.journal));assert.equal(f.calls.some(c=>c.method==='PUT'),false);assert.equal((await f.journal.list()).length,1);}
});
test('completed Mobile result with a different server hash is never discarded as synced',async()=>{const f=await fixture();f.state.status='COMPLETED';f.record.mobile.cleanExit=true;await assert.rejects(f.api.finish(f.record,f.journal),/一致/);assert.equal((await f.journal.list()).length,1);});
