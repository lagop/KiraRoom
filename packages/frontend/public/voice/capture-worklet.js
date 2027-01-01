/*
 * Passes the microphone's samples to the page (lib/voice/mic.ts), which does
 * everything else. A file of its own, not a blob: the page's policy (csp.js)
 * only runs scripts served by the app.
 */
class KiraCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(2048);
    this.filled = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.buffer[this.filled++] = channel[i];
        if (this.filled === this.buffer.length) {
          this.port.postMessage(this.buffer.slice(0));
          this.filled = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("kira-capture", KiraCapture);
