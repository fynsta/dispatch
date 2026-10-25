import { describe, expect, it } from 'vitest'
import { isPrivate, reachesInternet } from './public-only.js'

describe('addresses inside a network', () => {
  it.each([
    ['127.0.0.1', 4],
    ['10.1.2.3', 4],
    ['192.168.0.9', 4],
    ['169.254.169.254', 4],
    ['::1', 6],
    ['::ffff:10.0.0.1', 6],
    ['fd00::1', 6],
  ])('are private: %s', (address, family) => expect(isPrivate(address, family)).toBe(true))

  it('leave the rest public', () => {
    expect(isPrivate('93.184.216.34', 4)).toBe(false)
    expect(isPrivate('2606:4700::1111', 6)).toBe(false)
  })
})

describe('web addresses', () => {
  it.each(['http://127.0.0.1:8080/x', 'http://[::1]/x', 'http://2130706433/x', 'http://localhost/x', 'http://printer.local/x', 'http://0.0.0.0/x', 'not a url'])('do not reach the internet: %s', async (url) => {
    expect(await reachesInternet(url)).toBe(false)
  })

  it('reach it by a public number', async () => {
    expect(await reachesInternet('https://93.184.216.34/icon.png')).toBe(true)
  })
})
