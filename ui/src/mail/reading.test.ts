import { describe, expect, it } from 'vitest'
import { linkCommands } from './reading'

describe('linkCommands', () => {
  it('copies a mailto: link’s address, even with a stray %', () => {
    const copy = (url: string) => linkCommands(url).find((c) => c.id === 'link-copy')!.label
    expect(copy('mailto:anna%40example.com?subject=Hi')).toBe('Copy address')
    expect(copy('mailto:100%25@example.com')).toBe('Copy address')
    expect(copy('mailto:50%off@example.com')).toBe('Copy address')
  })
})
