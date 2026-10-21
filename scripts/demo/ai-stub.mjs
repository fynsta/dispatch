// The AI provider for scripts/demo/run.sh: test/ai-stub.js on the port given, answering with the first of the seed's
// `ai.replies` whose `when` (a regular expression) matches what was asked, a word every 70 ms, as a model streams.
import { readFileSync } from 'node:fs'
import { startAiStub } from '../../test/ai-stub.js'

const [port, seedFile] = process.argv.slice(2)
const replies = seedFile ? (JSON.parse(readFileSync(seedFile, 'utf8')).ai?.replies ?? []) : []
const reply = (body) => replies.find((r) => new RegExp(r.when, 'is').test(JSON.stringify(body)))?.text ?? 'Thanks, that works for me.'
await startAiStub({ port: Number(port), reply, pause: 70, models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] })
console.log(`AI stub on ${port}`)
