import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { account, FakeServer } from '../../../test/fake-backend'
import type { RichText } from '../compose/Editor'
import { Composer } from '../compose/Composer'
import type { Draft } from '../../../server/api/compose.js'
import type { Heard, VoiceState } from '../../../server/api/voice.js'

// The audio layer stands in for itself: no microphone, and each test says what the engine hears.
const ear = vi.hoisted(() => ({
  started: [] as { language: string; names: string[] }[],
  hear: (_line: Heard) => {},
  stopped: [] as string[],
  dropped: 0,
  refuse: null as null | ((language: string) => void),
  finish: () => {},
}))
vi.mock('./voice', async (original) => {
  const real = await original<typeof import('./voice')>()
  return {
    ...real,
    listen: vi.fn(async ({ language, names, onLine }: { language: 'en' | 'de'; names: string[]; onLine: (line: Heard) => void }) => {
      ear.refuse?.(language)
      ear.started.push({ language, names })
      ear.hear = onLine
      let done!: () => void
      const ended = new Promise<void>((resolve) => (done = resolve))
      ear.finish = done
      return {
        engine: 'apple',
        language,
        stop: (reason = 'stopped') => (ear.stopped.push(reason), setTimeout(done, 0)),
        drop: () => (ear.dropped++, done()),
        done: ended,
      }
    }),
  }
})

const me = account('a1', 'me@example.com', 'Me')
const blank: Draft = { accountId: 'a1', to: '', cc: '', bcc: '', subject: '', text: '', attachments: [] }
const voice: VoiceState = {
  on: true,
  languages: ['en', 'de'],
  engine: 'apple',
  engines: { apple: true, whisper: false },
  apple: null,
  model: 'turbo',
  models: { turbo: { size: 574041195, here: false }, small: { size: 190085487, here: false } },
  provider: null,
  providerModel: null,
  url: null,
  key: null,
  borrowed: false,
  tidy: 'ask',
  commands: true,
  usage: 0,
  needs: null,
  why: null,
}

function open(draft: Partial<Draft> = {}, props: Partial<ComponentProps<typeof Composer>> = {}) {
  const server = new FakeServer({ accounts: [me] }).install()
  const handlers = { onSend: vi.fn(), onSendLater: vi.fn(), onClose: vi.fn(), onVoice: vi.fn(), onVoiceSettings: vi.fn() }
  const view = render(<Composer draft={{ ...blank, ...draft }} accounts={[me]} signatures={{}} snippets={[]} voice={voice} {...handlers} {...props} />)
  return { server, unmount: view.unmount, ...handlers }
}
const body = () => screen.getByPlaceholderText(/Write your message/) as RichText
const strip = () => document.querySelector('.dictation') as HTMLElement | null
const dictate = (modifiers: { shiftKey?: boolean; repeat?: boolean } = {}) => fireEvent.keyDown(body(), { key: 'd', metaKey: true, ...modifiers })
// Async, so a line that ends the dictation ends it inside act too.
const hear = (line: Heard) => act(async () => ear.hear(line))

beforeEach(() => {
  Object.assign(ear, { started: [], stopped: [], dropped: 0, refuse: null })
})
afterEach(() => vi.restoreAllMocks())

