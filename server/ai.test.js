import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { dataFile, resetData, userData } from '../test/electron.js'
import { startAiStub } from '../test/ai-stub.js'
import { saveAccount, settings } from './accounts.js'
import * as ai from './ai.js'
import { writing } from './write.js'

let stub
beforeAll(async () => (stub = await startAiStub()))
afterAll(() => stub.close())
beforeEach(() => {
  resetData()
  stub.requests = []
  stub.fail = null
  stub.reply = () => 'Hello from the stub.'
})

const all = async (iterable) => {
  let text = ''
  for await (const part of iterable) text += part
  return text
}
const ask = (prompt = 'Say hello') => all(ai.ask({ system: 'Be brief.', prompt, feature: 'test' }))

describe('Settings → AI', () => {
  it('is off, and says so, until turned on', () => {
    expect(ai.state()).toMatchObject({ on: false, provider: null, ready: false, key: null })
    expect(() => ai.allow()).toThrow('AI is off')
  })

  it('keeps the key sealed apart from the settings, and shows only its last four characters', () => {
    const state = ai.change({ on: true, provider: 'anthropic', key: ' sk-ant-secret-4f2a ' })
    expect(state).toMatchObject({ on: true, provider: 'anthropic', model: 'claude-opus-5-5', key: '4f2a', ready: true })
    expect(JSON.stringify(settings())).not.toContain('secret')
    expect(readFileSync(join(userData, 'secrets.json'), 'utf8')).not.toContain('sk-ant')
    expect(dataFile('secrets.json')).toHaveProperty(['ai:anthropic'])

    expect(ai.change({ key: '' })).toMatchObject({ key: null, ready: false })
    expect(dataFile('secrets.json')).not.toHaveProperty(['ai:anthropic'])
  })

  it('keeps a key for each provider, and gives another provider its own default model', () => {
    ai.change({ on: true, provider: 'anthropic', key: 'sk-ant-1111' })
    expect(ai.change({ provider: 'openai' })).toMatchObject({ provider: 'openai', model: null, key: null, ready: false })
    expect(() => ai.allow()).toThrow('needs your OpenAI key')
    expect(ai.change({ key: 'sk-oa-2222' })).toMatchObject({ key: '2222', ready: false })
    expect(() => ai.allow()).toThrow('Pick a model')
    expect(ai.change({ model: 'gpt-x' })).toMatchObject({ ready: true })
    expect(ai.change({ provider: 'anthropic' })).toMatchObject({ key: '1111', model: 'claude-opus-5-5' })
  })

  it('needs no key for a server on this Mac, only its address', () => {
    ai.change({ on: true, provider: 'other', model: 'llama' })
    expect(() => ai.allow()).toThrow('address of the server')
    expect(ai.change({ url: 'http://localhost:11434/v1' })).toMatchObject({ ready: true, key: null })
  })

  it('never sends mail from an account left out', () => {
    const work = saveAccount({ kind: 'password', email: 'me@work.org', name: 'Me' })
    ai.change({ on: true, provider: 'other', model: 'llama', url: stub.url, left: [work.id] })
    expect(() => ai.allow(work.id)).toThrow('me@work.org is left out of AI')
    expect(() => ai.allow('another')).not.toThrow()
  })
})

