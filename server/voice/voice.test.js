import { createHash } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startAiStub } from '../../test/ai-stub.js'
import { dataFile, resetData, userData } from '../../test/platform.js'
import { setSecret } from '../secrets.js'
import { settings } from '../settings.js'
import { loudness, phrases, RATE, wav } from './phrases.js'
import * as speech from './speech.js'
import * as voice from './voice.js'
import * as whisper from './whisper.js'

/** Speech as tests make it: a tone `seconds` long, loud as a voice; and a quiet room, barely there. */
const said = (seconds) => Int16Array.from({ length: Math.round(seconds * RATE) }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / RATE)))
const quiet = (seconds) => Int16Array.from({ length: Math.round(seconds * RATE) }, (_, i) => (i % 7) - 3)
const joined = (...parts) => {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) (out.set(p, at), (at += p.length))
  return out
}
const bytes = (samples) => Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
/** Pushes `samples` as the page does, a quarter second at a time. */
const feed = (into, samples) => {
  for (let at = 0; at < samples.length; at += RATE / 4) into(bytes(samples.subarray(at, at + RATE / 4)))
}

describe('phrases', () => {
  const hear = (samples, options = {}) => {
    const heard = []
    const ear = phrases({ onPhrase: (p) => heard.push(p.length / RATE), ...options })
    feed((b) => ear.push(b), samples)
    ear.flush()
    return heard
  }

  it('cuts speech at its pauses, keeping a moment before each phrase and a little of the pause after it', () => {
    const heard = hear(joined(quiet(1), said(1.5), quiet(1), said(0.8), quiet(1)))
    expect(heard).toHaveLength(2)
    expect(heard[0]).toBeGreaterThan(1.5)
    expect(heard[0]).toBeLessThan(2.1)
    expect(heard[1]).toBeGreaterThan(0.8)
    expect(heard[1]).toBeLessThan(1.4)
  })

  it('drops a click or a cough too short to be a word, and doesn’t cut at a breath', () => {
    expect(hear(joined(quiet(1), said(0.15), quiet(1)))).toEqual([])
    expect(hear(joined(quiet(0.5), said(1), quiet(0.3), said(1), quiet(1)))).toHaveLength(1)
  })

  it('ends what is being said when it is flushed, as stopping does', () => {
    const heard = []
    const ear = phrases({ onPhrase: (p) => heard.push(p.length) })
    feed((b) => ear.push(b), joined(quiet(0.5), said(1)))
    expect(heard).toEqual([])
    ear.flush()
    expect(heard).toHaveLength(1)
  })

  it('cuts someone who doesn’t pause every 25 seconds', () => {
    const heard = hear(said(60))
    expect(heard.length).toBe(3)
    expect(heard[0]).toBeCloseTo(25, 0)
  })

  it('hears a louder room as the room, not as speech', () => {
    const hum = Int16Array.from({ length: 3 * RATE }, (_, i) => Math.round(250 * Math.sin((2 * Math.PI * 50 * i) / RATE)))
    expect(loudness(hum)).toBeGreaterThan(0.005)
    expect(hear(joined(hum, said(1), hum))).toHaveLength(1)
  })

  it('gives the phrase so far while it goes on, when asked', () => {
    const partials = []
    const ear = phrases({ onPhrase: () => {}, onPartial: (p) => partials.push(p.length / RATE), partialMs: 1000 })
    feed((b) => ear.push(b), joined(quiet(0.5), said(3.5)))
    expect(partials.length).toBe(3)
    expect(partials[1]).toBeGreaterThan(partials[0])
  })

  it('writes a WAV that says its rate and length', () => {
    const file = wav(said(0.5))
    expect(file.toString('ascii', 0, 4)).toBe('RIFF')
    expect(file.readUInt32LE(24)).toBe(RATE)
    expect(file.readUInt32LE(40)).toBe(RATE)
    expect(file.length).toBe(44 + RATE)
  })
})

let stub
beforeAll(async () => (stub = await startAiStub()))
afterAll(() => stub.close())
beforeEach(() => {
  resetData()
  stub.requests = []
  stub.fail = null
  stub.pause = 0
  stub.transcribe = () => 'Hello from the stub.'
  process.env.DISPATCH_SPEECH_HELPER = 'none'
  process.env.DISPATCH_WHISPER = 'none'
})
afterEach(() => whisper.stop())

const transcriptions = () => stub.requests.filter((r) => r.body?.seconds !== undefined)