describe('dictating a message', () => {
  it('listens on ⌘D, shows what is still changing at the foot, and writes what is sure where the caret is', async () => {
    open({ to: 'Anna Weber <anna@example.org>' })
    expect(body().getAttribute('placeholder')).toBe('Write your message… ⌘D dictates.')
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    expect(ear.started).toEqual([{ language: 'en', names: ['Anna Weber', 'Me'] }])
    expect(screen.getByRole('button', { name: 'Stop dictating' })).toHaveAttribute('aria-pressed', 'true')

    await hear({ volatile: 'hi anna' })
    expect(strip()).toHaveTextContent('hi anna')
    expect(body().value).toBe('')
    await hear({ final: 'hi anna,' })
    await hear({ final: 'Thursday works.' })
    expect(body().value).toBe('Hi anna, Thursday works.')
    expect(strip()).toHaveTextContent('Listening…')

    dictate()
    expect(ear.stopped).toEqual(['stopped'])
    await waitFor(() => expect(strip()).toHaveTextContent('4 words dictated. ⌘Z takes them back.'))
  })

  it('spells the names of the people in the conversation as they are written, however they were heard', async () => {
    open({ to: 'kathrin.schmidt@example.de', inReplyTo: '<1@x>', quote: '<p>On Mon, 20 Oct 2026, Grzegorz Nowak &lt;g@nowak.pl&gt; wrote:</p><p>Lunch?</p>' })
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    expect(ear.started[0].names).toEqual(['Kathrin Schmidt', 'Grzegorz Nowak', 'Me'])
    await hear({ volatile: 'Hi Katrin, Grazeggers' })
    expect(strip()).toHaveTextContent('Hi Kathrin, Grzegorz')
    await hear({ final: 'Hi Katrin, Grazeggers says Thursday works.' })
    expect(body().value.split('\n')[0]).toBe('Hi Kathrin, Grzegorz says Thursday works.')
  })

  it('takes all it wrote back with ⌘Z once stopped', async () => {
    open({ text: 'Dear Anna,\n\n' })
    body().focus()
    body().setSelectionRange(12, 12)
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    await hear({ final: 'thanks for the slides.' })
    await hear({ final: 'See you Thursday.' })
    expect(body().value).toBe('Dear Anna,\n\nThanks for the slides. See you Thursday.')
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('7 words dictated'))
    fireEvent.keyDown(body(), { key: 'z', metaKey: true })
    expect(body().value).toBe('Dear Anna,\n\n')
  })

  it('does what the spoken commands say, said alone', async () => {
    open()
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    await hear({ final: 'Hallo Anna,' })
    await hear({ final: 'Neuer Absatz.' })
    await hear({ final: 'ich bringe mit:' })
    await hear({ final: 'Aufzählung.' })
    await hear({ final: 'Folien' })
    await hear({ final: 'Kuchen, glaube ich.' })
    await hear({ final: 'Lösch das.' })
    expect(body().value).toBe('Hallo Anna,\n\nIch bringe mit:\n- Folien')
    await hear({ final: 'Diktat beenden.' })
    expect(ear.stopped).toEqual(['stopped'])
  })

  it('writes the commands as words when Settings turns them off', async () => {
    open({}, { voice: { ...voice, commands: false } })
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    await hear({ final: 'New paragraph.' })
    expect(body().value).toBe('New paragraph.')
  })

  it('stops on Esc rather than closing the message', async () => {
    const { onClose } = open()
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    fireEvent.keyDown(body(), { key: 'Escape' })
    expect(ear.stopped).toEqual(['stopped'])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('listens while ⌘D is held, and stops when ⌘ is let go of', async () => {
    open()
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    dictate({ repeat: true })
    await waitFor(() => expect(strip()).toHaveTextContent('Let go of ⌘ to stop'))
    fireEvent.keyUp(document.body, { key: 'Meta' })
    expect(ear.stopped).toEqual(['stopped'])
  })

  it('listens in the language of what is answered, and ⇧⌘D listens again in the other', async () => {
    open({ to: 'anna@example.org', quote: '<p>Hallo, kannst du am Donnerstag? Ich bringe die Folien mit, wenn du willst.</p>', inReplyTo: '<1@x>' })
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('DE'))
    expect(ear.started[0].language).toBe('de')
    dictate({ shiftKey: true })
    await waitFor(() => expect(ear.started).toHaveLength(2))
    expect(ear.started[1].language).toBe('en')
    expect(strip()).toHaveTextContent('EN')
  })

  it('starts listening as a reply by voice opens', async () => {
    open({ to: 'anna@example.org' }, { listen: true })
    await waitFor(() => expect(ear.started).toHaveLength(1))
  })

  it('isn’t there while dictation is off', () => {
    open({}, { voice: { ...voice, on: false } })
    dictate()
    expect(ear.started).toEqual([])
    expect(screen.queryByRole('button', { name: /Dictate/ })).toBeNull()
    expect(body().getAttribute('placeholder')).toBe('Write your message…')
  })

  it('drops what it hears when the message closes', async () => {
    const { unmount } = open()
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    unmount()
    expect(ear.dropped).toBe(1)
  })
})

