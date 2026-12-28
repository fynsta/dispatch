import { describe, expect, it, vi } from 'vitest'
import { clashes, globalKeysOf, keymap, shortcutFor, SHORTCUTS } from '../../server/keys.ts'
import { ariaKey, asCommand, DEFAULT_KEYMAP, keymapOf, keyOf, refused, refusedGlobally, shown } from './keys'

const down = (key: string, init: Partial<KeyboardEvent> = {}) => keyOf({ key, code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init })

describe('a key pressed', () => {
  it('is its capital letter, with ⇧ when shifted', () => {
    expect(down('e')).toBe('E')
    expect(down('U', { shiftKey: true })).toBe('⇧U')
    expect(down('J')).toBe('⇧J')
  })

  it('is the letter itself with Caps Lock on', () => {
    const caps: Partial<KeyboardEvent> = { getModifierState: (m) => m === 'CapsLock' }
    expect(down('J', { ...caps, code: 'KeyJ' })).toBe('J')
    expect(down('j', { ...caps, shiftKey: true })).toBe('⇧J')
    expect(shortcutFor(DEFAULT_KEYMAP, down('J', { ...caps, code: 'KeyJ' })!, 'list')).toBe('next')
  })

  it('has its modifiers in the Mac’s order', () => {
    expect(down('s', { metaKey: true, ctrlKey: true })).toBe('⌃⌘S')
    expect(down('u', { metaKey: true, altKey: true, code: 'KeyU' })).toBe('⌥⌘U')
    expect(down('Backspace', { metaKey: true })).toBe('⌘⌫')
    expect(down(' ', { shiftKey: true })).toBe('⇧Space')
  })

  it('is the character typed, whatever the keyboard', () => {
    expect(down('#', { shiftKey: true })).toBe('#')
    expect(down('#')).toBe('#')
    expect(down('?', { shiftKey: true })).toBe('?')
  })

  it('is the character ⌥ types where needed', () => {
    expect(down('[', { altKey: true, code: 'Digit5' })).toBe('[')
    expect(down('Dead', { altKey: true, code: 'KeyU' })).toBe('⌥U')
    expect(down('ø', { altKey: true, code: 'KeyO' })).toBe('⌥O')
  })

  it('is the key’s letter on a non-Latin layout', () => {
    expect(down('к', { code: 'KeyK' })).toBe('K')
    expect(down('К', { code: 'KeyK', shiftKey: true })).toBe('⇧K')
    const command = keyOf({ key: 'к', code: 'KeyK', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)
    expect(command).toBe('⌘K')
    expect(shortcutFor(DEFAULT_KEYMAP, command!, 'list')).toBe('palette')
    expect(down('j', { code: 'KeyC' })).toBe('J')
  })

  it('is a digit with ⌘, and nothing for a modifier alone', () => {
    expect(down('1', { metaKey: true, code: 'Digit1' })).toBe('⌘1')
    expect(down('Shift', { shiftKey: true })).toBeNull()
    expect(down('Dead')).toBeNull()
  })
})

describe('the keymap', () => {
  it('has no two default shortcuts on the same key', () => {
    for (const s of SHORTCUTS) for (const key of s.keys) expect([s.id, key, clashes(DEFAULT_KEYMAP, s.id, key)]).toEqual([s.id, key, []])
  })

  it('gives no shortcut a key it refuses', () => {
    expect(SHORTCUTS.flatMap((s) => s.keys).filter((key) => refused(key))).toEqual([])
  })

  it('has the keys that work from any app, which hold two of ⌘, ⌃ and ⌥ and are no sequence', () => {
    expect(globalKeysOf(DEFAULT_KEYMAP)).toEqual(['⌃⌥B'])
    expect(globalKeysOf(keymapOf({ capture: ['⌃⌥B', '⌥⌘N', '⌃⇧⌘↵', '⌃⌥F5'] }))).toEqual(['⌃⌥B', '⌥⌘N', '⌃⇧⌘↵', '⌃⌥F5'])
    expect(globalKeysOf(keymapOf({ capture: ['B', '⌥N', '⌘Z', '⇧⌘S', '⌃⌥G B', '⌥⌘ü'] }))).toEqual([])
    expect(globalKeysOf(keymapOf({ capture: [] }))).toEqual([])
  })

  // On Windows Ctrl+Alt is AltGr, and AltGr+B types { on Hungarian, Czech and Polish keyboards.
  it('has a key off the Mac that also holds ⇧', () => {
    expect(globalKeysOf(keymap({}, false))).toEqual(['⌥⇧⌘B'])
  })

  it('refuses a key that can’t work from any app', () => {
    expect(refusedGlobally('⌃⌥B')).toBeUndefined()
    for (const key of ['B', '⇧B', '⌥N', '⌘Z', '⇧⌘S', '⌃S']) expect(refusedGlobally(key)).toBe(`${key} needs two of ⌘, ⌃ and ⌥ to work from any app`)
    expect(refusedGlobally('⌥⌘ü')).toBe('⌥⌘ü can’t work from any app')
    expect(refusedGlobally('⌘Q')).toBe('⌘Q is the Mac’s')
  })

  it('finds the shortcut a key runs where it is pressed', () => {
    expect(shortcutFor(DEFAULT_KEYMAP, 'O', 'list')).toBe('open')
    expect(shortcutFor(DEFAULT_KEYMAP, 'O', 'reading')).toBe('open-all')
    expect(shortcutFor(DEFAULT_KEYMAP, 'D', 'calendar')).toBe('calendar-day')
    expect(shortcutFor(DEFAULT_KEYMAP, 'N', 'list')).toBeUndefined()
    expect(shortcutFor(DEFAULT_KEYMAP, '↓', 'calendar')).toBe('calendar-next')
  })

  it('scrolls a message with ⇧ and the arrows, with the list beside it or not', () => {
    for (const places of [['reading'], ['reading', 'list']] as const) {
      expect(shortcutFor(DEFAULT_KEYMAP, '⇧↓', ...places)).toBe('scroll-down')
      expect(shortcutFor(DEFAULT_KEYMAP, '↓', ...places)).toBe('next')
      expect(shortcutFor(DEFAULT_KEYMAP, 'PageUp', ...places)).toBe('page-up')
      expect(shortcutFor(DEFAULT_KEYMAP, '⌘↓', ...places)).toBe('scroll-end')
    }
    expect(shortcutFor(DEFAULT_KEYMAP, 'O', 'reading', 'list')).toBe('open-all')
  })

  it('awaits the rest of a sequence', () => {
    expect(shortcutFor(DEFAULT_KEYMAP, 'G', 'list')).toBe('sequence')
    expect(shortcutFor(DEFAULT_KEYMAP, 'G I', 'calendar')).toBe('inbox')
  })

  it('takes the keys changed in place of the defaults', () => {
    const keymap = keymapOf({ done: ['Y'], delete: [] })
    expect(shortcutFor(keymap, 'Y', 'list')).toBe('done')
    expect(shortcutFor(keymap, 'E', 'list')).toBeUndefined()
    expect(shortcutFor(keymap, '#', 'list')).toBeUndefined()
  })

  it('says which shortcuts a key would clash with', () => {
    expect(clashes(DEFAULT_KEYMAP, 'done', 'S')).toEqual(['star'])
    expect(clashes(DEFAULT_KEYMAP, 'star', 'G')).toEqual(expect.arrayContaining(['inbox', 'go-trash']))
    expect(clashes(DEFAULT_KEYMAP, 'reply-all', 'A')).toEqual([])
  })

  it('takes ⌃ for ⌘ off the Mac', () => {
    expect(asCommand('⌃K', false)).toBe('⌘K')
    expect(asCommand('⌃⇧P', false)).toBe('⇧⌘P')
    expect(asCommand('⌃⌘S', false)).toBeUndefined()
    expect(asCommand('K', false)).toBeUndefined()
    expect(asCommand('⌃K', true)).toBeUndefined()
  })

  it('refuses the keys that always do what they do', () => {
    expect(refused('Esc')).toBe('Esc always does what it does')
    expect(refused('⌘Q')).toBe('⌘Q is the Mac’s')
    expect(refused('⌘⌫')).toBeUndefined()
    expect(refused('⇧Tab')).toBe('⇧Tab always does what it does')
    expect(refused('⌘Tab')).toBe('⌘Tab is the Mac’s')
    expect(refused('Q ⌘Q')).toBe('⌘Q is the Mac’s')
    expect(refused('⌘0')).toBe('⌘0 always does what it does')
    expect(refused('⌘-')).toBe('⌘- always does what it does')
  })
})

describe('a key for aria-keyshortcuts', () => {
  it('is written as ARIA has it', () => {
    expect(ariaKey('⇧U')).toBe('Shift+U')
    expect(ariaKey('⌘⌫')).toBe('Meta+Backspace')
    expect(ariaKey('⌃⌥⇧⌘↑')).toBe('Control+Alt+Shift+Meta+ArrowUp')
    expect(ariaKey('↵')).toBe('Enter')
    expect(ariaKey('⌘K', false)).toBe('Control+K')
    expect(ariaKey('⌃K', false)).toBe('Meta+K')
  })

  it('is none for a sequence, which it can’t say', () => {
    expect(ariaKey('G I')).toBeUndefined()
  })
})

describe('off the Mac', () => {
  const pc = (key: string, init: Partial<KeyboardEvent> = {}) => keyOf({ key, code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init }, false)

  it('takes Ctrl for ⌘ and the Windows key for ⌃', () => {
    expect(pc('k', { ctrlKey: true, code: 'KeyK' })).toBe('⌘K')
    expect(pc('S', { ctrlKey: true, shiftKey: true, code: 'KeyS' })).toBe('⇧⌘S')
    expect(pc('u', { ctrlKey: true, altKey: true, code: 'KeyU' })).toBe('⌥⌘U')
    expect(pc('s', { metaKey: true, code: 'KeyS' })).toBe('⌃S')
    expect(pc('1', { ctrlKey: true, code: 'Digit1' })).toBe('⌘1')
  })

  it('takes what AltGr types as the character', () => {
    expect(pc('[', { ctrlKey: true, altKey: true, code: 'Digit8' })).toBe('[')
    expect(pc('@', { ctrlKey: true, altKey: true, code: 'KeyQ' })).toBe('@')
  })

  it('shows keys as Windows and Linux say them', () => {
    expect(shown('⌘K', 'windows')).toBe('Ctrl+K')
    expect(shown('⌥⌘U', 'linux')).toBe('Ctrl+Alt+U')
    expect(shown('⇧⌘↵', 'windows')).toBe('Ctrl+Shift+Enter')
    expect(shown('⌃⌘S', 'windows')).toBe('Ctrl+Win+S')
    expect(shown('⌃⌘S', 'linux')).toBe('Ctrl+Super+S')
    expect(shown('⇧Space', 'linux')).toBe('Shift+Space')
    expect(shown('# or ⌘⌫', 'windows')).toBe('# or Ctrl+Backspace')
    expect(shown('No folders yet; ⌘K → New folder makes one.', 'linux')).toBe('No folders yet; Ctrl+K → New folder makes one.')
    expect(shown('G I', 'windows')).toBe('G I')
    expect(shown('⌘K', 'mac')).toBe('⌘K')
    expect(shown('⌘', 'windows')).toBe('Ctrl')
  })

  it('hides the sidebar with Ctrl+Shift+S, and refuses Alt+F4', async () => {
    vi.resetModules()
    Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true })
    try {
      const keys = await import('./keys')
      expect([keys.DEFAULT_KEYMAP.sidebar, keys.DEFAULT_KEYMAP['save-attachments']]).toEqual([['⇧⌘S'], []])
      const defaults = Object.entries(keys.DEFAULT_KEYMAP)
      expect(defaults.flatMap(([, ks]) => ks).filter((key) => keys.refused(key))).toEqual([])
      for (const [id, ks] of defaults) for (const key of ks) expect(clashes(keys.DEFAULT_KEYMAP, id, key)).toEqual([])
      expect(keys.refused('⌥F4')).toBe('Alt+F4 is the system’s')
      expect(keys.refused('⌘Q')).toBe('Ctrl+Q is the system’s')
      expect(keys.DEFAULT_KEYMAP.capture.map((key) => keys.refusedGlobally(key))).toEqual([undefined])
      expect(keys.refusedGlobally('⇧B')).toBe('Shift+B needs two of Ctrl, Win and Alt to work from any app')
    } finally {
      Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
      vi.resetModules()
    }
  })
})

describe('an extension’s command', () => {
  const id = 'extension cleanup clean-up'
  it('has no key until one is given, then runs from anywhere', () => {
    expect(DEFAULT_KEYMAP[id]).toBeUndefined()
    const keymap = keymapOf({ [id]: ['⌥C'] })
    expect(shortcutFor(keymap, '⌥C', 'list')).toBe(id)
    expect(shortcutFor(keymap, '⌥C', 'calendar')).toBe(id)
  })

  it('clashes with a built-in shortcut that has its key', () => {
    expect(clashes(keymapOf({ [id]: ['E'] }), id, 'E')).toContain('done')
  })
})
