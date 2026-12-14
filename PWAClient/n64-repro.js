// SPDX-License-Identifier: GPL-3.0-or-later
// Versioned binary container: JSON inventory and SHA-256-verified payloads.
const MAGIC=new TextEncoder().encode('INTN64R1');
export function checkpointInputTail(run,checkpoint){
 const inputs=(run.inputs||checkpoint.inputs||[]).filter(e=>e.seq>checkpoint.inputSeq&&(e.generation||0)===(checkpoint.generation||0));
 let expected=checkpoint.inputSeq+1,complete=run.frozen===true&&(run.generation||0)===(checkpoint.generation||0);
 for(const e of inputs){if(e.seq!==expected)complete=false;expected=e.seq+1;}
 if(expected!==(run.inputSeq??checkpoint.inputSeq)+1)complete=false;
 return {inputs,inputTraceComplete:complete};
}
export const sha256=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(v=>v.toString(16).padStart(2,'0')).join('');
export async function packRepro(manifest,files){
 files=Object.fromEntries(Object.entries(files).map(([name,data])=>[name,data instanceof Blob?data:new Blob([data])]));
 const inventory=[];for(const [name,blob] of Object.entries(files)){const data=new Uint8Array(await blob.arrayBuffer());inventory.push({name,bytes:data.length,sha256:await sha256(data)});}
 const json=new TextEncoder().encode(JSON.stringify({...manifest,schema:'integral-n64-repro-v1',files:inventory})),length=new Uint8Array(4);new DataView(length.buffer).setUint32(0,json.length,true);
 return new Blob([MAGIC,length,json,...inventory.map(e=>files[e.name])],{type:'application/octet-stream'});
}
export async function unpackRepro(blob){
 if(blob.size>80*1024*1024)throw Error('再現データが大きすぎます。');
 const head=new Uint8Array(await blob.slice(0,12).arrayBuffer());if(head.length<12||!MAGIC.every((v,i)=>head[i]===v))throw Error('再現データの形式が不正です。');
 const length=new DataView(head.buffer).getUint32(8,true);if(length>4*1024*1024)throw Error('manifestが大きすぎます。');
 const manifest=JSON.parse(await blob.slice(12,12+length).text());if(manifest.schema!=='integral-n64-repro-v1'||!Array.isArray(manifest.files)||manifest.files.length>16)throw Error('manifestが不正です。');
 let offset=12+length;const files={};for(const e of manifest.files){if(!/^[a-z0-9._-]+$/i.test(e.name)||e.name in files||!Number.isSafeInteger(e.bytes)||e.bytes<0||offset+e.bytes>blob.size)throw Error('inventoryが不正です。');const data=blob.slice(offset,offset+e.bytes);if(await sha256(await data.arrayBuffer())!==e.sha256)throw Error('再現データのハッシュ不一致: '+e.name);files[e.name]=data;offset+=e.bytes;}
 if(offset!==blob.size)throw Error('再現データの末尾が不正です。');return {manifest,files};
}
export async function inflateState(blob){
 const reader=blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader(),parts=[];let bytes=0;
 while(true){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>32*1024*1024){await reader.cancel();throw Error('展開したステートが大きすぎます。');}parts.push(value);}
 return new Uint8Array(await new Blob(parts).arrayBuffer());
}