describe('when dictation can’t listen', () => {
  it('says the microphone was refused, and opens the system’s settings', async () => {
    const { VoiceError } = await import('./voice')
    ear.refuse = () => {
      throw new VoiceError('Dispatch may not use the microphone.', 'microphone')
    }
    const { server } = open()
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Dispatch may not use the microphone.'))
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }))
    await waitFor(() => expect(server.requests('POST voice/system-settings')).toHaveLength(1))
  })

  it('asks how to hear the first time where no engine is picked, and sets up a speech provider', async () => {
    const { VoiceError } = await import('./voice')
    ear.refuse = () => {
      throw new VoiceError('Pick how Dispatch hears you first.', 'needs', 'choice')
    }
    const { server, onVoiceSettings, onVoice } = open({}, { voice: { ...voice, engine: null, needs: 'choice', engines: { apple: false, whisper: true } } })
    server.on('PUT voice', () => ({ ...voice, engine: 'provider', needs: 'provider' }))
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('How should Dispatch hear you?'))
    expect(screen.getByRole('button', { name: /Download Whisper/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Use a speech provider' }))
    await waitFor(() => expect(onVoiceSettings).toHaveBeenCalled())
    expect(server.requests('PUT voice')[0].body).toEqual({ engine: 'provider' })
    expect(onVoice).toHaveBeenCalledWith(expect.objectContaining({ engine: 'provider' }))
  })

  it('says why a phrase wasn’t heard, and goes on listening', async () => {
    open()
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    await hear({ error: 'Groq says to slow down.' })
    expect(strip()).toHaveTextContent('Groq says to slow down.')
    await hear({ final: 'Still here.' })
    expect(body().value).toBe('Still here.')
    expect(strip()).toHaveTextContent('Listening…')
  })

  it('offers a language’s download at once on ⇧⌘D, and listens in it once it is in', async () => {
    const { VoiceError } = await import('./voice')
    let german = false
    ear.refuse = (language) => {
      if (language === 'de' && !german) throw new VoiceError('German needs a download, once, before this Mac can hear it.', 'needs', 'language')
    }
    const { server } = open()
    server.on('POST voice/download', () => ((german = true), new Response(`${JSON.stringify({ progress: 1 })}\n${JSON.stringify({ done: true })}\n`)))
    server.on('GET voice', () => voice)
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    dictate({ shiftKey: true })
    await waitFor(() => expect(strip()).toHaveTextContent('Deutsch needs a download, once, before this Mac can hear it.'))
    fireEvent.click(screen.getByRole('button', { name: /Download/ }))
    await waitFor(() => expect(ear.started.at(-1)?.language).toBe('de'))
    expect(server.requests('POST voice/download')[0].body).toEqual({ language: 'de' })
    await waitFor(() => expect(strip()).toHaveTextContent('DE'))
  })

  it('listens next in the language ⇧⌘D picked while it wasn’t listening', async () => {
    open()
    dictate({ shiftKey: true })
    dictate()
    await waitFor(() => expect(ear.started).toHaveLength(1))
    expect(ear.started[0].language).toBe('de')
  })
})

describe('tidying up what was dictated', () => {
  it('sends only what was just said to Write with AI, as a tidy-up, on ⌘J', async () => {
    const { server } = open({ text: 'Hi Anna,\n\n' }, { ai: true })
    body().focus()
    body().setSelectionRange(10, 10)
    let finish!: () => void
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`${JSON.stringify({ text: 'Thursday works.' })}\n`))
        finish = () => controller.close()
      },
    })
    server.on('POST ai/write', () => new Response(stream))
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Listening…'))
    await hear({ final: 'ähm Thursday works works.' })
    dictate()
    await waitFor(() => expect(strip()).toHaveTextContent('Tidy up'))
    fireEvent.keyDown(body(), { key: 'j', metaKey: true })
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    expect(server.requests('POST ai/write')[0].body).toMatchObject({ tidy: true, selected: 'Ähm Thursday works works.', instruction: '' })
    finish()
    await waitFor(() => expect(body().value).toBe('Hi Anna,\n\nThursday works.'))
  })
})

describe('speaking to Write with AI', () => {
  it('says the instruction into the ⌘J line, and asks as soon as a held ⌘D is let go of', async () => {
    const { server } = open({ to: 'Anna <anna@example.com>' }, { ai: true })
    server.on('POST ai/write', () => new Response(`${JSON.stringify({ text: 'Thursday works.' })}\n`))
    fireEvent.keyDown(body(), { key: 'j', metaKey: true })
    const line = screen.getByRole('group', { name: 'Write with AI' }).querySelector('input')!
    fireEvent.keyDown(line, { key: 'd', metaKey: true })
    await waitFor(() => expect(ear.started).toHaveLength(1))
    fireEvent.keyDown(line, { key: 'd', metaKey: true, repeat: true })
    await hear({ final: 'tell her Thursday works.' })
    expect(line.value).toBe('Tell her Thursday works.')
    fireEvent.keyUp(document.body, { key: 'Meta' })
    await act(async () => ear.finish())
    await waitFor(() => expect(server.requests('POST ai/write')).toHaveLength(1))
    expect(server.requests('POST ai/write')[0].body).toMatchObject({ instruction: 'Tell her Thursday works.' })
  })
})
