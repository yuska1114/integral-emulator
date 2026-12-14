// SPDX-License-Identifier: GPL-3.0-or-later
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onabort=t.onerror=e=>reject(e.target.error||t.error||Error('ステート保存失敗'));});
const value=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const range=session=>IDBKeyRange.bound([session,0],[session,Number.MAX_SAFE_INTEGER]);
const tables=['runs','states','catalog'];
export class CheckpointStore {
 async open(){
  if(this.db)return;
  this.db=await new Promise((resolve,reject)=>{
   const r=indexedDB.open('integral-n64-checkpoints-v1',2);
   r.onupgradeneeded=()=>{
    const db=r.result,t=r.transaction;
    if(!db.objectStoreNames.contains('runs'))db.createObjectStore('runs',{keyPath:'id'});
    if(!db.objectStoreNames.contains('states'))db.createObjectStore('states',{keyPath:['session','frame']});
    if(!db.objectStoreNames.contains('catalog')){
     const catalog=db.createObjectStore('catalog',{keyPath:['session','frame']});
     // Migrate local development snapshots without rewriting their binary data.
     t.objectStore('states').openCursor().onsuccess=e=>{const c=e.target.result;if(!c)return;const {files,...metadata}=c.value;catalog.put(metadata);c.continue();};
    }
   };
   r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
 }
 async start(run){
  await this.open();const t=this.db.transaction(tables,'readwrite'),p=done(t),s=t.objectStore('runs');s.put(run);
  const r=s.getAll();r.onsuccess=()=>{for(const old of r.result.sort((a,b)=>b.created-a.created).slice(10)){s.delete(old.id);for(const name of ['states','catalog'])t.objectStore(name).delete(range(old.id));}};await p;
 }
 async put(state){
  await this.open();const t=this.db.transaction(['states','catalog'],'readwrite'),p=done(t),s=t.objectStore('states'),catalog=t.objectStore('catalog');
  s.put(state);const {files,...metadata}=state;catalog.put(metadata);
  // Prune using small catalogue rows. Never clone/decompress all saved states per frame.
  const r=catalog.getAll();r.onsuccess=()=>{
   const rows=r.result.sort((a,b)=>b.created-a.created||b.frame-a.frame),per=new Map(),limits=new Map();let bytes=0;
   for(const row of rows){if(!limits.has(row.session))limits.set(row.session,row.retentionLimit||10);const count=(per.get(row.session)||0)+1;per.set(row.session,count);
    if(count>limits.get(row.session)||bytes+row.bytes>192*1024*1024){s.delete([row.session,row.frame]);catalog.delete([row.session,row.frame]);}else bytes+=row.bytes;
   }
  };await p;
 }
 async listRuns(){await this.open();const t=this.db.transaction('runs'),p=done(t),r=await value(t.objectStore('runs').getAll());await p;return r.sort((a,b)=>b.created-a.created);}
 async list(session){await this.open();const t=this.db.transaction('catalog'),p=done(t),r=await value(t.objectStore('catalog').getAll(range(session)));await p;return r.sort((a,b)=>b.frame-a.frame);}
 async read(session,frame){await this.open();const t=this.db.transaction('states'),p=done(t),r=await value(t.objectStore('states').get([session,frame]));await p;return r;}
 async run(id){await this.open();const t=this.db.transaction('runs'),p=done(t),r=await value(t.objectStore('runs').get(id));await p;return r;}
 async freeze(id,detail){const run=await this.run(id);if(run)await this.start({...run,...detail,frozen:true});}
 async remove(id){await this.open();const t=this.db.transaction(tables,'readwrite'),p=done(t);t.objectStore('runs').delete(id);for(const name of ['states','catalog'])t.objectStore(name).delete(range(id));await p;}
}
