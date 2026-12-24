// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The microphone test's recorder (mic-engine.ts). It runs in the browser's audio thread and hands
// the first input channel to the page in blocks of samples; nothing leaves the browser. Loaded as
// a file of this site (Vite's ?url), since the site's Content-Security-Policy allows no blob: or
// data: scripts.
const blockSize = 4096;

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(blockSize);
    this.filled = 0;
    this.running = true;
    this.port.onmessage = (event) => {
      if (event.data !== "stop") return;
      // The last partial block, then nothing more.
      if (this.filled) this.port.postMessage(this.block.slice(0, this.filled));
      this.port.postMessage("stopped");
      this.running = false;
    };
  }

  process(inputs) {
    if (!this.running) return false;
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    let offset = 0;
    while (offset < channel.length) {
      const count = Math.min(channel.length - offset, blockSize - this.filled);
      this.block.set(channel.subarray(offset, offset + count), this.filled);
      this.filled += count;
      offset += count;
      if (this.filled === blockSize) {
        this.port.postMessage(this.block.slice());
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor("clemii-capture", CaptureProcessor);
