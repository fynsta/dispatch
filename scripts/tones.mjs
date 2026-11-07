// Makes the notifications' sounds (server/tones.ts) as WAV files in ui/public/sounds, from which the window plays them as
// Settings → Notifications picks one and the Mac's notifications take them, from the app's Resources. Run it again after
// changing one: node scripts/tones.mjs

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TONES } from '../server/system/tones.ts'

const RATE = 44_100

// A struck note: partials at multiples of `hz`, each fading at its own pace, after an attack of a few milliseconds.
const note = (hz, partials, attack = 0.004) => (t) =>
  t < 0 ? 0 : Math.min(1, t / attack) * partials.reduce((sum, [ratio, gain, fade]) => sum + gain * Math.exp(-t / fade) * Math.sin(2 * Math.PI * hz * ratio * t), 0)

// A note whose pitch glides from `from` to `to` over `glide` seconds, fading as `fade` says.
const glide = (from, to, glide, fade) => {
  let phase = 0
  let last = 0
  return (t) => {
    if (t < 0) return 0
    const hz = from + (to - from) * Math.min(1, t / glide)
    phase += 2 * Math.PI * hz * (t - last)
    last = t
    return Math.min(1, t / 0.002) * Math.exp(-t / fade) * Math.sin(phase)
  }
}

const soft = [
  [1, 1, 0.35],
  [2, 0.18, 0.18],
  [3, 0.05, 0.1],
]
const marimba = [
  [1, 1, 0.22],
  [4, 0.12, 0.03],
]
const bell = [
  [1, 1, 1.2],
  [2, 0.5, 0.8],
  [2.76, 0.35, 0.6],
  [5.4, 0.15, 0.3],
  [8.93, 0.06, 0.15],
]

// Each tone: how long it lasts and its notes, each from when it starts.
const SOUNDS = {
  chime: { seconds: 1, notes: [[0, note(1318.5, soft)], [0.09, note(1760, soft)]] },
  pop: { seconds: 0.25, notes: [[0, glide(900, 320, 0.06, 0.045)]] },
  bell: { seconds: 1.6, notes: [[0, note(880, bell)]] },
  drop: { seconds: 0.35, notes: [[0, glide(520, 1400, 0.08, 0.07)]] },
  rise: { seconds: 1.1, notes: [[0, note(1046.5, marimba)], [0.11, note(1318.5, marimba)], [0.22, note(1568, marimba)]] },
}

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((s, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), i * 2))
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(RATE, 24)
  head.writeUInt32LE(RATE * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

const folder = join(import.meta.dirname, '../ui/public/sounds')
mkdirSync(folder, { recursive: true })
for (const { id, file } of TONES) {
  const { seconds, notes } = SOUNDS[id]
  const length = Math.round(seconds * RATE)
  const samples = Array.from({ length }, (_, i) => notes.reduce((sum, [at, play]) => sum + play(i / RATE - at), 0))
  // At -3 dB, and fading out over its last 50 ms so it ends without a click.
  const peak = Math.max(...samples.map(Math.abs))
  const fade = 0.05 * RATE
  writeFileSync(join(folder, file), wav(samples.map((s, i) => (s / peak) * 0.7 * Math.min(1, (length - i) / fade))))
}
