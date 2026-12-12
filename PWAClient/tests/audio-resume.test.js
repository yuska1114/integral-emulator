// SPDX-License-Identifier: GPL-3.0-or-later
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {Emulator} from "../emulator.js";
import {syntheticROM} from "./fixture.js";

function audioProcessor() {
  let Processor;
  vm.runInNewContext(readFileSync(new URL("../runtime/audio-worklet.js", import.meta.url), "utf8"), {
    sampleRate: 48000,
    AudioWorkletProcessor: class {
      constructor() { this.port = {close() { this.closed = true; }}; }
    },
    registerProcessor(name, type) { Processor = type; },
  });
  return Processor;
}

test("retired audio rejects late packets and ends processing; fresh audio retains normal prebuffering", () => {
  const Processor = audioProcessor(), old = new Processor();
  const block = () => [[new Float32Array(128), new Float32Array(128)]];
  old.port.onmessage({data: new Int16Array(8000).fill(16384).buffer});
  const audible = block();
  assert.equal(old.process([], audible), true);
  assert.equal(audible[0][0][0], 0.5);
  old.port.onmessage({data: "stop"});
  old.port.onmessage({data: new Int16Array(8000).fill(16384).buffer});
  assert.equal(old.write - old.read, 0);
  assert.equal(old.port.closed, true);
  assert.equal(old.process([], block()), false);
  const fresh = new Processor(), output = block();
  fresh.port.onmessage({data: new Int16Array(2000).fill(-16384).buffer});
  fresh.process([], output);
  assert.ok(output[0][0].every(sample => sample === 0), "normal startup buffer must remain");
  fresh.port.onmessage({data: new Int16Array(4000).fill(-16384).buffer});
  fresh.process([], output);
  assert.equal(output[0][0][0], -0.5, "only fresh audio is played");
});

test("pause/resume replaces the audio path without resetting either GB or their cable state", async t => {
  const Processor = audioProcessor(), nodes = [];
  const globals = ["ResizeObserver", "AudioContext", "AudioWorkletNode"];
  const previous = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => globals.forEach((name, index) => {
    if (previous[index]) Object.defineProperty(globalThis, name, previous[index]);
    else delete globalThis[name];
  }));
  globalThis.ResizeObserver = class { observe() {} };
  globalThis.AudioContext = class {
    constructor() { this.state = "running"; this.sampleRate = 48000; this.audioWorklet = {async addModule() {}}; }
    createGain() { return {gain: {value: 1}, connect() {}}; }
    async resume() { this.state = "running"; }
  };
  globalThis.AudioWorkletNode = class {
    constructor() {
      this.processor = new Processor();
      this.port = {postMessage: data => this.processor.port.onmessage({data})};
      nodes.push(this);
    }
    connect() { this.connected = true; }
    disconnect() { this.connected = false; }
  };
  const emulator = new Emulator({getContext() {}, parentElement: {
    getBoundingClientRect: () => ({width: 0}), classList: {toggle() {}},
  }}, () => 0, error => { throw error; });
  emulator.draw = () => {};
  t.after(() => emulator.close());
  emulator.clock=()=>1800000000000000;
  await emulator.initialize();
  await emulator.prepareAudio(0.7);
  const context = emulator.audio;
  for (const slots of [1, 2]) {
    const roms = [0, 1].map(index => syntheticROM({resetMarker: true,
      link: slots === 2 ? {byte: index ? 0x3c : 0xa5, internal: index === 0} : null}));
    if (slots === 1) emulator.load(roms[0]);
    else emulator.loadPair(roms, roms.map(() => new Uint8Array(8192).fill(255)));
    for (let frame = 0; frame < 30; frame++) {
      if (slots === 1) emulator.module._integral_frame(0);
      else emulator.module._integral_pair_frame(0, 0);
    }
    emulator.selectedPlayer = slots - 1;
    for (let cycle = 0; cycle < 5; cycle++) {
      emulator.resume();
      const old = emulator.output;
      old.port.postMessage(new Int16Array(9600).fill(16384).buffer);
      assert.ok(old.processor.write - old.processor.read >= 4800, "simulate accumulated audio");
      emulator.pause();
      assert.equal(old.connected, false);
      assert.equal(old.processor.stopped, true);
      assert.equal(emulator.output, null);
      const saved = Array.from({length: slots}, (_, index) => emulator.save(index));
      await new Promise(resolve => setTimeout(resolve, 25));
      saved.forEach((save, index) => assert.deepEqual(emulator.save(index), save, "menu must freeze both cores"));
      emulator.deadline = performance.now() - 60000;
      emulator.audioPhase = 3;
      emulator.resume();
      const fresh = emulator.output;
      assert.notEqual(fresh, old);
      assert.equal(fresh.connected, true);
      assert.equal(fresh.processor.stopped, false);
      assert.ok(fresh.processor.write - fresh.processor.read < 1000, "old backlog is absent");
      assert.equal(emulator.audioPhase, 0);
      assert.ok(emulator.deadline > performance.now() - 100, "paused time is not caught up");
      assert.equal(emulator.audio, context, "retain the unlocked audio context");
      assert.equal(emulator.selectedPlayer, slots - 1);
      for (let index = 0; index < slots; index++) {
        const after = emulator.save(index);
        assert.equal(after[2], saved[index][2], "resume must not restart cartridge code");
        if (slots === 2) {
          assert.equal(after[3], index ? 0xa5 : 0x3c);
          assert.equal(after[4], 1);
        }
      }
      emulator.pause();
      emulator.pause();
    }
  }
  assert.ok(nodes.every(node => !node.connected && node.processor.stopped));
});
