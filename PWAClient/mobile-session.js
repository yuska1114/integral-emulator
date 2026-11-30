// SPDX-License-Identifier: GPL-3.0-or-later
import {decode,digest} from './storage.js';
const id=s=>typeof s==='string'&&/^[a-z0-9_.-]{1,95}$/.test(s),hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export async function validateMobileContract(c,session){
  if(!c||c.schema_version!==2||c.adapter_id!=='gb_mobile_v2'||!id(c.package_id)||!id(c.release_id)||!hash(c.package_digest)||![2,3].includes(c.runtime_capability_version)||c.package_id!==session.package_id||c.release_id!==session.release_id||c.package_digest!==session.package_digest||!Array.isArray(c.artifacts)||!c.artifacts.length||c.artifacts.length>32)throw new Error('Mobile Runtime契約が対応版と一致しません。');
  const roles=new Set(),ids=new Set(),artifacts=[];let total=0;
  try{
    for(const a of c.artifacts){
      if(!id(a.role)||!id(a.content_id)||roles.has(a.role)||ids.has(a.content_id)||!hash(a.sha256)||!Number.isSafeInteger(a.size)||a.size<0||a.size>16*1024*1024||(total+=a.size)>32*1024*1024||typeof a.data!=='string'||a.data.length>Math.ceil(a.size/3)*4+4)throw new Error('Mobile配信資材の形式が不正です。');
      const bytes=decode(a.data);a.data='';artifacts.push({...a,bytes});if(bytes.length!==a.size||await digest(bytes)!==a.sha256)throw new Error('Mobile配信資材のSHA-256が一致しません。');roles.add(a.role);ids.add(a.content_id);
    }
    if(!['adapter_eeprom','dns_routes','http_routes'].every(r=>roles.has(r))||artifacts.find(a=>a.role==='adapter_eeprom').size!==512)throw new Error('MobileのEEPROM/通信定義が不足しています。');
    return {schema_version:2,adapter_id:c.adapter_id,package_id:c.package_id,release_id:c.release_id,package_digest:c.package_digest,runtime_capability_version:c.runtime_capability_version,artifacts};
  }catch(error){for(const a of artifacts)a.bytes.fill(0);throw error;}
}
export function checkMobileSession(s,expected){
  if(!s||typeof s.id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(s.id)||typeof s.game_session_id!=='string'||!s.game_session_id||!Number.isSafeInteger(s.fencing_token)||s.fencing_token<1||s.save_id!==expected.save_id||s.rom_id!==expected.rom_id||s.scenario_id!==expected.scenario_id||!id(s.package_id)||!id(s.release_id)||!hash(s.package_digest))throw new Error('MobileセッションのROM/SAV契約が不正です。');
  if(expected.id&&['id','game_session_id','fencing_token','package_digest','package_id','release_id'].some(k=>s[k]!==expected[k]))throw new Error('Mobileセッションの権限が変わりました。');return s;
}
export class MobileSessions {
  constructor(server,storage,scope){Object.assign(this,{server,storage,scope});}
  fence(s){return {game_session_id:s.game_session_id,fencing_token:s.fencing_token};}
  path(s,tail=''){return `/mobile-sessions/${encodeURIComponent(s.id)}${tail?'/'+tail:''}`;}
  async scenarios(slot){
    const result=await this.server.request('POST','/mobile-scenarios',{save_id:slot.save_id,rom_id:slot.rom_id});
    if(result.rom_header_title!==slot.rom_header_title||!Array.isArray(result.scenarios)||!result.scenarios.length||result.scenarios.length>128||result.scenarios.some(s=>!id(s.scenario_id)||typeof s.display_name!=='string')||new Set(result.scenarios.map(s=>s.scenario_id)).size!==result.scenarios.length)throw new Error('Mobileシナリオ一覧が不正です。');return result.scenarios;
  }
  async create(slot,scenario_id){
    const key=JSON.stringify([this.scope,'mobile-create',slot.rom_id,slot.save_id,scenario_id]);let pending=await this.storage.get('settings',key);
    if(!pending){pending={key,scope:this.scope,body:{save_id:slot.save_id,rom_id:slot.rom_id,scenario_id,request_id:'mobile-create:'+crypto.randomUUID()}};await this.storage.put('settings',pending);}
    let result;
    try{result=await this.server.request('POST','/mobile-sessions',pending.body);}
    catch(error){if([400,403,404,409,422].includes(error.status))await this.storage.remove('settings',key);throw error;}
    const s=checkMobileSession(result.mobile_session,pending.body);
    if(s.status!=='RUNNING'){await this.storage.remove('settings',key);throw new Error('前回のMobile作成は終了済みです。もう一度STARTしてください。');}
    try{const contract=await validateMobileContract(result.runtime_contract,s);await this.storage.remove('settings',key);return {session:s,contract};}
    catch(error){await this.cancel(s,'invalid runtime contract').catch(()=>{});throw error;}
  }
  async get(s){return checkMobileSession((await this.server.request('GET',this.path(s))).mobile_session,s);}
  async heartbeat(s){const next=checkMobileSession((await this.server.request('POST',this.path(s,'heartbeat'),this.fence(s))).mobile_session,s);if(next.status!=='RUNNING')throw new Error('Mobileセッションは終了しています。');return next;}
  async cancel(s,reason='client canceled'){return this.server.request('POST',this.path(s,'cancel'),{...this.fence(s),reason});}
  async prepare(record,journal){
    const s=await this.get(record.mobile);if(s.status!=='RUNNING')throw new Error(`Mobileセッションは${s.status}です。端末内のSAVを保持しています。`);await this.heartbeat(s);
    const save=await this.server.downloadSave(record.saveID);await journal.reconcile(record,save.save,this.fence(s));return s;
  }
  async finish(record,journal){
    if(!record.mobile.cleanExit||record.mobile.runtimeFailed)throw new Error('正常終了を確認できないMobile SAVは送信しません。');
    const s=await this.get(record.mobile);
    if(s.status==='COMPLETED'){
      const save=await this.server.downloadSave(record.saveID);if(save.save.sha256!==record.latest.hash)throw new Error('Mobile終了結果のSAVが一致しません。');
    }else{
      await this.prepare(record,journal);await journal.flush(record,this.server);await journal.flush(record,this.server);
      const completed=checkMobileSession((await this.server.request('POST',this.path(s,'complete'),this.fence(s))).mobile_session,s);if(completed.status!=='COMPLETED')throw new Error('Mobileの終了を確認できません。EXITで再試行してください。');
    }
    await journal.remove(record);
  }
  async recover(record,journal){
    if(record.mobile.cleanExit&&!record.mobile.runtimeFailed){await this.finish(record,journal);return 'saved';}
    // Native Mobile also rejects an incomplete Runtime result. Never recover
    // this draft through a LOCAL_CLIENT lock or send its candidate to the API.
    try{await this.cancel(record.mobile,'unclean browser exit');}catch(error){if(error.status===401)throw error;}
    await journal.remove(record);return 'discarded';
  }
}
