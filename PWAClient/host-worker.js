// SPDX-License-Identifier: GPL-3.0-or-later
// Dedicated worker keeps both battery snapshots out of application storage.
import {HostCore} from './host-core.js';
import {wipeInputs} from './host-core-input.js';
let core=null,queue=Promise.resolve();
self.onmessage=({data})=>{queue=queue.then(async()=>{
  const {id,command,input}=data||{};
  if(!Number.isSafeInteger(id)||id<1)return;
  let result;
  try{
    if(command==='start'){
      try{core??=await HostCore.create();result=core.start(input);}finally{wipeInputs(input);}
    }else if(command==='stop'){core?.stop();result=true;}
    else if(command==='step'){if(!core)throw new Error('Host coreが未起動です。');result=core.step(input?.hostButtons,input?.remoteButtons,input?.rtcUnix);}
    else if(command==='checkpoint'){if(!core)throw new Error('Host coreが未起動です。');result=core.checkpoint(input?.rtcUnix);}
    else if(command==='finish'){if(!core)throw new Error('Host coreが未起動です。');result=core.finish(input?.rtcUnix);}
    else throw new Error('未対応のHostコマンドです。');
    const transfers=command==='step'?[...result.screens.map(s=>s.pixels.buffer),...result.audio.map(a=>a.buffer)]:command==='finish'?result.candidates.map(a=>a.buffer):[];
    self.postMessage({id,result},transfers);
  }catch(error){core?.stop();wipeInputs(input);self.postMessage({id,error:{message:error.message,code:error.code}});}
});};