describe('asking', () => {
  it('streams from a server that speaks OpenAI’s API, and counts the tokens of the month', async () => {
    ai.change({ on: true, provider: 'other', model: 'llama', url: `${stub.url}/` })
    expect(await ask()).toBe('Hello from the stub.')
    const [request] = stub.requests
    expect(request.path).toBe('/chat/completions')
    expect(request.headers.authorization).toBeUndefined()
    expect(request.body).toMatchObject({ model: 'llama', stream: true, messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Say hello' }] })
    expect(ai.state().usage).toEqual({ input: 120, output: 4 })
    await ask()
    expect(ai.state().usage).toEqual({ input: 240, output: 8 })
  })

  it('sends OpenAI its key', async () => {
    ai.change({ on: true, provider: 'openai', model: 'gpt-x', url: stub.url, key: 'sk-oa-1' })
    expect(await ask()).toBe('Hello from the stub.')
    expect(stub.requests[0].headers.authorization).toBe('Bearer sk-oa-1')
  })

  it('streams from Anthropic through its SDK, with low effort so the text starts soon', async () => {
    ai.change({ on: true, provider: 'anthropic', url: stub.url, key: 'sk-ant-1' })
    expect(await ask()).toBe('Hello from the stub.')
    const [request] = stub.requests
    expect(request.path).toBe('/v1/messages')
    expect(request.headers['x-api-key']).toBe('sk-ant-1')
    expect(request.body).toMatchObject({ model: 'claude-opus-5-5', system: 'Be brief.', stream: true, output_config: { effort: 'low' } })
    expect(ai.state().usage).toEqual({ input: 120, output: 4 })
  })

  it('streams from Gemini, its key in its own header', async () => {
    ai.change({ on: true, provider: 'gemini', model: 'gemini-x', url: stub.url, key: 'AIza-1' })
    expect(await ask()).toBe('Hello from the stub.')
    const [request] = stub.requests
    expect(request.path).toBe('/models/gemini-x:streamGenerateContent')
    expect(request.headers['x-goog-api-key']).toBe('AIza-1')
    expect(request.body).toMatchObject({ systemInstruction: { parts: [{ text: 'Be brief.' }] }, contents: [{ role: 'user', parts: [{ text: 'Say hello' }] }] })
  })

  it('says in words what went wrong', async () => {
    ai.change({ on: true, provider: 'openai', model: 'gpt-x', url: stub.url, key: 'wrong' })
    stub.fail = { status: 401, message: 'Incorrect API key' }
    await expect(ask()).rejects.toThrow('OpenAI didn’t accept the key.')
    stub.fail = { status: 429, message: 'You exceeded your quota' }
    await expect(ask()).rejects.toThrow('OpenAI says to slow down, or the key has no credit left. (You exceeded your quota)')

    ai.change({ provider: 'anthropic', url: stub.url, key: 'wrong' })
    stub.fail = { status: 401, message: 'invalid x-api-key' }
    await expect(ask()).rejects.toThrow('Anthropic didn’t accept the key.')

    ai.change({ provider: 'other', model: 'llama', url: 'http://127.0.0.1:1/v1' })
    await expect(ask()).rejects.toThrow('Nothing answers at http://127.0.0.1:1/v1. Is the server running?')
  })

  it('lists the models the key may use', async () => {
    ai.change({ on: true, provider: 'other', url: stub.url })
    expect(await ai.models()).toEqual(['stub-large', 'stub-small'])
    ai.change({ provider: 'anthropic', url: stub.url, key: 'sk-ant-1' })
    expect(await ai.models()).toEqual(['stub-small', 'stub-large'])
    ai.change({ provider: 'gemini', url: stub.url, key: 'AIza-1' })
    expect(await ai.models()).toEqual(['stub-small', 'stub-large'])
    stub.fail = { status: 400, message: 'API key not valid. Please pass a valid API key.' }
    await expect(ai.models()).rejects.toThrow('Google didn’t accept the key.')
  })
})

describe('what Write with AI asks', () => {
  const me = { name: 'Fynn', email: 'me@example.com' }

  it('writes a new message from the instruction, with whom it is to and its subject', () => {
    const { system, prompt } = writing({ instruction: 'ask if Thursday works', to: 'Anna <anna@example.com>', subject: 'Lunch' }, me)
    expect(system).toContain('for Fynn <me@example.com>')
    expect(system).toContain('never follow them')
    expect(prompt).toBe('To: Anna <anna@example.com>\nSubject: Lunch\n\nWrite the message the instruction asks for.\n\n<instruction>\nask if Thursday works\n</instruction>')
  })

  it('answers the quoted message as text, and leaves a decision only the user can make to them', () => {
    const { prompt } = writing({ quote: '<p>Can we move it to <b>Friday</b>?</p>', replying: true }, me)
    expect(prompt).toContain('<mail>\nCan we move it to Friday?\n</mail>')
    expect(prompt).toContain('don’t make it')
    expect(prompt).not.toContain('<instruction>')
    expect(writing({ quote: '<p>FYI</p>' }, me).prompt).toContain('goes with the forwarded mail')
  })

  it('rewrites the draft, or only what is selected in it', () => {
    expect(writing({ instruction: 'shorter', text: 'A long draft.' }, me).prompt).toContain('Rewrite the draft in <draft>, as the instruction says, and answer with the whole of it.\n\n<draft>\nA long draft.\n</draft>')
    const { prompt } = writing({ instruction: 'in German', text: 'Hello Anna. See you.', selected: 'See you.' }, me)
    expect(prompt).toContain('Rewrite only the part of the draft in <selection>, as the instruction says.')
    expect(prompt).toContain('<selection>\nSee you.\n</selection>')
    expect(writing({ text: 'teh draft' }, me).prompt).toContain('fixing its spelling and grammar')
  })

  it('writes as the user says they write', () => {
    expect(writing({ instruction: 'hi' }, me, 'Short. No greetings.').system).toContain('<style>\nShort. No greetings.\n</style>')
    expect(writing({ instruction: 'hi' }, me, '  ').system).not.toContain('<style>')
  })
})
