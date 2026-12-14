#!/usr/bin/env python3
# SPDX-License-Identifier: CC0-1.0
"""Original MIPS III smoke ROMs. No Nintendo IPL3, game or SDK data."""
from pathlib import Path
import json,struct,hashlib
R={'zero':0,'t0':8,'t1':9,'t2':10,'t3':11,'t4':12,'t5':13,'t6':14,'t7':15,'s0':16,'s1':17,'s2':18,'s3':19,'s4':20,'s5':21,'s6':22,'s7':23,'t8':24,'t9':25,'k0':26,'k1':27}
class Assembler:
 def __init__(self):self.words=[];self.labels={};self.branches=[]
 def emit(self,w):self.words.append(w&0xffffffff)
 def i(self,op,rt,rs,imm):self.emit((op<<26)|(R[rs]<<21)|(R[rt]<<16)|(imm&65535))
 def li(self,rt,value):self.i(15,rt,'zero',value>>16);self.i(13,rt,rt,value)
 def sw(self,rt,offset,rs):self.i(43,rt,rs,offset)
 def lw(self,rt,offset,rs):self.i(35,rt,rs,offset)
 def add(self,rt,rs,n):self.i(9,rt,rs,n)
 def label(self,name):self.labels[name]=len(self.words)
 def branch(self,op,rs,rt,name):self.branches.append((len(self.words),op,rs,rt,name));self.emit(0);self.emit(0)
 def b(self,name):self.branch(4,'zero','zero',name)
 def reg(self,fn,rd,rs,rt='zero',shift=0):self.emit((R[rs]<<21)|(R[rt]<<16)|(R[rd]<<11)|(shift<<6)|fn)
 def finish(self):
  for n,op,rs,rt,name in self.branches:self.words[n]=(op<<26)|(R[rs]<<21)|(R[rt]<<16)|((self.labels[name]-n-1)&65535)
  return b''.join(struct.pack('>I',w) for w in self.words)
