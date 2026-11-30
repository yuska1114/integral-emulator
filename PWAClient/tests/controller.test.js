// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import {Controller} from "../controller.js";

test("short taps survive frame polling, multi-touch releases independently, and gamepads map GB buttons", t => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  t.after(() => {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    Object.defineProperty(globalThis, "navigator", originalNavigator);
  });
  const keyboard = new Map();
  const touch = new Map();
  globalThis.window = {addEventListener: (type, listener) => keyboard.set(type, listener)};
  const a = {dataset: {key: "4"}, setPointerCapture() {}};
  const left = {dataset: {key: "1"}, setPointerCapture() {}};
  globalThis.document = {elementFromPoint: x => ({closest: () => x === 4 ? a : left})};
  let pads = [];
  Object.defineProperty(globalThis, "navigator", {configurable: true, value: {getGamepads: () => pads}});
  const controls = new Controller({addEventListener: (type, listener) => touch.set(type, listener)}, () => true);
  const event = {code: "KeyX", target: {closest: () => null}, preventDefault() {}};
  keyboard.get("keydown")(event);
  keyboard.get("keyup")(event);
  assert.equal(controls.mask(), 1 << 4);
  assert.equal(controls.mask(), 0);

  touch.get("pointerdown")({type: "pointerdown", pointerId: 1, clientX: 4, clientY: 0, preventDefault() {}});
  touch.get("pointerdown")({type: "pointerdown", pointerId: 2, clientX: 1, clientY: 0, preventDefault() {}});
  assert.equal(controls.mask(), (1 << 4) | (1 << 1));
  touch.get("pointerup")({pointerId: 1});
  assert.equal(controls.mask(), 1 << 1);
  keyboard.get("blur")();
  assert.equal(controls.mask(), 0);

  pads = [{connected: true, mapping: "standard", axes: [-0.8, 0], buttons: [{pressed: true}]}];
  assert.equal(controls.mask(), (1 << 4) | (1 << 1));
  pads[0].mapping = "";
  assert.equal(controls.mask(), 0);
  const key = (type, code) => keyboard.get(type)({...event,code});
  for (const expected of [2,3,4,1]) {
    key("keydown","KeyF"); key("keydown","KeyF");
    assert.equal(controls.speed,expected); // Repeated keydown must not cycle.
    key("keyup","KeyF");
  }
  key("keydown","KeyT"); key("keydown","KeyX");
  controls.mask(); key("keyup","KeyX"); key("keyup","KeyT");
  assert.equal(controls.turboButtons,1 << 4);
  assert.ok([0,1 << 4].includes(controls.mask()));
  key("keydown","KeyT"); key("keyup","KeyT");
  assert.equal(controls.turboButtons,0); assert.equal(controls.mask(),0);
  let selected=-1;controls.onPlayerChange=index=>{selected=index;};controls.setTwoSlot(true);
  key("keydown","KeyX");assert.equal(controls.mask(),1<<4);
  key("keydown","KeyT");assert.equal(controls.player,1);assert.equal(selected,1);assert.equal(controls.mask(),0);
  assert.equal(controls.speed,1);assert.equal(controls.turboButtons,0);
  key("keyup","KeyT");key("keydown","KeyF");assert.equal(controls.player,0);assert.equal(selected,0);
  controls.setTwoSlot(false);key("keydown","KeyF");assert.equal(controls.speed,2);
});
