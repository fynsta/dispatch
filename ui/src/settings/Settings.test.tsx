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
import type { Settings } from '../../../server/api/settings.js'

const inWindow = (section: ReactNode) => (
  <SettingsWindow section="reading" settings={{}} onSection={() => {}} onClose={() => {}}>
    {section}
  </SettingsWindow>
)

describe('Reading', () => {
  it('shows images from everyone and takes a sender off the list', () => {
    const onSave = vi.fn()
    const { rerender } = render(inWindow(<ReadingSettings settings={{ imagesFrom: ['ann@example.com', '@shop.example'] }} onSave={onSave} />))
    expect(screen.queryByText('shop.example')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Images always shown from\s*2/ }))
    expect(screen.queryByRole('radio', { name: 'Always show' })).toBeNull()
    const shop = screen.getByText('shop.example').closest('li')!
    fireEvent.click(within(shop as HTMLElement).getByRole('button', { name: 'Remove' }))
    expect(onSave).toHaveBeenLastCalledWith({ imagesFrom: ['ann@example.com'] })
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Always show' }))
    expect(onSave).toHaveBeenLastCalledWith({ images: 'always' })
    rerender(inWindow(<ReadingSettings settings={{ images: 'always', imagesFrom: ['ann@example.com'] }} onSave={onSave} />))
    expect(screen.queryByRole('button', { name: /Images always shown from/ })).toBeNull()
  })

  it('filters a long list on its page', () => {
    const blocked = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`spam${i}@junk.example`, []]))
    render(inWindow(<Blocked settings={{ blocked }} onUnblock={() => {}} />))
    fireEvent.click(screen.getByRole('button', { name: /Blocked\s*12/ }))
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter' }), { target: { value: 'spam1' } })
    expect(screen.getAllByRole('button', { name: 'Unblock' })).toHaveLength(3)
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Filter' }), { key: 'Escape' })
    expect(screen.getAllByRole('button', { name: 'Unblock' })).toHaveLength(12)
  })
})

