/*
 * Speech cut into phrases at its pauses, for engines that hear whole pieces of audio rather than a stream: Whisper on this
 * computer and the speech providers' file APIs (see voice.ts). Audio comes as 16 kHz mono 16-bit PCM, as the page sends it.
 * A phrase starts when the voice is louder than the room for a moment, and ends after a pause; a cough too short to be a
 * word is dropped. What it hears is never written anywhere: a phrase is handed on as samples, or as a WAV in memory.
 */

export const RATE = 16000
// 30 ms a frame, which the loudness is measured over.
const FRAME = 480
// Kept from before the voice starts, so a phrase's first sound isn't cut off.
const BEFORE = 10
// Loud frames in a row that start a phrase, and quiet ones that end it: 90 ms and 690 ms.
const STARTS = 3
const ENDS = 23
// The quiet kept at a phrase's end.
const TAIL = 7
// A phrase shorter than this, in loud frames, is a cough or a click, and dropped.
const SHORTEST = 8
// A phrase goes on no longer than 25 seconds: someone who doesn't pause gets their words in pieces.
const LONGEST = Math.round((25 * RATE) / FRAME)

/**
 * How loud a frame is, from 0 to 1.
 */
export function loudness(samples: Int16Array) {
  let sum = 0
  for (const s of samples) sum += s * s
  return Math.sqrt(sum / (samples.length || 1)) / 32768
}

/**
 * Hears `push(buffer)`ed PCM and calls `onPhrase(samples)` with each phrase as it ends, and, with `onPartial`, the phrase
 * so far every `partialMs` of it while it goes on. `flush()` ends what is being said, as stopping does.
 */
export function phrases({ onPhrase, onPartial, partialMs = 1200 }: { onPhrase: (samples: Int16Array) => void; onPartial?: (samples: Int16Array) => void; partialMs?: number }) {
  let rest = new Int16Array(0)
  // The room's own loudness, which a voice must rise above.
  let floor = 0.004
  const before: Int16Array[] = []
  let phrase: { frames: Int16Array[]; voiced: number } | null = null
  let loud = 0
  let quiet = 0
  let sincePartial = 0
  const partialFrames = Math.round((partialMs / 1000) * (RATE / FRAME))

  const join = (frames: Int16Array[]) => {
    const out = new Int16Array(frames.reduce((n, f) => n + f.length, 0))
    let at = 0
    for (const f of frames) (out.set(f, at), (at += f.length))
    return out
  }

  function end() {
    if (!phrase) return
    const { frames, voiced } = phrase
    // The pause that ended it, but for a little.
    const trailing = Math.max(0, quiet - TAIL)
    phrase = null
    quiet = 0
    if (voiced < SHORTEST) return
    onPhrase(join(frames.slice(0, Math.max(1, frames.length - trailing))))
  }

  function frame(samples: Int16Array) {
    const level = loudness(samples)
    const voiced = level > Math.max(0.012, floor * 3)
    if (!phrase) {
      // Only the quiet teaches what the room sounds like.
      if (!voiced) floor = floor * 0.95 + level * 0.05
      before.push(samples)
      if (before.length > BEFORE) before.shift()
      loud = voiced ? loud + 1 : 0
      if (loud < STARTS) return
      phrase = { frames: [...before], voiced: loud }
      before.length = 0
      sincePartial = 0
      return
    }
    phrase.frames.push(samples)
    if (voiced) (phrase.voiced++, (quiet = 0))
    else quiet++
    if (quiet >= ENDS || phrase.frames.length >= LONGEST) return end()
    if (onPartial && ++sincePartial >= partialFrames) {
      sincePartial = 0
      onPartial(join(phrase.frames))
    }
  }

  return {
    push(buffer: Uint8Array) {
      const incoming = new Int16Array(buffer.buffer, buffer.byteOffset, Math.floor(buffer.byteLength / 2))
      const all = new Int16Array(rest.length + incoming.length)
      all.set(rest)
      all.set(incoming, rest.length)
      let at = 0
      for (; at + FRAME <= all.length; at += FRAME) frame(all.subarray(at, at + FRAME).slice())
      rest = all.slice(at)
    },
    flush() {
      if (phrase && rest.length) phrase.frames.push(rest)
      rest = new Int16Array(0)
      end()
    },
  }
}

/**
 * Samples as a WAV file, in memory.
 */
export function wav(samples: Int16Array, rate = RATE) {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVE', 8)
  head.write('fmt ', 12)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}