describe('speech providers', () => {
  it('send a phrase as a WAV, with the model, the language and the names to expect, and give back what was said', async () => {
    speech.saveKey('groq', 'gsk_secret_4f2a')
    stub.transcribe = (body) => `${body.seconds.toFixed(1)} seconds`
    const text = await speech.transcribe({ provider: 'groq', url: `${stub.url}/openai/v1` }, wav(said(1.5)), { language: 'de', prompt: 'Anna Weber, Café Rosa' })
    expect(text).toBe('1.5 seconds')
    const [request] = transcriptions()
    expect(request.path).toBe('/openai/v1/audio/transcriptions')
    expect(request.headers.authorization).toBe('Bearer gsk_secret_4f2a')
    expect(request.body).toMatchObject({ model: 'whisper-large-v3-turbo', language: 'de', prompt: 'Anna Weber, Café Rosa', response_format: 'json' })
  })

  it('use the OpenAI key Settings → AI keeps, unless OpenAI has one of its own here', () => {
    setSecret('ai:openai', 'sk-ai-1111')
    expect(speech.keyOf('openai')).toBe('sk-ai-1111')
    expect(speech.borrowed('openai')).toBe(true)
    expect(speech.keyOf('groq')).toBeNull()
    speech.saveKey('openai', 'sk-speech-2222')
    expect(speech.keyOf('openai')).toBe('sk-speech-2222')
    expect(speech.borrowed('openai')).toBe(false)
  })

  it('say in words what a refusal means', async () => {
    speech.saveKey('mistral', 'wrong')
    stub.fail = { status: 401, message: 'Unauthorized' }
    await expect(speech.transcribe({ provider: 'mistral', url: stub.url }, wav(said(1)))).rejects.toThrow('Mistral didn’t accept the key.')
    stub.fail = { status: 429, message: 'Rate limit' }
    await expect(speech.transcribe({ provider: 'mistral', url: stub.url }, wav(said(1)))).rejects.toThrow('Mistral says to slow down')
    await expect(speech.transcribe({ provider: 'other', url: 'http://127.0.0.1:1' }, wav(said(1)))).rejects.toThrow('Nothing answers at http://127.0.0.1:1')
  })

  it('list the speech models first, which shows the key works', async () => {
    speech.saveKey('groq', 'gsk_1')
    stub.models = ['llama-4', 'whisper-large-v3', 'whisper-large-v3-turbo']
    expect(await speech.models({ provider: 'groq', url: stub.url })).toEqual(['whisper-large-v3', 'whisper-large-v3-turbo', 'llama-4'])
    await expect(speech.models({ provider: 'mistral' })).rejects.toThrow('needs your Mistral key')
  })
})

describe('Settings → Writing → Dictation', () => {
  it('is on, in English and German, but needs an engine picked where Apple’s recognition isn’t', () => {
    expect(voice.state()).toMatchObject({ on: true, languages: ['en', 'de'], engine: null, needs: 'choice', tidy: 'ask', commands: true, key: null })
    expect(() => voice.listen({ language: 'en' }, () => {})).toThrow('Pick how Dispatch hears you first.')
  })

  it('knows no speech provider, language or model by the name of something every object has', () => {
    expect(() => voice.change({ provider: 'constructor' })).toThrow('doesn’t know that speech provider')
    expect(voice.change({ languages: ['constructor', 'de'] }).languages).toEqual(['de'])
    expect(whisper.has('constructor')).toBe(false)
    expect(() => whisper.remove('constructor')).not.toThrow()
    expect(() => whisper.remove('__proto__')).not.toThrow()
  })

  it('uses Apple’s recognition on a Mac with the helper, unless something else is picked', () => {
    process.env.DISPATCH_SPEECH_HELPER = '/somewhere/dispatch-speech'
    expect(voice.state()).toMatchObject({ engine: 'apple', needs: null })
    expect(voice.change({ engine: 'provider' })).toMatchObject({ engine: 'provider', needs: 'provider' })
  })

  it('keeps the provider’s key sealed apart, and shows only its end', () => {
    const state = voice.change({ engine: 'provider', provider: 'groq', key: ' gsk_secret_9z9z ' })
    expect(state).toMatchObject({ provider: 'groq', key: '9z9z', needs: null })
    expect(JSON.stringify(settings())).not.toContain('secret')
    expect(readFileSync(join(userData, 'secrets.json'), 'utf8')).not.toContain('gsk_')
    expect(dataFile('secrets.json')).toHaveProperty(['speech:groq'])
    expect(voice.change({ key: '' })).toMatchObject({ key: null, needs: 'provider', why: 'Settings → Writing needs your Groq key.' })
  })

  it('needs Whisper’s model downloaded, and Whisper itself', () => {
    expect(voice.change({ engine: 'whisper' })).toMatchObject({ engine: 'whisper', needs: 'helper' })
    process.env.DISPATCH_WHISPER = '/somewhere/whisper-server'
    expect(voice.state()).toMatchObject({ needs: 'download', model: 'turbo' })
    expect(voice.change({ model: 'small' }).models.small).toEqual({ size: 190085487, here: false })
  })

  it('takes two languages it knows, and refuses a provider it doesn’t', () => {
    expect(voice.change({ languages: ['de', 'fr', 'de', 'en'] }).languages).toEqual(['de', 'en'])
    expect(() => voice.change({ provider: 'acme' })).toThrow('doesn’t know that speech provider')
  })

  it('is off when turned off', () => {
    voice.change({ on: false, engine: 'provider', provider: 'groq', key: 'gsk_1' })
    expect(() => voice.listen({ language: 'en' }, () => {})).toThrow('Dictation is off')
  })
})

