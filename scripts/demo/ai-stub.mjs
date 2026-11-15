// The AI provider for scripts/demo/run.sh: test/ai-stub.ts on the port given, answering with the first of the seed's
// `ai.replies` whose `when` (a regular expression) matches what was asked, a word every 70 ms, as a model streams.
// It is also the Whisper that dictation hears with (DISPATCH_WHISPER), saying the seed's `voice.phrases` in turn: each
// phrase the driver speak()s comes back whole, and while it is still being said, its first words, as many as its length so far.
import { readFileSync } from 'node:fs'
import { startAiStub } from '../../test/ai-stub.ts'

const [port, seedFile] = process.argv.slice(2)
const seed = seedFile ? JSON.parse(readFileSync(seedFile, 'utf8')) : {}
const replies = seed.ai?.replies ?? []
// A reply's <t> pieces come back in the tag the translation's prompt made up for them.
const reply = (body) => {
  const asked = JSON.stringify(body)
  const text = replies.find((r) => new RegExp(r.when, 'is').test(asked))?.text ?? 'Thanks, that works for me.'
  const tag = asked.match(/<(t[0-9a-f]+) i=/)?.[1]
  return tag ? text.replace(/<(\/?)t\b/g, `<$1${tag}`) : text
}
const phrases = seed.voice?.phrases ?? []
let next = 0
function transcribe({ seconds, partial }) {
  const phrase = phrases[next]
  if (!phrase) return ''
  if (partial !== 'true') return (next++, phrase.text)
  const words = phrase.text.split(' ')
  return words.slice(0, Math.max(1, Math.min(words.length - 1, Math.round((words.length * seconds) / (phrase.seconds ?? 3))))).join(' ')
}
await startAiStub({ port: Number(port), reply, transcribe, pause: 70, models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] })
console.log(`AI stub on ${port}`)
