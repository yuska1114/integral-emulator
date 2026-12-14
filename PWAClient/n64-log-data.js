// SPDX-License-Identifier: GPL-3.0-or-later
// Accept diagnostic values only; never copy ROMs, saves or authentication state.
const forbidden=/^(rom|save|sav|srm|mempak|data|buffer|bytesData|token|password|authorization|cookie|secret|sessionKey|clock)$/i;
export function diagnosticValue(value,depth=0){
  if(depth>7)return '[depth limit]';
  if(value===null||typeof value==='boolean')return value;
  if(typeof value==='number')return Number.isFinite(value)?value:null;
  if(typeof value==='string')return value.slice(0,24000).replace(/Bearer\s+[^\s"']+/gi,'Bearer [redacted]').replace(/((?:password|token|authorization)["']?\s*[=:]\s*["']?)[^\s,;"'}]+/gi,'$1[redacted]');
  if(value instanceof Error)return {name:value.name,message:diagnosticValue(value.message),stack:diagnosticValue(value.stack||'')};
  if(ArrayBuffer.isView(value)||value instanceof ArrayBuffer)return '[binary omitted]';
  if(Array.isArray(value))return value.slice(0,64).map(x=>diagnosticValue(x,depth+1));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!forbidden.test(k)).slice(0,64).map(([k,v])=>[k,diagnosticValue(v,depth+1)]));
  return String(value);
}
export function logMetadata({version,cartridge={},transfer=[],runtime=null,restartOf=null}={}){
  const identity=s=>({filename:String(s.filename||'').slice(0,160),sha256:/^[a-f0-9]{64}$/.test(s.sha256||'')?s.sha256:null,platform:s.platform||null,region:s.region||null,title:String(s.rom_header_title||'').slice(0,80),size:Number(s.size)||0});
  return {pwaVersion:version,cartridge:identity(cartridge),transfer:transfer.map(s=>s?identity(s):null),restartOf,runtime:diagnosticValue(runtime),
    capabilities:{frameCounter:'frontend',videoPipeline:'availability reported per snapshot',cpu:'selected registers and interrupt history; availability reported per snapshot',rsp:false,rdp:false,vi:false,automaticFramebuffer:false,nativeMemoryProbe:false}};
}
export function logFilename(session){return `integral-pwa-n64-${new Date(session.created).toISOString().replaceAll(':','-')}-${session.id.slice(-8)}.json`;}
