import { SECOND_MS } from '../text/dates.ts'
export const RATE = 16000
const FRAME = 480
const BEFORE = 10
const STARTS = 3
const ENDS = 23
const TAIL = 7
const SHORTEST = 8
const LONGEST = Math.round((25 * RATE) / FRAME)

export function loudness(samples: Int16Array) {
  let sum = 0
  for (const s of samples) sum += s * s
  return Math.sqrt(sum / (samples.length || 1)) / 32768
}

export function phrases({ onPhrase, onPartial, partialMs = 1200 }: { onPhrase: (samples: Int16Array) => void; onPartial?: (samples: Int16Array) => void; partialMs?: number }) {
  let rest = new Int16Array(0)
  let floor = 0.004
  const before: Int16Array[] = []
  let phrase: { frames: Int16Array[]; voiced: number } | null = null
  let loud = 0
  let quiet = 0
  let sincePartial = 0
  const partialFrames = Math.round((partialMs / SECOND_MS) * (RATE / FRAME))

  const join = (frames: Int16Array[]) => {
    const out = new Int16Array(frames.reduce((total, chunk) => total + chunk.length, 0))
    let at = 0
    for (const chunk of frames) (out.set(chunk, at), (at += chunk.length))
    return out
  }

  function end() {
    if (!phrase) return
    const { frames, voiced } = phrase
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
