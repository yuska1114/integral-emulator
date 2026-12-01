// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import {defaultLayout, normalizeLayout, objectGeometry, LAYOUT_OBJECTS} from "../layout.js";
import {controlBounds} from "../screen.js";
import {Emulator} from "../emulator.js";

test("grouped D-pad migrates old per-direction layouts and scaled objects stay inside the control surface", () => {
  const old = [
    {x:28,y:47,w:14,h:19},{x:0,y:47,w:14,h:19},
    {x:14,y:28,w:14,h:19},{x:14,y:66,w:14,h:19},
    {x:70,y:10,w:20,h:25},
  ];
  for (const mode of ["portrait","landscape"]) {
    const migrated = normalizeLayout(old,mode);
    assert.equal(migrated.version,2);
    assert.equal(Object.keys(migrated.objects).length,7);
    assert.equal(migrated.objects.dpad.x,0);
    assert.equal(migrated.objects.dpad.y,28);
    assert.equal(migrated.objects.a.x,70);
    assert.equal(defaultLayout(mode).objects.fast.y,defaultLayout(mode).objects.turbo.y);
    const dirty = normalizeLayout({version:2,objects:{dpad:{x:300,y:-10,scale:Infinity},a:{x:100,y:100,scale:2}}},mode);
    for (const [width,height] of [[296,250],[750,240],[300,120]]) {
      for (const object of LAYOUT_OBJECTS) {
        const box = objectGeometry(object,dirty.objects[object.id],width,height,mode);
        assert.ok(box.x>=0 && box.y>=0 && box.x+box.w<=width+.001 && box.y+box.h<=height+.001);
        assert.ok(Math.abs(box.w/box.h-object.width/object.height)<.001);
      }
    }
  }
});

test("full-screen controls use the complete viewport width and preserve only device safe areas", t => {
  const original = globalThis.getComputedStyle;
  t.after(()=>{globalThis.getComputedStyle = original;});
  for (const inset of [0,47]) {
    globalThis.getComputedStyle = () => ({paddingLeft:String(inset),paddingRight:String(inset),paddingBottom:"10"});
    const frame = {getBoundingClientRect:()=>({x:0,y:0,left:0,top:0,width:1024,height:768}),querySelector:()=>({getBoundingClientRect:()=>({bottom:48})})};
    const canvas = {getBoundingClientRect:()=>({height:300,bottom:360})};
    for (const orientation of ["portrait","landscape"]) {
      const bounds = controlBounds(frame,canvas,orientation);
      assert.equal(bounds.x,inset);
      assert.equal(bounds.w,1024-inset*2);
      const object = LAYOUT_OBJECTS.find(object=>object.id === "a");
      const edge = objectGeometry(object,{x:100,y:0,scale:1},bounds.w,bounds.h,orientation);
      assert.equal(bounds.x+edge.x+edge.w,1024-inset);
    }
  }
});

test("fast audio preserves stereo and decimation phase across GB frame boundaries", () => {
  const emulator = Object.create(Emulator.prototype);
  emulator.audioPhase = 0;
  const frames = Array.from({length:21},(_,i) => [i,-i]).flat();
  const parts = [frames.slice(0,14),frames.slice(14,32),frames.slice(32)];
  const actual = parts.flatMap(part => [...emulator.rateAudio(new Int16Array(part),3)]);
  assert.deepEqual(actual,Array.from({length:7},(_,i) => [i*3,i ? -i*3 : 0]).flat());
  assert.equal(actual.length,frames.length/3);
});
