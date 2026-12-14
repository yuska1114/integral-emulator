// SPDX-License-Identifier: GPL-3.0-or-later
export const LOG_DATABASE='integral-n64-diagnostics-v1';
export const LOG_LIMITS={sessions:10,bytes:2*1024*1024,events:5000};
const done=tx=>new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||new Error('診断ログの保存に失敗しました。'));tx.onabort=()=>reject(tx.error||new Error('診断ログの保存が中断されました。'));});
const get=request=>new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
export class N64LogStore {
  async open(){
    if(this.db)return this;
    this.db=await new Promise((resolve,reject)=>{
      const r=indexedDB.open(LOG_DATABASE,1);
      r.onupgradeneeded=()=>{r.result.createObjectStore('sessions',{keyPath:'id'});r.result.createObjectStore('chunks',{keyPath:['id','batch']});};
      r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onblocked=()=>reject(new Error('診断ログを開けません。他のタブを閉じてください。'));
    });this.db.onversionchange=()=>{this.db.close();this.db=null;};return this;
  }
  async create(session){
    await this.open();const tx=this.db.transaction('sessions','readwrite'),complete=done(tx);
    tx.objectStore('sessions').add({...session,status:'recording',updated:session.created,bytes:0,eventCount:0,lastSeq:0,batch:0,truncatedEvents:0,droppedEvents:0});
    await complete;await this.prune();
  }
  async append(id,events,{ended=false,reason='',now=Date.now(),droppedEvents=0}={}){
    await this.open();let result;
    const tx=this.db.transaction(['sessions','chunks'],'readwrite'),complete=done(tx),sessions=tx.objectStore('sessions'),chunks=tx.objectStore('chunks');
    const r=sessions.get(id);r.onsuccess=()=>{
      const s=r.result;if(!s){tx.abort();return;}
      s.droppedEvents=(s.droppedEvents||0)+droppedEvents;
      const fresh=events.filter(e=>e.seq>s.lastSeq);
      for(const event of fresh){
        if(event.kind==='runtime-build')s.metadata.runtime=event.detail;if(event.kind==='runtime:ready')s.metadata.initialState=event.detail;
        const fault=event.kind==='first-tlb-fault'?event.detail:event.detail?.cpu?.firstTlbFault;
        if(fault?.available&&fault.captured&&fault.ordinal===1){
          s.metadata??={};const old=s.metadata.firstTlbFault;
          if(!old||(!old.complete&&fault.complete&&old.ordinal===fault.ordinal&&old.address===fault.address))s.metadata.firstTlbFault=fault;
        }
      }
      if(fresh.length){const bytes=new TextEncoder().encode(JSON.stringify(fresh)).length;chunks.put({id,batch:++s.batch,events:fresh,bytes});s.bytes+=bytes;s.eventCount+=fresh.length;s.lastSeq=fresh.at(-1).seq;}
      s.updated=now;if(ended){s.status='ended';s.reason=reason;s.ended=now;}
      const cursor=chunks.openCursor(IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]));
      cursor.onsuccess=()=>{
        const c=cursor.result;
        if(c&&(s.bytes>LOG_LIMITS.bytes||s.eventCount>LOG_LIMITS.events)&&c.value.batch<s.batch){
          s.bytes-=c.value.bytes;s.eventCount-=c.value.events.length;s.truncatedEvents+=c.value.events.length;c.delete();c.continue();return;
        }
        sessions.put(s);result=s;
      };
    };await complete;return result;
  }
  async list(){await this.open();const tx=this.db.transaction('sessions'),complete=done(tx),r=get(tx.objectStore('sessions').getAll());const rows=await r;await complete;return rows.sort((a,b)=>b.created-a.created);}
  async read(id){
    await this.open();const tx=this.db.transaction(['sessions','chunks']),complete=done(tx);
    const [session,chunks]=await Promise.all([get(tx.objectStore('sessions').get(id)),get(tx.objectStore('chunks').getAll(IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER])))]);
    await complete;if(!session)throw new Error('診断ログが見つかりません。');
    return {schema:'integral-pwa-n64-log-v1',exportedAt:new Date().toISOString(),session,events:chunks.flatMap(c=>c.events)};
  }
  async remove(id){
    await this.open();const tx=this.db.transaction(['sessions','chunks'],'readwrite'),complete=done(tx);
    tx.objectStore('sessions').delete(id);tx.objectStore('chunks').delete(IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]));await complete;
  }
  async prune(){
    const rows=await this.list(),expired=rows.slice(LOG_LIMITS.sessions).filter(s=>s.status==='ended'||Date.now()-s.updated>60000);
    for(const s of expired)await this.remove(s.id);
  }
  close(){this.db?.close();this.db=null;}
}
