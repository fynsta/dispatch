import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setLanguage } from '../i18n'
import type { Keymap } from '../../../server/keys.ts'
import { Keys, keymapOf } from '../keys'
import { findSettings, SettingsWindow } from './Settings'
import { AdvancedSettings } from './Advanced'
import { Blocked } from '../people/AddressBooks'
import { ReadingSettings } from './Reading'
import { GeneralSettings } from './General'
import { DEFAULT_SETTINGS, DEFAULT_SHOWN_SETTINGS } from '../../../server/api/settings.ts'

const inWindow = (section: ReactNode) => (
  <SettingsWindow section="reading" settings={DEFAULT_SHOWN_SETTINGS} onSection={() => {}} onClose={() => {}}>
    {section}
  </SettingsWindow>
)

describe('Reading', () => {
  it('shows images from everyone and takes a sender off the list', () => {
    const onSave = vi.fn()
    const { rerender } = render(inWindow(<ReadingSettings settings={{ ...DEFAULT_SHOWN_SETTINGS, imagesFrom: ['ann@example.com', '@shop.example'] }} onSave={onSave} />))
    expect(screen.queryByText('shop.example')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Images always shown from\s*2/ }))
    expect(screen.queryByRole('radio', { name: 'Always show' })).toBeNull()
    const shop = screen.getByText('shop.example').closest('li')!
    fireEvent.click(within(shop as HTMLElement).getByRole('button', { name: 'Remove' }))
    expect(onSave).toHaveBeenLastCalledWith({ imagesFrom: ['ann@example.com'] })
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Always show' }))
    expect(onSave).toHaveBeenLastCalledWith({ images: 'always' })
    rerender(inWindow(<ReadingSettings settings={{ ...DEFAULT_SHOWN_SETTINGS, images: 'always', imagesFrom: ['ann@example.com'] }} onSave={onSave} />))
    expect(screen.queryByRole('button', { name: /Images always shown from/ })).toBeNull()
  })

  it('filters a long list on its page', () => {
    const blocked = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`spam${i}@junk.example`, []]))
    render(inWindow(<Blocked settings={{ ...DEFAULT_SHOWN_SETTINGS, blocked }} onUnblock={() => {}} />))
    fireEvent.click(screen.getByRole('button', { name: /Blocked\s*12/ }))
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter' }), { target: { value: 'spam1' } })
    expect(screen.getAllByRole('button', { name: 'Unblock' })).toHaveLength(3)
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Filter' }), { key: 'Escape' })
    expect(screen.getAllByRole('button', { name: 'Unblock' })).toHaveLength(12)
  })
})

