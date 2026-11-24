import { describe, expect, it } from 'vitest'
import { clicksThrough, pixelOf } from './trackers.ts'

describe('trackers', () => {
  it('counts a service on both sides where it tracks both', () => {
    expect(clicksThrough('x.mjt.lu')).toBe(true)
    expect(pixelOf('x.mjt.lu', '/oo/abc')).toBe('Mailjet')
    expect(pixelOf('x.mjt.lu', '/img/logo.png')).toBeUndefined()
  })

  it('leaves open-only hosts out of the click trackers', () => {
    expect(pixelOf('t.yesware.com', '/anything')).toBe('Yesware')
    expect(clicksThrough('t.yesware.com')).toBe(false)
    expect(clicksThrough('example.com')).toBe(false)
  })
})
