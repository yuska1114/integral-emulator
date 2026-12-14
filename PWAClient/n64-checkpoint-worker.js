// SPDX-License-Identifier: GPL-3.0-or-later
import {CheckpointStore} from './n64-checkpoint-store.js';
const store=new CheckpointStore();let chain=Promise.resolve();
onmessage=({data:m})=>{chain=chain.then(async()=>{
 try{
  if(m.type==='start')await store.start(m.run);
  if(m.type==='restart'){const run=await store.run(m.session);if(run)await store.start({...run,frozen:m.frozen===true,generation:m.generation,inputs:[],inputSeq:0});}
  if(m.type==='continue'){const run=await store.run(m.session);if(run)await store.start({...run,frozen:false});}
  if(m.type==='capture'){
   const t=performance.now(),gzip=await new Response(new Blob([m.state]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
   const files={'state.gz':gzip,...Object.fromEntries(m.batteries.map((data,i)=>['save'+i+'.sav',data.buffer])), 'mempak.bin':m.mempak.buffer};
   await store.put({session:m.session,retentionLimit:m.retentionLimit||10,frame:m.frame,created:m.created,metadata:m.metadata,files,bytes:Object.values(files).reduce((n,b)=>n+b.byteLength,0)});
   postMessage({type:'saved',frame:m.frame,nativeFrame:m.metadata.frame,generation:m.metadata.generation||0,compressStoreMs:performance.now()-t,bytes:gzip.byteLength});
  }
  if(m.type==='freeze')await store.freeze(m.session,m.detail);
  if(m.type==='flush'){postMessage({type:'flushed',request:m.request});return;}
 }catch(error){postMessage({type:'error',message:error.message});}
 });};
