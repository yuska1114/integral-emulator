// SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
// SPDX-License-Identifier: GPL-3.0-or-later
import createGB from "./runtime/gb.js";
import {fitGameCanvas} from "./screen.js";
import {gbRuntimeOptions} from "./storage.js";

export class Emulator {
  constructor(canvas, keys, onError) {
    this.canvas = canvas;
    this.keys = keys;
    this.onError = onError;
    this.context = canvas.getContext("2d", {alpha: false});
    this.running = false;
    this.ready = false;
    this.slotCount = 1;
    this.selectedPlayer = 0;
    this.resizeObserver = new ResizeObserver(() => this.fitDisplay());
    this.resizeObserver.observe(canvas.parentElement);
  }
  async initialize() {
    this.module = await createGB();
  }
  async prepareAudio(volume, {recreate = false} = {}) {
    if (recreate) {
      this.pause();
      this.destroyAudio();
    }
    let audio;
    try {
      if (!this.audio || this.audio.state === "closed") {
        this.destroyAudio();
        // Live GB cores retain their APU rate across menu pauses. Ask for that
        // same rate when replacing the output, without reloading either core.
        audio = this.audio = new AudioContext({latencyHint: "interactive", ...(this.ready ? {sampleRate: this.sampleRate} : {})});
        this.gain = audio.createGain();
        this.gain.connect(audio.destination);
        audio.onstatechange = () => {
          if (this.audio === audio && this.running && audio.state !== "running") {
            this.pause();
            this.onError(new Error("音声出力が中断されました。RESUMEで再開してください。"));
          }
        };
        this.audioReady = audio.audioWorklet.addModule(new URL("./runtime/audio-worklet.js", import.meta.url));
      } else audio = this.audio;
      this.gain.gain.value = volume;
      // Unlock in the original tap, before worklet loading or network awaits.
      await Promise.all([this.audioReady, audio.resume()]);
      if (this.audio !== audio) throw new Error("音声の準備が取り消されました。もう一度STARTまたはRESUMEを押してください。");
      if (audio.state !== "running") throw new Error("音声を有効にするため、もう一度STARTを押してください。");
      if (this.ready && audio.sampleRate !== this.sampleRate) throw new Error("音声のサンプルレートが変わりました。EXITしてから再度起動してください。");
    } catch (error) {
      if (audio && this.audio === audio) this.destroyAudio();
      throw error;
    }
  }
  destroyAudio() {
    const audio = this.audio;
    this.audio = null;
    this.audioReady = null;
    this.gain?.disconnect();
    this.gain = null;
    if (audio) {
      audio.onstatechange = null;
      if (audio.state !== "closed") void audio.close().catch(() => {});
    }
  }
  withBuffer(data, action) {
    const pointer = this.module._malloc(Math.max(1, data.length));
    if (!pointer) throw new Error("エミュレーターのメモリーを確保できません。");
    try {
      this.module.HEAPU8.set(data, pointer);
      return action(pointer);
    } finally {
      this.module._free(pointer);
    }
  }
  updateClock() {
    if (!this.clock || this.module._integral_set_rtc_time?.(this.clock()) !== 0)
      throw new Error("RTCの時刻供給に失敗しました。最新版へ更新して時刻を同期してください。");
  }
  load(rom, save) {
    this.pause();
    this.ready = false;
    this.module._integral_close();
    this.updateClock();
    const options = gbRuntimeOptions(this.options);
    if (this.module._integral_configure(Number(options.sgbEnabled), options.irOffDelayTicks) !== 0) throw new Error("GB設定を適用できません。");
    this.sampleRate = this.audio?.sampleRate || 48000;
    const size = this.withBuffer(rom, pointer => this.module._integral_load(pointer, rom.length, this.sampleRate));
    if (size < 0) throw new Error("ROMを読み込めませんでした。");
    if (save !== undefined) {
      const result = this.withBuffer(save, pointer => this.module._integral_restore(pointer, save.length));
      if (result !== 0) throw new Error(`SAVのサイズがROMと一致しません（必要 ${size} byte）。`);
    }
    this.ready = true;
    this.slotCount = 1;this.selectedPlayer = 0;
    this.updateGeometry();
    return this.save();
  }
  loadPair(roms, saves) {
    try {
      this.load(roms[0],saves[0]);
      const size=this.withBuffer(roms[1],pointer=>this.module._integral_load_second(pointer,roms[1].length,this.audio?.sampleRate || 48000));
      if (size<0) throw new Error("SLOT2のROMを読み込めませんでした。");
      if (this.withBuffer(saves[1],pointer=>this.module._integral_restore_for(1,pointer,saves[1].length))!==0) throw new Error(`SLOT2のSAVサイズが一致しません（必要 ${size} byte）。`);
      this.slotCount=2;this.selectPlayer(0);
    } catch(error) { this.close();throw error; }
  }
  selectPlayer(index) {
    if (index<0 || index>=this.slotCount || this.module._integral_select(index)!==0) return;
    this.selectedPlayer=index;this.draw();
  }
  draw() {
    this.updateGeometry();
    const pointer=this.module._integral_pixels(),{width,height}=this.canvas;
    const pixels=new Uint8ClampedArray(this.module.HEAPU8.buffer,pointer,width*height*4);
    this.context.putImageData(new ImageData(pixels,width,height),0,0);
  }
  updateGeometry() {
    const width = this.module._integral_width();
    const height = this.module._integral_height();
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.fitDisplay();
    }
    this.canvas.parentElement.classList.toggle("booting", Boolean(this.module._integral_booting()));
  }
  fitDisplay() {
    fitGameCanvas(this.canvas);
    this.onGeometry?.();
  }
  save(slot = 0) {
    this.updateClock();
    const size = this.module._integral_save_size_for(slot);
    if (size < 0) throw new Error("ゲームが読み込まれていません。");
    return this.withBuffer(new Uint8Array(size), pointer => {
      if (this.module._integral_save_for(slot,pointer,size) !== 0) throw new Error("SAVを取得できません。");
      return this.module.HEAPU8.slice(pointer, pointer + size);
    });
  }
  reset() {
    this.pause();
    this.updateClock();
    if (!this.ready || this.module._integral_reset() !== 0) throw new Error("ゲームをリセットできませんでした。");
    this.audioPhase = 0;
    this.lastSpeed = undefined;
    this.updateGeometry();
    this.context.clearRect(0,0,this.canvas.width,this.canvas.height);
  }
  resume() {
    if (!this.ready || this.running) return;
    this.updateClock();
    // A new node has its own port and queue: packets from before the pause
    // cannot enter this playback, even if the audio thread was suspended.
    this.output = new AudioWorkletNode(this.audio, "integral-audio", {outputChannelCount: [2]});
    this.output.connect(this.gain);
    this.audioPhase = 0;
    this.lastSpeed = undefined;
    this.running = true;
    this.onStateChange?.();
    this.deadline = performance.now();
    this.tick();
  }
  tick() {
    if (!this.running) return;
    try {
      const speed = this.speed?.() || 1;
      if (speed !== this.lastSpeed) {
        this.lastSpeed = speed; this.audioPhase = 0;
        this.output.port.postMessage("clear"); this.deadline = performance.now();
      }
      let frames = 0;
      while (performance.now() >= this.deadline && frames < 4 * speed) {
        this.updateClock();
        const mask=this.keys();
        const elapsed=this.step(mask);
        if (!(elapsed > 0)) throw new Error("GBの実行が停止しました。");
        const count = this.module._integral_sample_count();
        const start = this.module._integral_samples() >> 1;
        const raw = this.module.HEAP16.subarray(start, start + count * 2);
        const samples = this.rateAudio(raw, speed);
        this.output.port.postMessage(samples.buffer, [samples.buffer]);
        this.deadline += elapsed / speed;
        frames++;
      }
      if (frames) this.draw();
      if (performance.now() - this.deadline > 100) this.deadline = performance.now();
      this.timer = setTimeout(() => this.tick(), Math.max(1, Math.min(8, this.deadline - performance.now())));
    } catch (error) {
      this.pause();
      this.onError(error);
    }
  }
  step(mask) { return this.slotCount===2 ? this.module._integral_pair_frame(this.selectedPlayer===0?mask:0,this.selectedPlayer===1?mask:0) : this.module._integral_frame(mask); }
  rateAudio(raw, speed) {
    if (speed === 1) return raw.slice();
    const result = new Int16Array(Math.ceil(raw.length / (2 * speed)) * 2);
    let length = 0;
    for (let frame = 0; frame < raw.length / 2; frame++) {
      if (this.audioPhase === 0) { result[length++] = raw[frame*2]; result[length++] = raw[frame*2+1]; }
      this.audioPhase = (this.audioPhase + 1) % speed;
    }
    return result.subarray(0, length).slice();
  }
  pause() {
    this.running = false;
    clearTimeout(this.timer);
    if (this.output) {
      // Disconnect immediately, then retire the processor on its audio thread.
      this.output.disconnect();
      this.output.port.postMessage("stop");
      this.output = null;
    }
    this.onStateChange?.();
  }
  close({keepAudio = false} = {}) {
    this.pause();
    if (!keepAudio) this.destroyAudio();
    this.module?._integral_close();
    this.ready = false;this.slotCount = 1;this.selectedPlayer = 0;
  }
}
