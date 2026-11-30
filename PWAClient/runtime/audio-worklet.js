// SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
// SPDX-License-Identifier: GPL-3.0-or-later
class IntegralAudio extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left = new Float32Array(32768);
    this.right = new Float32Array(32768);
    this.read = 0;
    this.write = 0;
    this.buffering = true;
    this.stopped = false;
    this.port.onmessage = ({data}) => {
      if (data === "stop") {
        this.stopped = true;
        this.read = this.write = 0;
        this.port.close();
        return;
      }
      if (this.stopped) return;
      if (data === "clear") {
        this.read = this.write = 0;
        this.buffering = true;
        return;
      }
      const samples = new Int16Array(data);
      for (let index = 0; index < samples.length; index += 2) {
        if (this.write - this.read >= this.left.length) this.read++;
        const position = this.write++ % this.left.length;
        this.left[position] = samples[index] / 32768;
        this.right[position] = samples[index + 1] / 32768;
      }
      // Bound latency if a suspended device resumes with an old backlog.
      if (this.write - this.read > sampleRate * 0.2) this.read = this.write - Math.round(sampleRate * 0.08);
    };
  }
  process(inputs, outputs) {
    if (this.stopped) return false;
    const channels = outputs[0];
    if (this.buffering && this.write - this.read < sampleRate * 0.06) return true;
    this.buffering = false;
    for (let index = 0; index < channels[0].length; index++) {
      if (this.read >= this.write) { this.buffering = true; break; }
      const position = this.read++ % this.left.length;
      channels[0][index] = this.left[position];
      channels[1][index] = this.right[position];
    }
    return true;
  }
}
registerProcessor("integral-audio", IntegralAudio);
