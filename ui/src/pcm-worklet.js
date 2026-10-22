// Dictation's ear in the page (voice.ts): the microphone, at whatever rate the system gives it, as 16 kHz mono 16-bit PCM
// in tenths of a second, each with how loud it was, from 0 to 1, for the dot in the strip to follow.

const RATE = 16000
const PIECE = 1600

class Pcm extends AudioWorkletProcessor {
  constructor() {
    super()
    this.step = sampleRate / RATE
    this.at = 0
    this.out = new Int16Array(PIECE)
    this.filled = 0
    this.sum = 0
  }

  process(inputs) {
    const channel = inputs[0]?.[0]
    if (!channel) return true
    // Linear interpolation between the samples around each 16 kHz instant: enough for speech.
    while (this.at < channel.length - 1) {
      const i = Math.floor(this.at)
      const value = channel[i] + (channel[i + 1] - channel[i]) * (this.at - i)
      const clipped = Math.max(-1, Math.min(1, value))
      this.out[this.filled++] = clipped * 32767
      this.sum += clipped * clipped
      if (this.filled === PIECE) {
        this.port.postMessage({ pcm: this.out.buffer, level: Math.min(1, Math.sqrt(this.sum / PIECE) * 4) }, [this.out.buffer])
        this.out = new Int16Array(PIECE)
        this.filled = 0
        this.sum = 0
      }
      this.at += this.step
    }
    this.at -= channel.length
    return true
  }
}

registerProcessor('pcm', Pcm)
