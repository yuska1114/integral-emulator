// SPDX-License-Identifier: GPL-3.0-or-later
// Original synthetic GB cartridge/virtual routes, no commercial data.
import {syntheticROM} from './fixture.js';
import {digest,encode} from '../storage.js';
export function mobileProbeROM(){
  const rom=syntheticROM({cgb:true});rom.fill(0,0x134,0x143);rom.set(new TextEncoder().encode('INTEGRAL DEMO A'),0x134);
  const code=[0xf3,0x31,0xfe,0xff,0x3e,10,0xea,0,0,0x21,0,0xa1];
  const calls=[];
  function transfer(byte){code.push(0x3e,byte,0xcd,0,0);calls.push(code.length-2);}
  function packet(cmd,data=[]){
    const body=[cmd,0,0,data.length,...data],sum=body.reduce((a,b)=>a+b,0);
    for(const b of [0x99,0x66,...body,sum>>8,sum&255,0x80,0,0x4b,...new Array(100).fill(0x4b)])transfer(b);
  }
  const ascii=s=>[...new TextEncoder().encode(s)];
  packet(0x10,ascii('NINTENDO'));
  packet(0x12,[0,...ascii('#9677')]);
  packet(0x21,[0,0,...new Array(8).fill(0)]);
  packet(0x28,ascii('numbers-a.invalid'));
  packet(0x23,[127,0,0,1,0,80]);
  packet(0x15,[0,...ascii('GET /connect HTTP/1.0\r\nHost: numbers-a.invalid\r\n\r\n')]);
  packet(0x15,[0]);
  packet(0x24,[0]);
  packet(0x23,[127,0,0,1,0,80]);
  packet(0x15,[0,...ascii('GET /number HTTP/1.0\r\nHost: numbers-a.invalid\r\n\r\n')]);
  packet(0x15,[0]);
  // Marker then a visible, audible game loop, battery frame counter/input.
  code.push(0x3e,0x6d,0xea,0x10,0xa0,0xaf,0xe0,0x40,0x21,0,0x80,0x06,16,0x3e,0xaa,0x22,0x05,0x20,0xfa,
    0x3e,0xe4,0xe0,0x47,0x3e,0x91,0xe0,0x40,0x3e,0x80,0xe0,0x26,0x3e,0x77,0xe0,0x24,0x3e,0xff,0xe0,0x25,0x3e,0x80,0xe0,0x11,0x3e,0xf0,0xe0,0x12,0x3e,0x80,0xe0,0x14);
  const loop=0x150+code.length;
  code.push(0xf0,0x44,0xfe,0x90,0x20,0xfa,0x21,0,0xa0,0x34,0x3e,0x10,0xe0,0,0xf0,0,0xea,1,0xa0,0xf0,0x44,0xfe,0x90,0x28,0xfa,0xc3,loop&255,loop>>8);
  const routine=0x150+code.length;
  // Transfer one serial byte through SB/SC, store RX, wait one frame so the
  // same native bridge's mobile_loop can service asynchronous commands.
  code.push(0xe0,1,0x3e,0x81,0xe0,2,0xf0,2,0xe6,0x80,0x20,0xfa,0xf0,1,0x22,
    0xf0,0x44,0xfe,0x90,0x20,0xfa,0xf0,0x44,0xfe,0x90,0x28,0xfa,0xc9);
  for(const i of calls){code[i]=routine&255;code[i+1]=routine>>8;}
  rom.set(code,0x150);rom[0x14d]=0;for(let i=0x134;i<=0x14c;i++)rom[0x14d]=(rom[0x14d]-rom[i]-1)&255;
  return rom;
}
export async function mobileContract(){
  const eeprom=new Uint8Array(512);eeprom[0]=77;eeprom[1]=65;const sum=eeprom[0]+eeprom[1];eeprom[0xbe]=sum>>8;eeprom[0xbf]=sum&255;
  const entries=[['adapter_eeprom','eeprom',eeprom],['dns_routes','dns',new TextEncoder().encode(JSON.stringify({schema_version:1,routes:[{name:'numbers-a.invalid',endpoint:'mobile-gateway'}]}))],['http_routes','http',new TextEncoder().encode(JSON.stringify({schema_version:1,initial_state:{connected:false},routes:[{host:'numbers-a.invalid',method:'GET',path:'/connect',requires:{connected:false},sets:{connected:true},status:204,headers:{}},{host:'numbers-a.invalid',method:'GET',path:'/number',requires:{connected:true},sets:{},status:200,headers:{'Content-Type':'application/octet-stream'},body:{content_id:'number',offset:0,length:2}}]}))],['content_number','number',new TextEncoder().encode('42\n')]];
  return {schema_version:2,adapter_id:'gb_mobile_v2',package_id:'synthetic',release_id:'1',package_digest:'a'.repeat(64),runtime_capability_version:2,artifacts:await Promise.all(entries.map(async([role,content_id,bytes])=>({role,content_id,size:bytes.length,sha256:await digest(bytes),data:encode(bytes)})))};
}