describe('General', () => {
  it('sets the hour mornings start at', () => {
    const onSave = vi.fn()
    render(<GeneralSettings settings={DEFAULT_SHOWN_SETTINGS} mailApp={null} login={null} updates={null} onMakeDefault={vi.fn()} onMailLinksHere={vi.fn()} onLogin={vi.fn()} onUpdates={vi.fn()} onSave={onSave} />)
    const hours = within(screen.getByRole('radiogroup', { name: 'Mornings start at' }))
    expect(hours.getByRole('radio', { name: '8:00 AM' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(hours.getByRole('radio', { name: '7:00 AM' }))
    expect(onSave).toHaveBeenCalledWith({ morning: 7 })
    expect(findSettings('snooze', DEFAULT_SETTINGS)[0]).toMatchObject({ label: 'Mornings start at', section: 'general' })
  })
})

describe('Settings search', () => {
  it('shows the phishing feed status', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify(String(url) === '/api/link-safety'
      ? { enabled: true, source: 'PhishTank', current: true, error: false, count: 0, checked: Date.now(), expires: Date.now() + 3600_000 }
      : { error: 'Not found' }), { status: String(url) === '/api/link-safety' ? 200 : 404 })))
    try {
      render(<ReadingSettings settings={{ ...DEFAULT_SHOWN_SETTINGS, linkSafety: true }} onSave={vi.fn()} />)
      expect(screen.queryByText(/AGPL/)).toBeNull()
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Phishing list updated'))
    } finally { vi.unstubAllGlobals() }
  })
  it('finds a setting by the words it shows', () => {
    expect(findSettings('undo', DEFAULT_SETTINGS)[0]).toMatchObject({ label: 'Undo send', section: 'writing' })
    expect(findSettings('dark', DEFAULT_SETTINGS).map((e) => e.section)).toContain('appearance')
    expect(findSettings('pgp', DEFAULT_SETTINGS)[0].section).toBe('accounts')
    expect(findSettings('privacy', DEFAULT_SETTINGS).map((e) => e.section)).toContain('reading')
    expect(findSettings('  ', DEFAULT_SETTINGS)).toEqual([])
    expect(findSettings('zzzz', DEFAULT_SETTINGS)).toEqual([])
  })

  it('finds Spotlight, and the German words people look for settings by', () => {
    expect(findSettings('spotlight', DEFAULT_SETTINGS)[0]).toMatchObject({ label: 'Show mail in Spotlight', section: 'general' })
    expect(findSettings('benachrichtigung', DEFAULT_SETTINGS).map((e) => e.section)).toContain('notifications')
    expect(findSettings('benachrichtigungen', DEFAULT_SETTINGS).map((e) => e.section)).toContain('notifications')
    expect(findSettings('groesse', DEFAULT_SETTINGS)[0].label).toBe('Text size')
    expect(findSettings('schrift', DEFAULT_SETTINGS)[0].label).toBe('Text size')
    expect(findSettings('verschlüsselung', DEFAULT_SETTINGS)[0].section).toBe('accounts')
    expect(findSettings('verschluesselung', DEFAULT_SETTINGS)[0].section).toBe('accounts')
  })

  it('needs every word and ranks names above other words', () => {
    expect(findSettings('mail read', DEFAULT_SETTINGS)[0].label).toBe('Mark mail read')
    expect(findSettings('mail zzzz', DEFAULT_SETTINGS)).toEqual([])
    expect(findSettings('spell', DEFAULT_SETTINGS)[0].label).toBe('Check spelling as you type')
    expect(findSettings('vacation', DEFAULT_SETTINGS)[0].label).toBe('Days off')
    expect(findSettings('rules', DEFAULT_SETTINGS)[0].label).toBe('Saved searches')
    expect(findSettings('apperance', DEFAULT_SETTINGS)[0].section).toBe('appearance')
  })

  it('lists the results in place of the sections', () => {
    const onSection = vi.fn()
    render(<SettingsWindow section="general" settings={DEFAULT_SHOWN_SETTINGS} onSection={onSection} onClose={() => {}}>{null}</SettingsWindow>)
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search settings' }), { target: { value: 'sound' } })
    expect(screen.queryByRole('tab')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Sound/ }))
    expect(onSection).toHaveBeenCalledWith('notifications')
    expect(screen.getAllByRole('tab').length).toBeGreaterThan(5)
  })

  it('has a German field whose hint fits the sidebar', () => {
    setLanguage('de')
    try {
      render(<SettingsWindow section="general" settings={DEFAULT_SHOWN_SETTINGS} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
      const hint = screen.getByRole('searchbox', { name: 'Einstellungen suchen' }).getAttribute('placeholder')!
      expect(hint.length).toBeLessThanOrEqual(21)
    } finally {
      setLanguage('en')
    }
  })

  it('goes down and up the results with ↓ and ↑', () => {
    const onSection = vi.fn()
    render(<SettingsWindow section="general" settings={DEFAULT_SHOWN_SETTINGS} onSection={onSection} onClose={() => {}}>{null}</SettingsWindow>)
    const field = screen.getByRole('searchbox')
    fireEvent.change(field, { target: { value: 'mail' } })
    const results = [...document.querySelectorAll<HTMLElement>('.settings-results button')]
    expect(results.length).toBeGreaterThan(2)
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(results[0])
    fireEvent.keyDown(results[0], { key: 'ArrowDown' })
    expect(document.activeElement).toBe(results[1])
    fireEvent.keyDown(results[1], { key: 'ArrowUp' })
    fireEvent.keyDown(results[0], { key: 'ArrowUp' })
    expect(document.activeElement).toBe(field)
    expect(onSection).not.toHaveBeenCalled()
  })

  it('makes only the sections a list of tabs', () => {
    render(<SettingsWindow section="general" settings={DEFAULT_SHOWN_SETTINGS} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
    const tabs = () => screen.getByRole('tablist', { name: 'Settings' })
    expect(tabs()).not.toContainElement(screen.getByRole('searchbox'))
    expect(within(tabs()).getAllByRole('tab').length).toBeGreaterThan(5)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'mail' } })
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('opens the first result with ↵ and says when there is none', () => {
    const onSection = vi.fn()
    render(<SettingsWindow section="general" settings={DEFAULT_SHOWN_SETTINGS} onSection={onSection} onClose={() => {}}>{null}</SettingsWindow>)
    const field = screen.getByRole('searchbox')
    fireEvent.change(field, { target: { value: 'zzzz' } })
    expect(screen.getByText('No setting found.')).toBeTruthy()
    fireEvent.change(field, { target: { value: 'theme' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onSection).toHaveBeenCalledWith('appearance')
  })

  it('scrolls only the panel to a found setting, before it paints', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const { rerender } = render(<SettingsWindow section="general" settings={DEFAULT_SHOWN_SETTINGS} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'theme' } })
    fireEvent.click(screen.getByRole('button', { name: /Theme/ }))
    rerender(<SettingsWindow section="appearance" settings={DEFAULT_SHOWN_SETTINGS} onSection={() => {}} onClose={() => {}}><label>Theme</label></SettingsWindow>)
    expect(screen.getByText('Theme', { selector: 'label' })).toHaveClass('found')
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('leaves out a hidden section from the results', () => {
    const { rerender } = render(<SettingsWindow section="general" settings={DEFAULT_SHOWN_SETTINGS} hidden={['booking']} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
    expect(screen.queryByRole('tab', { name: 'Booking' })).toBeNull()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'days off' } })
    expect(screen.getByText('No setting found.')).toBeTruthy()
    rerender(<SettingsWindow section="general" settings={DEFAULT_SHOWN_SETTINGS} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
    expect(screen.getByRole('button', { name: /Days off/ })).toBeTruthy()
  })
})