def generate(mode, probes=False, interrupts=False, faults=False):
 boot=Assembler();boot.li('t0',0xb0001000);boot.li('t1',0x80000400);boot.li('t2',0xb0009000);boot.label('copy');boot.lw('t3',0,'t0');boot.sw('t3',0,'t1');boot.add('t0','t0',4);boot.add('t1','t1',4);boot.branch(5,'t0','t2','copy');boot.li('t0',0x80000400);boot.reg(8,'zero','t0');boot.emit(0)
 a=Assembler();a.emit(0x40806000) # MTC0 zero, Status: interrupts disabled.
 for r,v in [('s0',0xa4400000),('s1',0xa0010000),('s2',0xa0100000),('s4',0xa4800000),('s5',0xa0003000),('s6',0xa4100000),('s7',0xa0004000)]:a.li(r,v)
 a.li('t0',0x4c414231);a.sw('t0',0,'s1');a.add('s3','zero',0)
 for off,val in enumerate([0x3202 if mode=='controller' else 0x320e,0x100000,320,2,0,0x03e52239,525,0xc15,0xc150c15,0x006c02ec,0x002501ff,0x000e0204,0x200,0x400]):
  a.li('t0',val);a.sw('t0',off*4,'s0')
 if probes:
  def packet(port, tx, rx):
   data=bytearray(64);body=bytes([0]*port+[len(tx),rx]+tx+[0]*rx+[0xfe]);data[:len(body)]=body;data[63]=1
   for off in range(0,64,4):a.li('t0',int.from_bytes(data[off:off+4],'big'));a.sw('t0',off,'s5')
   a.li('t0',0x3000);a.sw('t0',0,'s4');a.li('t0',0x1fc007c0);a.sw('t0',0x10,'s4')
   label='probe_si_'+str(len(a.words));a.label(label);a.lw('t0',0x18,'s4');a.i(12,'t0','t0',3);a.branch(5,'t0','zero',label)
   a.li('t0',0x3000);a.sw('t0',0,'s4');a.li('t0',0x1fc007c0);a.sw('t0',4,'s4')
   label='probe_read_'+str(len(a.words));a.label(label);a.lw('t0',0x18,'s4');a.i(12,'t0','t0',3);a.branch(5,'t0','zero',label);a.sw('zero',0x18,'s4')
  def pak(port,address,value):packet(port,[3,address>>8,address&255]+[value]*32,1)
  packet(4,[5,0]+[0x6d]*8,1)
  for port in range(4):
   pak(port,0x8000,0x84);pak(port,0xa000,0);pak(port,0xc000,0x0a)
   if port==1:
    pak(port,0xa000,1);pak(port,0xc000,8);pak(port,0xa000,2);pak(port,0xe000,0x17)
    pak(port,0xa000,1);pak(port,0xc000,0)
   pak(port,0xa000,2);pak(port,0xe000,0x71+port)
 if interrupts or faults:
  # Original guest IRQ handler: acknowledge DP/VI and return with ERET.
  # Uses only k0/k1, which the test program does not otherwise use.
  h=Assembler()
  if faults:
   h.emit(0x401a6800);h.i(12,'k0','k0',0x7c);h.branch(4,'k0','zero','irq')
   h.emit(0x401b7000);h.add('k1','k1',4);h.emit(0x409b7000);h.emit(0x42000018);h.emit(0)
   h.label('irq')
  h.li('k0',0xa4300000);h.li('k1',0x800);h.sw('k1',0,'k0');h.li('k0',0xa4400000);h.sw('zero',0x10,'k0');h.emit(0x42000018);h.emit(0);h.finish()
  for vector in ([0x80000000,0x80000180] if faults else [0x80000180]):
   a.li('t1',vector)
   for i,value in enumerate(h.words):a.li('t0',value);a.sw('t0',i*4,'t1')
  a.li('t0',0xa430000c);a.li('t1',0x880);a.sw('t1',0,'t0')
  a.li('t0',0x401);a.emit(0x40886000) # MTC0 t0, Status: IE + IM2, EXL/ERL clear.
 a.label('frame');a.add('s3','s3',1);a.sw('s3',4,'s1')
 if faults:
  a.add('t0','zero',120);a.branch(5,'s3','t0','after_load_fault');a.li('t2',0x12345678);a.lw('t2',0,'zero');a.emit(0);a.label('after_load_fault')
  a.add('t0','zero',240);a.branch(5,'s3','t0','after_store_fault');a.sw('t2',0,'zero');a.emit(0);a.label('after_store_fault')
 # Controller 1 read through the emulated PIF/SI DMA, not a host-side marker.
 for off in range(0,64,4):a.sw('zero',off,'s5')
 for off,val in [(0,0xff010401),(8,0xfe000000),(60,1)]:a.li('t0',val);a.sw('t0',off,'s5')
 a.li('t0',0x3000);a.sw('t0',0,'s4');a.li('t0',0x1fc007c0);a.sw('t0',0x10,'s4')
 a.label('siwrite');a.lw('t0',0x18,'s4');a.i(12,'t0','t0',3);a.branch(5,'t0','zero','siwrite')
 a.li('t0',0x3000);a.sw('t0',0,'s4');a.li('t0',0x1fc007c0);a.sw('t0',4,'s4')
 a.label('siread');a.lw('t0',0x18,'s4');a.i(12,'t0','t0',3);a.branch(5,'t0','zero','siread');a.sw('zero',0x18,'s4')
 a.lw('t0',4,'s5');a.sw('t0',12,'s1');a.reg(2,'t1','zero','t0',16);a.sw('t1',8,'s1')
 if mode=='controller':
  # Encode all 14 button bits into RGB15, so release/legacy can be checked
  # without relying on native debug exports. With no buttons, encode stick X/Y.
  a.branch(4,'t1','zero','analog_color')
  a.i(12,'t2','t1',0xff00);a.reg(2,'t2','zero','t2',2);a.i(12,'t3','t1',0x3f);a.reg(37,'t4','t2','t3');a.reg(0,'t4','zero','t4',1);a.i(13,'t4','t4',1);a.b('color_ready')
  a.label('analog_color');a.lw('t0',12,'s1')
  a.reg(2,'t2','zero','t0',8);a.i(12,'t2','t2',255);a.i(14,'t2','t2',128);a.reg(2,'t2','zero','t2',3);a.reg(0,'t2','zero','t2',11)
  a.i(12,'t3','t0',255);a.i(14,'t3','t3',128);a.reg(2,'t3','zero','t3',3);a.reg(0,'t3','zero','t3',1);a.reg(37,'t4','t2','t3');a.i(13,'t4','t4',0x7c1)
  a.label('color_ready');a.reg(0,'t0','zero','t4',16);a.reg(37,'t4','t4','t0')
 else:
  a.li('t4',0x003f003f);a.branch(4,'t1','zero','color');a.li('t4',0xf801f801)
  a.label('color');a.i(12,'t0','s3',31);a.reg(0,'t0','zero','t0',6);a.reg(0,'t1','zero','t0',16);a.reg(37,'t4','t4','t0');a.reg(37,'t4','t4','t1')
 if mode=='cpu':
  a.reg(37,'t2','s2');a.li('t3',0xa0125800);a.label('fill');a.sw('t4',0,'t2');a.add('t2','t2',4);a.branch(5,'t2','t3','fill')
 else:
  commands=[0xff10013f,0x100000,0xed000000,0x005003c0,0xef300000,0,0xf7000000,None,0xf64fc3bc,0,0xe9000000,0]
  for i,value in enumerate(commands):
   if value is None:a.sw('t4',i*4,'s7')
   else:a.li('t0',value);a.sw('t0',i*4,'s7')
  a.li('t0',0x15);a.sw('t0',0xc,'s6');a.li('t0',0x4000);a.sw('t0',0,'s6');a.li('t0',0x4030);a.sw('t0',4,'s6')
 a.label('vblank');a.lw('t0',0x10,'s0');a.i(11,'t1','t0',240);a.branch(5,'t1','zero','vblank')
 a.label('vstart');a.lw('t0',0x10,'s0');a.i(11,'t1','t0',240);a.branch(4,'t1','zero','vstart');a.b('frame')
 rom=bytearray(131072);struct.pack_into('>4I',rom,0,0x80371240,0xf,0x80000400,0x1444);rom[0x20:0x34]=b'LAB WEBGL2'.ljust(20,b' ');rom[0x3e]=0x45
 stub=boot.finish();body=a.finish();rom[0x40:0x40+len(stub)]=stub;rom[0x1000:0x1000+len(body)]=body
 return rom
