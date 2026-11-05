import { describe, expect, it } from 'vitest'
import { hostOf, shownHost } from './hosts.ts'

describe('hostOf', () => {
  it('tells servers apart by their port and www', () => {
    expect(hostOf('https://dav.example.com:8443/cards/')).toBe('dav.example.com:8443')
    expect(hostOf('https://www.example.com/feed')).not.toBe(hostOf('https://example.com/feed'))
  })

  it('gives back what does not parse', () => expect(hostOf('not a url')).toBe('not a url'))
})

describe('shownHost', () => {
  it('names the host without www or a port', () => expect(shownHost('https://www.example.com:8443/feed')).toBe('example.com'))

  it('gives back what does not parse', () => expect(shownHost('not a url')).toBe('not a url'))
})
