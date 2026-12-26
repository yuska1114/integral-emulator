// SPDX-License-Identifier: GPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';
import {N64Controller,N64_KEY_ACTIONS,N64_DEFAULT_KEYS,normalizeN64Keys} from '../n64-controller.js';
import {N64_LAYOUT_OBJECTS,defaultN64Layout,normalizeN64Layout} from '../n64-layout.js';
import {objectGeometry} from '../layout.js';
function controller(){const calls=[],c=Object.assign(Object.create(N64Controller.prototype),{enabled:true,sources:new Map(),axes:new Map(),keys:new Set(),padPointers:new Map(),knob:{style:{}},root:{querySelector:()=>null},keyBindings:normalizeN64Keys(),input:(...args)=>calls.push(args)});return {c,calls};}
const event=code=>({code,target:{tagName:'BODY'},preventDefault(){},stopImmediatePropagation(){}});
test('N64 layouts treat the entire DPAD and C pad as individual scalable objects',()=>{
 assert.equal(N64_LAYOUT_OBJECTS.length,9);assert.equal(N64_LAYOUT_OBJECTS.filter(o=>o.id==='dpad').length,1);assert.equal(N64_LAYOUT_OBJECTS.filter(o=>o.id==='cbuttons').length,1);
 for(const orientation of ['portrait','landscape']){
  const saved=normalizeN64Layout({version:1,objects:{dpad:{x:-10,y:600,scale:10},cbuttons:{x:100,y:100,scale:1.5},stick:{scale:NaN}}},orientation);
  assert.deepEqual(saved.objects.dpad,{x:0,y:100,scale:2});assert.equal(saved.objects.stick.scale,1);
  for(const [w,h] of [[320,250],[390,350],[720,200],[500,120]])for(const o of N64_LAYOUT_OBJECTS){const b=objectGeometry(o,saved.objects[o.id],w,h,orientation);assert.ok(b.x>=0&&b.y>=0&&b.x+b.w<=w+.001&&b.y+b.h<=h+.001);}
  assert.deepEqual(normalizeN64Layout(null,orientation),defaultN64Layout(orientation));
 }
});
test('N64 key defaults preserve the former mapping and normalize duplicate or invalid saved keys',()=>{
 assert.equal(N64_KEY_ACTIONS.length,18);assert.equal(new Set(Object.values(N64_DEFAULT_KEYS)).size,18);assert.equal(N64_DEFAULT_KEYS.A,'KeyJ');assert.equal(N64_DEFAULT_KEYS.STICK_UP,'KeyW');
 const keys=normalizeN64Keys({A:'KeyV',B:'KeyV',START:'Escape',STICK_UP:7});assert.equal(keys.A,'KeyV');assert.notEqual(keys.B,'KeyV');assert.notEqual(keys.START,'Escape');assert.equal(new Set(Object.values(keys)).size,18);
});
test('N64 configurable digital and analog keys reach the existing input IDs and release on remapping',()=>{
 const {c,calls}=controller();c.setKeys({...N64_DEFAULT_KEYS,A:'KeyV',STICK_UP:'KeyY'});calls.length=0;
 c.key(event('KeyJ'),true);assert.equal(calls.length,0);c.key(event('KeyV'),true);c.key(event('KeyV'),false);assert.deepEqual(calls,[[0,0,1],[0,0,0]]);
 calls.length=0;c.key(event('KeyY'),true);assert.ok(calls.some(([p,id,v])=>p===0&&id===19&&v===32767));c.key(event('KeyY'),false);assert.equal(calls.at(-1)[2],0);
 c.key(event('KeyV'),true);calls.length=0;c.setKeys(N64_DEFAULT_KEYS);assert.ok(calls.some(([p,id,v])=>p===0&&id===0&&v===0));
});
test('sliding one pointer between N64 pad directions releases its previous button',()=>{
 const {c,calls}=controller();c.setButton('touch-pad-1','UP',true);c.setButton('touch-pad-1','RIGHT',true);c.setButton('touch-pad-1','RIGHT',false);
 assert.deepEqual(calls,[[0,4,1],[0,4,0],[0,7,1],[0,7,0]]);
});
test('N64 key capture works outside gameplay without sending controller input',()=>{
 const {c,calls}=controller();c.enabled=false;let captured,stopped=false;c.capture=code=>captured=code;c.key({...event('KeyV'),stopImmediatePropagation(){stopped=true;}},true);assert.equal(captured,'KeyV');assert.equal(stopped,true);assert.equal(calls.length,0);
 c.capture=code=>captured=code;c.key(event('Escape'),true);assert.equal(captured,null);
});