describe('the settings file', () => {
  afterEach(() => vi.unstubAllGlobals())

  function setup(answer: object, status = 200) {
    const sent: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        sent.push({ url, body: JSON.parse(String(init.body)) })
        return new Response(JSON.stringify(answer), { status })
      }),
    )
    const onImported = vi.fn()
    render(<AdvancedSettings settings={DEFAULT_SHOWN_SETTINGS} accounts={[]} onSave={vi.fn()} onImported={onImported} />)
    const pick = (text: string) => fireEvent.change(screen.getByLabelText('Settings file'), { target: { files: [new File([text], 'Dispatch settings.json')] } })
    return { sent, onImported, pick }
  }

  it('is exported as a file to save', () => {
    setup({})
    expect(screen.getByRole('link', { name: 'Export' })).toHaveAttribute('download', 'Dispatch settings.json')
    expect(screen.getByRole('link', { name: 'Export' }).getAttribute('href')).toBe('/api/settings/file')
    expect(findSettings('backup', DEFAULT_SETTINGS).map((e) => e.label)).toContain('Settings file')
    expect(findSettings('new mac', DEFAULT_SETTINGS)[0]).toMatchObject({ label: 'Settings file', section: 'advanced' })
  })

  it('says what an import took', async () => {
    const shown = { snippets: [{ name: 'thanks', text: 'Thank you!' }] }
    const { sent, onImported, pick } = setup({ settings: 12, templates: 1, feeds: 3, missing: ['me@home.example'], shown })
    pick('{"kind":"dispatch-settings"}')
    await waitFor(() => expect(onImported).toHaveBeenCalledWith({ ...DEFAULT_SHOWN_SETTINGS, ...shown }))
    expect(sent).toEqual([{ url: expect.stringMatching(/^\/api\/settings\/file/), body: { text: '{"kind":"dispatch-settings"}' } }])
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Imported 12 settings. Added 1 template. Subscribed to 3 feeds.')
    expect(status).toHaveTextContent('Add the accounts, then import the file again:me@home.example')
  })

  it('says why a file can’t be imported', async () => {
    const { onImported, pick } = setup({ error: 'This isn’t a settings file Dispatch exported.' }, 400)
    pick('nonsense')
    expect(await screen.findByText('This isn’t a settings file Dispatch exported.')).toBeInTheDocument()
    expect(onImported).not.toHaveBeenCalled()
  })
})

describe('Settings search of the sections', () => {
  it('finds feeds and who is blocked', () => {
    expect(findSettings('rss', DEFAULT_SETTINGS)[0]).toMatchObject({ label: 'Feeds', section: 'feeds' })
    expect(findSettings('unblock', { ...DEFAULT_SETTINGS, blocked: { 'spam@example.com': [] } })[0]).toMatchObject({ label: 'Blocked', section: 'address-books' })
  })

  it('finds only what the sections show', () => {
    expect(findSettings('unblock', DEFAULT_SETTINGS).map((e) => e.label)).not.toContain('Blocked')
    expect(findSettings('opml', DEFAULT_SETTINGS).map((e) => e.label)).not.toContain('Import OPML')
    expect(findSettings('opml', { ...DEFAULT_SETTINGS, feeds: true })[0]).toMatchObject({ label: 'Import OPML', section: 'feeds' })
    expect(findSettings('allowed senders', DEFAULT_SETTINGS).map((e) => e.label)).not.toContain('Images always shown from')
    expect(findSettings('allowed senders', { ...DEFAULT_SETTINGS, imagesFrom: ['anna@example.com'] })[0].label).toBe('Images always shown from')
    expect(findSettings('allowed senders', { ...DEFAULT_SETTINGS, imagesFrom: ['anna@example.com'], images: 'always' }).map((e) => e.label)).not.toContain('Images always shown from')
  })
})

describe('Mark mail read', () => {
  const general = (keymap: Keymap) =>
    render(
      <Keys.Provider value={keymap}>
        <ReadingSettings settings={DEFAULT_SHOWN_SETTINGS} onSave={() => {}} />
      </Keys.Provider>,
    )

  it('names the key Mark read / unread has now', () => {
    general(keymapOf({ read: ['⇧⌘R'] }))
    expect(screen.getByText('Only with ⇧⌘R')).toBeInTheDocument()
  })

  it('says the palette when it has no key', () => {
    general(keymapOf({ read: [] }))
    expect(screen.getByText('Only from ⌘K')).toBeInTheDocument()
  })
})