/** Dictates `samples`, as the page would, and gives every line the page was sent. */
async function dictate(samples, request = { language: 'de' }) {
  const lines = []
  const { session, engine, language } = voice.listen(request, (line) => lines.push(line))
  feed((b) => session.write(b), samples)
  await session.end()
  return { lines, engine, language, reason: await session.ended }
}

describe('dictating through a speech provider', () => {
  beforeEach(() => voice.change({ engine: 'provider', provider: 'other', url: stub.url, providerModel: 'stub-whisper' }))

  it('sends each phrase as it ends, and gives back what was said in the order it was said', async () => {
    let n = 0
    // The first answer comes back last.
    stub.transcribe = async () => {
      const mine = ++n
      if (mine === 1) await new Promise((resolve) => setTimeout(resolve, 80))
      return ['Hallo Anna,', 'Donnerstag passt.', 'Bis dann.'][mine - 1]
    }
    const { lines, engine, language, reason } = await dictate(joined(quiet(0.5), said(1), quiet(1), said(1), quiet(1), said(0.6)))
    expect({ engine, language, reason }).toEqual({ engine: 'provider', language: 'de', reason: 'stopped' })
    expect(lines).toEqual([{ final: 'Hallo Anna,' }, { final: 'Donnerstag passt.' }, { final: 'Bis dann.' }])
    expect(transcriptions().map((r) => r.body)).toEqual(Array(3).fill(expect.objectContaining({ model: 'stub-whisper', language: 'de' })))
  })

  it('gives it the names in the conversation as words to expect, always', async () => {
    voice.change({ names: false })
    await dictate(joined(said(1), quiet(1)), { language: 'en', names: ['Anna Weber', ' Jonas ', 'Anna Weber', ''] })
    expect(transcriptions()[0].body.prompt).toBe('Anna Weber, Jonas')
  })

  it('counts the seconds sent this month', async () => {
    await dictate(joined(quiet(0.5), said(2), quiet(1)))
    expect(voice.state().usage).toBeGreaterThanOrEqual(2)
  })

  it('says why a phrase wasn’t heard, keeps what was, and goes on with the next', async () => {
    let n = 0
    stub.transcribe = () => (++n === 2 ? { status: 500, message: 'Overloaded' } : `Phrase ${n}.`)
    const { lines } = await dictate(joined(said(1), quiet(1), said(1), quiet(1), said(1), quiet(1)))
    expect(lines).toEqual([{ final: 'Phrase 1.' }, { error: 'The server answered 500: Overloaded' }, { final: 'Phrase 3.' }])
  })

  it('speaks German or English, defaulting to the first language set', async () => {
    voice.change({ languages: ['en', 'de'] })
    const { language } = await dictate(joined(said(1), quiet(1)), { language: 'fr' })
    expect(language).toBe('en')
  })

  it('drops what it hears when the page goes', async () => {
    const lines = []
    const { session } = voice.listen({ language: 'en' }, (line) => lines.push(line))
    feed((b) => session.write(b), joined(said(1)))
    session.abort()
    expect(await session.ended).toBe('dropped')
    expect(voice.sessionOf('anything')).toBeUndefined()
  })
})

describe('dictating with Whisper on this computer', () => {
  beforeEach(() => {
    process.env.DISPATCH_WHISPER = stub.url
    voice.change({ engine: 'whisper' })
  })

  it('asks whisper.cpp’s server for each phrase, and for the phrase so far while it goes on', async () => {
    stub.transcribe = (body) => (body.seconds > 2.2 ? 'Ich komme am Donnerstag.' : 'Ich komme')
    const { lines, engine } = await dictate(joined(quiet(0.5), said(2.5), quiet(1)))
    expect(engine).toBe('whisper')
    expect(stub.requests.every((r) => r.path === '/inference' || r.method === 'GET')).toBe(true)
    expect(lines.at(-1)).toEqual({ final: 'Ich komme am Donnerstag.' })
  })
})

