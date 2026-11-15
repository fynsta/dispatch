import { describe, expect, it, vi } from 'vitest'
import { clashes, lookup, SHORTCUTS } from '../../server/keys.ts'
import { ariaKey, asCommand, DEFAULT_KEYMAP, keymapOf, keyOf, refused, shown } from './keys'

const down = (key: string, init: Partial<KeyboardEvent> = {}) => keyOf({ key, code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init })

describe('a key pressed', () => {
  it('is its capital letter, with ⇧ when shifted', () => {
    expect(down('e')).toBe('E')
    expect(down('U', { shiftKey: true })).toBe('⇧U')
    // A capital is shifted, whatever the event says.
    expect(down('J')).toBe('⇧J')
  })

  it('is the letter itself with Caps Lock on, which sends a capital without ⇧', () => {
    const caps: Partial<KeyboardEvent> = { getModifierState: (m) => m === 'CapsLock' }
    expect(down('J', { ...caps, code: 'KeyJ' })).toBe('J')
    // ⇧ with Caps Lock on sends a small letter, with ⇧ up.
    expect(down('j', { ...caps, shiftKey: true })).toBe('⇧J')
    expect(lookup(DEFAULT_KEYMAP, down('J', { ...caps, code: 'KeyJ' })!, 'list')).toBe('next')
  })

  it('has its modifiers in the Mac’s order', () => {
    expect(down('s', { metaKey: true, ctrlKey: true })).toBe('⌃⌘S')
    expect(down('u', { metaKey: true, altKey: true, code: 'KeyU' })).toBe('⌥⌘U')
    expect(down('Backspace', { metaKey: true })).toBe('⌘⌫')
    expect(down(' ', { shiftKey: true })).toBe('⇧Space')
  })

  it('is the character typed, its ⇧ in it, so # and ? are the same on any keyboard', () => {
    expect(down('#', { shiftKey: true })).toBe('#')
    expect(down('#')).toBe('#')
    expect(down('?', { shiftKey: true })).toBe('?')
  })

  it('is the character ⌥ types on keyboards that need it, such as [ on a German one', () => {
    expect(down('[', { altKey: true, code: 'Digit5' })).toBe('[')
    // ⌥ with a letter that starts an accent is the letter.
    expect(down('Dead', { altKey: true, code: 'KeyU' })).toBe('⌥U')
    expect(down('ø', { altKey: true, code: 'KeyO' })).toBe('⌥O')
  })

  it('is the letter of the key on a layout whose letters are not Latin, as ⌘K on a Russian one', () => {
    expect(down('к', { code: 'KeyK' })).toBe('K')
    expect(down('К', { code: 'KeyK', shiftKey: true })).toBe('⇧K')
    const command = keyOf({ key: 'к', code: 'KeyK', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }, true)
    expect(command).toBe('⌘K')
    expect(lookup(DEFAULT_KEYMAP, command!, 'list')).toBe('palette')
    // A Latin letter is what it says, on Dvorak as anywhere.
    expect(down('j', { code: 'KeyC' })).toBe('J')
  })

  it('is a digit with ⌘, and nothing for a modifier alone', () => {
    expect(down('1', { metaKey: true, code: 'Digit1' })).toBe('⌘1')
    expect(down('Shift', { shiftKey: true })).toBeNull()
    expect(down('Dead')).toBeNull()
  })
})

