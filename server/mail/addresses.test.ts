import { describe, expect, it } from 'vitest'
import { addressIn, domainOf, isAddress, isFreeMail, isRobot, messageIdFor, organisationOf, takesNoReplies } from './addresses.ts'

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

describe('what an address says', () => {
  it('has its domain after the last @, in lower case, and takes what has none as a domain', () => {
    expect(domainOf('Anna@Mail.Example.com')).toBe('mail.example.com')
    expect(domainOf('"a@b"@example.com')).toBe('example.com')
    expect(domainOf('example.com')).toBe('example.com')
    expect(domainOf(undefined)).toBe('')
  })

  it('knows the addresses nobody reads', () => {
    expect(['noreply@github.com', 'no-reply@shop.example', 'donotreply@bank.example', 'do-not-reply@x.de', 'rubocop@noreply.github.com', 'billing+noreply@x.de'].every(takesNoReplies)).toBe(true)
    expect(['anna@example.com', 'noreplyanna@example.com', 'replies@example.com'].some(takesNoReplies)).toBe(false)
  })

  it('knows the addresses that send by themselves', () => {
    expect(['mailer-daemon@x.de', 'notifications@github.com', 'bounce@list.example', 'noreply@x.de'].every(isRobot)).toBe(true)
    expect(['anna@example.com', 'rubocop@noreply.github.com'].some(isRobot)).toBe(false)
  })

  it('knows the providers anyone has an address at', () => {
    expect(['gmail.com', 'GMX.de', 'proton.me', 'bluewin.ch'].every(isFreeMail)).toBe(true)
    expect(isFreeMail('northwind.test')).toBe(false)
  })

  it('takes a subdomain as its organisation, keeps a country’s own second level, and knows none at a provider', () => {
    expect(organisationOf('bo@eu.firma.de')).toBe('firma.de')
    expect(organisationOf('firma.de')).toBe('firma.de')
    expect(organisationOf('mail.firma.co.uk')).toBe('firma.co.uk')
    expect(organisationOf('anna@gmail.com')).toBe('')
  })

  it('makes a Message-ID at the address’s domain', () => {
    expect(messageIdFor('anna@Example.com', 'draft.7')).toBe('<draft.7@example.com>')
    expect(messageIdFor('anna@example.com')).toMatch(/^<[0-9a-f-]{36}@example\.com>$/)
  })
})
