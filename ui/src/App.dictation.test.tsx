import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { account, day, FakeServer, mail } from '../../test/fake-backend'
import { firstShown } from '../../test/app'
import { standIn } from '../../test/stand-in'
import { App } from './App'
import * as voiceLayer from './voice/voice'
import type { VoiceState } from '../../server/api/voice.js'

// No microphone: the audio layer says what dictation started with.
const started: { language: string; names: string[] }[] = []
vi.mock('./voice/voice', { spy: true })

beforeEach(() =>
  standIn(voiceLayer, {
    listen: async ({ language, names }: { language: 'en' | 'de'; names: string[] }) => {
      started.push({ language, names })
      return { engine: 'apple', language, stop() {}, drop() {}, done: new Promise(() => {}) }
    },
  }),
)

const me = account('a1', 'me@example.com', 'Me')
const anna = { name: 'Anna Schmidt', address: 'anna@example.com' }
const voice = { on: true, languages: ['en', 'de'], engine: 'apple', engines: { apple: true, whisper: false }, needs: null, commands: true, tidy: 'ask' } as VoiceState

async function start(settings = { voice }) {
  const server = new FakeServer({ accounts: [me], mail: [mail({ subject: 'Lunch on Friday?', from: anna, date: day(11) })] })
  server.settings = settings
  server.install()
  render(<App />)
  await waitFor(() => expect(firstShown('.list-row')).toBeTruthy())
  return server
}
const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, ...init })
const field = (name: string) => [...document.querySelectorAll('.composer .field')].find((f) => f.querySelector('span')?.textContent === name)?.querySelector('input') as HTMLInputElement | undefined
const runCommand = (label: string) => {
  press('k', { metaKey: true })
  const input = screen.getByPlaceholderText('Type a command or folder…')
  fireEvent.change(input, { target: { value: label } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

describe('dictation from the window', () => {
  it('answers the conversation read by voice with ⌘D, already listening', async () => {
    started.length = 0
    await start()
    press('j')
    press('o')
    await waitFor(() => expect(document.querySelector('.reader')).toBeTruthy())
    press('d', { metaKey: true })
    await waitFor(() => expect(field('Subject')).toHaveValue('Re: Lunch on Friday?'))
    await waitFor(() => expect(started).toEqual([{ language: 'en', names: expect.arrayContaining(['Anna Schmidt', 'Me']) }]))
  })

  it('dictates a new message from the palette', async () => {
    started.length = 0
    await start()
    runCommand('Dictate a message')
    await waitFor(() => expect(started).toHaveLength(1))
    expect(document.querySelector('.composer')).toBeTruthy()
  })

  it('has no dictation in the palette, or on ⌘D, while it is off', async () => {
    started.length = 0
    await start({ voice: { ...voice, on: false } })
    press('j')
    press('o')
    await waitFor(() => expect(document.querySelector('.reader')).toBeTruthy())
    press('d', { metaKey: true })
    expect(document.querySelector('.composer')).toBeNull()
    press('k', { metaKey: true })
    fireEvent.change(screen.getByPlaceholderText('Type a command or folder…'), { target: { value: 'Dictate' } })
    expect(screen.queryByText('Dictate a message')).toBeNull()
  })
})
