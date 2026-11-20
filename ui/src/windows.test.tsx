import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

// The tests run as on a Mac; these load the UI as Windows has it, where ⌘ is Ctrl.
async function onWindows<T>(run: () => Promise<T>) {
  vi.resetModules()
  Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true })
  try {
    return await run()
  } finally {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    vi.resetModules()
  }
}

it('Settings → Searches names its keys as Windows does', () =>
  onWindows(async () => {
    const { SearchSettings } = await import('./settings/SearchSettings')
    const { Keys, keymapOf } = await import('./keys')
    const props = { searches: [], whereOf: () => '', onSave: () => {}, onFilter: () => {}, splitsShown: 'sidebar' as const, onSplitsShown: () => {} }
    const { container, rerender } = render(<SearchSettings {...props} />)
    const kbds = () => [...container.querySelectorAll('kbd')].map((k) => k.textContent)
    expect(kbds()).toEqual(['Ctrl+S', 'Ctrl+K'])
    rerender(
      <Keys.Provider value={keymapOf({ 'save-search': ['⇧⌘Y'], palette: ['⌘P'] })}>
        <SearchSettings {...props} />
      </Keys.Provider>,
    )
    expect(kbds()).toEqual(['Ctrl+Shift+Y', 'Ctrl+P'])
  }))

it('saved searches are ordered with Alt+↑ and Alt+↓ on Windows', () =>
  onWindows(async () => {
    const { SearchSettings } = await import('./settings/SearchSettings')
    render(<SearchSettings searches={[{ id: 's1', name: 'Bills', query: 'bill' }]} whereOf={() => ''} onSave={() => {}} onFilter={() => {}} splitsShown="sidebar" onSplitsShown={() => {}} />)
    expect(screen.getByRole('button', { name: 'Move Bills' })).toHaveAttribute('title', 'Drag, or Alt+↑ and Alt+↓, to change the order')
  }))

it('the update toast on Windows names Ctrl+K', () =>
  onWindows(async () => {
    const { start } = await import('../../test/app')
    const { emit } = await import('../../test/fake-backend')
    await start()
    emit({ type: 'update', update: { status: 'ready', version: '0.2.0', next: '0.3.0' } })
    expect(screen.getByRole('status').textContent).toContain('Ctrl+K → Restart to update')
  }))

it('the ? sheet names ⇧↵ as Shift+Enter on Windows', () =>
  onWindows(async () => {
    const { Shortcuts } = await import('./components/Shortcuts')
    render(<Shortcuts onClose={() => {}} />)
    expect(screen.getByText('Find in the conversation, reading; then ↵ / Shift+Enter next / previous')).toBeInTheDocument()
  }))

it('the key bar names ⌘K as Ctrl+K on Windows', () =>
  onWindows(async () => {
    const { start } = await import('../../test/app')
    await start()
    expect([...document.querySelectorAll('footer.hints kbd')].map((k) => k.textContent)).toContain('Ctrl+K')
  }))
