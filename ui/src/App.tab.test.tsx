import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dropEvents } from '../../test/fake-backend'
import { anna, body, field, inbox, palette, paletteItems, press, start, startInTab, toasted, typeInPalette } from '../../test/app'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.title = 'Dispatch'
  document.querySelectorAll('iframe').forEach((frame) => frame.remove())
})

const leaving = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

describe('in a browser’s tab', () => {
  it('titles the tab with the unread mail, as Settings says', async () => {
    const server = inbox()
    await startInTab(server)
    await waitFor(() => expect(document.title).toBe('(2) Dispatch'))
    press(',', { metaKey: true })
    expect(screen.getByRole('radiogroup', { name: 'Tab' })).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'A dot' }))
    await waitFor(() => expect(document.title).toBe('(•) Dispatch'))
    fireEvent.click(screen.getByRole('radio', { name: 'Nothing' }))
    await waitFor(() => expect(document.title).toBe('Dispatch'))
  })

  it('leaves the title alone in the app', async () => {
    const server = await start()
    await waitFor(() => expect(server.requests('GET unread')[0]?.result).toBeDefined())
    expect(document.title).toBe('Dispatch')
  })

  it('prints the conversation in a frame that runs nothing', async () => {
    const server = inbox()
    server.bodies.set('<numbers@test>', { text: 'The numbers are in.' })
    await startInTab(server)
    const page = Object.assign(new EventTarget(), { print: vi.fn() })
    vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(page as unknown as Window)
    press('Enter')
    await screen.findByText('The numbers are in.')
    press('k', { metaKey: true })
    expect(palette().queryByText('Save as PDF…')).toBeNull()
    fireEvent.click(palette().getByText('Print…'))
    const frame = await waitFor(() => {
      const frame = document.querySelector<HTMLIFrameElement>('iframe[srcdoc]')
      expect(frame).not.toBeNull()
      return frame!
    })
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin allow-modals')
    expect(frame.hidden).toBe(true)
    expect(frame.srcdoc).toContain('<h1>Quarterly numbers</h1>')
    expect(frame.srcdoc).toContain('The numbers are in.')
    fireEvent.load(frame)
    expect(page.print).toHaveBeenCalled()
    page.dispatchEvent(new Event('afterprint'))
    expect(frame.isConnected).toBe(false)
    expect(server.requests('POST print')).toHaveLength(0)
  })

  it('takes the browser’s mail links from General', async () => {
    const registerProtocolHandler = vi.fn()
    Object.defineProperty(navigator, 'registerProtocolHandler', { value: registerProtocolHandler, configurable: true })
    await startInTab()
    press(',', { metaKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'Open this browser’s mail links in Dispatch…' }))
    expect(registerProtocolHandler).toHaveBeenCalledWith('mailto', `${location.origin}/?mailto=%s`)
    Reflect.deleteProperty(navigator, 'registerProtocolHandler')
  })

  it('asks before closing while a message is being sent', async () => {
    const server = inbox()
    server.settings = { undoSend: 5 }
    await startInTab(server)
    expect(leaving()).toBe(false)
    press('c')
    fireEvent.change(field('To')!, { target: { value: anna.address } })
    fireEvent.change(field('Subject')!, { target: { value: 'Plans' } })
    fireEvent.change(body(), { target: { value: 'See you there.' } })
    fireEvent.keyDown(body(), { key: 'Enter', metaKey: true })
    await toasted('Sending…')
    expect(leaving()).toBe(true)
  })

  it('offers to reload once the server has a newer build', async () => {
    const server = await startInTab()
    const script = document.createElement('script')
    script.type = 'module'
    script.setAttribute('src', './assets/index-old.js')
    document.head.append(script)
    const answered = server.fetch.bind(server)
    vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => (String(input) === location.pathname ? Promise.resolve(new Response('<script type="module" src="./assets/index-new.js"></script>')) : answered(String(input), init))))
    dropEvents().reconnect()
    await toasted('Dispatch was updated.')
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    script.remove()
  })
})

describe('Sign out', () => {
  async function offered(command: string) {
    typeInPalette('Type a command or folder…', command)
    await waitFor(() => expect(paletteItems()).toContain(command))
  }

  it('signs a browser’s tab out and reloads', async () => {
    const server = inbox()
    server.on('POST sign-out', () => ({}))
    await startInTab(server)
    const reload = vi.fn()
    vi.stubGlobal('location', { ...location, reload })
    press('k', { metaKey: true })
    await offered('Sign out')
    fireEvent.click(palette().getByText('Sign out'))
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    expect(server.requests('POST sign-out')).toHaveLength(1)
  })

  it('is not offered in the app', async () => {
    const server = inbox()
    server.desktop.mailApp = 'other'
    await start(server)
    press('k', { metaKey: true })
    await offered('Make Dispatch the default mail app')
    typeInPalette('Type a command or folder…', 'Sign out')
    expect(paletteItems()).not.toContain('Sign out')
  })
})

describe('a page opened with a mail link', () => {
  it('starts a message to it', async () => {
    vi.resetModules()
    history.replaceState(null, '', `/?mailto=${encodeURIComponent('mailto:anna@example.com?subject=Lunch%3F')}`)
    const app = await import('../../test/app')
    const { waitFor: fresh } = await import('@testing-library/react')
    const recipients = await import('../../test/recipients.ts')
    expect(location.search).toBe('')
    await app.start()
    await fresh(() => expect(app.field('Subject')).toHaveValue('Lunch?'))
    expect(recipients.recipientsIn('To')).toBe('anna@example.com')
  })
})