describe('Whisper’s models', () => {
  let site
  let served
  beforeAll(async () => {
    site = createServer((req, res) => (served === null ? res.writeHead(404).end() : res.writeHead(200).end(served)))
    await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
  })
  afterAll(() => site.close())
  const source = () => `http://127.0.0.1:${site.address().port}`

  it('are downloaded whole, with progress, and kept only when their checksum is the one expected', async () => {
    const before = { ...whisper.MODELS.small }
    try {
      served = Buffer.from('a very small model')
      Object.assign(whisper.MODELS.small, { size: served.length, sha256: createHash('sha256').update(served).digest('hex') })
      const progress = []
      await whisper.download('small', (done, total) => progress.push(done / total), undefined, source())
      expect(progress.at(-1)).toBe(1)
      expect(readFileSync(whisper.pathOf('small'), 'utf8')).toBe('a very small model')
      expect(whisper.has('small')).toBe(true)
      whisper.remove('small')
      expect(whisper.has('small')).toBe(false)

      served = Buffer.from('a model changed on the way')
      Object.assign(whisper.MODELS.small, { size: served.length })
      await expect(whisper.download('small', () => {}, undefined, source())).rejects.toThrow('came changed on the way')
      expect(existsSync(whisper.pathOf('small'))).toBe(false)
      expect(existsSync(`${whisper.pathOf('small')}.part`)).toBe(false)

      served = null
      await expect(whisper.download('small', () => {}, undefined, source())).rejects.toThrow('Hugging Face answered 404')
    } finally {
      Object.assign(whisper.MODELS.small, before)
    }
  })
})

// A stand-in for the helper, which says what Apple's recognition would: a script that hears stdin and answers in lines.
describe.skipIf(process.platform === 'win32')('Apple’s recognition, through the helper', () => {
  const fake = join(userData, '..', `fake-speech-${process.pid}`)
  beforeAll(() => {
    writeFileSync(
      fake,
      `#!/usr/bin/env node
const [command, , locale, , words] = process.argv.slice(2)
const say = (line) => process.stdout.write(JSON.stringify(line) + '\\n')
const missing = process.env.FAKE_MISSING ?? ''
if (command === 'status') say({ authorized: 'authorized', engine: 'analyzer', locales: { 'en-US': missing === 'en-US' ? 'downloadable' : 'installed', 'de-DE': missing === 'de-DE' ? 'downloadable' : 'installed' } })
if (command === 'install') { say({ progress: 0.5 }); say({ progress: 1 }); say({ done: true }) }
if (command === 'listen' && process.env.FAKE_FAIL) { say({ error: 'The language’s model isn’t on this Mac yet.', code: 'download' }); process.exit(0) }
if (command === 'listen') {
  let heard = 0
  process.stdin.on('data', (chunk) => { heard += chunk.length; say({ volatile: 'Hallo' }) })
  process.stdin.on('end', () => { say({ final: 'Hallo Anna, ' + locale + ', ' + (words ?? '') + ', ' + Math.round(heard / 32000) + ' s.' }); process.exit(0) })
}
`,
    )
    chmodSync(fake, 0o755)
  })
  beforeEach(async () => {
    process.env.DISPATCH_SPEECH_HELPER = fake
    delete process.env.FAKE_MISSING
    delete process.env.FAKE_FAIL
    await voice.appleStatus()
  })

  it('says how it stands, and which languages’ models are on this Mac', async () => {
    process.env.FAKE_MISSING = 'de-DE'
    await voice.appleStatus()
    expect(voice.state()).toMatchObject({ engine: 'apple', apple: { authorized: 'authorized', locales: { 'en-US': 'installed', 'de-DE': 'downloadable' } } })
  })

  it('says a language must be downloaded before it listens in it, rather than listening to nothing', async () => {
    process.env.FAKE_MISSING = 'de-DE'
    await voice.appleStatus()
    expect(() => voice.listen({ language: 'de' }, () => {})).toThrow(expect.objectContaining({ message: 'German needs a download, once, before this Mac can hear it.', needs: 'language', status: 409 }))
    const { session } = voice.listen({ language: 'en' }, () => {})
    session.abort()
  })

  it('ends the session when the helper stops by itself, having said why', async () => {
    process.env.FAKE_FAIL = '1'
    const lines = []
    const { session } = voice.listen({ language: 'en' }, (line) => lines.push(line))
    expect(await session.ended).toBe('engine')
    expect(lines).toEqual([{ error: 'The language’s model isn’t on this Mac yet.', code: 'download' }])
  })

  it('streams the audio to it, and passes on what it hears as it hears it', async () => {
    const { lines, engine } = await dictate(said(2), { language: 'de', names: ['Anna'] })
    expect(engine).toBe('apple')
    expect(lines[0]).toEqual({ volatile: 'Hallo' })
    expect(lines.at(-1)).toEqual({ final: 'Hallo Anna, de-DE, Anna, 2 s.' })
  })

  it('downloads a language’s model, with progress', async () => {
    const progress = []
    await voice.download({ language: 'de' }, (p) => progress.push(p))
    expect(progress).toEqual([0.5, 1])
  })
})
