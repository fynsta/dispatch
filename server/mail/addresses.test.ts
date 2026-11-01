import { describe, expect, it } from 'vitest'
import { addressIn, isAddress } from './addresses.ts'

describe('what an address is', () => {
  it('takes an address with or without a dot in its domain', () => {
    for (const address of ['anna@example.com', 'a.b+news@mail.example.co.uk', 'root@localhost', 'jonas@intranet']) expect(isAddress(address)).toBe(true)
  })

  it('refuses what is no address alone', () => {
    for (const text of ['', 'anna', '@example.com', 'anna@', 'anna@@example.com', 'an na@example.com', 'Anna <anna@example.com>', 'a@x.com, b@x.com', 'a@x.com;b@x.com', '"a"@x.com', `${'a'.repeat(250)}@x.com`, null, 42]) {
      expect(isAddress(text)).toBe(false)
    }
  })

  it('finds the address in a recipient as typed', () => {
    expect(addressIn('Anna Weber <Anna@Example.com>')).toBe('anna@example.com')
    expect(addressIn('"Weber, Anna" <anna@example.com> ')).toBe('anna@example.com')
    expect(addressIn(' Jonas@Example.com ')).toBe('jonas@example.com')
  })
})
