// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import {SaveJournal, digest, encode, accountScope, inspectROM} from "../storage.js";
import {syntheticROM} from "./fixture.js";

class MemoryStorage {
  values = new Map();
  async put(store, value) { this.values.set(value.key, structuredClone(value)); }
  async putMany(store,values) { for(const value of values)await this.put(store,value); }
  async removeMany(store,keys) { for(const key of keys)await this.remove(store,key); }
  async get(store, key) { return structuredClone(this.values.get(key)); }
  async remove(store, key) { this.values.delete(key); }
  async list(store, scope) { return [...this.values.values()].filter(v => v.scope === scope).map(v => structuredClone(v)); }
}
async function fixture() {
  const storage = new MemoryStorage();
  const journal = new SaveJournal(storage, "test-account");
  const data = new Uint8Array([255, 255]);
  const record = await journal.begin({save_id: "save1", filename: "test.gb", sha256: "romhash"},
    {revision: 1, sha256: await digest(data)}, data, {game_session_id: "game1", fencing_token: 1});
  return {storage, journal, record};
}

test("uncertain upload keeps its original request ID and bytes across newer checkpoints", async () => {
  const {journal, record} = await fixture();
  await journal.checkpoint(record, new Uint8Array([1, 2]));
  let first;
  await assert.rejects(journal.flush(record, {uploadSave: async (id, body) => { first = structuredClone(body); throw new Error("lost ACK"); }}));
  await journal.checkpoint(record, new Uint8Array([3, 4]));
  await journal.flush(record, {uploadSave: async (id, body) => {
    assert.deepEqual(body, first);
    return {save: {revision: 2, sha256: await digest(new Uint8Array([1, 2]))}};
  }});
  await journal.flush(record, {uploadSave: async (id, body) => {
    assert.notEqual(body.request_id, first.request_id);
    assert.equal(body.expected_revision, 2);
    assert.equal(body.save_data, encode(new Uint8Array([3, 4])));
    return {save: {revision: 3, sha256: await digest(new Uint8Array([3, 4]))}};
  }});
  assert.equal(record.revision, 3);
  assert.equal(record.pending, null);
});

test("reload recovers a durable journal, acknowledges a lost response, then uses a new lease", async () => {
  const {journal, storage, record} = await fixture();
  await journal.checkpoint(record, new Uint8Array([1, 2]));
  await assert.rejects(journal.flush(record, {uploadSave: async () => {throw new Error("lost ACK");}}));
  await journal.checkpoint(record, new Uint8Array([3, 4]));
  const reload = new SaveJournal(storage, "test-account");
  const [pending] = await reload.list();
  await reload.reconcile(pending, {revision: 2, sha256: await digest(new Uint8Array([1, 2]))}, {game_session_id: "game2", fencing_token: 2});
  await reload.flush(pending, {uploadSave: async (id, body) => {
    assert.equal(body.expected_revision, 2);
    assert.equal(body.game_session_id, "game2");
    return {save: {revision: 3, sha256: pending.latest.hash}};
  }});
  assert.equal(pending.revision, 3);
});

test("conflicting desktop save is preserved without overwriting either version", async () => {
  const {journal, storage, record} = await fixture();
  await journal.checkpoint(record, new Uint8Array([1, 2]));
  await assert.rejects(journal.reconcile(record, {revision: 4, sha256: "changed"}, {game_session_id: "game2", fencing_token: 2}), /別の操作/);
  assert.equal((await storage.get("saves", record.key)).latest.data, encode(new Uint8Array([1, 2])));
});

test("identical SAVs create no upload and account/server namespaces cannot collide", async () => {
  const {journal, record} = await fixture();
  await journal.flush(record, {uploadSave: () => {throw new Error("unexpected upload");}});
  assert.notEqual(accountScope("https://one", "primary", "user1"), accountScope("https://one", "secondary", "user1"));
  assert.notEqual(accountScope("https://one", "primary", "user1"), accountScope("https://two", "primary", "user1"));
  assert.notEqual(accountScope("https://one", "primary", "user1"), accountScope("https://one", "primary", "user2"));
});

