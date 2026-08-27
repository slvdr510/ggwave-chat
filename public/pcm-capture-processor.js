// AudioWorkletProcessor: deliberately kept in public/, with no import/export
// syntax, so Vite doesn't touch it. This is the most robust pattern for
// AudioWorklet + Vite, since this script runs in AudioWorkletGlobalScope,
// not the main thread, and doesn't go through the normal module pipeline.
//
// Accumulates 1024 samples (same buffer size the official ggwave-js example
// uses with ScriptProcessorNode) and posts them to the main thread, where the
// single ggwave instance shared between TX and RX lives.

class PCMCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(1024);
    this.writeIndex = 0;
  }

  process(inputs) {
    const input = inputs[0];
    const channel = input && input[0];
    if (!channel) return true;

    for (let i = 0; i < channel.length; i++) {
      this.buffer[this.writeIndex++] = channel[i];
      if (this.writeIndex === this.buffer.length) {
        this.port.postMessage(this.buffer.slice(0));
        this.writeIndex = 0;
      }
    }

    return true;
  }
}

registerProcessor('pcm-capture-processor', PCMCaptureProcessor);
