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

test("resume rebuilds the entire audio context at the original rate without resetting either GB or their cable state", async t => {
  const Processor = audioProcessor(), nodes = [], contexts = [];
  let deviceRate = 44100;
  const globals = ["ResizeObserver", "AudioContext", "AudioWorkletNode"];
  const previous = globals.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => globals.forEach((name, index) => {
    if (previous[index]) Object.defineProperty(globalThis, name, previous[index]);
    else delete globalThis[name];
  }));
  globalThis.ResizeObserver = class { observe() {} };
  globalThis.AudioContext = class {
    constructor(options) { this.state = "running"; this.sampleRate = options.sampleRate || deviceRate; this.audioWorklet = {async addModule() {}}; contexts.push(this); }
    createGain() { return {gain: {value: 1}, connect() {}, disconnect() {}}; }
    async resume() { this.state = "running"; }
    async close() { this.state = "closed"; this.onstatechange?.(); }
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
  for (const slots of [1, 2]) {
    await emulator.prepareAudio(0.7);
    const rate = emulator.audio.sampleRate;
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
      const previousContext = emulator.audio;
      deviceRate = 48000;
      await emulator.prepareAudio(0.7, {recreate: true});
      assert.equal(previousContext.state, "closed");
      assert.equal(previousContext.onstatechange, null);
      assert.notEqual(emulator.audio, previousContext);
      assert.equal(emulator.audio.sampleRate, rate, "keep the live cores' sample rate even if the device default changes");
      emulator.resume();
      const fresh = emulator.output;
      assert.notEqual(fresh, old);
      assert.equal(fresh.connected, true);
      assert.equal(fresh.processor.stopped, false);
      assert.ok(fresh.processor.write - fresh.processor.read < 1000, "old backlog is absent");
      assert.equal(emulator.audioPhase, 0);
      assert.ok(emulator.deadline > performance.now() - 100, "paused time is not caught up");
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
    const lastContext = emulator.audio;
    emulator.close();
    assert.equal(lastContext.state, "closed", "EXIT closes the audio output too");
    assert.equal(emulator.audio, null);
    assert.equal(emulator.audioReady, null);
    assert.equal(emulator.gain, null);
  }
  assert.ok(nodes.every(node => !node.connected && node.processor.stopped));
  assert.ok(contexts.every(context => context.state === "closed"));
});

test("worklet initialization failure releases its context, retries cleanly and unlocks audio before loading completes", async t => {
  const names = ["ResizeObserver", "AudioContext"], previous = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => names.forEach((name, index) => previous[index] ? Object.defineProperty(globalThis, name, previous[index]) : delete globalThis[name]));
  const contexts = [];let finish;
  globalThis.ResizeObserver = class { observe() {} };
  globalThis.AudioContext = class {
    constructor() { this.state = "suspended"; this.audioWorklet = {addModule: () => new Promise((resolve,reject) => {finish = {resolve,reject};})};contexts.push(this); }
    createGain() { return {gain:{value:1},connect(){},disconnect(){}}; }
    async resume() { this.state = "running"; }
    async close() { this.state = "closed"; }
  };
  const emulator = new Emulator({getContext(){},parentElement:{}},()=>0,error=>{throw error;});
  t.after(() => emulator.close());
  const failed = emulator.prepareAudio(0.4);
  assert.equal(contexts[0].state,"running","unlock must happen in the original user gesture");
  finish.reject(new Error("worklet failed"));await assert.rejects(failed,/worklet failed/);
  assert.equal(contexts[0].state,"closed");assert.equal(emulator.audioReady,null);
  const retry = emulator.prepareAudio(0.4);finish.resolve();await retry;
  assert.equal(contexts[1].state,"running");assert.equal(emulator.gain.gain.value,0.4);
  emulator.close();assert.equal(contexts[1].state,"closed");
});
