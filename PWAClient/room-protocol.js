// SPDX-License-Identifier: GPL-3.0-or-later
// GB fixed-Host v2 ABI carried by the existing v1 control protocol.
export const PROTOCOL = "gb_runtime_fixed_host_v1";
export const BUILD = "integral-gb-runtime-fixed-host-utc-v1";
export const SCOPE = "gb-runtime-fixed-host-media-v1";
export const TYPES = {CONFIG:2, VIDEO:3, AUDIO:4, INPUT:5, ACK:6, PING:7, PONG:8, STATE:9, TERMINAL:12, TERMINAL_ACK:13};
const MAX_PAYLOAD = 2*1024*1024;
export const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
export const nowUS = () => BigInt(Math.max(1,Math.round(performance.now()*1000)));
export function frame(type, sequence, payload, flags=0) {
  const result=new Uint8Array(16+payload.length),v=view(result);
  result.set([78,54,52,82,2,type]);v.setUint16(6,flags);v.setUint32(8,sequence);v.setUint32(12,payload.length);result.set(payload,16);return result;
}
export function hex(bytes) { return [...bytes].map(b=>b.toString(16).padStart(2,"0")).join(""); }
export async function validateManifest(session, userID, role='remote') {
  const m=session.manifest;
  if (!['host','remote'].includes(role) || !m || session.role!==role || m[role+'_user_id']!==userID || m[role==='host'?'remote_user_id':'host_user_id']===userID ||
      session.id!==m.session_id || session.protocol_id!==PROTOCOL || m.protocol_id!==PROTOCOL ||
      m.runtime_build_id!==BUILD || !Number.isSafeInteger(m.session_epoch) || m.session_epoch<1 ||
      !["battle","trade"].includes(m.requested_mode) || m.save_policy!==({battle:"discard",trade:"commit_pair"}[m.requested_mode])) throw new Error("ROOMのFixed Host契約が対応版と一致しません。");
  const fieldsToCheck=['session_id','host_user_id','remote_user_id','host_save_id','remote_save_id','host_game_type','remote_game_type','host_rom_header_title','remote_rom_header_title'];
  if(fieldsToCheck.some(k=>typeof m[k]!=='string'||!m[k]||m[k].length>128)||m.host_save_id===m.remote_save_id||m.host_platform!=='gb'||m.remote_platform!=='gb'||
      ['host_base_revision','remote_base_revision'].some(k=>!Number.isSafeInteger(m[k])||m[k]<0))throw new Error('ROOM manifestの参加者・ROM・SAV情報が不正です。');
  const fields={schema:"gb-runtime-fixed-host-manifest-v1",...m};
  const stable=JSON.stringify(Object.fromEntries(Object.keys(fields).sort().map(k=>[k,fields[k]]))).replace(/[\u007f-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(stable))));
  if (digest!==session.manifest_digest) throw new Error("ROOM manifestのSHA-256が一致しません。");
  return m;
}
export class RelayStream {
  constructor(sessionID,onPair,onFrame,role='remote') {if(!['host','remote'].includes(role))throw new Error('Relay roleが不正です。');this.role=role;this.sessionID=sessionID;this.onPair=onPair;this.onFrame=onFrame;this.pending=new Uint8Array();this.stage=0;this.sequences=new Map();}
  feed(bytes) {
    if (!(bytes instanceof Uint8Array) || this.pending.length+bytes.length>MAX_PAYLOAD+65552) throw new Error("Relay受信上限を超えました。");
    const all=new Uint8Array(this.pending.length+bytes.length);all.set(this.pending);all.set(bytes,this.pending.length);let pos=0;
    while(pos<all.length){
      if(this.stage<2){
        const end=all.indexOf(10,pos);if(end<0){if(all.length-pos>1024)throw new Error("Relay handshakeが長すぎます。");break;}
        const expected=this.stage===0?`N64RUNTIME1 AUTHENTICATED ${this.sessionID} ${this.role}`:`N64RUNTIME1 PAIRED ${this.sessionID}`;
        if(end-pos>1024 || new TextDecoder("ascii",{fatal:true}).decode(all.subarray(pos,end))!==expected)throw new Error("Relay handshakeが一致しません。");
        pos=end+1;if(++this.stage===2)this.onPair();continue;
      }
      if(all.length-pos<16)break;
      const h=view(all.subarray(pos)),type=h.getUint8(5),flags=h.getUint16(6),seq=h.getUint32(8),size=h.getUint32(12);
      const sizes=this.role==='host'?{5:16,7:8,9:8,13:40}:{2:65536,3:MAX_PAYLOAD,4:8192,6:24,8:8,9:8,12:40};
      if(h.getUint32(0)!==0x4e363452 || h.getUint8(4)!==2 || !(type in sizes) || size>sizes[type] || (type!==3&&flags!==0) || flags&~1 || (![2,3,4].includes(type)&&size!==sizes[type]))throw new Error("Relayフレームが不正です。");
      if(all.length-pos<16+size)break;
      const channel=[2,3].includes(type)?"video":type,last=this.sequences.get(channel),delta=(seq-last)>>>0;
      if(type!==9 && last!==undefined && (!delta||delta>=0x80000000))throw new Error("Relayフレームの順序が不正です。");
      if(type!==9)this.sequences.set(channel,seq);
      // The authenticated Relay creates STATE=RESUMED after a new peer socket.
      // Its directional filters also start a new sequence epoch at that boundary.
      // Peers cannot send STATE through either Relay/Gateway direction filter.
      if(type===TYPES.STATE&&view(all.subarray(pos+16,pos+24)).getUint32(0)===2)this.sequences.clear();
      this.onFrame(type,flags,seq,all.slice(pos+16,pos+16+size));pos+=16+size;
    }
    this.pending=all.slice(pos);
  }
}
const STEPS=[7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,157,173,190,209,230,253,279,307,337,371,408,449,494,544,598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,5894,6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,18500,20350,22385,24623,27086,29794,32767];
const INDEX=[-1,-1,-1,-1,2,4,6,8,-1,-1,-1,-1,2,4,6,8];
export function encodeADPCM(pcm,rate=48000,timestamp=nowUS()) {
  const count=pcm.length/2;
  if(!(pcm instanceof Int16Array)||!Number.isInteger(count)||count<1||count>8169||!Number.isInteger(rate)||rate<8000||rate>192000||timestamp<=0n)throw new Error('PCM形式が不正です。');
  const payload=new Uint8Array(23+count),v=view(payload),pred=[pcm[0],pcm[1]],index=[0,0];
  v.setUint32(0,rate);v.setUint16(4,2);v.setUint16(6,count);v.setBigUint64(8,timestamp);v.setInt16(16,pred[0]);v.setInt16(20,pred[1]);
  for(let i=1;i<count;i++)for(let ch=0;ch<2;ch++){
    const step=STEPS[index[ch]];let magnitude=pcm[i*2+ch]-pred[ch],code=magnitude<0?8:0,reconstructed=step>>3;magnitude=Math.abs(magnitude);
    if(magnitude>=step){code|=4;magnitude-=step;reconstructed+=step;}
    if(magnitude>=(step>>1)){code|=2;magnitude-=step>>1;reconstructed+=step>>1;}
    if(magnitude>=(step>>2)){code|=1;reconstructed+=step>>2;}
    pred[ch]=Math.max(-32768,Math.min(32767,pred[ch]+(code&8?-reconstructed:reconstructed)));
    index[ch]=Math.max(0,Math.min(88,index[ch]+INDEX[code]));payload[23+i]|=code<<(ch*4);
  }
  return payload;
}
export function decodeADPCM(payload) {
  const v=view(payload);if(payload.length<24)throw new Error("ADPCMが短すぎます。");
  const rate=v.getUint32(0),count=v.getUint16(6);
  if(rate<8000||rate>192000||v.getUint16(4)!==2||!count||payload.length!==23+count||payload[18]>88||payload[22]>88||payload[19]||payload[23])throw new Error("ADPCM形式が不正です。");
  const pcm=new Int16Array(count*2),pred=[v.getInt16(16),v.getInt16(20)],index=[payload[18],payload[22]];pcm.set(pred);
  for(let i=1;i<count;i++)for(let ch=0;ch<2;ch++){
    const code=(payload[23+i]>>(ch*4))&15,step=STEPS[index[ch]];
    const diff=(step>>3)+(code&4?step:0)+(code&2?step>>1:0)+(code&1?step>>2:0);
    pred[ch]=Math.max(-32768,Math.min(32767,pred[ch]+(code&8?-diff:diff)));
    index[ch]=Math.max(0,Math.min(88,index[ch]+INDEX[code]));pcm[i*2+ch]=pred[ch];
  }
  return {pcm,rate};
}
export function h264Config(payload) {
  if(payload.length<8)throw new Error("H.264設定が短すぎます。");const v=view(payload),width=v.getUint16(0),height=v.getUint16(2),a=v.getUint16(4),b=v.getUint16(6);
  if(!width||width>1920||!height||height>1080||a<4||!b||8+a+b!==payload.length)throw new Error("H.264設定が不正です。");
  const sps=payload.subarray(8,8+a),pps=payload.subarray(8+a);if((sps[0]&31)!==7||(pps[0]&31)!==8)throw new Error("SPS/PPSが不正です。");
  const description=new Uint8Array(11+a+b);description.set([1,sps[1],sps[2],sps[3],255,225]);view(description).setUint16(6,a);description.set(sps,8);description[8+a]=1;view(description).setUint16(9+a,b);description.set(pps,11+a);
  return {codec:'avc1.'+hex(sps.subarray(1,4)),codedWidth:width,codedHeight:height,description,optimizeForLatency:true};
}
// This adapter is only for the pinned Fixed Host v2 encoder contract:
// Baseline + no frame reordering. Some VideoToolbox SPS omit VUI entirely,
// so WebKit infers a 16-picture reorder window despite that contract.
// Fill an absent bitstream restriction for this Baseline/no-B-frame contract.
// Existing VUI fields, coded pictures, dimensions, references and PPS stay intact.
export function fixedHostDecoderConfig(payload) {
  h264Config(payload);const v=view(payload),size=v.getUint16(4),sps=payload.subarray(8,8+size);
  if(sps[1]!==66)return payload;
  if(size>4096)throw new Error('GB ROOMのSPSが大きすぎます。');
  const rbsp=[];let zeros=0;
  for(let i=1;i<sps.length;i++){
    const b=sps[i];if(zeros>=2&&b===3){zeros=0;continue;}rbsp.push(b);zeros=b===0?zeros+1:0;
  }
  const bits=rbsp.flatMap(b=>Array.from({length:8},(_,i)=>(b>>(7-i))&1));let pos=24;
  const read=(n=1)=>{if(pos+n>bits.length)throw new Error('SPSが途中で切れています。');let value=0;while(n--)value=value*2+bits[pos++];return value;};
  const ue=()=>{let n=0;while(!read()){if(++n>30)throw new Error('SPS整数が大きすぎます。');}return 2**n-1+read(n);};
  ue();if(ue()>12)throw new Error('SPS frame_numが不正です。');const poc=ue();
  if(poc===0){if(ue()>12)throw new Error('SPS POCが不正です。');}
  else if(poc===1){read();ue();ue();const cycle=ue();if(cycle>255)throw new Error('SPS POC周期が大きすぎます。');for(let i=0;i<cycle;i++)ue();}
  else if(poc!==2)throw new Error('SPS POC方式が不正です。');
  const refs=ue();if(refs>16)throw new Error('SPS参照数が不正です。');read();ue();ue();if(!read())read();read();if(read())for(let i=0;i<4;i++)ue();
  const vuiPosition=pos;let result;
  if(read()){
    // Preserve aspect/color/timing/HRD. WebKit's encoder emits VUI with no
    // restriction, which otherwise makes its decoder infer a 16-frame window.
    if(read()){const ratio=read(8);if(ratio===255){read(16);read(16);}}
    if(read())read();
    if(read()){read(3);read();if(read())read(24);}
    if(read()){ue();ue();}
    if(read()){read(32);read(32);read();}
    const hrd=()=>{const count=ue();if(count>31)throw new Error('SPS HRDが大きすぎます。');read(8);for(let i=0;i<=count;i++){ue();ue();read();}read(20);};
    const nalHRD=read();if(nalHRD)hrd();const vclHRD=read();if(vclHRD)hrd();if(nalHRD||vclHRD)read();read();
    const restrictionPosition=pos;if(read())return payload; // Never override an explicit encoder restriction.
    result=bits.slice(0,restrictionPosition);
  }else{
    result=bits.slice(0,vuiPosition);result.push(1); // vui_parameters_present
    result.push(0,0,0,0,0,0,0,0); // aspect/overscan/color/chroma/timing/HRD/pic_struct absent
  }
  if(read()!==1||bits.slice(pos).some(b=>b!==0))throw new Error('SPS終端が不正です。');
  result.push(1,1); // restriction + motion vectors over boundary
  const emitUE=n=>{const code=(n+1).toString(2);result.push(...Array(code.length-1).fill(0),...[...code].map(Number));};
  for(const n of [2,1,16,16,0,Math.max(1,refs)])emitUE(n);
  result.push(1);while(result.length%8)result.push(0);
  const encoded=[sps[0]];zeros=0;
  for(let i=0;i<result.length;i+=8){const b=result.slice(i,i+8).reduce((a,n)=>a*2+n,0);if(zeros>=2&&b<=3){encoded.push(3);zeros=0;}encoded.push(b);zeros=b===0?zeros+1:0;}
  if(payload.length-size+encoded.length>65536)throw new Error('H.264設定が大きすぎます。');
  const packet=new Uint8Array(payload.length-size+encoded.length);packet.set(payload.subarray(0,8));view(packet).setUint16(4,encoded.length);packet.set(encoded,8);packet.set(payload.subarray(8+size),8+encoded.length);return packet;
}