describe('Settings search', () => {
  it('shows the phishing feed status', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify(String(url) === '/api/link-safety'
      ? { current: true, error: false, checked: Date.now(), expires: Date.now() + 3600_000 }
      : { error: 'Not found' }), { status: String(url) === '/api/link-safety' ? 200 : 404 })))
    try {
      render(<ReadingSettings settings={{ linkSafety: true }} onSave={vi.fn()} />)
      expect(screen.queryByText(/AGPL/)).toBeNull()
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Phishing list updated'))
    } finally { vi.unstubAllGlobals() }
  })
  it('finds a setting by the words it shows', () => {
    expect(findSettings('undo')[0]).toMatchObject({ label: 'Undo send', section: 'writing' })
    expect(findSettings('dark').map((e) => e.section)).toContain('appearance')
    expect(findSettings('pgp')[0].section).toBe('accounts')
    expect(findSettings('privacy').map((e) => e.section)).toContain('reading')
    expect(findSettings('  ')).toEqual([])
    expect(findSettings('zzzz')).toEqual([])
  })

  it('finds Spotlight, and the German words people look for settings by', () => {
    expect(findSettings('spotlight')[0]).toMatchObject({ label: 'Show mail in Spotlight', section: 'general' })
    expect(findSettings('benachrichtigung').map((e) => e.section)).toContain('notifications')
    expect(findSettings('benachrichtigungen').map((e) => e.section)).toContain('notifications')
    expect(findSettings('groesse')[0].label).toBe('Text size')
    expect(findSettings('schrift')[0].label).toBe('Text size')
    expect(findSettings('verschlüsselung')[0].section).toBe('accounts')
    expect(findSettings('verschluesselung')[0].section).toBe('accounts')
  })

  it('needs every word and ranks names above other words', () => {
    expect(findSettings('mail read')[0].label).toBe('Mark mail read')
    expect(findSettings('mail zzzz')).toEqual([])
    expect(findSettings('spell')[0].label).toBe('Check spelling as you type')
    expect(findSettings('vacation')[0].label).toBe('Days off')
    expect(findSettings('rules')[0].label).toBe('Saved searches')
    expect(findSettings('apperance')[0].section).toBe('appearance')
  })

  it('lists the results in place of the sections', () => {
    const onSection = vi.fn()
    render(<SettingsWindow section="general" settings={{}} onSection={onSection} onClose={() => {}}>{null}</SettingsWindow>)
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search settings' }), { target: { value: 'sound' } })
    expect(screen.queryByRole('tab')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Sound/ }))
    expect(onSection).toHaveBeenCalledWith('notifications')
    expect(screen.getAllByRole('tab').length).toBeGreaterThan(5)
  })

  it('has a German field whose hint fits the sidebar', () => {
    setLanguage('de')
    try {
      render(<SettingsWindow section="general" settings={{}} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
      const hint = screen.getByRole('searchbox', { name: 'Einstellungen suchen' }).getAttribute('placeholder')!
      expect(hint.length).toBeLessThanOrEqual(21)
    } finally {
      setLanguage('en')
    }
  })

  it('goes down and up the results with ↓ and ↑', () => {
    const onSection = vi.fn()
    render(<SettingsWindow section="general" settings={{}} onSection={onSection} onClose={() => {}}>{null}</SettingsWindow>)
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
    render(<SettingsWindow section="general" settings={{}} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
    const tabs = () => screen.getByRole('tablist', { name: 'Settings' })
    expect(tabs()).not.toContainElement(screen.getByRole('searchbox'))
    expect(within(tabs()).getAllByRole('tab').length).toBeGreaterThan(5)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'mail' } })
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('opens the first result with ↵ and says when there is none', () => {
    const onSection = vi.fn()
    render(<SettingsWindow section="general" settings={{}} onSection={onSection} onClose={() => {}}>{null}</SettingsWindow>)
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
    const { rerender } = render(<SettingsWindow section="general" settings={{}} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'theme' } })
    fireEvent.click(screen.getByRole('button', { name: /Theme/ }))
    rerender(<SettingsWindow section="appearance" settings={{}} onSection={() => {}} onClose={() => {}}><label>Theme</label></SettingsWindow>)
    expect(screen.getByText('Theme', { selector: 'label' })).toHaveClass('found')
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('leaves out a hidden section from the results', () => {
    const { rerender } = render(<SettingsWindow section="general" settings={{}} hidden={['booking']} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
    expect(screen.queryByRole('tab', { name: 'Booking' })).toBeNull()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'days off' } })
    expect(screen.getByText('No setting found.')).toBeTruthy()
    rerender(<SettingsWindow section="general" settings={{}} onSection={() => {}} onClose={() => {}}>{null}</SettingsWindow>)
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
    render(<AdvancedSettings settings={{} as Settings} accounts={[]} onSave={vi.fn()} onImported={onImported} />)
    const pick = (text: string) => fireEvent.change(screen.getByLabelText('Settings file'), { target: { files: [new File([text], 'Dispatch settings.json')] } })
    return { sent, onImported, pick }
  }

  it('is exported as a file to save', () => {
    setup({})
    expect(screen.getByRole('link', { name: 'Export' })).toHaveAttribute('download', 'Dispatch settings.json')
    expect(screen.getByRole('link', { name: 'Export' }).getAttribute('href')).toBe('/api/settings/file')
    expect(findSettings('backup').map((e) => e.label)).toContain('Settings file')
    expect(findSettings('new mac')[0]).toMatchObject({ label: 'Settings file', section: 'advanced' })
  })

  it('says what an import took', async () => {
    const shown = { snippets: [{ name: 'thanks', text: 'Thank you!' }] }
    const { sent, onImported, pick } = setup({ settings: 12, templates: 1, feeds: 3, missing: ['me@home.example'], shown })
    pick('{"kind":"dispatch-settings"}')
    await waitFor(() => expect(onImported).toHaveBeenCalledWith(shown))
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
    expect(findSettings('rss')[0]).toMatchObject({ label: 'Feeds', section: 'feeds' })
    expect(findSettings('unblock', { blocked: { 'spam@example.com': [] } })[0]).toMatchObject({ label: 'Blocked', section: 'address-books' })
  })

  it('finds only what the sections show', () => {
    expect(findSettings('unblock').map((e) => e.label)).not.toContain('Blocked')
    expect(findSettings('opml').map((e) => e.label)).not.toContain('Import OPML')
    expect(findSettings('opml', { feeds: true })[0]).toMatchObject({ label: 'Import OPML', section: 'feeds' })
    expect(findSettings('allowed senders').map((e) => e.label)).not.toContain('Images always shown from')
    expect(findSettings('allowed senders', { imagesFrom: ['anna@example.com'] })[0].label).toBe('Images always shown from')
    expect(findSettings('allowed senders', { imagesFrom: ['anna@example.com'], images: 'always' }).map((e) => e.label)).not.toContain('Images always shown from')
  })
})

describe('Mark mail read', () => {
  const general = (keymap: Keymap) =>
    render(
      <Keys.Provider value={keymap}>
        <ReadingSettings settings={{} as Settings} onSave={() => {}} />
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
