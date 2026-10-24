import { describe, expect, it, vi } from 'vitest'

describe('computer', () => {
  it('names this computer off the Mac, in English and German, at the start of a sentence too', async () => {
    vi.resetModules()
    Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64', configurable: true })
    try {
      const { computer } = await import('./platform')
      expect(computer('This Mac can’t keep up. Nothing leaves this Mac.')).toBe('This computer can’t keep up. Nothing leaves this computer.')
      expect(computer('To take to another Mac: …')).toBe('To take to another computer: …')
      expect(computer('Dieser Mac kommt nicht mit, auf diesem Mac, auf einen anderen Mac')).toBe('Dieser Computer kommt nicht mit, auf diesem Computer, auf einen anderen Computer')
      expect(computer(['A model on this Mac, ', 'K', ' sums it up'])).toEqual(['A model on this computer, ', 'K', ' sums it up'])
    } finally {
      Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
      vi.resetModules()
    }
  })
})
