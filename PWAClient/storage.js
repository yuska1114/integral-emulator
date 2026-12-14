// SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
// SPDX-License-Identifier: GPL-3.0-or-later
const DATABASE = "integral-pwa-v1";

export function gbRuntimeOptions(value = {}) {
  if(!value || typeof value!=="object")value={};
  return {
    sgbEnabled: value.sgbEnabled !== false,
    irOffDelayTicks: Number.isInteger(value.irOffDelayTicks) && value.irOffDelayTicks >= 0 && value.irOffDelayTicks <= 256 ? value.irOffDelayTicks : 32,
  };
}

// Active gameplay keeps a crash journal even after a successful sync. Only
// unresolved uploads or a failed sync are warnings during normal execution.
export function saveRecoveryRecords(records, activeRecords = [], syncFailed = false) {
  const active = new Set(activeRecords.map(record => record.key));
  return records.filter(record => {
    if (record.mobile && (!record.mobile.cleanExit || record.mobile.runtimeFailed)) return false;
    if (!record.pending && record.latest?.hash === record.baseHash) return false;
    return !active.has(record.key) || Boolean(record.pending) || syncFailed || Boolean(record.mobile?.cleanExit);
  });
}

// IndexedDB getAll() sorts random save IDs, not cartridge/Transfer Pak roles.
// Preserve the original binding order when acquiring a replacement N64 lease.
export function orderSaveRecoveryRecords(records) {
  const expected=records[0]?.groupSaveIDs || (records.length?[records[0].saveID]:[]);
  const byID=new Map(records.map(record=>[record.saveID,record]));
  if(!expected.length || expected.length!==records.length || new Set(expected).size!==expected.length || expected.some(id=>!byID.has(id)))throw new Error("未完了SAVの組み合わせを確認できません。端末内のSAVを保持しています。");
  return expected.map(id=>byID.get(id));
}

