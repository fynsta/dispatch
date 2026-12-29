import { beforeEach, describe, expect, it } from 'vitest'
import { dataFile, resetData } from '../test/platform.ts'
import { browserOf, signIn, signOut, signedIn, signedInBrowsers } from './browsers.ts'
import { DAY_MS, HOUR_MS } from './text/dates.ts'

const NOW = Date.parse('2026-12-28T10:00:00Z')
const CHROME_ON_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

beforeEach(resetData)

describe('signed-in browsers', () => {
  it('knows a browser by the key it was given, and no other', () => {
    const key = signIn(CHROME_ON_MAC, NOW)
    expect(signedIn(key, NOW)).toMatchObject({ id: expect.any(String) })
    expect(signedIn(`${key}x`, NOW)).toBeNull()
    expect(signedIn('', NOW)).toBeNull()
    expect(signedIn(undefined, NOW)).toBeNull()
  })

  it('keeps no key, only what tells it', () => {
    const key = signIn(CHROME_ON_MAC, NOW)
    expect(JSON.stringify(dataFile('browsers.json'))).not.toContain(key)
  })

  it('lists them with what they are and when they were used', () => {
    signIn(CHROME_ON_MAC, NOW)
    expect(signedInBrowsers(NOW)).toEqual([{ id: expect.any(String), browser: 'Chrome', system: 'macOS', since: '2026-12-28T10:00:00.000Z', used: '2026-12-28T10:00:00.000Z' }])
  })

  it('signs one out and leaves the others', () => {
    const [first, second] = [signIn(CHROME_ON_MAC, NOW), signIn(CHROME_ON_MAC, NOW)]
    signOut(signedIn(first, NOW).id, NOW)
    expect(signedIn(first, NOW)).toBeNull()
    expect(signedIn(second, NOW)).not.toBeNull()
  })

  it('stays signed in while it is used, and for thirty days after', () => {
    const key = signIn(CHROME_ON_MAC, NOW)
    expect(signedIn(key, NOW + 29 * DAY_MS)).toMatchObject({ renewed: true })
    expect(signedIn(key, NOW + 58 * DAY_MS)).not.toBeNull()
    expect(signedIn(key, NOW + 89 * DAY_MS)).toBeNull()
    expect(signedInBrowsers(NOW + 89 * DAY_MS)).toEqual([])
  })

  it('notes that it was used once an hour at most', () => {
    const key = signIn(CHROME_ON_MAC, NOW)
    expect(signedIn(key, NOW + HOUR_MS - 1)).toMatchObject({ renewed: false })
    expect(signedInBrowsers(NOW + HOUR_MS - 1)[0].used).toBe('2026-12-28T10:00:00.000Z')
    expect(signedIn(key, NOW + HOUR_MS)).toMatchObject({ renewed: true })
    expect(signedInBrowsers(NOW + HOUR_MS)[0].used).toBe('2026-12-28T11:00:00.000Z')
  })
})

describe('what a browser says it is', () => {
  it.each([
    [CHROME_ON_MAC, 'Chrome', 'macOS'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox', 'Windows'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0', 'Edge', 'Windows'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15', 'Safari', 'macOS'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1', 'Safari', 'iOS'],
    ['Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 'Chrome', 'Android'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox', 'Linux'],
    ['curl/8.7.1', null, null],
    [undefined, null, null],
  ])('reads %s', (agent, browser, system) => {
    expect(browserOf(agent)).toEqual({ browser, system })
  })
})