test("ROM registration validates GB and GBC metadata and header checksum", async () => {
  for (const cgb of [false, true]) {
    const data = syntheticROM({cgb});
    const file = {name: "test.gbc", size: data.length, arrayBuffer: async () => data.buffer};
    const rom = await inspectROM(file);
    assert.equal(rom.rom_header_title, "PWA TEST");
    assert.equal(rom.sha256, await digest(data));
    assert.equal(rom.region, "WORLD");
    data[0x14d] ^= 1;
    await assert.rejects(inspectROM(file), /チェックサム/);
  }
});


test("2SLOT journals reconcile a partial upload together and keep both saves when either conflicts", async () => {
  const storage=new MemoryStorage(),journal=new SaveJournal(storage,"pair");
  const data=new Uint8Array([255,255]),initial={revision:1,sha256:await digest(data)};
  const lock={game_session_id:"pair1",fencing_token:1};
  const records=await journal.beginMany([0,1].map(index=>({slot:{save_id:`save${index}`,filename:`rom${index}.gb`,sha256:`hash${index}`},save:initial,data})),lock);
  assert.equal(records[0].groupID,records[1].groupID);assert.deepEqual(records[0].groupSaveIDs,["save0","save1"]);
  await journal.checkpointMany(records,[new Uint8Array([10,11]),new Uint8Array([20,21])]);
  const serverSaves=[{...initial},{...initial}];let lost;
  await journal.flush(records[0],{uploadSave:async(id,body)=>{serverSaves[0]={revision:2,sha256:await digest(new Uint8Array([10,11]))};return{save:serverSaves[0]};}});
  await assert.rejects(journal.flush(records[1],{uploadSave:async(id,body)=>{lost=structuredClone(body);serverSaves[1]={revision:2,sha256:await digest(new Uint8Array([20,21]))};throw new Error("lost ACK");}}));
  const restored=await journal.list();
  await journal.reconcileMany(restored,serverSaves,{game_session_id:"pair2",fencing_token:2});
  assert.ok(restored.every(record=>record.pending===null && record.revision===2));
  await journal.checkpointMany(restored,[new Uint8Array([30,31]),new Uint8Array([40,41])]);
  const before=structuredClone(restored);
  await assert.rejects(journal.reconcileMany(restored,[serverSaves[0],{revision:3,sha256:"foreign"}],{game_session_id:"pair3",fencing_token:3}));
  assert.deepEqual(restored,before);assert.equal((await journal.list()).length,2);
  assert.ok(lost.request_id);await journal.removeMany(restored);assert.deepEqual(await journal.list(),[]);
});


test("SAV quarantine entered while making an upload durable prevents starting its PUT",async()=>{
 const {journal,record,storage}=await fixture();await journal.checkpoint(record,new Uint8Array([1,2]));
 let allowed=true,release,entered;const begun=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;}),put=storage.put.bind(storage);
 storage.put=async(...args)=>{await put(...args);entered();await waiting;};let uploads=0;
 const task=journal.flush(record,{uploadSave:async()=>{uploads++;throw Error('must not start during quarantine');}},{allowed:()=>allowed});await begun;allowed=false;release();assert.equal(await task,false);assert.equal(uploads,0);assert.ok(record.pending);assert.equal(record.revision,1);
 storage.put=put;allowed=true;await journal.flush(record,{uploadSave:async()=>({save:{revision:2,sha256:await digest(new Uint8Array([1,2]))}})},{allowed:()=>allowed});assert.equal(record.revision,2);assert.equal(record.pending,null);
});
test("quarantined group checkpoint cannot replace the last healthy batteries after digest yields",async()=>{
 const {journal,record,storage}=await fixture(),before=structuredClone(record);let allowed=true;
 const task=journal.checkpointMany([record],[new Uint8Array([1,2])],{allowed:()=>allowed});allowed=false;assert.equal(await task,false);assert.deepEqual(record,before);assert.deepEqual(await storage.get('saves',record.key),before);
});
