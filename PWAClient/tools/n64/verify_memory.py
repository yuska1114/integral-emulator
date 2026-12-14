#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Inspect linked Wasm memory limits and generated JS stack size without starting a ROM."""
import json,hashlib,re
from pathlib import Path
PWA=Path(__file__).resolve().parents[2]
def number(data,pos):
 value=shift=0
 while True:
  byte=data[pos];pos+=1;value|=(byte&127)<<shift
  if not byte&128:return value,pos
  shift+=7
  if shift>63:raise ValueError('Invalid Wasm integer')
def limits(data):
 if data[:8]!=b'\0asm\x01\0\0\0':raise ValueError('Not a Wasm module')
 pos=8
 while pos<len(data):
  kind=data[pos];length,start=number(data,pos+1);pos=start+length
  if kind!=5:continue
  count,p=number(data,start)
  if count!=1:raise ValueError('Expected one native memory')
  flags,p=number(data,p);minimum,p=number(data,p);maximum,p=number(data,p) if flags&1 else (None,p)
  return {'minimum':minimum*65536,'maximum':None if maximum is None else maximum*65536}
 raise ValueError('Missing Wasm memory section')
def stack_pointer(data):
 pos=8
 while pos<len(data):
  kind=data[pos];length,start=number(data,pos+1);pos=start+length
  if kind!=6:continue
  count,p=number(data,start)
  # The fixed Emscripten 3.1.74 output starts with the mutable i32 stack pointer.
  if not count or data[p:p+3]!=bytes([0x7f,1,0x41]):raise ValueError('Unexpected Wasm stack global')
  pointer,p=number(data,p+3)
  if data[p]!=0x0b:raise ValueError('Unexpected Wasm stack initializer')
  return pointer
 raise ValueError('Missing Wasm globals')
def verify(root=PWA):
 baseline=json.loads((root/'tools/n64/memory-baseline.json').read_text())
 for name,h in baseline['files'].items():
  if hashlib.sha256((root/'runtime/n64'/name).read_bytes()).hexdigest()!=h:raise ValueError('Profile A must match the 999.0.0 reference: '+name)
 profiles=json.loads((root/'tools/n64/memory-profiles.json').read_text());catalog=json.loads((root/'runtime/n64/provenance.json').read_text());results=[]
 if catalog['memoryProfiles']['variants']!=[{**p,**{k:v for k,v in entry.items() if k in ('files','provenance_sha256')}} for p,entry in zip(profiles,catalog['memoryProfiles']['variants'],strict=True)]:raise ValueError('Memory catalog mismatch')
 reference=(root/'runtime/n64/mupen64plus_next_libretro.wasm').read_bytes();static_end=stack_pointer(reference)-profiles[0]['stackSize']
 for profile in profiles:
  base=root/'runtime/n64'/profile['base'];m=json.loads((base/'provenance.json').read_text());wasm=(base/'mupen64plus_next_libretro.wasm').read_bytes();memory=limits(wasm);pointer=stack_pointer(wasm)
  if m['memoryProfile']!=profile:raise ValueError('Profile mismatch')
  if pointer-static_end!=profile['stackSize']:raise ValueError('Linked stack mismatch: '+profile['id'])
  if memory['minimum']!=profile['initialMemory'] or memory['maximum'] is None:raise ValueError('Linked initial memory mismatch')
  if (memory['maximum']>memory['minimum'])!=bool(profile['allowMemoryGrowth']):raise ValueError('Linked growth flag mismatch')
  if profile.get('asyncifyStackSize'):
   size=profile['asyncifyStackSize'];js=(base/'mupen64plus_next_libretro.js').read_text()
   if not re.search(r'\bStackSize:'+str(size)+r'\b',js) or m['build']['ASYNCIFY_STACK_SIZE']!=size:raise ValueError('Asyncify size mismatch')
  for name,h in m['files'].items():
   if hashlib.sha256((base/name).read_bytes()).hexdigest()!=h:raise ValueError('Runtime checksum mismatch')
  results.append({'id':profile['id'],'stackSize':profile['stackSize'],'stackPointer':pointer,'allowMemoryGrowth':profile['allowMemoryGrowth'],**memory})
 return results
if __name__=='__main__':print(json.dumps(verify(),indent=2))
