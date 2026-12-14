// SPDX-License-Identifier: GPL-3.0-or-later
import {N64LogStore} from './n64-log-store.js';
import {diagnosticValue} from './n64-log-data.js';
const store=new N64LogStore();let session,ready,queue=[],seq=0,bytes=0,dropped=0,lastPulse=performance.now(),pulse={},stale=false,closed=false;
let writes=Promise.resolve();
function event(kind,value){
  if(!session||closed)return;
  const item={seq:++seq,kind,at:new Date().toISOString(),workerMs:performance.now(),detail:diagnosticValue(value)};
  const size=new TextEncoder().encode(JSON.stringify(item)).length;
  if(queue.length>=1000||bytes+size>1024*1024){dropped++;return;}queue.push(item);bytes+=size;
}
function flush(options={}){
  const work=async()=>{
    await ready;const droppedCount=dropped;
    const batch=queue.slice(0,50);if(!batch.length&&!options.ended&&!droppedCount)return null;
    const saved=await store.append(session.id,batch,{...options,droppedEvents:droppedCount});
    dropped=Math.max(0,dropped-droppedCount);
    queue.splice(0,batch.length);bytes=new TextEncoder().encode(JSON.stringify(queue)).length;
    postMessage({type:'saved',id:session.id,lastSeq:saved.lastSeq,updated:saved.updated,truncatedEvents:saved.truncatedEvents,droppedEvents:saved.droppedEvents,pending:queue.length});return saved;
  };
  const result=writes.then(work);writes=result.catch(()=>{});return result;
}
async function drain(){const target=seq;do{await flush();}while(queue.some(e=>e.seq<=target));}
const timer=setInterval(()=>{if(session&&!closed)flush().catch(error=>postMessage({type:'storage-error',message:error.message}));},1000);
const heartbeat=setInterval(()=>{
  if(!session||closed)return;
  const age=performance.now()-lastPulse;event('heartbeat',{mainAgeMs:age,...pulse});
  if(age>6000&&!stale){stale=true;event('main-thread-stale',{mainAgeMs:age,note:'May also be background suspension or screen lock.'});}
  if(age<3000&&stale){stale=false;event('main-thread-responsive',{mainAgeMs:age});}
},2000);
self.onmessage=({data:m})=>{
  if(m.type==='start'){
    session=m.session;ready=store.create(session);ready.then(()=>{postMessage({type:'ready',id:session.id});event('recording-started',{});}).catch(error=>postMessage({type:'storage-error',message:error.message}));return;
  }
  if(m.type==='pulse'){lastPulse=performance.now();pulse=m.state;return;}
  if(m.type==='event'){event(m.kind,m.detail);return;}
  if(m.type==='flush')drain().then(()=>postMessage({type:'reply',request:m.request,ok:true})).catch(error=>postMessage({type:'reply',request:m.request,ok:false,message:error.message}));
  if(m.type==='finish'){
    clearInterval(timer);clearInterval(heartbeat);event('recording-ended',{reason:m.reason});
    closed=true;
    drain().then(()=>flush({ended:true,reason:m.reason})).then(()=>postMessage({type:'reply',request:m.request,ok:true})).catch(error=>postMessage({type:'reply',request:m.request,ok:false,message:error.message}));
  }
};