describe('the keymap', () => {
  it('has no two shortcuts on the same key in the same place by default', () => {
    for (const s of SHORTCUTS) for (const key of s.keys) expect([s.id, key, clashes(DEFAULT_KEYMAP, s.id, key)]).toEqual([s.id, key, []])
  })

  it('gives no shortcut a key it refuses', () => {
    expect(SHORTCUTS.flatMap((s) => s.keys).filter((key) => refused(key))).toEqual([])
  })

  it('finds the shortcut a key runs where it is pressed', () => {
    expect(lookup(DEFAULT_KEYMAP, 'O', 'list')).toBe('open')
    expect(lookup(DEFAULT_KEYMAP, 'O', 'reading')).toBe('open-all')
    expect(lookup(DEFAULT_KEYMAP, 'D', 'calendar')).toBe('calendar-day')
    expect(lookup(DEFAULT_KEYMAP, 'N', 'list')).toBeUndefined()
    expect(lookup(DEFAULT_KEYMAP, '↓', 'calendar')).toBe('calendar-next')
  })

  it('awaits the rest of a sequence', () => {
    expect(lookup(DEFAULT_KEYMAP, 'G', 'list')).toBe('sequence')
    expect(lookup(DEFAULT_KEYMAP, 'G I', 'calendar')).toBe('inbox')
  })

  it('takes the keys changed in place of the defaults', () => {
    const keymap = keymapOf({ done: ['Y'], delete: [] })
    expect(lookup(keymap, 'Y', 'list')).toBe('done')
    expect(lookup(keymap, 'E', 'list')).toBeUndefined()
    expect(lookup(keymap, '#', 'list')).toBeUndefined()
  })

  it('says which shortcuts a key would clash with, the start of a sequence among them', () => {
    expect(clashes(DEFAULT_KEYMAP, 'done', 'S')).toEqual(['star'])
    expect(clashes(DEFAULT_KEYMAP, 'star', 'G')).toEqual(expect.arrayContaining(['inbox', 'go-trash']))
    // The calendar's A and reply all's are never pressed in the same place.
    expect(clashes(DEFAULT_KEYMAP, 'reply-all', 'A')).toEqual([])
  })

  it('takes ⌃ for ⌘, as keyboards other than the Mac’s have it', () => {
    expect(asCommand('⌃K', false)).toBe('⌘K')
    expect(asCommand('⌃⇧P', false)).toBe('⇧⌘P')
    expect(asCommand('⌃⌘S', false)).toBeUndefined()
    expect(asCommand('K', false)).toBeUndefined()
    // On a Mac ⌃K is the text field's kill-line, ⌃N and ⌃P its lines: not the palette, a window or print.
    expect(asCommand('⌃K', true)).toBeUndefined()
  })

  it('refuses the keys that always do what they do, and the Mac’s', () => {
    expect(refused('Esc')).toBe('Esc always does what it does')
    expect(refused('⌘Q')).toBe('⌘Q is the Mac’s')
    expect(refused('⌘⌫')).toBeUndefined()
    // Tab is Dispatch's; ⌘Tab switches apps, and that is the Mac's.
    expect(refused('⇧Tab')).toBe('⇧Tab always does what it does')
    expect(refused('⌘Tab')).toBe('⌘Tab is the Mac’s')
    // In a sequence, whichever key it is.
    expect(refused('Q ⌘Q')).toBe('⌘Q is the Mac’s')
    // Zoom, in the View menu.
    expect(refused('⌘0')).toBe('⌘0 always does what it does')
    expect(refused('⌘-')).toBe('⌘- always does what it does')
  })
})

describe('a key for aria-keyshortcuts', () => {
  it('is written as ARIA has it, with Control for ⌘ off the Mac', () => {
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

  it('takes Ctrl for ⌘ and the Windows or Super key for ⌃, so a keymap means the same keys', () => {
    expect(pc('k', { ctrlKey: true, code: 'KeyK' })).toBe('⌘K')
    expect(pc('S', { ctrlKey: true, shiftKey: true, code: 'KeyS' })).toBe('⇧⌘S')
    expect(pc('u', { ctrlKey: true, altKey: true, code: 'KeyU' })).toBe('⌥⌘U')
    expect(pc('s', { metaKey: true, code: 'KeyS' })).toBe('⌃S')
    expect(pc('1', { ctrlKey: true, code: 'Digit1' })).toBe('⌘1')
  })

  it('takes what AltGr types, which Windows reports as Ctrl and Alt, as the character', () => {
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
    expect(lookup(keymap, '⌥C', 'list')).toBe(id)
    expect(lookup(keymap, '⌥C', 'calendar')).toBe(id)
  })

  it('clashes with a built-in shortcut that has its key', () => {
    expect(clashes(keymapOf({ [id]: ['E'] }), id, 'E')).toContain('done')
  })
})