export async function digest(data, algorithm = "SHA-256") {
  const bytes = await crypto.subtle.digest(algorithm, data);
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function encode(data) {
  let binary = "";
  for (let offset = 0; offset < data.length; offset += 8192) {
    binary += String.fromCharCode(...data.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

export function decode(text) {
  return Uint8Array.from(atob(text), value => value.charCodeAt(0));
}

export function accountScope(baseURL, serverID, userID) {
  return JSON.stringify([baseURL, serverID, userID]);
}

// Only identities are remembered; ROM/SAV bytes remain in their existing stores.
export function gbLaunchPreference(selected) {
  return {count:selected.length,roms:selected.map(slot=>({slot:Number(slot.slot),sha256:slot.sha256}))};
}

export function gbLaunchPreset(slots, preference) {
  const available=slots.filter(slot=>slot.rom_id&&slot.platform==='gb');
  const remembered=Array.isArray(preference?.roms)?preference.roms:[];
  const count=preference?.count===2&&remembered.length===2&&available.length>=2?2:1;
  const chosen=[];
  for(let index=0;index<2;index++){
    const wanted=remembered[index],unused=available.filter(slot=>!chosen.includes(String(slot.slot)));
    const matching=unused.filter(slot=>typeof wanted?.sha256==='string'&&slot.sha256===wanted.sha256);
    const slot=matching.find(slot=>Number(slot.slot)===wanted?.slot)||matching[0]||unused[0];
    chosen.push(slot?String(slot.slot):'');
  }
  return {count,slots:chosen};
}

export async function inspectROM(file) {
  if (/\.(z64|n64|v64)$/i.test(file.name)) return inspectN64ROM(file);
  if (!/\.(gb|gbc)$/i.test(file.name) || file.size < 0x150 || file.size > 8 * 1024 * 1024) {
    throw new Error("有効なGB / GBC ROM（最大8 MiB）を選んでください。");
  }
  const data = new Uint8Array(await file.arrayBuffer());
  let checksum = 0;
  for (let index = 0x134; index <= 0x14c; index++) checksum = (checksum - data[index] - 1) & 255;
  if (checksum !== data[0x14d]) throw new Error("ROMヘッダーのチェックサムが一致しません。");
  let title = "";
  for (const byte of data.subarray(0x134, 0x144)) {
    if (byte === 0 || byte === 0x80 || byte === 0xc0) break;
    if (byte < 32 || byte > 126) throw new Error("ROMヘッダータイトルが不正です。");
    title += String.fromCharCode(byte);
  }
  title = title.trimEnd();
  if (!/[a-z0-9]/i.test(title)) throw new Error("ROMヘッダータイトルがありません。");
  return {
    filename: file.name, sha256: await digest(data), sha1: await digest(data, "SHA-1"),
    platform: "gb", region: data[0x14a] === 0 ? "JP" : data[0x14a] === 1 ? "WORLD" : "GB_UNKNOWN",
    rom_header_title: title, data,
  };
}

export async function inspectN64ROM(file) {
  if (!/\.(z64|n64|v64)$/i.test(file.name) || file.size < 4096 || file.size > 64*1024*1024 || file.size%4) throw new Error("有効なN64 ROM（.z64 / .n64 / .v64、最大64 MiB）を選んでください。");
  const data=new Uint8Array(await file.arrayBuffer());
  const signature=Array.from(data.subarray(0,4)).map(x=>x.toString(16).padStart(2,'0')).join('');
  const xor={'80371240':0,'37804012':1,'40123780':3}[signature];
  if(xor===undefined)throw new Error("N64 ROMのバイト順ヘッダーが不正です。");
  let title='';for(let offset=0x20;offset<0x34;offset++){const byte=data[offset^xor];if(!byte)break;if(byte<32||byte>126)throw new Error("N64 ROMのタイトルが不正です。");title+=String.fromCharCode(byte);}
  title=title.trim();if(!/[a-z0-9]/i.test(title))throw new Error("N64 ROMヘッダータイトルがありません。");
  const code=data[0x3e^xor],country=String.fromCharCode(code),region={J:'JP',E:'US',P:'EU',D:'EU',F:'EU',I:'EU',S:'EU',U:'EU',X:'EU',Y:'EU',A:'WORLD',B:'BR',C:'CN',K:'KR'}[country]||`N64_${code.toString(16).padStart(2,'0').toUpperCase()}`;
  return {filename:file.name,sha256:await digest(data),sha1:await digest(data,'SHA-1'),platform:'n64',region,rom_header_title:title,data};
}

export class Storage {
  async open() {
    this.db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => {
        for (const name of ["roms", "saves", "settings", "screenshots"]) {
          request.result.createObjectStore(name, {keyPath: "key"});
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("他のタブを閉じて再読込してください。"));
    });
    this.db.onversionchange = () => this.db.close();
    return this;
  }

  async transaction(store, mode, operation) {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction(store, mode);
      let request;
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onerror = () => reject(transaction.error || request?.error);
      transaction.onabort = () => reject(transaction.error || new Error("端末内への保存に失敗しました。"));
      try { request = operation(transaction.objectStore(store)); }
      catch(error) { transaction.abort();reject(error); }
    });
  }

  get(store, key) { return this.transaction(store, "readonly", object => object.get(key)); }
  put(store, value) { return this.transaction(store, "readwrite", object => object.put(value)); }
  putMany(store, values) {
    if (!values.length) return Promise.resolve();
    return this.transaction(store,"readwrite",object=>{let request;for(const value of values) request=object.put(value);return request;});
  }
  removeMany(store, keys) {
    if (!keys.length) return Promise.resolve();
    return this.transaction(store,"readwrite",object=>{let request;for(const key of keys) request=object.delete(key);return request;});
  }
  remove(store, key) { return this.transaction(store, "readwrite", object => object.delete(key)); }
  async list(store, scope) {
    const values = await this.transaction(store, "readonly", object => object.getAll());
    return values.filter(value => value.scope === scope);
  }
}

// A write-ahead save journal. An uncertain request stays immutable until acknowledged.
export class SaveJournal {
  constructor(storage, scope) { this.storage = storage; this.scope = scope; }
  key(saveID) { return JSON.stringify([this.scope, saveID]); }
  async begin(slot, save, data, lock, mobile = null) {
    const record = {
      key: this.key(slot.save_id), scope: this.scope, saveID: slot.save_id,
      filename: slot.filename, romHash: slot.sha256, revision: save.revision,
      baseHash: save.sha256, latest: {data: encode(data), hash: await digest(data)}, pending: null, lock,
    };
    if(mobile)record.mobile=mobile;
    await this.store(record);
    return record;
  }
  async beginMany(entries, lock, {executionMode="LOCAL_CLIENT"}={}) {
    const groupID = crypto.randomUUID(), groupSaveIDs = entries.map(entry=>entry.slot.save_id);
    const records = await Promise.all(entries.map(async ({slot,save,data})=>({
      key:this.key(slot.save_id),scope:this.scope,saveID:slot.save_id,filename:slot.filename,romHash:slot.sha256,
      revision:save.revision,baseHash:save.sha256,latest:{data:encode(data),hash:await digest(data)},pending:null,
      lock,groupID,groupSaveIDs,executionMode,
    })));
    await this.storeMany(records);return records;
  }
  storeMany(records) { return this.storage.putMany("saves",records); }
  removeMany(records) { return this.storage.removeMany("saves",records.map(record=>record.key)); }
  async checkpointMany(records, data, {allowed=()=>true}={}) {
    const latest = await Promise.all(data.map(async bytes=>({data:encode(bytes),hash:await digest(bytes)})));
    if(!allowed())return false;
    records.forEach((record,index)=>{record.latest=latest[index];});
    await this.storeMany(records);
  }
  store(record) { return this.storage.put("saves", record); }
  list() { return this.storage.list("saves", this.scope); }
  remove(record) { return this.storage.remove("saves", record.key); }
  async checkpoint(record, data) {
    record.latest = {data: encode(data), hash: await digest(data)};
    await this.store(record);
  }
  async flush(record, server, {allowed=()=>true}={}) {
    if(!allowed())return false;
    if (!record.pending && record.latest.hash !== record.baseHash) {
      record.pending = {
        request_id: crypto.randomUUID(), expected_revision: record.revision,
        save_data: record.latest.data, hash: record.latest.hash,
        game_session_id: record.lock.game_session_id, fencing_token: record.lock.fencing_token,
      };
      await this.store(record);
    }
    if(!allowed())return false;
    if (!record.pending) return true;
    const pending = record.pending;
    const {hash, ...body} = pending;
    const result = await server.uploadSave(record.saveID, body);
    if (result.save.sha256 !== hash) throw new Error("送信後のSAVのSHA-256が一致しません。");
    record.revision = result.save.revision;
    record.baseHash = hash;
    record.pending = null;
    await this.store(record);
    return true;
  }
  reconciled(record, save, lock) {
    const next = structuredClone(record);
    if (next.pending && save.revision === next.pending.expected_revision+1 && save.sha256 === next.pending.hash) {
      next.revision=save.revision;next.baseHash=save.sha256;next.pending=null;
    }
    if (save.revision !== next.revision || save.sha256 !== next.baseHash) {
      throw new Error("サーバーのSAVが別の操作で更新されています。未送信SAVを端末内に保持しています。確認してください。");
    }
    if (next.lock.game_session_id !== lock.game_session_id || next.lock.fencing_token !== lock.fencing_token) next.pending=null;
    next.lock=lock;return next;
  }
  async reconcile(record, save, lock) {
    Object.assign(record,this.reconciled(record,save,lock));await this.store(record);
  }
  async reconcileMany(records, saves, lock) {
    const next=records.map((record,index)=>this.reconciled(record,saves[index],lock));
    await this.storeMany(next);
    records.forEach((record,index)=>Object.assign(record,next[index]));
  }
}
